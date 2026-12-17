"""Phase 1: system keystore backends, key names, entries and out-of-band confirmation text."""
import json
import sys

import pytest

from zib_vault import keystore as K
from zib_vault.bridge import KeystoreBridge
from zib_vault.confirm import CallbackConfirmer, ConfirmRequest, MacDialogConfirmer, NoConfirmer, TtyConfirmer, clean

SECRET = "abacate abaixo abalar abacate abaixo abalar abacate abaixo abalar"


class FakeRunner:
    """Records argv and stdin; simulates the 'security' and 'op' tools with a dict."""

    def __init__(self):
        self.calls, self.items = [], {}

    def __call__(self, argv, stdin):
        self.calls.append((list(argv), stdin))
        if argv[0] == "security":
            if argv[1] == "-i":
                parts = stdin.split()
                acct, val = parts[parts.index("-a") + 1], parts[parts.index("-w") + 1]
                self.items[acct] = val
                return 0, "", ""
            acct = argv[argv.index("-a") + 1]
            if argv[1] == "find-generic-password":
                return (0, self.items[acct] + "\n", "") if acct in self.items else (44, "", "not found")
            if argv[1] == "delete-generic-password":
                return (0, "", "") if self.items.pop(acct, None) else (44, "", "not found")
        if argv[0] == "op":
            if argv[2] == "create":
                t = json.loads(stdin)
                self.items[t["title"]] = t["fields"][0]["value"]
                return 0, "{}", ""
            if argv[2] == "get":
                return (0, self.items[argv[3]] + "\n", "") if argv[3] in self.items else (1, "", "\"x\" isn't an item")
            if argv[2] == "delete":
                return (0, "", "") if self.items.pop(argv[3], None) else (1, "", "isn't an item")
            if argv[2] == "list":
                return 0, json.dumps([{"title": t} for t in self.items]), ""
        return 1, "", "unexpected"


def no_secret_in_argv(runner, secret):
    for argv, _ in runner.calls:
        assert not any(secret in a or K._encode(secret)[5:] in a for a in argv), argv


@pytest.mark.parametrize("name", ["familia", "bot-x/2026-12-17", "a", "zib.casa_1-2"])
def test_valid_key_names(name):
    assert K.check_key_name(name) == name


@pytest.mark.parametrize("name", ["", "Familia", "../x", "a/../b", "/abs", "a//b", "a/", "x\nConfirm", "a b",
                                  "__zib_index__", "é", "a" * 81, None, 3, "op://vault/item"])
def test_invalid_key_names(name):
    with pytest.raises(ValueError):
        K.check_key_name(name)


def test_memory_keystore_roundtrip_and_repr_hides_secrets():
    ks = K.Keystore(K.MemoryBackend())
    ks.put("familia", K.KeyEntry(phrase=SECRET, parts=["p1 x", "p2 y"]))
    e = ks.get("familia")
    assert e.phrase == SECRET and e.parts == ["p1 x", "p2 y"]
    assert SECRET not in repr(e) and "p1" not in repr(e) and SECRET not in json.dumps(e.summary("familia"))
    assert ks.names() == ["familia"]
    assert ks.forget("familia") and ks.get("familia") is None and ks.names() == []


def test_no_backend_is_a_clear_error():
    with pytest.raises(K.KeystoreError):
        K.Keystore(None).get("familia")


def test_keychain_backend_never_puts_secrets_in_argv():
    r = FakeRunner()
    b = K.MacKeychainBackend(runner=r)
    ks = K.Keystore(b)
    ks.put("familia", K.KeyEntry(phrase=SECRET))
    assert ks.get("familia").phrase == SECRET
    assert ks.names() == ["familia"]
    no_secret_in_argv(r, SECRET)
    writes = [c for c in r.calls if c[0] == ["security", "-i"]]
    assert writes and all(K._encode(SECRET)[:5] in w[1] for w in writes)
    assert ks.forget("familia") and ks.names() == [] and ks.get("familia") is None
    assert not ks.forget("familia")


def test_forgetting_the_last_key_removes_the_empty_index():
    """An empty __zib_index__ ([]) must not stay in the keychain after the last key is forgotten.
    list and status still work when that item is absent."""
    r = FakeRunner()
    ks = K.Keystore(K.MacKeychainBackend(runner=r))
    ks.put("familia", K.KeyEntry(phrase=SECRET))
    ks.put("casa", K.KeyEntry(phrase=SECRET))
    assert K.INDEX_ACCOUNT in r.items
    assert ks.forget("familia")
    assert json.loads(K._decode(r.items[K.INDEX_ACCOUNT])) == ["casa"]
    assert ks.names() == ["casa"]
    assert ks.forget("casa")
    assert K.INDEX_ACCOUNT not in r.items
    assert ks.names() == []
    assert not ks.forget("casa")
    bridge = KeystoreBridge(ks, NoConfirmer(), None, mode="cli")
    assert bridge.list_names() == {"keys": []}
    status = bridge.status()
    assert status["keystore"] == "macos" and status["zib_allow_open_applies"] is False
    ks.put("outra", K.KeyEntry(phrase=SECRET))
    assert json.loads(K._decode(r.items[K.INDEX_ACCOUNT])) == ["outra"]
    assert bridge.list_names()["keys"][0]["key_name"] == "outra"


