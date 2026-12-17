"""Keystore bridge: the operations behind the zib_ks_* MCP tools and the `zib-vault keystore` commands.

Phrases and parts live in the system keystore under a key_name and only exist in memory during an operation.
Results never contain a phrase, a part, a key or decrypted content. Sensitive operations need an out-of-band human
confirmation; when none is available they are refused. Paths are limited to folders the human allowed (MCP mode).
Format 2 and the API v1 are used unchanged (crypto.py, client.py).
"""
from __future__ import annotations

import base64
import json
import logging
import mimetypes
import os

from . import client, crypto
from .confirm import Confirmer, ConfirmRequest, NoConfirmer
from .files import private_dir, read_text, resolve, safe_name, write_private
from .keystore import KeyEntry, Keystore, available_backends, check_key_name
from .snapshot import MANIFEST_NAME, build_snapshot, collect_files
from .vault import MAX_ATTACHMENTS_BYTES

log = logging.getLogger("zib_vault.keystore")

CONFIG_PATH = "~/.config/zib-vault/keystore.json"
_DENY_PARTS = [("Library", "Keychains"), (".config", "op"), (".op",), (".ssh",), (".gnupg",), (".aws",),
               ("Library", "Group Containers")]


class Refused(Exception):
    """An operation was refused (no confirmation, declined, or not allowed). Safe to show to the assistant."""


def _cli_hint(cmd: str) -> str:
    return ("No out-of-band confirmation is available to this MCP server, so this keystore operation is refused. "
            "The human can do it in a terminal with: zib-vault keystore " + cmd)


class Allowlist:
    """Folders the human allowed for the keystore tools (ZIB_KS_ALLOWED_DIRS, or allowed_dirs in
    ~/.config/zib-vault/keystore.json). Symbolic links are refused below an allowed folder."""

    def __init__(self, dirs: list[str]) -> None:
        self.dirs = []
        for d in dirs or []:
            if isinstance(d, str) and d.strip():
                a = resolve(d)
                self.dirs.append((a, os.path.realpath(a)))

    @classmethod
    def from_config(cls) -> "Allowlist":
        env = os.environ.get("ZIB_KS_ALLOWED_DIRS")
        if env:
            return cls(env.split(os.pathsep))
        try:
            with open(os.path.expanduser(CONFIG_PATH), encoding="utf-8") as f:
                cfg = json.load(f)
            return cls(list(cfg.get("allowed_dirs") or []))
        except (OSError, ValueError, AttributeError):
            return cls([])

    def describe(self) -> list[str]:
        return [a for a, _ in self.dirs]

    def check(self, path: str, *, exists: bool | None = None) -> str:
        if not self.dirs:
            raise Refused("No allowed folders are configured. The human must set ZIB_KS_ALLOWED_DIRS or "
                          "allowed_dirs in " + CONFIG_PATH + ".")
        p = resolve(path)
        for raw, real in self.dirs:
            for base in {raw, real}:
                if os.path.commonpath([p, base]) == base:
                    return self._below(p, base, real, exists)
        raise Refused("Path is outside the folders the human allowed: " + p)

    @staticmethod
    def _below(p: str, base: str, real: str, exists: bool | None) -> str:
        rel = os.path.relpath(p, base)
        cur = base
        for part in rel.split(os.sep):
            cur = os.path.join(cur, part)
            if os.path.islink(cur):
                raise Refused("Symbolic links are not allowed: " + cur)
            if not os.path.lexists(cur):
                break
        rp = os.path.realpath(p)
        if rp != real and os.path.commonpath([rp, real]) != real:
            raise Refused("Path is outside the folders the human allowed: " + p)
        parts = rp.split(os.sep)
        for deny in _DENY_PARTS:
            n = len(deny)
            if any(tuple(parts[i:i + n]) == deny for i in range(len(parts) - n + 1)):
                raise Refused("This location is never used by the keystore tools: " + p)
        if exists is True and not os.path.isfile(rp):
            raise Refused("Not a regular file: " + p)
        if exists is False and os.path.lexists(rp):
            raise Refused("Refusing to overwrite an existing file: " + p)
        return rp


