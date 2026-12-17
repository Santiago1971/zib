"""Shared helpers for the keystore tests: memory keystore, scripted confirmer and fast KDF."""
from zib_vault.bridge import Allowlist, KeystoreBridge
from zib_vault.confirm import CallbackConfirmer
from zib_vault.keystore import Keystore, MemoryBackend

FAST = 1000  # PBKDF2 iterations for tests only (the format stores them; real vaults use 600 000)


class Human:
    """Scripted human: answers confirmations and records what was shown on 'their screen'."""

    def __init__(self, answer=True):
        self.answer, self.prompts, self.screen = answer, [], []

    def confirm(self, text, req):
        self.prompts.append(text)
        return self.answer(req) if callable(self.answer) else self.answer

    def show(self, title, secret):
        self.screen.append(secret)
        return True

    def confirmer(self):
        return CallbackConfirmer(self.confirm, self.show)


def make_bridge(tmp_path, human=None, *, mode="mcp", allowed=None, backend=None):
    human = human or Human()
    allow = Allowlist([str(a) for a in (allowed if allowed is not None else [tmp_path])]) if mode == "mcp" else None
    b = KeystoreBridge(Keystore(backend or MemoryBackend()), human.confirmer(), allow, iterations=FAST, mode=mode)
    return b, human


def secrets_of(bridge, key_name):
    e = bridge.ks.get(key_name)
    return ([e.phrase] if e.phrase else []) + list(e.parts or [])
