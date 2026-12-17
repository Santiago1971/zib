"""Phase 1: keystore bridge core (local seal/open, one vault per key, forget) and the 'zib-vault keystore' CLI."""
import json
import logging
import os
import stat

import pytest

from ks_helpers import FAST, Human, make_bridge, secrets_of
from zib_vault import cli, crypto, keystore_cli
from zib_vault.bridge import KeystoreBridge, Refused
from zib_vault.confirm import CallbackConfirmer, NoConfirmer
from zib_vault.keystore import Keystore, MemoryBackend


def mode(p):
    return stat.S_IMODE(os.stat(p).st_mode)


def test_new_phrase_goes_to_keystore_and_only_to_the_human(tmp_path):
    b, human = make_bridge(tmp_path)
    r = b.new_phrase("familia")
    phrase = b.ks.get("familia").phrase
    assert r == {"key_name": "familia", "saved": True, "words": 9, "keystore": "memory", "shown_to_human": True}
    assert crypto.check_phrase(phrase)[0] == 2
    assert human.screen == [phrase] and phrase not in json.dumps(r)
    assert list(tmp_path.iterdir()) == []  # nothing written to disk
    with pytest.raises(Refused, match="already exists"):
        b.new_phrase("familia")


def test_seal_and_open_locally_with_phrase_and_parts(tmp_path):
    b, human = make_bridge(tmp_path)
    b.new_phrase("familia")
    (tmp_path / "carta.txt").write_text("As fotos estão no álbum azul.")
    (tmp_path / "receita.txt").write_bytes(b"bacalhau\n")
    r = b.create_vault("familia", str(tmp_path / "v.json"), letter_file=str(tmp_path / "carta.txt"),
                       attachments=[str(tmp_path / "receita.txt")], split=True)
    assert r["parts_in_keystore"] == 4 and r["stored"] is False and mode(r["vault_file"]) == 0o600
    assert not list(tmp_path.glob("zib-part-*"))  # parts are not files in keystore mode
    rec = json.loads((tmp_path / "v.json").read_text())["record"]
    assert rec["fmt"] == 2 and rec["v"] == 2 and rec["wraps"]["frase"]["kdf"]["iter"] == FAST
    for use_parts, out in ((False, "a1"), (True, "a2")):
        o = b.open_vault("familia", str(tmp_path / out), use_parts=use_parts, vault_file=str(tmp_path / "v.json"))
        assert o["opened"] and mode(o["out_dir"]) == 0o700
        assert open(o["letter_file"], encoding="utf-8").read() == "As fotos estão no álbum azul."
        assert open(o["attachment_files"][0], "rb").read() == b"bacalhau\n"
        assert "letter" not in o
    for s in secrets_of(b, "familia"):
        assert s not in json.dumps(r) and s not in (tmp_path / "v.json").read_text()


def test_vault_from_bridge_opens_with_the_plain_package(tmp_path):
    """Format 2 unchanged: the phrase from the keystore opens the record with crypto.open_record."""
    b, _ = make_bridge(tmp_path)
    b.new_phrase("familia")
    b.create_vault("familia", str(tmp_path / "v.json"), letter_text="olá")
    rec = json.loads((tmp_path / "v.json").read_text())
    key = crypto.lookup_from_phrase(b.ks.get("familia").phrase, FAST)
    assert rec["ids"][0] == key.id and crypto.open_record(rec["record"], key)["carta"] == "olá"


def test_declined_confirmation_changes_nothing(tmp_path):
    b, human = make_bridge(tmp_path, Human(answer=False))
    with pytest.raises(Refused, match="did not confirm"):
        b.new_phrase("familia")
    assert b.ks.get("familia") is None and human.screen == []


def test_no_confirmation_mechanism_refuses_with_cli_hint(tmp_path):
    b = KeystoreBridge(Keystore(MemoryBackend()), NoConfirmer(), make_bridge(tmp_path)[0].allowlist, iterations=FAST)
    with pytest.raises(Refused, match="zib-vault keystore new-phrase familia"):
        b.new_phrase("familia")


def test_stored_vault_cannot_be_resealed(tmp_path, monkeypatch):
    b, _ = make_bridge(tmp_path)
    b.new_phrase("familia")
    b.create_vault("familia", str(tmp_path / "v.json"), letter_text="x")
    sent = []
    monkeypatch.setattr("zib_vault.client.store", lambda ids, rec: sent.append(ids) or {"ok": True})
    r = b.store_vault("familia", str(tmp_path / "v.json"))
    assert r["stored"] and sent and b.ks.get("familia").stored
    with pytest.raises(Refused, match="cannot change"):
        b.create_vault("familia", str(tmp_path / "v2.json"), letter_text="y")


