"""High-level operations shared by the MCP tools and the CLI. Outputs never contain secrets or decrypted content."""
from __future__ import annotations

import base64
import json
import mimetypes
import os

from . import client, crypto
from .files import private_dir, read_text, resolve, safe_name, write_private

MAX_ATTACHMENTS_BYTES = 3 * 1024 * 1024  # leaves room for base64 + JSON under the API's 5 MiB


def new_phrase(phrase_file: str) -> dict:
    path = resolve(phrase_file)
    write_private(path, crypto.new_phrase() + "\n")
    return {"phrase_file": path, "words": crypto.PHRASE_WORDS_V2, "mode": "0600"}


def _read_phrase(phrase_file: str) -> str:
    return read_text(phrase_file, 4096)


def _read_parts(part_files: list[str]) -> list[str]:
    if not isinstance(part_files, list) or len(part_files) != 2:
        raise ValueError("Exactly two part files are needed.")
    return [read_text(p, 4096) for p in part_files]


def create_vault(phrase_file: str, out_file: str, letter_file: str | None = None, letter_text: str | None = None,
                 attachments: list[str] | None = None, split: bool = False, parts_dir: str | None = None,
                 *, iterations: int = crypto.KDF_ITER) -> dict:
    if (letter_file is None) == (letter_text is None):
        raise ValueError("Give either letter_file or letter_text.")
    letter = read_text(letter_file) if letter_file is not None else letter_text
    files, total = [], 0
    for p in attachments or []:
        rp = resolve(p)
        with open(rp, "rb") as f:
            data = f.read(MAX_ATTACHMENTS_BYTES + 1)
        total += len(data)
        if total > MAX_ATTACHMENTS_BYTES:
            raise ValueError(f"Attachments are limited to {MAX_ATTACHMENTS_BYTES} bytes in total.")
        files.append({"nome": os.path.basename(rp), "tipo": mimetypes.guess_type(rp)[0] or "application/octet-stream",
                      "dados": base64.b64encode(data).decode()})
    if split and not parts_dir:
        raise ValueError("parts_dir is required when split is true.")
    sealed = crypto.seal_vault(_read_phrase(phrase_file), {"carta": letter, "ficheiros": files},
                               split=split, iterations=iterations)
    out = resolve(out_file)
    write_private(out, json.dumps({"ids": sealed.ids, "record": sealed.record}, separators=(",", ":")))
    result = {"vault_file": out, "expires_at": sealed.record["expiresAt"], "attachments": len(files),
              "split": bool(split), "stored": False}
    if split:
        d = private_dir(parts_dir)
        paths = []
        for i, words in enumerate(sealed.shares, 1):
            p = os.path.join(d, f"zib-part-{i}-of-4.txt")
            write_private(p, words + "\n")
            paths.append(p)
        result["part_files"] = paths
    return result


def store_vault(vault_file: str) -> dict:
    data = json.loads(read_text(vault_file, 6 * 1024 * 1024))
    client.store(data["ids"], data["record"])
    return {"stored": True, "vault_id": data["ids"][0], "expires_at": data["record"]["expiresAt"],
            "accesses": sorted(data["record"]["wraps"].keys())}


def _key(phrase_file: str | None, part_files: list[str] | None, iterations: int) -> crypto.Key:
    if (phrase_file is None) == (part_files is None):
        raise ValueError("Give either phrase_file or part_files (two files).")
    if phrase_file is not None:
        return crypto.lookup_from_phrase(_read_phrase(phrase_file), iterations)
    return crypto.lookup_from_shares(_read_parts(part_files), iterations)


def vault_info(phrase_file: str | None = None, part_files: list[str] | None = None,
               *, iterations: int = crypto.KDF_ITER) -> dict:
    key = _key(phrase_file, part_files, iterations)
    try:
        rec = client.fetch(key.id)
    except client.ZibApiError as e:
        if e.status == 404:
            return {"exists": False, "vault_id": key.id, "format": key.format}
        raise
    return {"exists": True, "vault_id": key.id, "format": 2 if rec.get("fmt") == 2 else 1,
            "expires_at": rec.get("expiresAt"), "accesses": sorted((rec.get("wraps") or {}).keys()),
            "ciphertext_bytes": len(rec.get("body", {}).get("ct", "")) * 3 // 4}


def open_vault(out_dir: str, phrase_file: str | None = None, part_files: list[str] | None = None,
               *, iterations: int = crypto.KDF_ITER) -> tuple[dict, str]:
    """Decrypt into out_dir (0700; files 0600). Returns (summary, letter) — callers decide whether to show the letter."""
    key = _key(phrase_file, part_files, iterations)
    content = crypto.open_record(client.fetch(key.id), key)
    d = private_dir(out_dir)
    letter_path = os.path.join(d, "letter.txt")
    write_private(letter_path, str(content.get("carta", "")))
    taken, paths = set(), []
    for f in content.get("ficheiros") or []:
        p = os.path.join(d, safe_name(f.get("nome"), taken))
        write_private(p, base64.b64decode(f.get("dados", ""), validate=True))
        paths.append(p)
    return {"opened": True, "out_dir": d, "letter_file": letter_path, "attachment_files": paths,
            "format": key.format}, str(content.get("carta", ""))
