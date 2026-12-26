#!/usr/bin/env python3
"""zib_decrypt.py — desencriptador independente e mínimo de cofres Zib (formato 2; formato 1 só leitura).

Escrito de raiz a partir da especificação em SPEC.md. Não usa o código JavaScript do Zib,
não usa o pacote zib-vault e não faz qualquer pedido de rede.

Dependências: Python 3.9+ e o pacote «cryptography» (AES-256-GCM). O resto é biblioteca padrão.
A lista de palavras (wordlist-pt.txt, 2048 palavras) tem de estar ao lado deste ficheiro,
ou ser indicada com --wordlist.

Uso:
  python3 zib_decrypt.py COFRE --frase "nove palavras ..." [--saida PASTA]
  python3 zib_decrypt.py COFRE --parte "13 palavras ..." --parte "13 palavras ..." [--saida PASTA]
  python3 zib_decrypt.py --verificar-frase "nove palavras ..."
  python3 zib_decrypt.py --verificar-parte "13 palavras ..."
  python3 zib_decrypt.py --reconstruir-partes --parte "13 palavras ..." --parte "13 palavras ..."

COFRE pode ser:
  - zib-registo.json (o registo cifrado),
  - zib-copia.zip (a cópia descarregada do site: zib-carta.txt + zib-registo.json),
  - a resposta JSON da API ({"ok": true, "record": {...}}).

Códigos de saída: 0 = aberto; 2 = uso inválido; 3 = frase/parte inválida (palavra desconhecida,
contagem, verificação/checksum, parte inválida, partes repetidas ou de formatos diferentes);
4 = não abre (frase ou partes erradas, ou registo adulterado: AES-GCM falhou); 5 = ficheiro do
cofre inválido ou ilegível.
"""
import argparse
import base64
import binascii
import hashlib
import io
import json
import os
import re
import sys
import unicodedata
import zipfile

try:
    from cryptography.exceptions import InvalidTag
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
except ImportError:  # pragma: no cover
    sys.stderr.write("Falta o pacote «cryptography»: python3 -m pip install cryptography\n")
    sys.exit(2)

FORMAT = 2
KDF_ALG = "PBKDF2-SHA256"
KDF_ITER_MAX = 10_000_000
SALT_MIN, SALT_MAX = 16, 64
PHRASE_WORDS = 8
PHRASE_WORDS_V2 = 9
SHARE_WORDS = 13
MAX_INPUT = 64 * 1024 * 1024

EXIT_OK, EXIT_USAGE, EXIT_INPUT, EXIT_OPEN, EXIT_FILE = 0, 2, 3, 4, 5


class ZibError(Exception):
    def __init__(self, code, message, exit_code):
        super().__init__(message)
        self.code = code
        self.exit_code = exit_code


def input_error(code, message):
    return ZibError(code, message, EXIT_INPUT)


def open_error(code, message):
    return ZibError(code, message, EXIT_OPEN)


def file_error(code, message):
    return ZibError(code, message, EXIT_FILE)


# ---------------------------------------------------------------- lista de palavras
def load_words(path=None):
    path = path or os.path.join(os.path.dirname(os.path.abspath(__file__)), "wordlist-pt.txt")
    try:
        with open(path, encoding="utf-8") as f:
            words = [line.strip() for line in f if line.strip()]
    except OSError:
        raise file_error("wordlist", "Não encontrei a lista de palavras: " + path)
    if len(words) != 2048 or len(set(words)) != 2048 or any(not re.fullmatch(r"[a-z]+", w) for w in words):
        raise file_error("wordlist", "A lista de palavras não tem 2048 palavras únicas em minúsculas.")
    return words


def normalize(text):
    """Igual ao normalize() do Zib: minúsculas, sem acentos, separado por tudo o que não é a-z."""
    s = unicodedata.normalize("NFKD", (text or "").lower())
    s = "".join(ch for ch in s if not ("\u0300" <= ch <= "\u036f"))
    return [w for w in re.split(r"[^a-z]+", s) if w]


def words_to_bytes(words, n_bytes, index):
    bits = 0
    nbits = 0
    for w in words:
        bits = (bits << 11) | index[w]
        nbits += 11
    bits >>= nbits - 8 * n_bytes  # descarta os bits de enchimento finais
    return bits.to_bytes(n_bytes, "big")


def sha256(data):
    return hashlib.sha256(data).digest()


def pbkdf2(secret_str, salt, iterations, n_bytes):
    return hashlib.pbkdf2_hmac("sha256", secret_str.encode("utf-8"), salt, iterations, n_bytes)


