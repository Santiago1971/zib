"""Out-of-band human confirmation for the keystore mode.

The confirmation never goes through the chat: on macOS it is a native dialog (osascript); in the CLI it is the
terminal (/dev/tty). Tests inject a CallbackConfirmer. There is deliberately no environment variable that turns
confirmation off: ZIB_ALLOW_OPEN=1 does not apply to the keystore mode.
"""
from __future__ import annotations

import os
import shutil
import sys
import unicodedata
from dataclasses import dataclass
from typing import Callable, Protocol

from .keystore import Runner, run_command

ACTIONS = {
    "new_phrase": "Create a new recovery phrase and save it in the system keystore",
    "show_phrase": "Show the recovery phrase (or parts) on this screen, for the paper card",
    "store_vault": "Upload this encrypted vault to the Zib server",
    "open_vault": "Decrypt this vault into a folder on this computer",
    "forget": "Delete this key from the system keystore",
    "snapshot_bot": "Create a new phrase and seal a masked copy of these bot files",
}

DESTINATIONS = {
    "local": "only this computer",
    "zib-server": "the Zib server (permanent: it cannot be changed or deleted for 5 years)",
}

MAX_FILES_SHOWN = 12


def clean(value, limit: int = 120) -> str:
    """Quote a value for display: control, format (bidi, zero-width) and line-break characters become '?'."""
    s = unicodedata.normalize("NFC", str(value))
    s = "".join("?" if unicodedata.category(ch) in ("Cc", "Cf", "Zl", "Zp") else ch for ch in s)
    if len(s) > limit:
        s = s[: limit - 1] + "…"
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


@dataclass(frozen=True)
class ConfirmRequest:
    action: str
    key_name: str
    files: tuple = ()
    total_bytes: int | None = None
    destination: str = "local"
    out_path: str | None = None
    expires_at: str | None = None
    notes: tuple = ()

    def render(self) -> str:
        """The text shown to the human. Built only from fixed strings and escaped values."""
        if self.action not in ACTIONS:
            raise ValueError("Unknown action.")
        lines = ["Zib keystore bridge: an AI assistant asked for this.",
                 "Action: " + ACTIONS[self.action],
                 "Key name: " + clean(self.key_name, 80)]
        if self.files:
            lines.append(f"Files ({len(self.files)}):")
            lines += ["  " + clean(f) for f in self.files[:MAX_FILES_SHOWN]]
            if len(self.files) > MAX_FILES_SHOWN:
                lines.append(f"  ... and {len(self.files) - MAX_FILES_SHOWN} more")
        if self.total_bytes is not None:
            lines.append(f"Size: {int(self.total_bytes)} bytes")
        lines.append("Destination: " + DESTINATIONS.get(self.destination, DESTINATIONS["local"]))
        if self.out_path:
            lines.append("Output: " + clean(self.out_path, 200))
        if self.expires_at:
            lines.append("Expires: " + clean(self.expires_at, 40))
        for n in self.notes:
            lines.append("Note: " + str(n))
        lines.append("Only confirm if you asked for this yourself.")
        return "\n".join(lines)


class Confirmer(Protocol):
    name: str

    def available(self) -> bool: ...
    def confirm(self, req: ConfirmRequest) -> bool: ...
    def show_secret(self, title: str, secret: str) -> bool: ...


class NoConfirmer:
    name = "none"

    def available(self) -> bool:
        return False

    def confirm(self, req: ConfirmRequest) -> bool:
        return False

    def show_secret(self, title: str, secret: str) -> bool:
        return False


class CallbackConfirmer:
    """For tests (and embedding): confirm_fn(text, request) -> bool; show_fn(title, secret) -> bool."""
    name = "callback"

    def __init__(self, confirm_fn: Callable, show_fn: Callable | None = None) -> None:
        self._confirm, self._show = confirm_fn, show_fn

    def available(self) -> bool:
        return True

    def confirm(self, req: ConfirmRequest) -> bool:
        return bool(self._confirm(req.render(), req))

    def show_secret(self, title: str, secret: str) -> bool:
        return bool(self._show(title, secret)) if self._show else False


def _as_applescript_string(s: str) -> str:
    return '"' + s.replace("\\", "\\\\").replace('"', '\\"') + '"'


class MacDialogConfirmer:
    """A native macOS dialog. The confirmation text goes as an argument (it has no secrets); a phrase shown to the
    human goes inside a script read from stdin, never as an argument."""
    name = "macos-dialog"
    _CONFIRM = ['on run argv',
                'set r to display dialog (item 1 of argv) with title "Zib" buttons {"Cancel", "Confirm"} '
                'default button "Cancel" cancel button "Cancel" with icon caution giving up after 120',
                'if gave up of r then return "timeout"',
                'return button returned of r',
                'end run']

    def __init__(self, runner: Runner = run_command) -> None:
        self._run = runner

    def available(self) -> bool:
        return sys.platform == "darwin" and shutil.which("osascript") is not None

    def confirm(self, req: ConfirmRequest) -> bool:
        argv = ["osascript"]
        for line in self._CONFIRM:
            argv += ["-e", line]
        rc, out, _ = self._run(argv + [req.render()], None)
        return rc == 0 and out.strip() == "Confirm"

    def show_secret(self, title: str, secret: str) -> bool:
        script = ("display dialog " + _as_applescript_string(secret) + " with title " + _as_applescript_string(title) +
                  ' buttons {"Done"} default button "Done" giving up after 300\n')
        rc, _, _ = self._run(["osascript", "-"], script)
        return rc == 0


class TtyConfirmer:
    """Terminal confirmation for the CLI: the human types the key name. Reads and writes /dev/tty, not stdin/stdout."""
    name = "terminal"

    def __init__(self, tty_path: str = "/dev/tty") -> None:
        self.tty_path = tty_path

    def _open(self) -> int:
        return os.open(self.tty_path, os.O_RDWR | getattr(os, "O_NOCTTY", 0))

    @staticmethod
    def _readline(fd: int, limit: int = 256) -> str:
        buf = b""
        while len(buf) < limit:
            ch = os.read(fd, 1)
            if not ch or ch in (b"\n", b"\r"):
                break
            buf += ch
        return buf.decode("utf-8", "replace")

    def available(self) -> bool:
        try:
            os.close(self._open())
            return True
        except OSError:
            return False

    def confirm(self, req: ConfirmRequest) -> bool:
        try:
            fd = self._open()
        except OSError:
            return False
        try:
            os.write(fd, ("\n" + req.render() + "\nType the key name to confirm (anything else cancels): ").encode())
            answer = self._readline(fd).strip()
        except OSError:
            return False
        finally:
            os.close(fd)
        return answer == req.key_name

    def show_secret(self, title: str, secret: str) -> bool:
        try:
            fd = self._open()
        except OSError:
            return False
        try:
            os.write(fd, ("\n" + title + "\n\n    " + secret + "\n\nPress Enter when you have copied it. ").encode())
            self._readline(fd)
            os.write(fd, b"\x1b[2J\x1b[H")  # clear the screen
        except OSError:
            return False
        finally:
            os.close(fd)
        return True


def select_confirmer() -> Confirmer:
    """MCP mode: the native macOS dialog when there is one; otherwise no confirmation (sensitive tools refuse)."""
    c = MacDialogConfirmer()
    if c.available() and not os.environ.get("SSH_CONNECTION"):
        return c
    return NoConfirmer()
