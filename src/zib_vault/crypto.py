"""Zib vault cryptography — a byte-compatible port of the browser code (public/zib-crypto.js).

Format 2 (new vaults, ``fmt: 2``):
  * phrase: 9 words = 8 random words from the official Portuguese BIP39 list (88 bits) + 1 check word
    (11 bits of SHA-256("zib/f2/frase" || 11 entropy bytes));
  * lookup id: hex(SHA-256(PBKDF2-SHA256(secret, "zib/f2/id/<purpose>", 600000, 32)))[:40];
  * key-encryption key: PBKDF2-SHA256(secret, random 16-byte salt per wrap, iter, 32), parameters stored in the record;
  * content and DEK wraps: AES-256-GCM, AAD binds v, fmt, expiresAt and (for wraps) purpose and KDF parameters;
  * optional 2-of-4 Shamir split over GF(256) of a random 16-byte secret S (13-word parts with 7 check bits).
Format 1 (records without ``fmt``): read-only, 8-word phrase, fixed salts and AADs.

The server only ever sees ids and ciphertext. Nothing here talks to the network.
"""
from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
import unicodedata
from dataclasses import dataclass
from datetime import datetime, timezone
from importlib import resources

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

FORMAT = 2
KDF_ALG = "PBKDF2-SHA256"
KDF_ITER = 600_000
KDF_ITER_MAX = 10_000_000
SALT_BYTES = 16
PHRASE_WORDS = 8
PHRASE_WORDS_V2 = 9
SHARE_WORDS = 13
RETENTION_YEARS = 5

WORDS: list[str] = resources.files("zib_vault").joinpath("wordlist-pt.txt").read_text("utf-8").split()
assert len(WORDS) == 2048 and len(set(WORDS)) == 2048
_INDEX = {w: i for i, w in enumerate(WORDS)}


class ZibInputError(ValueError):
    """Bad phrase or part (unknown word, wrong count, failed check). ``code`` matches the browser."""

    def __init__(self, code: str, message: str, **extra):
        super().__init__(message)
        self.code = code
        self.extra = extra


# ---------- helpers ----------
def b64e(b: bytes) -> str:
    return base64.b64encode(b).decode("ascii")


def b64d(s: str) -> bytes:
    return base64.b64decode(s, validate=True)


def _sha256(b: bytes) -> bytes:
    return hashlib.sha256(b).digest()


def _js_json(obj) -> str:
    """JSON.stringify equivalent for the values we use (no spaces, UTF-8, '/' not escaped)."""
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":"))


def normalize(s: str) -> list[str]:
    s = unicodedata.normalize("NFKD", (s or "").lower())
    s = "".join(c for c in s if not ("\u0300" <= c <= "\u036f"))
    return [w for w in re.split(r"[^a-z]+", s) if w]


def bytes_to_words(data: bytes) -> list[str]:
    bits = "".join(f"{b:08b}" for b in data)
    while len(bits) % 11:
        bits += "0"
    return [WORDS[int(bits[i:i + 11], 2)] for i in range(0, len(bits), 11)]


def words_to_bytes(words: list[str], n_bytes: int) -> bytes:
    bits = ""
    for w in words:
        if w not in _INDEX:
            raise ValueError("Unknown word: " + w)
        bits += f"{_INDEX[w]:011b}"
    return bytes(int(bits[i * 8:i * 8 + 8], 2) for i in range(n_bytes))


# ---------- phrase ----------
def _phrase_check_word(words8: list[str]) -> str:
    h = _sha256(b"zib/f2/frase" + words_to_bytes(words8, 11))
    return WORDS[(h[0] << 3) | (h[1] >> 5)]


def new_phrase() -> str:
    w = bytes_to_words(secrets.token_bytes(11))[:PHRASE_WORDS]
    return " ".join(w + [_phrase_check_word(w)])


