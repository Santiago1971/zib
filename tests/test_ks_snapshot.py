"""Phase 3: bot snapshots: secret masking (option a), manifest, and format-2 seal/open round trip.
Fake secrets are assembled at run time so the repository itself holds no secret-looking strings."""
import base64
import json
import re
import string

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st

from ks_helpers import FAST, Human, make_bridge
from zib_vault import crypto
from zib_vault.bridge import Refused
from zib_vault.snapshot import _PLACEHOLDER, MANIFEST_NAME, build_snapshot, excluded_reason, mask_text

A36 = "Ab1" * 12
FAKE = {
    "github token": "gh" + "p_" + A36,
    "aws access key": "AK" + "IA" + "ABCDEFGHIJ234567",
    "api key": "s" + "k-" + "proj-" + A36,
    "slack token": "xo" + "xb-" + "1234567890-abcdefghij",
    "google api key": "AI" + "za" + "B" * 35,
    "stripe key": "sk" + "_live_" + "a1B2c3D4e5F6g7H8",
    "jwt": "ey" + "JhbGciOiJIUzI1NiJ9." + "ey" + "JzdWIiOiIxMjM0NTY3ODkwIn0." + "dozjgNryP4J3jVmNHl0w5N",
}


@pytest.mark.parametrize("kind,value", sorted(FAKE.items()))
def test_known_token_formats_are_masked(kind, value):
    text, finds = mask_text(f"config line: use {value} here\n", "rules.md")
    assert value not in text and "[ZIB-MASKED #1" in text and finds[0].line == 1


def test_assignments_urls_headers_and_pem():
    pw = "hunter" + "2-very-long"
    pem = "-----BEGIN " + "OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\nAAAA\n-----END " + "OPENSSH PRIVATE KEY-----\n"
    src = (f"password = \"{pw}\"\n"
           f"\"client_secret\": \"{pw}x\",\n"
           f"dbUrl: postgres://admin:{pw}y@db.example/zib\n"
           f"Authorization: Bearer {pw}zzzzzzzz\n"
           + pem +
           "after: ok\n")
    text, finds = mask_text(src, "settings.yaml")
    for v in (pw, "b3BlbnNzaC1rZXktdjEAAAAA"):
        assert v not in text
    kinds = {f.kind for f in finds}
    assert {"secret value", "password in URL", "authorization header", "private key"} <= kinds
    assert next(f for f in finds if f.kind == "private key").line == 5
    assert text.endswith("after: ok\n") and "admin:" in text and "@db.example" in text
    assert next(f for f in finds if f.kind == "secret value").name == "password"


def test_env_lines_keep_variable_names_when_values_look_random():
    """NAME=value must keep 'NAME=' visible. _CANDIDATE used to treat '=' as part of the token and mask the name
    when the whole line looked random."""
    body = "Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0UvWx"
    names = ["API_KEY", "DATABASE_URL", "SECRET_TOKEN", "OPENAI_KEY", "WEBHOOK_SECRET"]
    lines = [f"{name}={body}{i}" for i, name in enumerate(names)]
    lines.append('QUOTED="' + body + '"')
    lines.append("export EXPORTED_KEY=" + body + "Z")
    lines.append("REF=${OTHER}")
    lines.append("EMPTY=")
    lines.append("FROM_OP=op://Private/item/field")
    text, finds = mask_text("\n".join(lines) + "\n", "bot/.env")
    for i, name in enumerate(names):
        assert f"{name}=" in text
        assert f"{body}{i}" not in text
    assert 'QUOTED="[ZIB-MASKED' in text and "export EXPORTED_KEY=" in text
    assert body not in text and "${OTHER}" in text and "op://Private/item/field" in text and "EMPTY=" in text
    assert set(names) | {"QUOTED", "EXPORTED_KEY"} <= {f.name for f in finds}
    assert all(f.kind == ".env value" for f in finds)


def test_env_files_mask_every_value_but_keep_names_and_references():
    src = "export OPENAI_KEY=abc123def456\nMODE='prod'\n# comment\nEMPTY=\nFROM_ENV=${OTHER}\nREF=op://Private/x/y\n"
    text, finds = mask_text(src, "/bot/.env")
    assert "abc123def456" not in text and "prod" not in text
    assert "export OPENAI_KEY=[ZIB-MASKED" in text and "MODE='[ZIB-MASKED" in text
    assert "${OTHER}" in text and "op://Private/x/y" in text and "# comment" in text
    assert [f.name for f in finds] == ["OPENAI_KEY", "MODE"]


