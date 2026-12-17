"""`zib-vault keystore ...`: the keystore mode by hand, in a terminal. Confirmations and phrases use the
terminal (/dev/tty), never stdout, so a program reading the output does not see them. Output is JSON without secrets."""
from __future__ import annotations

import argparse
import json
import sys

from . import crypto
from .bridge import KeystoreBridge, Refused
from .confirm import TtyConfirmer
from .keystore import Keystore, KeystoreError, select_backend

ITERATIONS = crypto.KDF_ITER


def make_bridge(backend: str | None) -> KeystoreBridge:
    """Replaced in tests."""
    return KeystoreBridge(Keystore(select_backend(backend)), TtyConfirmer(), None, iterations=ITERATIONS, mode="cli")


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(prog="zib-vault keystore",
                                description="Zib with the system keystore (macOS Keychain or 1Password). "
                                            "Not a will; do not store passwords.")
    p.add_argument("--backend", choices=["macos", "1password"], help="Force a keystore (default: the first available).")
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    sub.add_parser("list")
    s = sub.add_parser("new-phrase"); s.add_argument("key_name"); s.add_argument("--no-show", action="store_true")
    s = sub.add_parser("show"); s.add_argument("key_name"); s.add_argument("--parts", action="store_true")
    s = sub.add_parser("create"); s.add_argument("key_name"); s.add_argument("out_file")
    g = s.add_mutually_exclusive_group(required=True)
    g.add_argument("--letter-file"); g.add_argument("--letter-text")
    s.add_argument("--attach", action="append", default=[]); s.add_argument("--split", action="store_true")
    s = sub.add_parser("store"); s.add_argument("key_name"); s.add_argument("vault_file")
    s = sub.add_parser("info"); s.add_argument("key_name"); s.add_argument("--parts", action="store_true")
    s = sub.add_parser("open"); s.add_argument("key_name"); s.add_argument("out_dir")
    s.add_argument("--parts", action="store_true"); s.add_argument("--vault-file")
    s = sub.add_parser("forget"); s.add_argument("key_name"); s.add_argument("--what", choices=["all", "phrase", "parts"], default="all")
    s = sub.add_parser("snapshot"); s.add_argument("key_name"); s.add_argument("out_file"); s.add_argument("files", nargs="+")
    s.add_argument("--bot-name"); s.add_argument("--previous"); s.add_argument("--store", action="store_true")
    s.add_argument("--no-show", action="store_true")
    return p


def main(argv: list[str]) -> int:
    a = build_parser().parse_args(argv)
    b = make_bridge(a.backend)
    try:
        if a.cmd == "status":
            r = b.status()
        elif a.cmd == "list":
            r = b.list_names()
        elif a.cmd == "new-phrase":
            r = b.new_phrase(a.key_name, show_to_human=not a.no_show)
        elif a.cmd == "show":
            r = b.show_phrase(a.key_name, parts=a.parts)
        elif a.cmd == "create":
            r = b.create_vault(a.key_name, a.out_file, a.letter_file, a.letter_text, a.attach, a.split)
        elif a.cmd == "store":
            r = b.store_vault(a.key_name, a.vault_file)
        elif a.cmd == "info":
            r = b.vault_info(a.key_name, a.parts)
        elif a.cmd == "open":
            r = b.open_vault(a.key_name, a.out_dir, a.parts, a.vault_file)
        elif a.cmd == "forget":
            r = b.forget(a.key_name, a.what)
        else:
            r = b.snapshot_bot(a.key_name, a.files, a.out_file, a.bot_name, a.previous, a.store, show_to_human=not a.no_show)
    except Refused as e:
        print(json.dumps({"done": False, "refused": True, "reason": str(e)}, indent=2))
        return 2
    except (KeystoreError, ValueError, OSError) as e:
        msg = str(e) if isinstance(e, (KeystoreError, ValueError)) else f"{type(e).__name__}: {getattr(e, 'filename', '')}"
        print(json.dumps({"done": False, "error": msg}, indent=2), file=sys.stderr)
        return 1
    print(json.dumps(r, indent=2, ensure_ascii=False))
    return 0
