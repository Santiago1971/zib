"""System keystore ("cofre do sistema") for the optional keystore mode of zib-vault.

Backends: macOS Keychain (the `security` tool), 1Password (the `op` CLI) and an in-memory backend
for tests. Phrases and parts are kept under a logical name (key_name) and are never written to a file by this
module. Secret values are never passed as command-line arguments (they would show in the process list): they go
through standard input.
"""
from __future__ import annotations

import base64
import json
import os
import re
import shutil
import subprocess
import sys
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Callable, Protocol

SERVICE = "zib-vault"
INDEX_ACCOUNT = "__zib_index__"
_NAME = re.compile(r"^[a-z0-9][a-z0-9._-]*(?:/[a-z0-9][a-z0-9._-]*)*$")
_VALUE_PREFIX = "zib1:"

Runner = Callable[[list, "str | None"], "tuple[int, str, str]"]


class KeystoreError(RuntimeError):
    """A keystore backend failed. Messages never contain secret values."""


def check_key_name(name) -> str:
    """A logical name: lowercase letters, digits, '.', '_', '-' and '/' (e.g. familia, bot-x/2026-12-17)."""
    if not isinstance(name, str) or not 1 <= len(name) <= 80 or not _NAME.match(name) or ".." in name:
        raise ValueError("Invalid key_name: use 1-80 lowercase letters, digits, '.', '_', '-' and '/' "
                         "(for example familia or bot-x/2026-12-17).")
    return name


def run_command(argv: list, stdin: str | None = None) -> tuple[int, str, str]:
    try:
        r = subprocess.run(argv, input=stdin, capture_output=True, text=True, timeout=180)
    except FileNotFoundError:
        return 127, "", "command not found"
    except subprocess.TimeoutExpired:
        return 124, "", "timed out"
    return r.returncode, r.stdout, r.stderr


def _encode(value: str) -> str:
    return _VALUE_PREFIX + base64.b64encode(value.encode("utf-8")).decode("ascii")


def _decode(stored: str) -> str:
    stored = stored.strip()
    if not stored.startswith(_VALUE_PREFIX):
        raise KeystoreError("Unexpected value in the system keystore (not written by zib-vault).")
    return base64.b64decode(stored[len(_VALUE_PREFIX):], validate=True).decode("utf-8")


class Backend(Protocol):
    name: str

    def available(self) -> bool: ...
    def read(self, account: str) -> str | None: ...
    def write(self, account: str, value: str) -> None: ...
    def delete(self, account: str) -> bool: ...
    def accounts(self) -> list[str]: ...


class MemoryBackend:
    """In-memory backend for tests and demos. Not selectable from the environment."""
    name = "memory"

    def __init__(self) -> None:
        self._items: dict[str, str] = {}

    def available(self) -> bool:
        return True

    def read(self, account: str) -> str | None:
        return self._items.get(account)

    def write(self, account: str, value: str) -> None:
        self._items[account] = value

    def delete(self, account: str) -> bool:
        return self._items.pop(account, None) is not None

    def accounts(self) -> list[str]:
        return sorted(self._items)


class MacKeychainBackend:
    """macOS Keychain through /usr/bin/security. Values are written with `security -i` (commands read from stdin)."""
    name = "macos"

    def __init__(self, runner: Runner = run_command) -> None:
        self._run = runner

    def available(self) -> bool:
        return sys.platform == "darwin" and shutil.which("security") is not None

    def _raw_read(self, account: str) -> str | None:
        rc, out, _ = self._run(["security", "find-generic-password", "-s", SERVICE, "-a", account, "-w"], None)
        if rc == 44:  # errSecItemNotFound
            return None
        if rc != 0:
            raise KeystoreError("macOS Keychain: could not read the item (it may be locked or access was denied).")
        return _decode(out)

    def _raw_write(self, account: str, value: str) -> None:
        cmd = (f"add-generic-password -U -s {SERVICE} -a {account} -l zib-vault:{account} "
               f"-w {_encode(value)}\n")
        rc, _, _ = self._run(["security", "-i"], cmd)
        if rc != 0:
            raise KeystoreError("macOS Keychain: could not save the item.")

    def _raw_delete(self, account: str) -> bool:
        rc, _, _ = self._run(["security", "delete-generic-password", "-s", SERVICE, "-a", account], None)
        if rc == 44:
            return False
        if rc != 0:
            raise KeystoreError("macOS Keychain: could not delete the item.")
        return True

    def accounts(self) -> list[str]:
        # No index item (never written, or deleted with the last key) means there are no names.
        raw = self._raw_read(INDEX_ACCOUNT)
        names = json.loads(raw) if raw else []
        return sorted(n for n in names if isinstance(n, str))

    def _set_index(self, names: list[str]) -> None:
        kept = sorted(set(names))
        # Forgetting the last key must not leave an empty index item behind in the keychain.
        if not kept:
            self._raw_delete(INDEX_ACCOUNT)
            return
        self._raw_write(INDEX_ACCOUNT, json.dumps(kept))

    def read(self, account: str) -> str | None:
        return self._raw_read(account)

    def write(self, account: str, value: str) -> None:
        self._raw_write(account, value)
        names = self.accounts()
        if account not in names:
            self._set_index(names + [account])

    def delete(self, account: str) -> bool:
        gone = self._raw_delete(account)
        names = self.accounts()
        if account in names:
            self._set_index([n for n in names if n != account])
        return gone