def test_no_false_alarms_on_ordinary_config():
    src = ("max_tokens: 4096\ntoken_limit = 2000\nauthor: Ana\npassword: ${DB_PASSWORD}\napi_key: <your key>\n"
           "secret: null\nlanguage: pt-PT\nmodel = \"grok\"\nurl: https://zib.botvow.org/?v=3\n"
           "commit: 2a011cb4d4c3a9e1f0b8c7d6e5f4a3b2c1d0e9f8\n")
    text, finds = mask_text(src, "config.yaml")
    assert finds == [] and text == src


def test_markers_number_across_files_and_manifest_points_to_location(tmp_path):
    (tmp_path / "a.md").write_text("intro\ntoken: " + FAKE["github token"] + "\n")
    (tmp_path / "sub").mkdir()
    (tmp_path / "sub" / "b.json").write_text('{"api_key": "' + "q" * 20 + '"}\n')
    (tmp_path / "id_ed25519").write_text("not really a key")
    (tmp_path / "logo.png").write_bytes(b"\x89PNG\r\n\x1a\n\xff\xfe")
    snap = build_snapshot([str(tmp_path / "a.md"), str(tmp_path / "sub" / "b.json"), str(tmp_path / "id_ed25519"),
                           str(tmp_path / "logo.png")], key_name="bot/v2", bot_name="Bot X", previous_key_name="bot/v1")
    m = snap.manifest
    assert m["zib_bot_snapshot"] == 1 and m["key_name"] == "bot/v2" and m["previous_key_name"] == "bot/v1"
    assert [f["path"] for f in m["files"]] == ["a.md", "sub/b.json"]
    assert {e["path"] for e in m["excluded"]} == {"id_ed25519", "logo.png"}
    assert m["masked"] == [{"n": 1, "file": "a.md", "line": 2, "kind": "github token"},
                           {"n": 2, "file": "sub/b.json", "line": 1, "kind": "secret value", "name": "api_key"}]
    names = [f["nome"] for f in snap.content["ficheiros"]]
    assert names == ["a.md", "sub__b.json", MANIFEST_NAME]
    blob = json.dumps(snap.content)
    assert FAKE["github token"] not in blob and "q" * 20 not in blob and "not really a key" not in blob
    manifest_in_vault = json.loads(base64.b64decode(snap.content["ficheiros"][-1]["dados"]))
    assert manifest_in_vault == m
    assert "Secrets masked: 2" in snap.content["carta"]


@pytest.mark.parametrize("name,excluded", [("id_rsa", True), ("server.pem", True), ("backup-2fa.txt", True),
                                           ("familia.phrase", True), ("zib-part-1-of-4.txt", True),
                                           ("AGENTS.md", False), ("rules.yaml", False), ("id_rsa.pub", False)])
def test_key_like_files_are_left_out(name, excluded):
    assert (excluded_reason(name) is not None) is excluded


def test_snapshot_round_trip_in_format_2(tmp_path):
    bot = tmp_path / "bot"; bot.mkdir()
    (bot / "AGENTS.md").write_text("Fala português de Portugal.\nnunca publiques sem OK.\n")
    (bot / ".env").write_text("X_API_TOKEN=" + "z9" * 15 + "\n")
    (bot / "config.json").write_text('{"model": "grok", "password": "' + "p4ss" * 3 + '"}\n')
    b, human = make_bridge(tmp_path)
    r = b.snapshot_bot("bot-x/2026-12-17", [str(bot)], str(tmp_path / "snap.json"), bot_name="Bot X")
    assert r["secrets_masked"] == 2 and r["files_included"] == [".env", "AGENTS.md", "config.json"]
    assert r["stored"] is False and r["manifest_in_vault"] == MANIFEST_NAME
    assert "Secrets masked: 2" in human.prompts[0] and "Destination: only this computer" in human.prompts[0]
    phrase = b.ks.get("bot-x/2026-12-17").phrase
    assert human.screen == [phrase] and phrase not in json.dumps(r)
    vault = json.loads((tmp_path / "snap.json").read_text())
    assert vault["record"]["fmt"] == 2
    content = crypto.open_record(vault["record"], crypto.lookup_from_phrase(phrase, FAST))
    files = {f["nome"]: base64.b64decode(f["dados"]).decode() for f in content["ficheiros"]}
    assert files["AGENTS.md"] == (bot / "AGENTS.md").read_text()
    assert "z9" * 15 not in json.dumps(files) and "p4ss" * 3 not in json.dumps(files)
    manifest = json.loads(files[MANIFEST_NAME])
    assert {(x["file"], x["line"]) for x in manifest["masked"]} == {(".env", 1), ("config.json", 1)}
    o = b.open_vault("bot-x/2026-12-17", str(tmp_path / "restored"), vault_file=str(tmp_path / "snap.json"))
    assert any(p.endswith(MANIFEST_NAME) for p in o["attachment_files"])
    with pytest.raises(Refused, match="new vault"):
        b.snapshot_bot("bot-x/2026-12-17", [str(bot)], str(tmp_path / "snap2.json"))