def check_phrase(s: str) -> tuple[int, list[str]]:
    """Return (format, words) or raise ZibInputError — before any network call, like the browser."""
    words = normalize(s)
    bad = [w for w in words if w not in _INDEX]
    if bad:
        raise ZibInputError("palavra", f"Wrong word: {bad[0]!r} is not in the word list.", bad=bad)
    if len(words) == PHRASE_WORDS:
        return 1, words
    if len(words) == PHRASE_WORDS_V2:
        if _phrase_check_word(words[:PHRASE_WORDS]) != words[PHRASE_WORDS]:
            raise ZibInputError("verificacao", "Wrong word: the phrase check does not match. Check the 9 words, in order.")
        return 2, words
    raise ZibInputError("contagem", f"The phrase has {len(words)} words; cards have 9 (older ones 8).", n=len(words))


# ---------- KDF ----------
def _pbkdf2(secret: str, salt: bytes, iterations: int, n: int) -> bytes:
    return hashlib.pbkdf2_hmac("sha256", secret.encode("utf-8"), salt, iterations, n)


def derive_v1(secret: str, purpose: str, iterations: int = KDF_ITER) -> tuple[str, bytes]:
    bits = _pbkdf2(secret, ("zib-v2/" + purpose).encode(), iterations, 64)
    return _sha256(bits[32:]).hex()[:40], bits[:32]


def derive_id2(secret: str, purpose: str, iterations: int = KDF_ITER) -> str:
    return _sha256(_pbkdf2(secret, ("zib/f2/id/" + purpose).encode(), iterations, 32)).hex()[:40]


def check_kdf_params(kdf) -> bytes:
    if not isinstance(kdf, dict) or kdf.get("alg") != KDF_ALG:
        raise ValueError("Unknown vault parameters.")
    it = kdf.get("iter")
    if not isinstance(it, int) or isinstance(it, bool) or it < 1 or it > KDF_ITER_MAX:
        raise ValueError("Invalid vault parameters.")
    try:
        salt = b64d(kdf.get("salt", ""))
    except Exception as e:  # noqa: BLE001
        raise ValueError("Invalid vault parameters.") from e
    if not SALT_BYTES <= len(salt) <= 64:
        raise ValueError("Invalid vault parameters.")
    return salt


def _kek2(secret: str, kdf: dict) -> bytes:
    return _pbkdf2(secret, check_kdf_params(kdf), kdf["iter"], 32)


def _aad_body2(expires_at: str) -> bytes:
    return ("zib/f2/conteudo|" + _js_json([2, FORMAT, expires_at])).encode("utf-8")


def _aad_wrap2(which: str, expires_at: str, kdf: dict) -> bytes:
    return ("zib/f2/dek|" + _js_json([2, FORMAT, expires_at, which, kdf["alg"], kdf["iter"], kdf["salt"]])).encode("utf-8")


def aes_encrypt(key: bytes, plain: bytes, aad: bytes) -> dict:
    iv = secrets.token_bytes(12)
    return {"iv": b64e(iv), "ct": b64e(AESGCM(key).encrypt(iv, plain, aad))}


def aes_decrypt(key: bytes, blob: dict, aad: bytes) -> bytes:
    return AESGCM(key).decrypt(b64d(blob["iv"]), b64d(blob["ct"]), aad)


# ---------- Shamir 2-of-4 over GF(256) (same tables as the browser) ----------
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x ^= _x << 1
    if _x & 0x100:
        _x ^= 0x11B
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gmul(a: int, b: int) -> int:
    return _EXP[_LOG[a] + _LOG[b]] if a and b else 0


def _gdiv(a: int, b: int) -> int:
    if not b:
        raise ZeroDivisionError
    return _EXP[(_LOG[a] + 255 - _LOG[b]) % 255] if a else 0