class OnePasswordBackend:
    """1Password through the `op` CLI (op unlocks with the app: biometrics or the account password)."""
    name = "1password"
    TAG = "zib-vault"

    def __init__(self, vault: str | None = None, runner: Runner = run_command) -> None:
        self.vault = vault if vault is not None else (os.environ.get("ZIB_KS_OP_VAULT") or None)
        self._run = runner

    def available(self) -> bool:
        return shutil.which("op") is not None

    def _v(self) -> list[str]:
        return ["--vault", self.vault] if self.vault else []

    @staticmethod
    def _title(account: str) -> str:
        return "zib-vault:" + account

    def read(self, account: str) -> str | None:
        rc, out, err = self._run(["op", "item", "get", self._title(account), *self._v(),
                                  "--fields", "label=password", "--reveal"], None)
        if rc != 0:
            if "isn't an item" in err or "not found" in err.lower():
                return None
            raise KeystoreError("1Password: could not read the item (is op signed in?).")
        return _decode(out)

    def write(self, account: str, value: str) -> None:
        if self.read(account) is not None:
            self.delete(account)
        template = json.dumps({"title": self._title(account), "category": "PASSWORD", "tags": [self.TAG],
                               "fields": [{"id": "password", "type": "CONCEALED", "purpose": "PASSWORD",
                                           "label": "password", "value": _encode(value)}]})
        rc, _, _ = self._run(["op", "item", "create", *self._v(), "--format", "json", "-"], template)
        if rc != 0:
            raise KeystoreError("1Password: could not save the item.")

    def delete(self, account: str) -> bool:
        rc, _, err = self._run(["op", "item", "delete", self._title(account), *self._v()], None)
        if rc != 0:
            if "isn't an item" in err or "not found" in err.lower():
                return False
            raise KeystoreError("1Password: could not delete the item.")
        return True

    def accounts(self) -> list[str]:
        rc, out, _ = self._run(["op", "item", "list", "--tags", self.TAG, *self._v(), "--format", "json"], None)
        if rc != 0:
            raise KeystoreError("1Password: could not list items (is op signed in?).")
        items = json.loads(out or "[]")
        p = self._title("")
        return sorted(i["title"][len(p):] for i in items
                      if isinstance(i, dict) and str(i.get("title", "")).startswith(p))


BACKENDS = {"macos": MacKeychainBackend, "1password": OnePasswordBackend}


def available_backends() -> list[str]:
    return [n for n, cls in BACKENDS.items() if cls().available()]


def select_backend(name: str | None = None) -> Backend | None:
    """macOS Keychain first, then 1Password. ZIB_KS_BACKEND (macos|1password) forces one. 'memory' is test-only."""
    name = name or os.environ.get("ZIB_KS_BACKEND") or None
    if name:
        if name not in BACKENDS:
            raise ValueError("Unknown keystore backend: use macos or 1password.")
        b = BACKENDS[name]()
        return b if b.available() else None
    for cls in BACKENDS.values():
        b = cls()
        if b.available():
            return b
    return None


@dataclass
class KeyEntry:
    """What zib-vault keeps under one key_name. repr() never shows the phrase or the parts."""
    phrase: str | None = None
    parts: list[str] | None = None
    kind: str = "letter"            # "letter" | "bot-snapshot"
    created_at: str = field(default_factory=lambda: datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"))
    vault_ids: list[str] = field(default_factory=list)
    stored: bool = False

    def __repr__(self) -> str:
        return (f"KeyEntry(kind={self.kind!r}, has_phrase={self.phrase is not None}, "
                f"parts={len(self.parts or [])}, stored={self.stored})")

    def summary(self, key_name: str) -> dict:
        return {"key_name": key_name, "kind": self.kind, "has_phrase": self.phrase is not None,
                "parts": len(self.parts or []), "sealed": bool(self.vault_ids), "stored": self.stored,
                "created_at": self.created_at}

    def to_json(self) -> str:
        return json.dumps({"v": 1, "phrase": self.phrase, "parts": self.parts, "kind": self.kind,
                           "created_at": self.created_at, "vault_ids": self.vault_ids, "stored": self.stored})

    @classmethod
    def from_json(cls, s: str) -> "KeyEntry":
        d = json.loads(s)
        if not isinstance(d, dict) or d.get("v") != 1:
            raise KeystoreError("Unexpected keystore entry.")
        return cls(phrase=d.get("phrase"), parts=d.get("parts"), kind=d.get("kind") or "letter",
                   created_at=d.get("created_at") or "", vault_ids=list(d.get("vault_ids") or []),
                   stored=bool(d.get("stored")))


class Keystore:
    """Logical names over a backend."""

    def __init__(self, backend: Backend | None) -> None:
        self.backend = backend

    @property
    def name(self) -> str | None:
        return self.backend.name if self.backend else None

    def _b(self) -> Backend:
        if self.backend is None:
            raise KeystoreError("No system keystore is available here (macOS Keychain or the 1Password CLI 'op').")
        return self.backend

    def get(self, key_name: str) -> KeyEntry | None:
        raw = self._b().read(check_key_name(key_name))
        return KeyEntry.from_json(raw) if raw is not None else None

    def put(self, key_name: str, entry: KeyEntry) -> None:
        self._b().write(check_key_name(key_name), entry.to_json())

    def forget(self, key_name: str) -> bool:
        return self._b().delete(check_key_name(key_name))

    def names(self) -> list[str]:
        return [n for n in self._b().accounts() if n != INDEX_ACCOUNT and _NAME.match(n)]