class KeystoreBridge:
    def __init__(self, keystore: Keystore, confirmer: Confirmer | None = None, allowlist: Allowlist | None = None,
                 *, iterations: int = crypto.KDF_ITER, mode: str = "mcp") -> None:
        self.ks = keystore
        self.confirmer = confirmer or NoConfirmer()
        self.allowlist = allowlist
        self.iterations = iterations
        self.mode = mode
        if mode == "mcp" and allowlist is None:
            raise ValueError("MCP mode needs an allowlist.")

    # ---- helpers ---------------------------------------------------------------------------------
    def _path(self, path: str, *, exists: bool | None = None) -> str:
        if self.allowlist is None:
            p = resolve(path)
            if exists is True and not os.path.isfile(p):
                raise Refused("Not a regular file: " + p)
            return p
        return self.allowlist.check(path, exists=exists)

    def _need_oob(self, action: str, key_name: str, cli_cmd: str) -> None:
        """Refuse early (before touching the keystore or files) when no out-of-band confirmation exists."""
        if not self.confirmer.available():
            log.info("refused %s for %s: no out-of-band confirmation", action, key_name)
            raise Refused(_cli_hint(cli_cmd) if self.mode == "mcp" else
                          "No terminal is available to confirm; run this command in an interactive terminal.")

    def _confirm(self, req: ConfirmRequest, cli_cmd: str) -> None:
        if not self.confirmer.available():
            log.info("refused %s for %s: no out-of-band confirmation", req.action, req.key_name)
            raise Refused(_cli_hint(cli_cmd) if self.mode == "mcp" else
                          "No terminal is available to confirm; run this command in an interactive terminal.")
        if not self.confirmer.confirm(req):
            log.info("declined %s for %s", req.action, req.key_name)
            raise Refused("The human did not confirm.")
        log.info("confirmed %s for %s", req.action, req.key_name)

    def _entry(self, key_name: str) -> KeyEntry:
        e = self.ks.get(check_key_name(key_name))
        if e is None:
            raise Refused("No key with this key_name in the system keystore: " + key_name)
        return e

    def _key(self, entry: KeyEntry, use_parts: bool) -> crypto.Key:
        if use_parts:
            if not entry.parts or len(entry.parts) < 2:
                raise Refused("This key_name has no parts saved in the system keystore.")
            return crypto.lookup_from_shares(entry.parts[:2], self.iterations)
        if not entry.phrase:
            raise Refused("This key_name has no phrase saved (only parts); use use_parts.")
        return crypto.lookup_from_phrase(entry.phrase, self.iterations)

    def _load_content(self, letter_file, letter_text, attachments) -> tuple[dict, list[str], int]:
        if (letter_file is None) == (letter_text is None):
            raise ValueError("Give either letter_file or letter_text.")
        shown, total = [], 0
        if letter_file is not None:
            lp = self._path(letter_file, exists=True)
            letter = read_text(lp)
            shown.append(lp)
            total += len(letter.encode("utf-8"))
        else:
            letter = str(letter_text)
            total += len(letter.encode("utf-8"))
        files, att_total = [], 0
        for a in attachments or []:
            rp = self._path(a, exists=True)
            with open(rp, "rb") as f:
                data = f.read(MAX_ATTACHMENTS_BYTES + 1)
            att_total += len(data)
            if att_total > MAX_ATTACHMENTS_BYTES:
                raise ValueError(f"Attachments are limited to {MAX_ATTACHMENTS_BYTES} bytes in total.")
            files.append({"nome": os.path.basename(rp), "tipo": mimetypes.guess_type(rp)[0] or "application/octet-stream",
                          "dados": base64.b64encode(data).decode()})
            shown.append(rp)
        return {"carta": letter, "ficheiros": files}, shown, total + att_total

    # ---- read-only -------------------------------------------------------------------------------
    def status(self) -> dict:
        return {"keystore": self.ks.name, "keystores_on_this_computer": available_backends(),
                "out_of_band_confirmation": self.confirmer.available(), "confirmation": self.confirmer.name,
                "allowed_dirs": self.allowlist.describe() if self.allowlist else None,
                "zib_allow_open_applies": False}

    def list_names(self) -> dict:
        out = []
        for n in self.ks.names():
            e = self.ks.get(n)
            if e is not None:
                out.append(e.summary(n))
        return {"keys": out}

    def vault_info(self, key_name: str, use_parts: bool = False) -> dict:
        key = self._key(self._entry(key_name), use_parts)
        try:
            rec = client.fetch(key.id)
        except client.ZibApiError as e:
            if e.status == 404:
                return {"key_name": key_name, "exists": False, "vault_id": key.id, "format": key.format}
            raise
        return {"key_name": key_name, "exists": True, "vault_id": key.id, "format": 2 if rec.get("fmt") == 2 else 1,
                "expires_at": rec.get("expiresAt"), "accesses": sorted((rec.get("wraps") or {}).keys())}

    # ---- sensitive -------------------------------------------------------------------------------
    def new_phrase(self, key_name: str, show_to_human: bool = True) -> dict:
        check_key_name(key_name)
        self._need_oob("new_phrase", key_name, f"new-phrase {key_name}")
        if self.ks.get(key_name) is not None:
            raise Refused("This key_name already exists. Use another key_name (a stored vault cannot change).")
        self._confirm(ConfirmRequest("new_phrase", key_name), f"new-phrase {key_name}")
        phrase = crypto.new_phrase()
        self.ks.put(key_name, KeyEntry(phrase=phrase))
        shown = False
        if show_to_human:
            shown = self.confirmer.show_secret(f"Zib recovery phrase for {key_name}: copy it onto the paper card", phrase)
        del phrase
        log.info("new phrase saved for %s", key_name)
        return {"key_name": key_name, "saved": True, "words": crypto.PHRASE_WORDS_V2, "keystore": self.ks.name,
                "shown_to_human": shown}

    def show_phrase(self, key_name: str, parts: bool = False) -> dict:
        """CLI only: show the phrase (or the 4 parts) to the human on the terminal, for the paper card."""
        self._need_oob("show_phrase", check_key_name(key_name), f"show {key_name}")
        e = self._entry(key_name)
        self._confirm(ConfirmRequest("show_phrase", key_name), f"show {key_name}")
        if parts:
            if not e.parts:
                raise Refused("This key_name has no parts saved.")
            shown = all(self.confirmer.show_secret(f"Zib part {i} of 4 for {key_name}", p)
                        for i, p in enumerate(e.parts, 1))
        else:
            if not e.phrase:
                raise Refused("This key_name has no phrase saved.")
            shown = self.confirmer.show_secret(f"Zib recovery phrase for {key_name}", e.phrase)
        return {"key_name": key_name, "shown_to_human": shown}

    def create_vault(self, key_name: str, out_file: str, letter_file: str | None = None,
                     letter_text: str | None = None, attachments: list[str] | None = None,
                     split: bool = False) -> dict:
        e = self._entry(key_name)
        if not e.phrase:
            raise Refused("This key_name has no phrase saved.")
        if e.stored:
            raise Refused("A vault with this key_name is already on the server and cannot change. Use a new key_name.")
        content, _, _ = self._load_content(letter_file, letter_text, attachments)
        out = self._path(out_file, exists=False)
        sealed = crypto.seal_vault(e.phrase, content, split=split, iterations=self.iterations)
        write_private(out, json.dumps({"ids": sealed.ids, "record": sealed.record}, separators=(",", ":")))
        e.vault_ids = list(sealed.ids)
        e.parts = list(sealed.shares) if split else None
        self.ks.put(key_name, e)
        log.info("sealed vault for %s (%d attachments, split=%s)", key_name, len(content["ficheiros"]), bool(split))
        return {"key_name": key_name, "vault_file": out, "expires_at": sealed.record["expiresAt"],
                "attachments": len(content["ficheiros"]), "split": bool(split),
                "parts_in_keystore": 4 if split else 0, "stored": False}

    def store_vault(self, key_name: str, vault_file: str) -> dict:
        self._need_oob("store_vault", check_key_name(key_name), f"store {key_name} <vault_file>")
        e = self._entry(key_name)
        vp = self._path(vault_file, exists=True)
        data = json.loads(read_text(vp, 6 * 1024 * 1024))
        ids, record = data["ids"], data["record"]
        if not e.vault_ids or list(ids) != list(e.vault_ids):
            raise Refused("This vault file was not sealed with this key_name.")
        size = os.path.getsize(vp)
        self._confirm(ConfirmRequest("store_vault", key_name, files=(vp,), total_bytes=size,
                                     destination="zib-server", expires_at=record.get("expiresAt")),
                      f"store {key_name} {vp}")
        client.store(ids, record)
        e.stored = True
        self.ks.put(key_name, e)
        log.info("stored vault for %s", key_name)
        return {"key_name": key_name, "stored": True, "vault_id": ids[0], "expires_at": record["expiresAt"],
                "accesses": sorted(record["wraps"].keys())}

    def open_vault(self, key_name: str, out_dir: str, use_parts: bool = False, vault_file: str | None = None) -> dict:
        self._need_oob("open_vault", check_key_name(key_name), f"open {key_name} <out_dir>")
        e = self._entry(key_name)
        key = self._key(e, use_parts)
        d_path = self._path(out_dir)
        src = self._path(vault_file, exists=True) if vault_file else None
        self._confirm(ConfirmRequest("open_vault", key_name, files=(src,) if src else (), out_path=d_path,
                                     notes=("Source: local file" if src else "Source: the Zib server",
                                            "The content is written to files; it is not shown to the assistant.")),
                      f"open {key_name} {d_path}")
        if src:
            record = json.loads(read_text(src, 6 * 1024 * 1024))["record"]
        else:
            record = client.fetch(key.id)
        content = crypto.open_record(record, key)
        d = private_dir(d_path)
        letter_path = os.path.join(d, "letter.txt")
        write_private(letter_path, str(content.get("carta", "")))
        taken, paths = set(), []
        for f in content.get("ficheiros") or []:
            p = os.path.join(d, safe_name(f.get("nome"), taken))
            write_private(p, base64.b64decode(f.get("dados", ""), validate=True))
            paths.append(p)
        log.info("opened vault for %s (%d files)", key_name, len(paths))
        return {"key_name": key_name, "opened": True, "out_dir": d, "letter_file": letter_path,
                "attachment_files": paths, "format": key.format}

    def forget(self, key_name: str, what: str = "all") -> dict:
        if what not in ("all", "phrase", "parts"):
            raise ValueError("what must be all, phrase or parts.")
        self._need_oob("forget", check_key_name(key_name), f"forget {key_name}")
        e = self._entry(key_name)
        self._confirm(ConfirmRequest("forget", key_name, notes=(
            f"Removes: {what}.", "Without the paper card (or 2 parts) the vault can no longer be opened.")),
            f"forget {key_name}")
        if what == "all" or (what == "phrase" and not e.parts) or (what == "parts" and not e.phrase):
            self.ks.forget(key_name)
        else:
            if what == "phrase":
                e.phrase = None
            else:
                e.parts = None
            self.ks.put(key_name, e)
        log.info("forgot %s of %s", what, key_name)
        return {"key_name": key_name, "forgotten": what}

    def snapshot_bot(self, key_name: str, files: list[str], out_file: str, bot_name: str | None = None,
                     previous_key_name: str | None = None, store: bool = False, show_to_human: bool = True) -> dict:
        check_key_name(key_name)
        if previous_key_name is not None:
            check_key_name(previous_key_name)
        self._need_oob("snapshot_bot", key_name, f"snapshot {key_name} <out_file> <files...>")
        if self.ks.get(key_name) is not None:
            raise Refused("This key_name already exists. Each snapshot is a new vault: use a new key_name "
                          "(for example bot-x/2026-12-17).")
        if not isinstance(files, list) or not files:
            raise ValueError("files must be a non-empty list of paths.")
        if bot_name is not None and (not isinstance(bot_name, str) or len(bot_name) > 80):
            raise ValueError("bot_name must be a short text.")
        roots = [self._path(f) for f in files]
        paths, skipped = collect_files(roots, check=lambda p: self._path(p, exists=True))
        out = self._path(out_file, exists=False)
        snap = build_snapshot(paths, key_name=key_name, bot_name=bot_name, previous_key_name=previous_key_name,
                              max_total=MAX_ATTACHMENTS_BYTES, pre_skipped=skipped)
        self._confirm(ConfirmRequest(
            "snapshot_bot", key_name, files=tuple(snap.included), total_bytes=snap.total_bytes,
            destination="zib-server" if store else "local", out_path=out,
            notes=(f"Secrets masked: {snap.masked} (their values are not stored).",
                   f"Files left out: {len(snap.excluded)}.")),
            f"snapshot {key_name} {out} <files...>")
        phrase = crypto.new_phrase()
        sealed = crypto.seal_vault(phrase, snap.content, iterations=self.iterations)
        write_private(out, json.dumps({"ids": sealed.ids, "record": sealed.record}, separators=(",", ":")))
        entry = KeyEntry(phrase=phrase, kind="bot-snapshot", vault_ids=list(sealed.ids))
        self.ks.put(key_name, entry)
        result = {"key_name": key_name, "vault_file": out, "expires_at": sealed.record["expiresAt"],
                  "files_included": snap.included, "files_left_out": snap.excluded,
                  "secrets_masked": snap.masked, "manifest_in_vault": MANIFEST_NAME, "stored": False}
        if store:
            client.store(sealed.ids, sealed.record)
            entry.stored = True
            self.ks.put(key_name, entry)
            result.update(stored=True, vault_id=sealed.ids[0])
        result["shown_to_human"] = (self.confirmer.show_secret(
            f"Zib recovery phrase for the bot snapshot {key_name}: copy it if you want a paper copy", phrase)
            if show_to_human else False)
        del phrase
        log.info("bot snapshot %s: %d files, %d masked, stored=%s", key_name, len(snap.included), snap.masked, store)
        return result
