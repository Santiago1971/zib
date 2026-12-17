"""Command line: `zib-vault` with no arguments runs the MCP server (stdio); subcommands do the same jobs by hand."""
from __future__ import annotations

import argparse
import json
import sys

from . import __version__


def main(argv: list[str] | None = None) -> int:
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] == "keystore":
        from .keystore_cli import main as keystore_main
        return keystore_main(argv[1:])
    if not argv or argv[0] in ("mcp", "serve"):
        if "--keystore" in argv[1:]:
            import os
            os.environ["ZIB_KEYSTORE"] = "1"
        from .server import main as serve
        serve()
        return 0
    from . import vault
    p = argparse.ArgumentParser(prog="zib-vault", description="Zib vaults (beta). Not a will; do not store passwords.")
    p.add_argument("--version", action="version", version=__version__)
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("new-phrase"); s.add_argument("phrase_file")
    s = sub.add_parser("create"); s.add_argument("phrase_file"); s.add_argument("out_file")
    s.add_argument("--letter-file", required=True); s.add_argument("--attach", action="append", default=[])
    s.add_argument("--split-into", metavar="PARTS_DIR")
    s = sub.add_parser("store"); s.add_argument("vault_file")
    for name in ("info", "open"):
        s = sub.add_parser(name)
        g = s.add_mutually_exclusive_group(required=True)
        g.add_argument("--phrase-file"); g.add_argument("--part-files", nargs=2)
        if name == "open":
            s.add_argument("out_dir")
    a = p.parse_args(argv)
    if a.cmd == "new-phrase":
        r = vault.new_phrase(a.phrase_file)
    elif a.cmd == "create":
        r = vault.create_vault(a.phrase_file, a.out_file, letter_file=a.letter_file, attachments=a.attach,
                               split=bool(a.split_into), parts_dir=a.split_into)
    elif a.cmd == "store":
        r = vault.store_vault(a.vault_file)
    elif a.cmd == "info":
        r = vault.vault_info(a.phrase_file, a.part_files)
    else:
        r, _ = vault.open_vault(a.out_dir, a.phrase_file, a.part_files)
    print(json.dumps(r, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
