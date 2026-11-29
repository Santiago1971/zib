"""Small file helpers: private files (0600), private folders (0700), safe attachment names."""
from __future__ import annotations

import os
import re
import unicodedata

from .crypto import write_private

__all__ = ["write_private", "read_text", "private_dir", "safe_name", "resolve"]


def resolve(path: str) -> str:
    if not isinstance(path, str) or not path.strip() or "\x00" in path:
        raise ValueError("A file path is required.")
    return os.path.abspath(os.path.expanduser(path))


def read_text(path: str, limit: int = 1 << 20) -> str:
    with open(resolve(path), "rb") as f:
        data = f.read(limit + 1)
    if len(data) > limit:
        raise ValueError("File too large.")
    return data.decode("utf-8")


def private_dir(path: str) -> str:
    p = resolve(path)
    os.makedirs(p, mode=0o700, exist_ok=True)
    return p


def safe_name(name: str, taken: set[str]) -> str:
    """Turn a name stored in a vault into a harmless file name (no folders, no dot files, no control chars)."""
    n = unicodedata.normalize("NFC", str(name or ""))
    n = n.replace("\\", "/").split("/")[-1]
    n = re.sub(r"[\x00-\x1f\x7f<>:\"|?*]", "_", n).strip(" .")
    if not n or n in (".", ".."):
        n = "file"
    n = n[:120]
    base, ext = os.path.splitext(n)
    out, i = n, 1
    while out.lower() in taken or out.lower() in ("letter.txt",):
        i += 1
        out = f"{base}-{i}{ext}"
    taken.add(out.lower())
    return out
