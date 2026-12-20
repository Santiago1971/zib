import json
from datetime import datetime, timezone
from itertools import combinations

import pytest
from cryptography.exceptions import InvalidTag

from zib_vault import crypto as Z
from conftest import needs_js, run_node, vector

CONTENT = {"carta": "Carta escrita em Python: ação, ñ, 中文, 🌳.", "ficheiros": [
    {"nome": "a.bin", "tipo": "application/octet-stream", "dados": "AAEC/w=="}]}


def test_wordlist_and_known_answers_match_the_browser():
    kat = vector("js-kat.json")
    assert Z.normalize("  Ábaco, ÁGUA-viva\tçedilha  ") == kat["normalize"]
    for ph in kat["checkWord"]:
        assert Z.check_phrase(ph)[0] == 2
    for v in kat["id2"]:
        assert Z.lookup_from_phrase(v["phrase"], 1000).id == v["id"]
    for t, exp in kat["expiry"]:
        assert Z.expiry_from(datetime.fromisoformat(t.replace("Z", "+00:00"))) == exp


@pytest.mark.parametrize("name", ["js-f2-fast.json", "js-f2-full.json"])
def test_python_opens_browser_format2_with_phrase_and_any_two_parts(name):
    v = vector(name)
    key = Z.lookup_from_phrase(v["phrase"], v["iterations"])
    assert key.id == v["ids"][0]
    assert Z.open_record(v["record"], key) == v["content"]
    pairs = list(combinations(v["shares"], 2)) if name == "js-f2-fast.json" else [tuple(v["shares"][2:])]
    for pair in pairs:
        k = Z.lookup_from_shares(list(pair), v["iterations"])
        assert k.id == v["ids"][1]
        assert Z.open_record(v["record"], k) == v["content"]


def test_python_reads_browser_format1():
    v = vector("js-f1.json")
    key = Z.lookup_from_phrase(v["phrase"], v["iterations"])
    assert key.format == 1 and key.id == v["ids"][0]
    assert Z.open_record(v["record"], key) == v["content"]
    k = Z.lookup_from_shares([v["shares"][0], v["shares"][3]], v["iterations"])
    assert k.id == v["ids"][1] and Z.open_record(v["record"], k) == v["content"]


@needs_js
@pytest.mark.parametrize("split,iterations", [(True, 1000), (False, 600000)])
def test_browser_opens_python_format2(split, iterations):
    phrase = Z.new_phrase()
    s = Z.seal_vault(phrase, CONTENT, split=split, iterations=iterations)
    assert s.record["fmt"] == 2 and s.record["wraps"]["frase"]["kdf"]["iter"] == iterations
    out = run_node("open_vault.mjs", {"record": s.record, "phrase": phrase, "iterations": iterations, "ids": s.ids})
    assert out["content"] == CONTENT and out["id"] == s.ids[0]
    if split:
        out = run_node("open_vault.mjs", {"record": s.record, "shares": [s.shares[1], s.shares[2]], "iterations": iterations, "ids": s.ids})
        assert out["content"] == CONTENT and out["id"] == s.ids[1]


def test_record_shape_matches_what_the_worker_accepts():
    s = Z.seal_vault(Z.new_phrase(), CONTENT, split=True, iterations=600000, id_iterations=1000)
    r = s.record
    assert set(r) == {"v", "fmt", "expiresAt", "body", "wraps"} and r["v"] == 2 and r["fmt"] == 2
    assert set(r["wraps"]) == {"frase", "partes"} and len(s.shares) == 4
    for w in r["wraps"].values():
        assert set(w) == {"iv", "ct", "kdf"} and set(w["kdf"]) == {"alg", "iter", "salt"}
        assert len(Z.b64d(w["kdf"]["salt"])) == 16 and len(Z.b64d(w["iv"])) == 12 and len(Z.b64d(w["ct"])) == 48
    exp = datetime.fromisoformat(r["expiresAt"].replace("Z", "+00:00"))
    assert 5 * 365 <= (exp - datetime.now(timezone.utc)).days <= 5 * 366
    assert all(len(i) == 40 for i in s.ids) and s.ids[0] != s.ids[1]


def test_aad_binds_expiry_and_kdf_parameters():
    phrase = Z.new_phrase()
    s = Z.seal_vault(phrase, CONTENT, iterations=1000)
    key = Z.lookup_from_phrase(phrase, 1000)
    forged = json.loads(json.dumps(s.record)); forged["expiresAt"] = "2099-01-01T00:00:00.000Z"
    with pytest.raises(InvalidTag):
        Z.open_record(forged, key)
    with pytest.raises(ValueError):
        f2 = json.loads(json.dumps(s.record)); f2["wraps"]["frase"]["kdf"]["iter"] = 10**9; Z.open_record(f2, key)
    with pytest.raises(ValueError):
        f3 = json.loads(json.dumps(s.record)); del f3["fmt"]; Z.open_record(f3, key)


def test_input_errors_have_the_browser_codes():
    p = Z.new_phrase().split()
    with pytest.raises(Z.ZibInputError) as e:
        Z.check_phrase(" ".join(p[:8] + ["xyzzy"]))
    assert e.value.code == "palavra"
    with pytest.raises(Z.ZibInputError) as e:
        Z.check_phrase(" ".join(p[:7]))
    assert e.value.code == "contagem" and e.value.extra["n"] == 7
    wrong = next(w for w in Z.WORDS if w != p[8])
    with pytest.raises(Z.ZibInputError) as e:
        Z.check_phrase(" ".join(p[:8] + [wrong]))
    assert e.value.code == "verificacao"
    assert Z.check_phrase(" ".join(w.upper() for w in p))[0] == 2  # case/accents tolerated
    s = Z.seal_vault(" ".join(p), CONTENT, split=True, iterations=1000)
    v1 = vector("js-f1.json")
    with pytest.raises(Z.ZibInputError) as e:
        Z.lookup_from_shares([s.shares[0], v1["shares"][1]], 1000)
    assert e.value.code == "mistura"
    # Format-2 parts carry 7 check bits, so one word change is accepted about 1/128 of the time.
    # Keep substituting until the part is rejected, then assert the browser error code.
    sw = s.shares[0].split()
    orig, err = sw[5], None
    for w in Z.WORDS:
        if w == orig:
            continue
        sw[5] = w
        try:
            Z.words_to_share(" ".join(sw))
        except Z.ZibInputError as e:
            err = e
            break
    assert err is not None and err.code in ("verificacao", "parte")
    with pytest.raises(Z.ZibInputError):
        Z.lookup_from_shares([s.shares[0], s.shares[0]], 1000)
    with pytest.raises(ValueError):
        Z.seal_vault(v1["phrase"], CONTENT)  # new vaults need the 9-word phrase


def test_key_repr_hides_secrets():
    phrase = Z.new_phrase()
    k = Z.lookup_from_phrase(phrase, 1000)
    assert phrase.split()[0] not in repr(k) and k.secret not in repr(k)
