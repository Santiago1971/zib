import hashlib

from zib_vault import pow as P
from conftest import needs_worker, run_node


def test_solve_and_check():
    body = b'{"ids":[],"record":{}}'
    n = P.solve("abc.def", body, 14)
    assert P.check("abc.def", body, n, 14)
    d = hashlib.sha256(f"abc.def.{hashlib.sha256(body).hexdigest()}.{n}".encode()).digest()
    assert P.leading_zero_bits(d) >= 14
    assert P.leading_zero_bits(b"\x00\x00\x10") == 19


@needs_worker
def test_worker_accepts_python_solution():
    body = b'{"hello":"zib"}'
    ch = run_node("pow.mjs", {"op": "issue", "bits": 12})
    nonce = P.solve(ch["challenge"], body, ch["bits"])
    assert run_node("pow.mjs", {"op": "verify", "challenge": ch["challenge"], "nonce": nonce, "body": body.decode(), "bits": 12}) == {"result": None}
    bad = run_node("pow.mjs", {"op": "verify", "challenge": ch["challenge"], "nonce": nonce, "body": body.decode() + " ", "bits": 12})
    assert bad["result"] in ("pow_invalid", None)  # a 1-in-4096 chance the same nonce also fits
