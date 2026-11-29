"""Client side of the Zib API v1 proof of work.

The Worker hands out a signed, expiring challenge. The client finds a decimal nonce such that
SHA-256(challenge + "." + hex(SHA-256(body)) + "." + nonce) starts with ``bits`` zero bits.
The solution is bound to the exact request body, so it cannot be reused for another vault.
"""
from __future__ import annotations

import hashlib


def leading_zero_bits(d: bytes) -> int:
    n = 0
    for b in d:
        if b == 0:
            n += 8
            continue
        return n + (8 - b.bit_length())
    return n


def solve(challenge: str, body: bytes, bits: int, max_tries: int = 1 << 34) -> str:
    if not 1 <= bits <= 40:
        raise ValueError("Unreasonable proof-of-work difficulty.")
    base = hashlib.sha256(f"{challenge}.{hashlib.sha256(body).hexdigest()}.".encode())
    prefix = base.copy
    full, rem = divmod(bits, 8)
    mask = (0xFF << (8 - rem)) & 0xFF
    zeros = bytes(full)
    for n in range(max_tries):
        h = prefix()
        h.update(str(n).encode())
        d = h.digest()
        if d[:full] == zeros and (rem == 0 or not d[full] & mask):
            return str(n)
    raise RuntimeError("No proof-of-work solution found.")


def check(challenge: str, body: bytes, nonce: str, bits: int) -> bool:
    d = hashlib.sha256(f"{challenge}.{hashlib.sha256(body).hexdigest()}.{nonce}".encode()).digest()
    return leading_zero_bits(d) >= bits