def test_store_refuses_a_vault_from_another_key(tmp_path, monkeypatch):
    b, human = make_bridge(tmp_path)
    b.new_phrase("a"); b.new_phrase("b")
    b.create_vault("a", str(tmp_path / "a.json"), letter_text="x")
    b.create_vault("b", str(tmp_path / "b.json"), letter_text="y")
    monkeypatch.setattr("zib_vault.client.store", lambda ids, rec: pytest.fail("must not upload"))
    with pytest.raises(Refused, match="not sealed with this key_name"):
        b.store_vault("a", str(tmp_path / "b.json"))


def test_store_confirmation_shows_destination(tmp_path, monkeypatch):
    b, human = make_bridge(tmp_path)
    b.new_phrase("familia")
    b.create_vault("familia", str(tmp_path / "v.json"), letter_text="x")
    human.answer = False
    monkeypatch.setattr("zib_vault.client.store", lambda ids, rec: pytest.fail("must not upload"))
    with pytest.raises(Refused):
        b.store_vault("familia", str(tmp_path / "v.json"))
    assert "Zib server (permanent" in human.prompts[-1] and "Expires:" in human.prompts[-1]
    assert not b.ks.get("familia").stored


def test_forget_parts_then_all(tmp_path):
    b, _ = make_bridge(tmp_path)
    b.new_phrase("familia")
    b.create_vault("familia", str(tmp_path / "v.json"), letter_text="x", split=True)
    assert b.forget("familia", "parts") == {"key_name": "familia", "forgotten": "parts"}
    e = b.ks.get("familia")
    assert e.parts is None and e.phrase
    b.forget("familia")
    assert b.ks.get("familia") is None and b.list_names() == {"keys": []}


def test_logs_never_contain_secrets(tmp_path, caplog):
    caplog.set_level(logging.DEBUG)
    b, _ = make_bridge(tmp_path)
    b.new_phrase("familia")
    b.create_vault("familia", str(tmp_path / "v.json"), letter_text="segredo da carta", split=True)
    b.open_vault("familia", str(tmp_path / "o"), vault_file=str(tmp_path / "v.json"))
    assert caplog.records
    for s in secrets_of(b, "familia") + ["segredo da carta"]:
        assert s not in caplog.text


# ---- CLI ---------------------------------------------------------------------------------------

@pytest.fixture
def cli_bridge(monkeypatch, tmp_path):
    human = Human()
    b = KeystoreBridge(Keystore(MemoryBackend()), human.confirmer(), None, iterations=FAST, mode="cli")
    monkeypatch.setattr(keystore_cli, "make_bridge", lambda backend: b)
    return b, human


def run_cli(capsys, *args):
    rc = cli.main(["keystore", *args])
    out = capsys.readouterr()
    return rc, out.out, out.err


def test_cli_full_local_flow(cli_bridge, capsys, tmp_path):
    b, human = cli_bridge
    rc, out, _ = run_cli(capsys, "new-phrase", "familia")
    assert rc == 0 and json.loads(out)["saved"]
    phrase = b.ks.get("familia").phrase
    assert phrase not in out and human.screen == [phrase]
    (tmp_path / "carta.txt").write_text("Olá")
    rc, out, _ = run_cli(capsys, "create", "familia", str(tmp_path / "v.json"), "--letter-file", str(tmp_path / "carta.txt"), "--split")
    assert rc == 0 and json.loads(out)["parts_in_keystore"] == 4
    rc, out, _ = run_cli(capsys, "open", "familia", str(tmp_path / "o"), "--parts", "--vault-file", str(tmp_path / "v.json"))
    assert rc == 0 and (tmp_path / "o" / "letter.txt").read_text() == "Olá"
    rc, out, _ = run_cli(capsys, "list")
    assert json.loads(out)["keys"][0]["parts"] == 4
    rc, out, _ = run_cli(capsys, "show", "familia", "--parts")
    assert rc == 0 and human.screen[1:] == b.ks.get("familia").parts
    for s in secrets_of(b, "familia"):
        assert s not in out
    rc, out, _ = run_cli(capsys, "forget", "familia")
    assert rc == 0 and b.ks.get("familia") is None


def test_cli_refuses_without_terminal(monkeypatch, capsys):
    b = KeystoreBridge(Keystore(MemoryBackend()), NoConfirmer(), None, iterations=FAST, mode="cli")
    monkeypatch.setattr(keystore_cli, "make_bridge", lambda backend: b)
    rc, out, _ = run_cli(capsys, "new-phrase", "familia")
    assert rc == 2 and json.loads(out)["refused"] and b.ks.get("familia") is None


def test_cli_rejects_bad_key_name(cli_bridge, capsys):
    rc, _, err = run_cli(capsys, "new-phrase", "../etc")
    assert rc == 1 and "Invalid key_name" in err


def test_cli_status(cli_bridge, capsys):
    rc, out, _ = run_cli(capsys, "status")
    j = json.loads(out)
    assert rc == 0 and j["keystore"] == "memory" and j["zib_allow_open_applies"] is False
