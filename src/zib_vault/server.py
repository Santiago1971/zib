"""Zib MCP server (stdio). The recovery phrase and parts never pass through the chat: tools take file paths."""
from __future__ import annotations

import asyncio
import os
from typing import Annotated

from pydantic import BaseModel, Field

from cryptography.exceptions import InvalidTag
from mcp.server.mcpserver import Context, MCPServer
from mcp.server.mcpserver.exceptions import ToolError
from mcp.types import ToolAnnotations

from . import __version__, vault
from .client import ZibApiError
from .crypto import ZibInputError

INSTRUCTIONS = """Zib (beta) keeps an encrypted letter and a few files for the people you choose, for 5 years.
Everything is encrypted on this computer; the server only sees ids and ciphertext.
Rules for agents: never ask the human to paste the recovery phrase or parts into the chat. Tools take file paths
(files are created with mode 0600). Zib is not a will and must not be used to store passwords.
Opening a vault requires the human's explicit confirmation."""

PathArg = Annotated[str, Field(description="Path to a local file (created with mode 0600 when written).")]
server = MCPServer("zib", title="Zib", version=__version__, instructions=INSTRUCTIONS,
                   website_url="https://zib.botvow.org")


class OpenConfirmation(BaseModel):
    confirm: bool = Field(description="Yes, decrypt this vault on this computer.")


def _err(e: Exception) -> Exception:
    """Known failures become clear tool errors (never echoing file contents); anything else stays generic."""
    if isinstance(e, ZibInputError):
        return ToolError(f"[{e.code}] {e}")
    if isinstance(e, ZibApiError):
        return ToolError(f"Zib server: {e}")
    if isinstance(e, InvalidTag):
        return ToolError("Could not decrypt: wrong phrase or parts, or a damaged vault.")
    if isinstance(e, FileExistsError):
        return ToolError(f"Refusing to overwrite an existing file: {e.filename}")
    if isinstance(e, (FileNotFoundError, PermissionError, IsADirectoryError, NotADirectoryError)):
        return ToolError(f"Cannot use file: {e.filename} ({e.strerror})")
    if isinstance(e, UnicodeDecodeError):
        return ToolError("A file is not valid UTF-8 text.")
    if isinstance(e, (ValueError, KeyError, TypeError)):
        return ToolError(f"Invalid input: {e}" if isinstance(e, ValueError) else "Invalid input file.")
    return e


async def _run(fn, *a, **kw):
    try:
        return await asyncio.to_thread(fn, *a, **kw)
    except Exception as e:  # noqa: BLE001
        raise _err(e) from None


@server.tool(name="zib_new_phrase", title="New recovery phrase",
             description="Generate a new 9-word recovery phrase and write it to a NEW file (mode 0600). "
                         "The phrase is never returned. The human should copy it onto the paper card and keep the file safe or delete it.",
             annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=False))
async def zib_new_phrase(phrase_file: PathArg) -> dict:
    return await _run(vault.new_phrase, phrase_file)


@server.tool(name="zib_create_vault", title="Create (encrypt) a vault locally",
             description="Encrypt a letter (from letter_file or letter_text) and optional attachments with the phrase in phrase_file. "
                         "Writes the encrypted vault to out_file (0600); nothing is uploaded yet. With split=true also writes "
                         "4 part files (any 2 open the vault) into parts_dir. Returns only paths and the expiry date.",
             annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=False))
async def zib_create_vault(phrase_file: PathArg, out_file: PathArg, letter_file: str | None = None,
                           letter_text: str | None = None, attachments: list[str] | None = None,
                           split: bool = False, parts_dir: str | None = None) -> dict:
    return await _run(vault.create_vault, phrase_file, out_file, letter_file, letter_text, attachments, split, parts_dir)


@server.tool(name="zib_store_vault", title="Store an encrypted vault on Zib",
             description="Upload a vault file made by zib_create_vault. Solves the server's proof of work (a few seconds). "
                         "Only ids and ciphertext leave this computer. A vault cannot be changed after it is stored.",
             annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=True, openWorldHint=True))
async def zib_store_vault(vault_file: PathArg) -> dict:
    return await _run(vault.store_vault, vault_file)


@server.tool(name="zib_vault_info", title="Check whether a vault exists",
             description="Using phrase_file (or two part_files), check whether a vault exists and when it expires. Does not decrypt.",
             annotations=ToolAnnotations(readOnlyHint=True, openWorldHint=True))
async def zib_vault_info(phrase_file: str | None = None, part_files: list[str] | None = None) -> dict:
    return await _run(vault.vault_info, phrase_file, part_files)


def _open_allowed_by_config() -> bool:
    return os.environ.get("ZIB_ALLOW_OPEN") == "1"


@server.tool(name="zib_open_vault", title="Open (decrypt) a vault",
             description="Decrypt a vault into out_dir (folder 0700, files 0600) with phrase_file or two part_files. "
                         "Asks the human to confirm (MCP elicitation). Returns file paths only; set include_letter=true "
                         "only if the human asked to read the letter in the chat.",
             annotations=ToolAnnotations(readOnlyHint=False, destructiveHint=False, idempotentHint=False, openWorldHint=True))
async def zib_open_vault(out_dir: PathArg, ctx: Context, phrase_file: str | None = None,
                         part_files: list[str] | None = None, include_letter: bool = False) -> dict:
    caps = ctx.client_capabilities
    if caps is not None and caps.elicitation is not None:
        res = await ctx.elicit(
            "Zib: decrypt this vault on this computer into " + out_dir +
            (" and show the letter in the chat" if include_letter else "") + "? Only confirm if you asked for this.",
            OpenConfirmation)
        if res.action != "accept" or not getattr(res.data, "confirm", False):
            return {"opened": False, "reason": "The human did not confirm."}
    elif not _open_allowed_by_config():
        return {"opened": False, "reason": "This MCP client cannot ask the human for confirmation. "
                "The human can enable opening by starting the server with ZIB_ALLOW_OPEN=1, or use the CLI: zib-vault open."}
    summary, letter = await _run(vault.open_vault, out_dir, phrase_file, part_files)
    if include_letter:
        summary["letter"] = letter
    return summary


def keystore_enabled() -> bool:
    """The optional keystore mode (zib_ks_* tools) is off unless the human turns it on."""
    return os.environ.get("ZIB_KEYSTORE") == "1"


if keystore_enabled():
    from . import ks_tools
    ks_tools.register(server)


def main() -> None:
    server.run("stdio")


if __name__ == "__main__":
    main()