def shamir_split(secret: bytes, n: int = 4, k: int = 2) -> list[tuple[int, bytes]]:
    coeffs = [secrets.token_bytes(len(secret)) for _ in range(k - 1)]
    shares = []
    for x in range(1, n + 1):
        y = bytearray(len(secret))
        for i in range(len(secret)):
            acc, xp = secret[i], 1
            for c in coeffs:
                xp = _gmul(xp, x)
                acc ^= _gmul(c[i], xp)
            y[i] = acc
        shares.append((x, bytes(y)))
    return shares


def shamir_combine(shares: list[tuple[int, bytes]]) -> bytes:
    if len({x for x, _ in shares}) != len(shares):
        raise ZibInputError("mesma", "The two parts must come from two different people.")
    out = bytearray(len(shares[0][1]))
    for i in range(len(out)):
        acc = 0
        for j, (xj, yj) in enumerate(shares):
            num = den = 1
            for m, (xm, _) in enumerate(shares):
                if m != j:
                    num = _gmul(num, xm)
                    den = _gmul(den, xm ^ xj)
            acc ^= _gmul(yj[i], _gdiv(num, den))
        out[i] = acc
    return bytes(out)


def _share_check_bits(b17: bytes) -> int:
    return _sha256(b"zib/f2/parte" + b17)[0] >> 1


def share_to_words(x: int, y: bytes) -> str:
    b = bytes([0x10 | x]) + y
    bits = "".join(f"{v:08b}" for v in b) + f"{_share_check_bits(b):07b}"
    return " ".join(WORDS[int(bits[i:i + 11], 2)] for i in range(0, len(bits), 11))


def words_to_share(s: str) -> tuple[int, bytes, int]:
    """Return (x, y, format)."""
    words = normalize(s)
    bad = [w for w in words if w not in _INDEX]
    if bad:
        raise ZibInputError("palavra", f"Wrong word in a part: {bad[0]!r} is not in the word list.", bad=bad)
    if len(words) != SHARE_WORDS:
        raise ZibInputError("contagem", f"Each part has 13 words (this one has {len(words)}).", n=len(words))
    bits = "".join(f"{_INDEX[w]:011b}" for w in words)
    b = bytes(int(bits[i * 8:i * 8 + 8], 2) for i in range(17))
    pad, hi, x = int(bits[136:], 2), b[0] >> 4, b[0] & 15
    if x < 1 or x > 4 or hi > 1:
        raise ZibInputError("parte", "Invalid part. Check the 13 words.")
    if hi == 1 and pad != _share_check_bits(b):
        raise ZibInputError("verificacao", "Wrong word in a part: the check does not match. Check the 13 words, in order.")
    return x, b[1:], (2 if hi == 1 else 1)


# ---------- vault ----------
def expiry_from(now: datetime | None = None) -> str:
    """now + 5 calendar years in UTC, ISO with milliseconds and 'Z' (like Date.toISOString)."""
    now = (now or datetime.now(timezone.utc)).astimezone(timezone.utc)
    try:
        d = now.replace(year=now.year + RETENTION_YEARS)
    except ValueError:  # 29 Feb -> 1 Mar, as setUTCFullYear does
        d = now.replace(year=now.year + RETENTION_YEARS, month=3, day=1)
    return d.strftime("%Y-%m-%dT%H:%M:%S.") + f"{d.microsecond // 1000:03d}Z"


@dataclass
class Sealed:
    record: dict
    ids: list[str]
    shares: list[str] | None


def _wrap2(secret: str, which: str, dek: bytes, expires_at: str, iterations: int) -> dict:
    kdf = {"alg": KDF_ALG, "iter": iterations, "salt": b64e(secrets.token_bytes(SALT_BYTES))}
    blob = aes_encrypt(_kek2(secret, kdf), dek, _aad_wrap2(which, expires_at, kdf))
    return {"iv": blob["iv"], "ct": blob["ct"], "kdf": kdf}