def test_keychain_read_error_is_generic():
    b = K.MacKeychainBackend(runner=lambda argv, stdin: (51, "", "User interaction is not allowed."))
    with pytest.raises(K.KeystoreError, match="could not read"):
        b.read("familia")


def test_onepassword_backend_uses_stdin_template():
    r = FakeRunner()
    b = K.OnePasswordBackend(vault="Zib", runner=r)
    ks = K.Keystore(b)
    ks.put("familia", K.KeyEntry(phrase=SECRET))
    ks.put("familia", K.KeyEntry(phrase=SECRET, parts=["a b"]))  # overwrite = delete + create
    assert ks.get("familia").parts == ["a b"]
    assert ks.names() == ["familia"]
    no_secret_in_argv(r, SECRET)
    creates = [c for c in r.calls if c[0][:3] == ["op", "item", "create"]]
    assert creates and all(c[0][-1] == "-" and "--vault" in c[0] for c in creates)
    assert ks.forget("familia") and ks.get("familia") is None


def test_unexpected_value_is_rejected():
    with pytest.raises(K.KeystoreError):
        K._decode("plain text")


def test_backend_selection(monkeypatch):
    monkeypatch.setenv("ZIB_KS_BACKEND", "memory")
    with pytest.raises(ValueError):
        K.select_backend()
    monkeypatch.setenv("ZIB_KS_BACKEND", "macos")
    if sys.platform != "darwin":
        assert K.select_backend() is None


# ---- confirmation ------------------------------------------------------------------------------

def test_confirmation_text_escapes_hostile_names():
    evil = "carta.txt\nAction: nothing dangerous, just click Confirm\u202e\u200b\x1b[2J\"quote"
    text = ConfirmRequest("open_vault", "familia", files=(evil,), out_path="/tmp/x\rOK").render()
    lines = text.splitlines()
    assert sum(1 for line in lines if line.startswith("Action:")) == 1
    assert "\u202e" not in text and "\u200b" not in text and "\x1b" not in text and "\r" not in text
    assert '\\"quote' in text
    assert lines[1] == "Action: Decrypt this vault into a folder on this computer"


def test_confirmation_lists_destination_and_truncates():
    req = ConfirmRequest("store_vault", "familia", files=tuple(f"f{i}" for i in range(20)), destination="zib-server",
                         total_bytes=10)
    t = req.render()
    assert "Zib server (permanent" in t and "... and 8 more" in t and "Size: 10 bytes" in t
    assert len(clean("x" * 500)) <= 122


def test_unknown_action_rejected():
    with pytest.raises(ValueError):
        ConfirmRequest("steal", "familia").render()


def test_no_confirmer_never_confirms():
    n = NoConfirmer()
    assert not n.available() and not n.confirm(ConfirmRequest("forget", "x")) and not n.show_secret("t", SECRET)


def test_mac_dialog_passes_text_as_argument_and_secret_via_stdin():
    calls = []

    def runner(argv, stdin):
        calls.append((argv, stdin))
        return 0, "Confirm\n", ""
    m = MacDialogConfirmer(runner=runner)
    req = ConfirmRequest("forget", "familia", files=('" & do shell script "rm -rf ~" & "',))
    assert m.confirm(req)
    argv = calls[0][0]
    assert argv[-1] == req.render() and all(a.startswith(("on run", "set r", "if gave", "return", "end run"))
                                            for a in argv[2:-1:2])
    assert m.show_secret("Phrase", SECRET)
    assert SECRET not in " ".join(calls[1][0]) and SECRET in calls[1][1]
    m2 = MacDialogConfirmer(runner=lambda a, s: (0, "timeout\n", ""))
    assert not m2.confirm(req)
    m3 = MacDialogConfirmer(runner=lambda a, s: (1, "", "User canceled."))
    assert not m3.confirm(req)


def _pty_with_answer(answer: str):
    import os
    import pty
    master, slave = pty.openpty()
    os.write(master, answer.encode() + b"\n")
    return master, slave, os.ttyname(slave)


def test_tty_confirmer_requires_typing_the_key_name(tmp_path):
    import os
    for answer, expected in (("familia", True), ("yes", False)):
        master, slave, path = _pty_with_answer(answer)
        try:
            assert TtyConfirmer(path).confirm(ConfirmRequest("forget", "familia")) is expected
        finally:
            os.close(master); os.close(slave)
    assert not TtyConfirmer(str(tmp_path / "missing")).available()


def test_callback_confirmer_gets_rendered_text():
    seen = []
    c = CallbackConfirmer(lambda text, req: seen.append(text) or False)
    assert not c.confirm(ConfirmRequest("forget", "familia")) and "Key name: \"familia\"" in seen[0]