def test_snapshot_store_needs_confirmation_and_uploads_once(tmp_path, monkeypatch):
    bot = tmp_path / "bot"; bot.mkdir(); (bot / "rules.md").write_text("ok")
    sent = []
    monkeypatch.setattr("zib_vault.client.store", lambda ids, rec: sent.append(ids) or {"ok": True})
    b, human = make_bridge(tmp_path, Human(answer=False))
    with pytest.raises(Refused):
        b.snapshot_bot("bot/v1", [str(bot)], str(tmp_path / "s.json"), store=True)
    assert sent == [] and b.ks.get("bot/v1") is None and not (tmp_path / "s.json").exists()
    assert "Zib server (permanent" in human.prompts[0]
    human.answer = True
    r = b.snapshot_bot("bot/v1", [str(bot)], str(tmp_path / "s.json"), store=True)
    assert r["stored"] and len(sent) == 1 and b.ks.get("bot/v1").stored


def test_snapshot_respects_allowlist_and_symlinks(tmp_path):
    allowed = tmp_path / "Zib"; allowed.mkdir()
    outside = tmp_path / "fora.md"; outside.write_text("api_key: " + "w" * 16)
    (allowed / "bot").mkdir(); (allowed / "bot" / "rules.md").write_text("ok")
    (allowed / "bot" / "link.md").symlink_to(outside)
    b, _ = make_bridge(tmp_path, allowed=[allowed])
    with pytest.raises(Refused, match="outside"):
        b.snapshot_bot("bot/v1", [str(outside)], str(allowed / "s.json"))
    r = b.snapshot_bot("bot/v2", [str(allowed / "bot")], str(allowed / "s.json"))
    assert r["files_included"] == ["rules.md"] and r["files_left_out"][0]["reason"].startswith("symbolic link")


_alnum = string.ascii_letters + string.digits


@settings(max_examples=150, deadline=None)
@given(name=st.sampled_from(["password", "api_key", "API_TOKEN", "clientSecret", "auth_token", "db_pass"]),
       value=st.text(alphabet=_alnum + "!@%^&*-_+#, ", min_size=6, max_size=60).filter(
           lambda v: v[0] not in "$<#," and v == v.strip() and " #" not in v and not v.endswith(",")
           and not _PLACEHOLDER.match(v) and not v.lower().startswith("your") and len(v.strip("-_ ")) >= 4),
       style=st.sampled_from(['{n}: {v}', '  {n} = {v}', '{n} = "{v}"', '"{n}": "{v}",', "{n}='{v}'", "- {n}: {v}"]))
def test_property_sensitive_assignments_never_leak(name, value, style):
    text, finds = mask_text("x: 1\n" + style.format(n=name, v=value) + "\n", "cfg.txt")
    rest = re.sub(r"\[ZIB-MASKED #\d+: [^\]]*\]", "", text.splitlines()[1]).replace(name, "")
    assert finds and not any(len(piece) >= 4 and piece in rest
                             for piece in value.replace(",", " ").replace("#", " ").split())


@settings(max_examples=100, deadline=None)
@given(st.text(max_size=400))
def test_property_masking_never_crashes_and_keeps_line_count_without_pem(s):
    if "PRIVATE KEY" in s:
        return
    text, _ = mask_text(s, "x.txt")
    assert len(text.splitlines()) == len(s.splitlines())