# ---------------------------------------------------------------- frase
class PhraseChecker:
    def __init__(self, words):
        self.words = words
        self.index = {w: i for i, w in enumerate(words)}

    def _unknown(self, words, what):
        for w in words:
            if w not in self.index:
                raise input_error("palavra", f"Palavra errada{' numa parte' if what == 'parte' else ''}: «{w}» não faz parte da lista.")

    def phrase_check_word(self, words8):
        ent = words_to_bytes(words8, 11, self.index)
        h = sha256(b"zib/f2/frase" + ent)
        return self.words[(h[0] << 3) | (h[1] >> 5)]

    def check_phrase(self, text):
        words = normalize(text)
        self._unknown(words, "frase")
        if len(words) == PHRASE_WORDS:
            return 1, words
        if len(words) == PHRASE_WORDS_V2:
            if self.phrase_check_word(words[:PHRASE_WORDS]) != words[PHRASE_WORDS]:
                raise input_error("verificacao", "Palavra errada: a verificação da frase não bate. Confirma as 9 palavras, pela ordem.")
            return 2, words
        raise input_error("contagem", f"A frase tem {len(words)} palavras. Os cartões têm 9 (os mais antigos, 8).")

    # ------------------------------------------------------------ partes Shamir
    def share_check_bits(self, b17):
        return sha256(b"zib/f2/parte" + b17)[0] >> 1

    def words_to_share(self, text):
        words = normalize(text)
        self._unknown(words, "parte")
        if len(words) != SHARE_WORDS:
            raise input_error("contagem", f"Cada parte tem 13 palavras (esta tem {len(words)}).")
        bits = 0
        for w in words:
            bits = (bits << 11) | self.index[w]
        # 13 x 11 = 143 bits = 17 bytes (136 bits) + 7 bits finais
        b17 = (bits >> 7).to_bytes(17, "big")
        pad = bits & 0x7F
        hi, x = b17[0] >> 4, b17[0] & 0x0F
        if x < 1 or x > 4 or hi > 1:
            raise input_error("parte", "Parte inválida. Confirma as 13 palavras.")
        if hi == 1 and pad != self.share_check_bits(b17):
            raise input_error("verificacao", "Palavra errada numa parte: a verificação não bate. Confirma as 13 palavras, pela ordem.")
        return {"x": x, "y": b17[1:], "format": 2 if hi == 1 else 1}


# ---------------------------------------------------------------- Shamir 2-de-4 em GF(256), polinómio 0x11b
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


def gmul(a, b):
    return _EXP[_LOG[a] + _LOG[b]] if a and b else 0


def gdiv(a, b):
    if not b:
        raise ZeroDivisionError("div0")
    return _EXP[(_LOG[a] + 255 - _LOG[b]) % 255] if a else 0


def shamir_combine(shares):
    """Interpolação de Lagrange em x = 0 (igual a shamirCombine no Zib)."""
    if len({s["x"] for s in shares}) != len(shares):
        raise input_error("repetida", "As duas partes têm de ser de pessoas diferentes.")
    length = len(shares[0]["y"])
    out = bytearray(length)
    for i in range(length):
        acc = 0
        for j, sj in enumerate(shares):
            num, den = 1, 1
            xj = sj["x"]
            for m, sm in enumerate(shares):
                if m != j:
                    xm = sm["x"]
                    num = gmul(num, xm)
                    den = gmul(den, xm ^ xj)
            acc ^= gmul(sj["y"][i], gdiv(num, den))
        out[i] = acc
    return bytes(out)


def reconstruir_segredo_partes(pc, parts):
    """Valida 2 partes Shamir 2-de-4 e devolve (índices, S de 16 bytes, formato). Não precisa de cofre."""
    if len(parts) == 1:
        raise input_error("uma_parte", "Só foi indicada 1 parte. São precisas 2 partes de pessoas diferentes.")
    if len(parts) != 2:
        raise input_error("partes", f"Indique exatamente 2 partes (foram indicadas {len(parts)}).")
    shares = [pc.words_to_share(p) for p in parts]
    if shares[0]["format"] != shares[1]["format"]:
        raise input_error("mistura", "As duas partes não são do mesmo cofre.")
    secret = shamir_combine(shares)
    if len(secret) != 16:
        raise input_error("parte", "O segredo reconstruído não tem 16 bytes.")
    return [shares[0]["x"], shares[1]["x"]], secret, shares[0]["format"]


