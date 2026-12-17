"""Bot snapshots (option a): copy rule/config files with secrets masked, plus a manifest, for a format-2 vault.

Secrets are replaced by markers; the manifest says where each one was (file, line, name). Secret values are never
kept. Files that look like key files are left out (the manifest says where they stay).
"""
from __future__ import annotations

import base64
import hashlib
import json
import math
import os
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import datetime, timezone

MANIFEST_NAME = "zib-manifest.json"
MAX_FILE_BYTES = 1024 * 1024
MAX_FILES = 200
SKIP_DIRS = {".git", "node_modules", "__pycache__", ".venv", "venv", ".mypy_cache", ".pytest_cache", ".hypothesis"}

_EXCLUDE = re.compile(
    r"(^id_(rsa|dsa|ecdsa|ed25519)$|\.(pem|key|p12|pfx|jks|keystore|kdbx|gpg|asc|ppk|phrase)$"
    r"|^zib-part-.*\.txt$|(^|[-_.])(2fa|totp|otp|mfa)([-_.]|$))", re.I)

_PEM_BEGIN = re.compile(r"-----BEGIN ([A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?)-----")
_PATTERNS = [
    ("github token", re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{22,})")),
    ("aws access key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("api key", re.compile(r"\b(?:sk|xai)-(?:ant-|proj-)?[A-Za-z0-9_\-]{20,}")),
    ("slack token", re.compile(r"\bxox[abposr]-[A-Za-z0-9-]{10,}")),
    ("google api key", re.compile(r"\bAIza[0-9A-Za-z_\-]{35}")),
    ("stripe key", re.compile(r"\b(?:sk|rk)_(?:live|test)_[0-9A-Za-z]{16,}")),
    ("pypi token", re.compile(r"\bpypi-[A-Za-z0-9_\-]{40,}")),
    ("npm token", re.compile(r"\bnpm_[A-Za-z0-9]{36}\b")),
    ("telegram bot token", re.compile(r"\b\d{8,10}:[A-Za-z0-9_\-]{35}\b")),
    ("jwt", re.compile(r"\beyJ[A-Za-z0-9_\-]{8,}\.eyJ[A-Za-z0-9_\-]{8,}\.[A-Za-z0-9_\-]{8,}")),
]
_URL_CRED = re.compile(r"\b[a-zA-Z][a-zA-Z0-9+.\-]*://[^\s:/@]+:([^\s@/]+)@")
_BEARER = re.compile(r"(?i)\b(?:bearer|basic)\s+([A-Za-z0-9._~+/=\-]{12,})")
_ASSIGN = re.compile(r"""(?P<name>["']?[A-Za-z_][A-Za-z0-9_.\-]*["']?)\s*(?::|=>|=)\s*"""
                     r"""(?P<val>"(?:[^"\\]|\\.)*"|'[^']*'|[^\s,;#}\]]+)""")
_LINE_ASSIGN = re.compile(r"""^\s*(?:export\s+|-\s+)?(?P<name>["']?[A-Za-z_][A-Za-z0-9_.\-]*["']?)\s*(?::|=)[ \t]*"""
                          r"""(?P<val>[^\s"'{\[].*?)[ \t]*,?[ \t]*(?:[ \t]#.*)?$""")
_SENSITIVE = re.compile(
    r"(?:^|_)(?:pass|password|passwd|passphrase|pwd|pin|secret|secrets|token|tokens|apikey|credential|credentials"
    r"|cookie|cookies|bearer|dsn|auth|api_key|access_key|secret_key|private_key|client_secret|signing_key"
    r"|session_id|session_token|webhook_url|refresh_token|access_token)(?:_|$)")
_QUALIFIER = re.compile(r"(?:^|_)(?:max|min|count|limit|length|len|size|ttl|expiry|expires|timeout|budget|num)(?:_|$)")
# '=' is only trailing base64 padding, so it cannot glue a .env name to its value (API_KEY=secret).
_CANDIDATE = re.compile(r"[A-Za-z0-9+_\-]{32,}={0,2}")
_PLACEHOLDER = re.compile(r"(?i)^(|none|null|nil|true|false|yes|no|changeme|redacted|x+|\*+|\.+|todo|example)$")
_REFERENCE = ("$", "op://", "<", "%(", "{{", "env:", "process.env", "os.environ", "keychain:", "vault:", "[ZIB-MASKED")


def _norm_name(name: str) -> str:
    n = name.strip("\"'")
    n = re.sub(r"([a-z0-9])([A-Z])", r"\1_\2", n)
    return re.sub(r"[.\-]", "_", n).lower()


def _entropy(s: str) -> float:
    c = Counter(s)
    return -sum(v / len(s) * math.log2(v / len(s)) for v in c.values())


def _looks_random(tok: str) -> bool:
    return (_entropy(tok) > 4.2 and any(ch.isdigit() for ch in tok) and any(ch.islower() for ch in tok)
            and any(ch.isupper() for ch in tok))


def is_env_file(name: str) -> bool:
    b = os.path.basename(name).lower()
    return b == ".env" or b.startswith(".env.") or b.endswith(".env")


def excluded_reason(name: str) -> str | None:
    if _EXCLUDE.search(os.path.basename(name)):
        return "looks like a key, one-time-code or Zib phrase file; left out, it stays where it is"
    return None


@dataclass
class Finding:
    line: int
    kind: str
    name: str | None = None


def _value_ok_to_mask(raw: str, name_norm: str) -> bool:
    v = raw.strip()
    if len(v) >= 2 and v[0] == v[-1] and v[0] in "\"'":
        v = v[1:-1]
    if _PLACEHOLDER.match(v) or v.startswith(_REFERENCE) or len(v) < 4:
        return False
    if re.fullmatch(r"-?\d+(\.\d+)?", v) and _QUALIFIER.search(name_norm):
        return False
    if v.lower().startswith("your") or v.lower().startswith("<your"):
        return False
    return True


def _spans_for_line(line: str, env_file: bool) -> list[tuple[int, int, str, str | None]]:
    spans: list[tuple[int, int, str, str | None]] = []
    for kind, rx in _PATTERNS:
        spans += [(m.start(), m.end(), kind, None) for m in rx.finditer(line)]
    spans += [(m.start(1), m.end(1), "password in URL", None) for m in _URL_CRED.finditer(line)]
    spans += [(m.start(1), m.end(1), "authorization header", None) for m in _BEARER.finditer(line)]
    # On a .env assignment, candidate spans must not cover the name or the '='.
    env_value_at: int | None = None
    if env_file:
        m = re.match(r"^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.\-]*)\s*=\s*(.*?)\s*$", line)
        if m:
            raw_val = m.group(2)
            env_value_at = m.start(2) if raw_val else m.end()
            if len(raw_val) >= 2 and raw_val[0] == raw_val[-1] and raw_val[0] in "\"'":
                env_value_at += 1
            if raw_val and not raw_val.startswith("#"):
                val, start = raw_val, m.start(2)
                if not (val.startswith(_REFERENCE) or _PLACEHOLDER.match(val.strip("\"'"))):
                    if len(val) >= 2 and val[0] == val[-1] and val[0] in "\"'":
                        start, val = start + 1, val[1:-1]
                    if val:
                        spans.append((start, start + len(val), ".env value", m.group(1)))
    m = _LINE_ASSIGN.match(line)
    if m:
        nn = _norm_name(m.group("name"))
        if _SENSITIVE.search(nn) and _value_ok_to_mask(m.group("val"), nn):
            spans.append((m.start("val"), m.end("val"), "secret value", m.group("name").strip("\"'")))
    for m in _ASSIGN.finditer(line):
        nn = _norm_name(m.group("name"))
        if _SENSITIVE.search(nn) and _value_ok_to_mask(m.group("val"), nn):
            s, e = m.start("val"), m.end("val")
            if line[s] in "\"'" and e - s >= 2:
                s, e = s + 1, e - 1
            spans.append((s, e, "secret value", m.group("name").strip("\"'")))
    for m in _CANDIDATE.finditer(line):
        start, end = m.start(), m.end()
        if env_value_at is not None and start < env_value_at:
            if end <= env_value_at:
                continue
            start = env_value_at
        tok = line[start:end]
        if len(tok) >= 32 and _looks_random(tok):
            spans.append((start, end, "possible secret (random-looking)", None))
    spans.sort(key=lambda t: (t[0], -(t[1] - t[0])))
    merged: list[tuple[int, int, str, str | None]] = []
    for sp in spans:
        if merged and sp[0] < merged[-1][1]:
            last = merged[-1]
            if sp[1] > last[1]:
                merged[-1] = (last[0], sp[1], last[2], last[3] or sp[3])
            continue
        merged.append(sp)
    return merged


def mask_text(text: str, file_label: str = "", counter: list | None = None) -> tuple[str, list[Finding]]:
    """Return (masked text, findings). counter is a one-item list used to number markers across files."""
    counter = counter if counter is not None else [0]
    env_file = is_env_file(file_label)
    out: list[str] = []
    findings: list[Finding] = []
    in_pem: str | None = None
    for ln, line in enumerate(text.splitlines(keepends=True), 1):
        body = line.rstrip("\r\n")
        eol = line[len(body):]
        if in_pem:
            if "-----END " + in_pem + "-----" in body:
                in_pem = None
            continue
        m = _PEM_BEGIN.search(body)
        if m:
            counter[0] += 1
            findings.append(Finding(ln, "private key"))
            out.append(body[:m.start()] + f"[ZIB-MASKED #{counter[0]}: private key; value not stored, see {MANIFEST_NAME}]" + (eol or "\n"))
            if "-----END " + m.group(1) + "-----" not in body[m.end():]:
                in_pem = m.group(1)
            continue
        pieces, pos = [], 0
        for s, e, kind, name in _spans_for_line(body, env_file):
            counter[0] += 1
            findings.append(Finding(ln, kind, name))
            pieces += [body[pos:s], f"[ZIB-MASKED #{counter[0]}: {kind}; value not stored, see {MANIFEST_NAME}]"]
            pos = e
        out.append("".join(pieces) + body[pos:] + eol)
    return "".join(out), findings


@dataclass
class Snapshot:
    content: dict
    manifest: dict
    included: list[str] = field(default_factory=list)
    excluded: list[dict] = field(default_factory=list)
    masked: int = 0
    total_bytes: int = 0


def collect_files(paths: list[str], check=None) -> tuple[list[str], list[dict]]:
    """Expand folders (no symlinks, no .git/node_modules). check(path) validates each file (allowlist)."""
    files, skipped = [], []
    for p in paths:
        if os.path.isdir(p) and not os.path.islink(p):
            for root, dirs, names in os.walk(p, followlinks=False):
                dirs[:] = sorted(d for d in dirs if d not in SKIP_DIRS and not os.path.islink(os.path.join(root, d)))
                for n in sorted(names):
                    fp = os.path.join(root, n)
                    if os.path.islink(fp):
                        skipped.append({"path": fp, "reason": "symbolic link; not followed"})
                    else:
                        files.append(fp)
        else:
            files.append(p)
    out = []
    for f in files:
        if check:
            f = check(f)
        if f not in out:
            out.append(f)
    if len(out) > MAX_FILES:
        raise ValueError(f"Too many files for one snapshot (limit {MAX_FILES}).")
    return out, skipped


def build_snapshot(files: list[str], *, key_name: str, bot_name: str | None = None,
                   previous_key_name: str | None = None, max_total: int = 3 * 1024 * 1024,
                   now: datetime | None = None, pre_skipped: list[dict] | None = None) -> Snapshot:
    files = [os.path.abspath(f) for f in files]
    if not files:
        raise ValueError("No files to snapshot.")
    root = os.path.commonpath([os.path.dirname(f) for f in files])
    now = now or datetime.now(timezone.utc)
    counter = [0]
    stored, entries, masked_list, excluded = [], [], [], list(pre_skipped or [])
    taken = {MANIFEST_NAME.lower(), "letter.txt"}
    total = 0
    for f in files:
        rel = os.path.relpath(f, root)
        reason = excluded_reason(f)
        if reason:
            excluded.append({"path": rel, "reason": reason})
            continue
        with open(f, "rb") as fh:
            data = fh.read(MAX_FILE_BYTES + 1)
        if len(data) > MAX_FILE_BYTES:
            excluded.append({"path": rel, "reason": "larger than 1 MB; left out"})
            continue
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            excluded.append({"path": rel, "reason": "not UTF-8 text; left out"})
            continue
        masked, finds = mask_text(text, f, counter)
        blob = masked.encode("utf-8")
        total += len(blob)
        if total > max_total:
            raise ValueError(f"The masked files exceed {max_total} bytes in total.")
        name = re.sub(r"[^A-Za-z0-9._-]", "_", rel.replace(os.sep, "__")).lstrip(".") or "file"
        base, n = name, 1
        while name.lower() in taken:
            n += 1
            name = f"{base}-{n}"
        taken.add(name.lower())
        first = counter[0] - len(finds) + 1
        for i, fd in enumerate(finds):
            masked_list.append({"n": first + i, "file": rel, "line": fd.line, "kind": fd.kind,
                                **({"name": fd.name} if fd.name else {})})
        entries.append({"path": rel, "stored_as": name, "bytes": len(blob),
                        "sha256": hashlib.sha256(blob).hexdigest(), "secrets_masked": len(finds)})
        stored.append({"nome": name, "tipo": "text/plain", "dados": base64.b64encode(blob).decode()})
    if not stored:
        raise ValueError("Nothing left to snapshot after leaving out key files and binaries.")
    manifest = {
        "zib_bot_snapshot": 1,
        "bot_name": bot_name,
        "key_name": key_name,
        "previous_key_name": previous_key_name,
        "created_at": now.strftime("%Y-%m-%dT%H:%M:%SZ"),
        "source_root": root,
        "files": entries,
        "excluded": excluded,
        "masked": masked_list,
        "note": ("Secrets were replaced by [ZIB-MASKED #n] markers. Their values are not in this vault: restore "
                 "them from where they live (password manager, environment, provider console). 'masked' says "
                 "where each one was."),
    }
    mbytes = json.dumps(manifest, indent=2, ensure_ascii=False).encode("utf-8")
    stored.append({"nome": MANIFEST_NAME, "tipo": "application/json", "dados": base64.b64encode(mbytes).decode()})
    letter = (f"Zib bot snapshot{(': ' + bot_name) if bot_name else ''}, {manifest['created_at']}.\n"
              f"Files: {len(entries)}. Secrets masked: {len(masked_list)} (values not stored). "
              f"Left out: {len(excluded)}.\nSee {MANIFEST_NAME} for the list of files and where each secret was.\n"
              + (f"Previous version: {previous_key_name}\n" if previous_key_name else ""))
    return Snapshot({"carta": letter, "ficheiros": stored}, manifest, [e["path"] for e in entries], excluded,
                    len(masked_list), total + len(mbytes))
