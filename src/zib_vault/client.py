"""Minimal HTTP client for the Zib Worker (standard library only)."""
from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.request

from . import __version__, pow as _pow

DEFAULT_BASE_URL = "https://zib-vault.hmv-pt.workers.dev"
_ID = re.compile(r"^[0-9a-f]{40}$")
MAX_POW_BITS = 28  # refuse absurd difficulty from a misbehaving server


class ZibApiError(RuntimeError):
    def __init__(self, status: int, code: str | None, message: str):
        super().__init__(f"{status} {code or ''} {message}".strip())
        self.status, self.code = status, code


def base_url() -> str:
    url = os.environ.get("ZIB_BASE_URL", DEFAULT_BASE_URL).rstrip("/")
    if not (url.startswith("https://") or url.startswith("http://127.0.0.1") or url.startswith("http://localhost")):
        raise ValueError("ZIB_BASE_URL must be https (or a localhost URL for development).")
    return url


def _request(method: str, path: str, body: bytes | None = None, headers: dict | None = None, timeout: float = 60) -> dict:
    req = urllib.request.Request(base_url() + path, data=body, method=method, headers={
        "user-agent": f"zib-vault/{__version__}", "accept": "application/json", **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        try:
            j = json.loads(e.read().decode("utf-8"))
        except Exception:  # noqa: BLE001
            j = {}
        raise ZibApiError(e.code, j.get("code"), j.get("error") or e.reason) from None


def get_challenge() -> dict:
    return _request("GET", "/api/v1/challenge")


def store(ids: list[str], record: dict) -> dict:
    """Solve the proof of work and store an encrypted record. Returns the server reply ({"ok": true})."""
    if not ids or not all(_ID.match(i) for i in ids):
        raise ValueError("Invalid vault ids.")
    body = json.dumps({"ids": ids, "record": record}, separators=(",", ":")).encode("utf-8")
    ch = get_challenge()
    if len(body) > int(ch.get("maxBytes", 5 * 1024 * 1024)):
        raise ValueError("The vault is too large for the API (limit %d bytes)." % ch.get("maxBytes"))
    bits = int(ch["bits"])
    if bits > MAX_POW_BITS:
        raise ZibApiError(0, "pow_too_hard", "Server asked for an unreasonable proof of work.")
    nonce = _pow.solve(ch["challenge"], body, bits)
    return _request("POST", "/api/v1/vault", body, {
        "content-type": "application/json", "x-zib-pow-challenge": ch["challenge"], "x-zib-pow-nonce": nonce})


def fetch(vault_id: str) -> dict:
    """Return the stored record, or raise ZibApiError(404) when no vault exists for this id."""
    if not _ID.match(vault_id):
        raise ValueError("Invalid vault id.")
    return _request("GET", "/api/v1/vault/" + vault_id)["record"]
