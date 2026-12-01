"""Property / fuzz tests for the cipher (Hypothesis). Uses 1000 KDF iterations; not a substitute for a review."""
from itertools import combinations

import pytest
from cryptography.exceptions import InvalidTag
from hypothesis import given, settings, strategies as st

from zib_vault import crypto as Z

IT = 1000
# Keep examples modest: each seal does several PBKDF2-1000 runs.
S = settings(max_examples=40, deadline=None)


@S
@given(st.binary(min_size=0, max_size=4096), st.binary(min_size=0, max_size=64))
def test_aes_gcm_roundtrip_and_aad_is_bound(plain, aad):
    key = Z.secrets.token_bytes(32)
    blob = Z.aes_encrypt(key, plain, aad)
    assert Z.aes_decrypt(key, blob, aad) == plain
    if aad != b"":
        with pytest.raises(InvalidTag):
            Z.aes_decrypt(key, blob, aad + b"x")
    ct = bytearray(Z.b64d(blob["ct"]))
    if not ct:
        return
    ct[0] ^= 1
    with pytest.raises(InvalidTag):
        Z.aes_decrypt(key, {"iv": blob["iv"], "ct": Z.b64e(bytes(ct))}, aad)


@S
@given(st.binary(min_size=16, max_size=16))
def test_shamir_every_pair_recovers_and_one_share_does_not(secret):
    shares = Z.shamir_split(secret, 4, 2)
    for a, b in combinations(shares, 2):
        assert Z.shamir_combine([a, b]) == secret
    recovered = Z.shamir_combine([shares[0]])
    assert recovered != secret or secret == b"\x00" * 16


@S
@given(st.text(max_size=400), st.binary(min_size=0, max_size=32))
def test_format2_seal_open_and_tampered_tag_is_rejected(carta, blob):
    phrase = Z.new_phrase()
    ficheiros = []
    if blob:
        ficheiros = [{"nome": "f.bin", "tipo": "application/octet-stream", "dados": Z.b64e(blob)}]
    content = {"carta": carta, "ficheiros": ficheiros}
    s = Z.seal_vault(phrase, content, split=True, iterations=IT)
    key = Z.lookup_from_phrase(phrase, IT)
    assert Z.open_record(s.record, key) == content
    k2 = Z.lookup_from_shares([s.shares[1], s.shares[2]], IT)
    assert Z.open_record(s.record, k2) == content
    forged = {**s.record, "body": {**s.record["body"], "ct": Z.b64e(bytes([Z.b64d(s.record["body"]["ct"])[0] ^ 1]) + Z.b64d(s.record["body"]["ct"])[1:])}}
    with pytest.raises(InvalidTag):
        Z.open_record(forged, key)


@S
@given(st.integers(min_value=0, max_value=8))
def test_wrong_check_word_is_rejected(idx_shift):
    phrase = Z.new_phrase()
    words = phrase.split()
    subs = [w for w in Z.WORDS if w != words[8]]
    bad = words[:8] + [subs[idx_shift % len(subs)]]
    with pytest.raises(Z.ZibInputError) as e:
        Z.check_phrase(" ".join(bad))
    assert e.value.code == "verificacao"