def seal_vault(phrase: str, content: dict, *, split: bool = False, iterations: int = KDF_ITER,
               id_iterations: int | None = None, now: datetime | None = None) -> Sealed:
    """Encrypt ``content`` ({"carta": str, "ficheiros": [{"nome","tipo","dados"(b64)}]}) into a format-2 record."""
    fmt, words = check_phrase(phrase)
    if fmt != 2:
        raise ValueError("New vaults use the 9-word phrase.")
    id_iterations = iterations if id_iterations is None else id_iterations
    secret = " ".join(words)
    expires_at = expiry_from(now)
    dek = secrets.token_bytes(32)
    body = aes_encrypt(dek, _js_json(content).encode("utf-8"), _aad_body2(expires_at))
    wraps = {"frase": _wrap2(secret, "frase", dek, expires_at, iterations)}
    ids = [derive_id2(secret, "frase", id_iterations)]
    shares = None
    if split:
        s = secrets.token_bytes(16)
        wraps["partes"] = _wrap2(s.hex(), "partes", dek, expires_at, iterations)
        ids.append(derive_id2(s.hex(), "partes", id_iterations))
        shares = [share_to_words(x, y) for x, y in shamir_split(s, 4, 2)]
    return Sealed({"v": 2, "fmt": FORMAT, "expiresAt": expires_at, "body": body, "wraps": wraps}, ids, shares)


@dataclass
class Key:
    format: int
    id: str
    which: str
    secret: str | None = None   # format 2: the KEK comes from the record's own parameters
    kek: bytes | None = None    # format 1

    def __repr__(self) -> str:  # never print secrets
        return f"Key(format={self.format}, id={self.id!r}, which={self.which!r})"


def lookup_from_phrase(phrase: str, iterations: int = KDF_ITER) -> Key:
    fmt, words = check_phrase(phrase)
    secret = " ".join(words)
    if fmt == 1:
        i, kek = derive_v1(secret, "frase", iterations)
        return Key(1, i, "frase", kek=kek)
    return Key(2, derive_id2(secret, "frase", iterations), "frase", secret=secret)


def lookup_from_shares(parts: list[str], iterations: int = KDF_ITER) -> Key:
    sh = [words_to_share(p) for p in parts]
    if len({f for _, _, f in sh}) != 1:
        raise ZibInputError("mistura", "These two parts are not from the same vault.")
    s = shamir_combine([(x, y) for x, y, _ in sh]).hex()
    if sh[0][2] == 1:
        i, kek = derive_v1(s, "partes", iterations)
        return Key(1, i, "partes", kek=kek)
    return Key(2, derive_id2(s, "partes", iterations), "partes", secret=s)


def open_record(record: dict, key: Key) -> dict:
    which = key.which
    wrap = (record or {}).get("wraps", {}).get(which)
    if not wrap:
        raise ValueError("This vault has no such access.")
    if key.format == 1:
        if "fmt" in record:
            raise ValueError("Unexpected vault format.")
        dek = aes_decrypt(key.kek, wrap, b"zib-v2/dek")
        aad = b"zib-v2/conteudo"
    else:
        if record.get("fmt") != 2 or record.get("v") != 2 or not isinstance(record.get("expiresAt"), str):
            raise ValueError("Unexpected vault format.")
        dek = aes_decrypt(_kek2(key.secret, wrap.get("kdf")), wrap, _aad_wrap2(which, record["expiresAt"], wrap["kdf"]))
        aad = _aad_body2(record["expiresAt"])
    return json.loads(aes_decrypt(dek, record["body"], aad).decode("utf-8"))


def write_private(path: str, data: str | bytes, *, overwrite: bool = False) -> None:
    """Create a file readable only by the owner (0600). Refuses to overwrite unless asked."""
    flags = os.O_WRONLY | os.O_CREAT | (os.O_TRUNC if overwrite else os.O_EXCL)
    fd = os.open(path, flags, 0o600)
    try:
        os.fchmod(fd, 0o600)
        os.write(fd, data.encode("utf-8") if isinstance(data, str) else data)
    finally:
        os.close(fd)
