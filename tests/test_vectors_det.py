"""Fixed known-answer vectors and browser ↔ Python compatibility (format 2, including Shamir)."""
from itertools import combinations

import pytest
from cryptography.exceptions import InvalidTag

from zib_vault import crypto as Z
from conftest import needs_js, run_node, vector

DET = "det-f2.json"
RNG_ORDER = ["dek", "body_iv", "frase_salt", "frase_iv", "share_secret", "partes_salt", "partes_iv", "shamir_coeff"]


def _install_fixed_rng(rng: dict):
    stream = [bytes.fromhex(rng[k]) for k in RNG_ORDER]
    state = {"i": 0}

    def token_bytes(n: int) -> bytes:
        b = stream[state["i"]]
        state["i"] += 1
        if len(b) != n:
            raise AssertionError(f"RNG #{state['i']}: wanted {len(b)}, got {n}")
        return b

    return token_bytes, state


def test_python_opens_deterministic_browser_vault_with_phrase_and_every_pair():
    v = vector(DET)
    key = Z.lookup_from_phrase(v["phrase"], v["iterations"])
    assert key.id == v["ids"][0]
    assert Z.open_record(v["record"], key) == v["content"]
    for pair in combinations(v["shares"], 2):
        k = Z.lookup_from_shares(list(pair), v["iterations"])
        assert k.id == v["ids"][1]
        assert Z.open_record(v["record"], k) == v["content"]
    with pytest.raises(InvalidTag):
        Z.open_record(v["record"], Z.lookup_from_shares([v["shares"][0]], v["iterations"]))


def test_python_reseals_with_fixed_salt_and_nonce_and_matches_browser_record(monkeypatch):
    v = vector(DET)
    token_bytes, state = _install_fixed_rng(v["rng"])
    monkeypatch.setattr(Z.secrets, "token_bytes", token_bytes)
    now = Z.datetime.fromisoformat(v["now"].replace("Z", "+00:00"))
    s = Z.seal_vault(v["phrase"], v["content"], split=True, iterations=v["iterations"], now=now)
    assert state["i"] == len(RNG_ORDER)
    assert s.ids == v["ids"]
    assert s.shares == v["shares"]
    assert s.record == v["record"]


@needs_js
def test_browser_reseals_with_fixed_salt_and_nonce_and_matches_vector():
    v = vector(DET)
    out = run_node("seal_fixed.mjs", v)
    assert out["ids"] == v["ids"]
    assert out["shares"] == v["shares"]
    assert out["record"] == v["record"]


@needs_js
def test_browser_opens_python_vault_and_python_opens_browser_vault():
    """Live interop: a fresh format-2 vault (with Shamir) crosses both implementations."""
    phrase = Z.new_phrase()
    content = {"carta": "Interop viva: ação, ñ, 中文, 🌳.", "ficheiros": []}
    s = Z.seal_vault(phrase, content, split=True, iterations=1000)
    out = run_node("open_vault.mjs", {"record": s.record, "phrase": phrase, "iterations": 1000, "ids": s.ids})
    assert out["content"] == content and out["id"] == s.ids[0]
    out = run_node("open_vault.mjs", {"record": s.record, "shares": [s.shares[0], s.shares[3]], "iterations": 1000, "ids": s.ids})
    assert out["content"] == content and out["id"] == s.ids[1]
    # The already stored browser vectors still open in Python (phrase + 2-of-4).
    for name in ("js-f2-fast.json", "det-f2.json"):
        v = vector(name)
        opened = Z.open_record(v["record"], Z.lookup_from_phrase(v["phrase"], v["iterations"]))
        assert opened == v["content"]
