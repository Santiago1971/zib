"""End-to-end against the production Worker. Opt-in: ZIB_E2E=1 (stores two small test vaults; the API allows 2 per minute per IP).

Set ZIB_E2E_IDS_FILE to a path to record the created ids (so the operator can delete the test records).
"""
import json
import os
import urllib.error
import urllib.request

import pytest

from conftest import needs_js, run_node

pytestmark = [pytest.mark.e2e, pytest.mark.skipif(os.environ.get("ZIB_E2E") != "1", reason="set ZIB_E2E=1")]
BASE = os.environ.get("ZIB_BASE_URL", "https://zib.botvow.org")
UA = {"user-agent": "zib-vault-tests"}  # Cloudflare rejects the default Python-urllib agent (error 1010)


def _record_ids(ids):
    f = os.environ.get("ZIB_E2E_IDS_FILE")
    if f:
        with open(f, "a") as h:
            h.write("\n".join(ids) + "\n")


def _post(path, body: bytes, headers=None):
    req = urllib.request.Request(BASE + path, data=body, method="POST", headers={"content-type": "application/json", **UA, **(headers or {})})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status, json.loads(r.read())
    except urllib.error.HTTPError as e:
        return e.code, json.loads(e.read() or b"{}")


def test_refuses_without_proof_of_work_and_site_still_needs_turnstile():
    from zib_vault import crypto as Z
    s = Z.seal_vault(Z.new_phrase(), {"carta": "x", "ficheiros": []})
    body = json.dumps({"ids": s.ids, "record": s.record}).encode()
    st, j = _post("/api/v1/vault", body)
    assert st == 403 and j["code"] == "pow_required"
    st, j = _post("/api/v1/vault", body, {"x-zib-pow-challenge": "a.b", "x-zib-pow-nonce": "1"})
    assert st == 403 and j["code"] == "pow_invalid"
    st, j = _post("/api/vault", body)
    assert st == 403 and j["code"] == "turnstile_failed"
    ch = json.loads(urllib.request.urlopen(urllib.request.Request(BASE + "/api/v1/challenge", headers=UA), timeout=30).read())
    assert ch["bits"] >= 20 and ch["maxBytes"] <= 5 * 1024 * 1024


def test_python_stores_and_opens_with_proof_of_work(tmp_path, monkeypatch):
    monkeypatch.setenv("ZIB_BASE_URL", BASE)
    from zib_vault import vault
    p = tmp_path / "phrase.txt"
    vault.new_phrase(str(p))
    vault.create_vault(str(p), str(tmp_path / "v.json"), letter_text="Teste e2e do pacote zib-vault.", split=True, parts_dir=str(tmp_path / "parts"))
    r = vault.store_vault(str(tmp_path / "v.json"))
    _record_ids(json.loads((tmp_path / "v.json").read_text())["ids"])
    info = vault.vault_info(str(p))
    assert info["exists"] and info["vault_id"] == r["vault_id"] and info["accesses"] == ["frase", "partes"]
    parts = sorted((tmp_path / "parts").iterdir())
    o, letter = vault.open_vault(str(tmp_path / "o"), part_files=[str(parts[0]), str(parts[2])])
    assert letter == "Teste e2e do pacote zib-vault." and o["opened"]


@needs_js
def test_browser_code_vault_opens_in_python(tmp_path, monkeypatch):
    monkeypatch.setenv("ZIB_BASE_URL", BASE)
    content = {"carta": "Criado com zib-crypto.js (browser), aberto em Python.", "ficheiros": []}
    made = run_node("store_vault.mjs", {"base": BASE, "content": content})
    _record_ids(made["ids"])
    from zib_vault import vault
    from zib_vault.crypto import write_private
    write_private(str(tmp_path / "p.txt"), made["phrase"])
    _, letter = vault.open_vault(str(tmp_path / "o"), str(tmp_path / "p.txt"))
    assert letter == content["carta"]


def test_old_workers_dev_address_still_works():
    old = "https://zib-vault.hmv-pt.workers.dev"
    ch = json.loads(urllib.request.urlopen(urllib.request.Request(old + "/api/v1/challenge", headers=UA), timeout=30).read())
    assert ch["bits"] >= 20