# ---------------------------------------------------------------- leitura do cofre
def b64d(s, what):
    if not isinstance(s, str):
        raise file_error("registo", f"Campo {what} inválido no registo.")
    try:
        return base64.b64decode(s, validate=True)
    except (binascii.Error, ValueError):
        raise file_error("registo", f"Campo {what} não é base64 válido.")


def load_vault(path):
    """Devolve (record, carta_em_claro_da_copia_ou_None, descricao)."""
    try:
        with open(path, "rb") as f:
            raw = f.read(MAX_INPUT + 1)
    except OSError:
        raise file_error("ficheiro", "Não consegui ler o ficheiro: " + path)
    if len(raw) > MAX_INPUT:
        raise file_error("grande", "O ficheiro é demasiado grande para ser um cofre Zib.")
    letter = None
    kind = "registo JSON"
    if raw[:4] == b"PK\x03\x04":
        kind = "cópia ZIP"
        try:
            with zipfile.ZipFile(io.BytesIO(raw)) as z:
                names = z.namelist()
                if "zib-registo.json" not in names:
                    raise file_error("zip", "A cópia ZIP não contém zib-registo.json.")
                data = z.read("zib-registo.json")
                if "zib-carta.txt" in names:
                    letter = z.read("zib-carta.txt").decode("utf-8")
        except zipfile.BadZipFile:
            raise file_error("zip", "A cópia ZIP está danificada.")
        raw = data
    try:
        j = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise file_error("json", "O ficheiro não é um registo cifrado Zib (não é JSON).")
    rec = j.get("record") if isinstance(j, dict) and isinstance(j.get("record"), dict) else j
    if not isinstance(rec, dict) or not isinstance(rec.get("body"), dict) or not isinstance(rec.get("wraps"), dict):
        raise file_error("registo", "O ficheiro não é um registo cifrado Zib.")
    return rec, letter, kind


def check_kdf_params(kdf):
    if not isinstance(kdf, dict) or kdf.get("alg") != KDF_ALG:
        raise file_error("kdf", "Parâmetros do cofre desconhecidos.")
    it = kdf.get("iter")
    if isinstance(it, bool) or not isinstance(it, int) or it < 1 or it > KDF_ITER_MAX:
        raise file_error("kdf", "Parâmetros do cofre inválidos.")
    salt = b64d(kdf.get("salt"), "kdf.salt")
    if not (SALT_MIN <= len(salt) <= SALT_MAX):
        raise file_error("kdf", "Parâmetros do cofre inválidos.")
    return salt


def aes_open(key, blob, aad, what):
    iv = b64d(blob.get("iv"), what + ".iv")
    ct = b64d(blob.get("ct"), what + ".ct")
    if len(iv) != 12 or len(ct) < 16:
        raise file_error("registo", f"Bloco {what} com tamanho inválido.")
    try:
        return AESGCM(key).decrypt(iv, ct, aad)
    except InvalidTag:
        raise open_error("autenticacao", "Não abre: a frase ou as partes não correspondem a este cofre, ou o registo foi alterado (a verificação AES-GCM falhou).")


def record_format(rec):
    if rec.get("fmt") == 2:
        if rec.get("v") != 2 or not isinstance(rec.get("expiresAt"), str):
            raise file_error("formato", "Formato do cofre inesperado.")
        return 2
    if "fmt" not in rec:
        return 1
    raise file_error("formato", "Formato do cofre inesperado.")


def js_json(value):
    """JSON.stringify de um array simples: sem espaços, sem escapar não-ASCII."""
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)


def open_record(rec, key_format, secret, which):
    fmt = record_format(rec)
    if key_format != fmt:
        raise input_error("formato", f"O registo é do formato {fmt}, mas as palavras escritas são do formato {key_format}.")
    wrap = rec["wraps"].get(which)
    if not isinstance(wrap, dict):
        raise file_error("embrulho", "Este cofre não tem esse acesso.")
    if fmt == 1:
        bits = pbkdf2(secret, ("zib-v2/" + which).encode("ascii"), 600_000, 64)
        kek = bits[:32]
        aad_wrap, aad_body = b"zib-v2/dek", b"zib-v2/conteudo"
    else:
        salt = check_kdf_params(wrap.get("kdf"))
        kdf = wrap["kdf"]
        kek = pbkdf2(secret, salt, kdf["iter"], 32)
        exp = rec["expiresAt"]
        aad_wrap = ("zib/f2/dek|" + js_json([2, FORMAT, exp, which, kdf["alg"], kdf["iter"], kdf["salt"]])).encode("utf-8")
        aad_body = ("zib/f2/conteudo|" + js_json([2, FORMAT, exp])).encode("utf-8")
    dek = aes_open(kek, wrap, aad_wrap, "wraps." + which)
    if len(dek) != 32:
        raise file_error("dek", "A chave do conteúdo não tem 32 bytes.")
    plain = aes_open(dek, rec["body"], aad_body, "body")
    try:
        content = json.loads(plain.decode("utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError):
        raise file_error("conteudo", "O conteúdo aberto não é JSON válido.")
    if not isinstance(content, dict):
        raise file_error("conteudo", "O conteúdo aberto não tem o formato esperado.")
    return content


def lookup_id(secret, purpose, fmt):
    if fmt == 1:
        bits = pbkdf2(secret, ("zib-v2/" + purpose).encode("ascii"), 600_000, 64)
        return sha256(bits[32:]).hex()[:40]
    return sha256(pbkdf2(secret, ("zib/f2/id/" + purpose).encode("ascii"), 600_000, 32)).hex()[:40]


# ---------------------------------------------------------------- extração
def safe_name(name, used):
    base = os.path.basename(str(name).replace("\\", "/")).strip()
    base = "".join(ch for ch in base if ch.isprintable())
    if base in ("", ".", ".."):
        base = "anexo"
    stem, ext = os.path.splitext(base)
    candidate, n = base, 2
    while candidate in used:
        candidate = f"{stem}-{n}{ext}"
        n += 1
    used.add(candidate)
    return candidate


def write_output(content, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    written = []
    carta = content.get("carta") or ""
    if not isinstance(carta, str):
        raise file_error("conteudo", "A carta não é texto.")
    p = os.path.join(out_dir, "zib-carta.txt")
    with open(p, "w", encoding="utf-8", newline="") as f:
        f.write(carta)
    written.append(p)
    used = {"zib-carta.txt"}
    files = content.get("ficheiros") or []
    if not isinstance(files, list):
        raise file_error("conteudo", "A lista de ficheiros não é válida.")
    for item in files:
        if not isinstance(item, dict):
            raise file_error("conteudo", "Anexo inválido.")
        data = b64d(item.get("dados", ""), "anexo.dados")
        name = safe_name(item.get("nome", "anexo"), used)
        p = os.path.join(out_dir, name)
        with open(p, "wb") as f:
            f.write(data)
        written.append(p)
    return written


# ---------------------------------------------------------------- linha de comandos
def read_secret_arg(value, path, prompt):
    if value is not None:
        return value
    if path is not None:
        if path == "-":
            return sys.stdin.readline()
        with open(path, encoding="utf-8") as f:
            return f.read()
    if sys.stdin.isatty():
        import getpass
        return getpass.getpass(prompt)
    return None


def main(argv=None):
    ap = argparse.ArgumentParser(description="Desencriptador independente de cofres Zib (offline).")
    ap.add_argument("cofre", nargs="?", help="zib-registo.json, zib-copia.zip ou resposta JSON da API")
    ap.add_argument("--frase", help="frase de 9 palavras (fica no histórico da linha de comandos; prefira --frase-ficheiro)")
    ap.add_argument("--frase-ficheiro", help="ficheiro com a frase (ou - para ler do stdin)")
    ap.add_argument("--parte", action="append", default=[], help="uma parte de 13 palavras (repetir para a segunda)")
    ap.add_argument("--parte-ficheiro", action="append", default=[], help="ficheiro com uma parte (repetir para a segunda)")
    ap.add_argument("--saida", help="pasta onde escrever zib-carta.txt e os anexos (sem isto, mostra a carta no ecrã)")
    ap.add_argument("--wordlist", help="caminho para wordlist-pt.txt")
    ap.add_argument("--verificar-frase", help="só valida a verificação da frase, sem abrir nada")
    ap.add_argument("--verificar-parte", help="só valida uma parte sozinha, sem abrir nada")
    ap.add_argument("--reconstruir-partes", action="store_true",
                    help="reconstrói o segredo Shamir 2-de-4 a partir de 2 partes, sem ficheiro de cofre")
    ap.add_argument("--json", action="store_true", help="resultado em JSON (para testes)")
    a = ap.parse_args(argv)

    try:
        pc = PhraseChecker(load_words(a.wordlist))

        if a.verificar_frase is not None:
            fmt, words = pc.check_phrase(a.verificar_frase)
            print(json.dumps({"ok": True, "format": fmt, "palavras": len(words)}) if a.json else f"Frase válida (formato {fmt}, {len(words)} palavras).")
            return EXIT_OK
        if a.verificar_parte is not None:
            sh = pc.words_to_share(a.verificar_parte)
            msg = {"ok": True, "index": sh["x"], "total": 4, "threshold": 2, "format": sh["format"]}
            print(json.dumps(msg) if a.json else f"Parte válida: parte {sh['x']} de 4 (formato {sh['format']}). Uma parte sozinha não abre o cofre.")
            return EXIT_OK

        parts = list(a.parte)
        for p in a.parte_ficheiro:
            with open(p, encoding="utf-8") as f:
                parts.append(f.read())

        if a.reconstruir_partes:
            if a.cofre:
                raise ZibError("uso", "O modo --reconstruir-partes não usa ficheiro de cofre.", EXIT_USAGE)
            if a.frase is not None or a.frase_ficheiro is not None:
                raise ZibError("uso", "O modo --reconstruir-partes usa duas partes, não a frase.", EXIT_USAGE)
            indices, secret_bytes, _formato = reconstruir_segredo_partes(pc, parts)
            secret_hex = secret_bytes.hex()
            if a.json:
                print(json.dumps({"ok": True, "indices": indices, "segredo": secret_hex}))
            else:
                print(f"Índices das partes: {indices[0]} e {indices[1]}")
                print(f"Segredo: {secret_hex}")
            return EXIT_OK

        if not a.cofre:
            ap.print_usage(sys.stderr)
            return EXIT_USAGE
        phrase = read_secret_arg(a.frase, a.frase_ficheiro, "Frase: ") if (a.frase is not None or a.frase_ficheiro is not None or not parts) else None
        if parts and phrase:
            raise ZibError("uso", "Indique a frase OU duas partes, não ambas.", EXIT_USAGE)

        if parts:
            _indices, secret_bytes, key_format = reconstruir_segredo_partes(pc, parts)
            secret = secret_bytes.hex()
            which = "partes"
        elif phrase:
            key_format, words = pc.check_phrase(phrase)
            secret = " ".join(words)
            which = "frase"
        else:
            raise ZibError("uso", "Indique a frase (--frase ou --frase-ficheiro) ou duas partes (--parte).", EXIT_USAGE)

        rec, copy_letter, kind = load_vault(a.cofre)
        content = open_record(rec, key_format, secret, which)
        carta = content.get("carta") or ""
        files = content.get("ficheiros") or []
        result = {
            "ok": True,
            "entrada": kind,
            "formato": record_format(rec),
            "acesso": which,
            "expiresAt": rec.get("expiresAt"),
            "id": lookup_id(secret, which, record_format(rec)),
            "carta_sha256": hashlib.sha256(carta.encode("utf-8")).hexdigest(),
            "anexos": [{"nome": f.get("nome"), "tipo": f.get("tipo"), "bytes": len(b64d(f.get("dados", ""), "anexo.dados")),
                        "sha256": hashlib.sha256(b64d(f.get("dados", ""), "anexo.dados")).hexdigest()} for f in files],
        }
        if copy_letter is not None:
            result["copia_carta_igual"] = copy_letter == carta
        if a.saida:
            result["escritos"] = write_output(content, a.saida)
        if a.json:
            print(json.dumps(result, ensure_ascii=False))
        else:
            print(f"Cofre aberto (formato {result['formato']}, acesso por {'frase' if which == 'frase' else '2 partes'}). Validade: {result['expiresAt']}")
            if copy_letter is not None:
                print("A carta em claro da cópia ZIP " + ("coincide" if result["copia_carta_igual"] else "NÃO coincide") + " com a carta cifrada.")
            if a.saida:
                for p in result["escritos"]:
                    print("Escrito:", p)
            else:
                print("---- carta ----")
                print(carta)
                for f in result["anexos"]:
                    print(f"Anexo: {f['nome']} ({f['bytes']} bytes). Use --saida PASTA para o extrair.")
        return EXIT_OK
    except ZibError as e:
        if a.json:
            print(json.dumps({"ok": False, "code": e.code, "erro": str(e)}, ensure_ascii=False))
        else:
            sys.stderr.write("Erro: " + str(e) + "\n")
        return e.exit_code
    except OSError as e:
        sys.stderr.write(f"Erro: {e}\n")
        return EXIT_FILE


if __name__ == "__main__":
    sys.exit(main())
