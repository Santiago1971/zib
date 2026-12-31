# Reviewing Zib's format 2

Thanks for looking. This guide is for someone who wants to review the cryptography of [Zib](https://zibvault.org), a free, account-less vault that keeps an encrypted letter and a few small files for 5 years. The site is in **Beta** and under security review. This is a code-reading guide, not an audit report and not a guarantee.

To report a problem, do it **in private**, as described in [`SECURITY.md`](SECURITY.md). Please do not open a public issue for an unfixed problem.

## Scope

In scope: the format 2 record, the opening of format 1 records (read-only), the phrase and its check word, the 2-of-4 Shamir split, the associated data (AAD), and the lookup id. Two implementations must agree byte for byte:

| Piece | Browser (JavaScript) | Package (Python) |
|---|---|---|
| Constants, base64, word lists | `web/zib-crypto.js` (top), `web/wordlist.js` | `src/zib_vault/crypto.py` (top), `src/zib_vault/wordlist-pt.txt` |
| Phrase and check word | `newPhrase`, `checkPhrase`, `phraseCheckWord` | `new_phrase`, `check_phrase`, `_phrase_check_word` |
| Lookup id (format 2) | `deriveId2` | `derive_id2` |
| KEK from the record's KDF parameters | `deriveKek2`, `checkKdfParams` | `_kek2`, `check_kdf_params` |
| AAD | `aadBody2`, `aadWrap2` | `_aad_body2`, `_aad_wrap2` |
| AES-GCM | `aesEncrypt`, `aesDecrypt` | `aes_encrypt`, `aes_decrypt` |
| Shamir 2-of-4 and share words | `shamirSplit`, `shamirCombine`, `shareToWords`, `wordsToShare` | `shamir_split`, `shamir_combine`, `share_to_words`, `words_to_share` |
| Seal / open | `sealVault`, `lookupFromPhrase`, `lookupFromShares`, `openRecord` | `seal_vault`, `lookup_from_phrase`, `lookup_from_shares`, `open_record` |
| Format 1 (read-only) | `deriveFromSecret` | `derive_v1` |

The server (a Cloudflare Worker) and the full web page are in [`site/`](site/) since 17/12/2026: `site/worker/worker.js` (validation, fail-closed defences, security headers, proof of work for API v1, aggregated counters) and `site/public/` (the page, with `app.js`, `i18n.js` and the same `zib-crypto.js`). The Python client side is in `src/zib_vault/client.py` and `src/zib_vault/pow.py`. The frozen format 1 code is in `tests/fixtures/zib-crypto-v1.js`.

| Server piece | Where (`site/worker/worker.js`) |
|---|---|
| Record validation (format 2 only for writes, `iter >= 600 000`, 5-year `expiresAt`, no plaintext fields) | `validRecord`, `storeVault` |
| Fail-closed writes (no Turnstile secret or no rate limits outside dev: 503) | `writeDefencesMissing`, `apiDefencesMissing` |
| Proof of work for API v1 (stateless HMAC challenge bound to the body hash) | `issueChallenge`, `verifyPow` |
| Security headers on every response (CSP, nosniff, X-Frame-Options, Referrer-Policy, HSTS, COOP) | `SECURITY_HEADERS`, `secure` |
| Contact field dropped on write and on read | `withoutContact` |
| Aggregated daily counters (no ids, IPs, user agents, cookies or timestamps) | `countEvents`, `POST /api/count`, `GET /stats.json` |

## Design in one paragraph

A random 32-byte DEK encrypts the content (`{"carta": ..., "ficheiros": [...]}` as JSON) with AES-256-GCM. The DEK is wrapped under a KEK derived with PBKDF2-HMAC-SHA-256 (600 000 iterations in production) from the 9-word phrase, using a random 16-byte salt stored in the record. With the optional split, a random 16-byte secret `S` also wraps the DEK, and `S` is split 2-of-4 over GF(2^8); each share is written as 13 words. The server stores only the record, under a 160-bit lookup id derived from the same secret with a fixed domain salt (so the client can fetch the record before it knows the record's salt).

Record: `{ v: 2, fmt: 2, expiresAt, body: {iv, ct}, wraps: { frase: {iv, ct, kdf: {alg, iter, salt}}, partes?: {...} } }`.

## Threat model (short)

- **Server, network observer, or anyone with the stored data** sees ciphertext, IVs, KDF parameters, `expiresAt` and the lookup id. They should not be able to read content without the phrase, or two of the four shares, beyond brute force on the 88-bit phrase.
- **Someone who holds one share** learns nothing about `S` (Shamir). Two shares open the vault.
- **Someone who edits a stored record** (changes `expiresAt`, KDF parameters, swaps a wrap) should be detected by GCM, because those values are in the AAD.
- **Server operator (honest but curious)** also sees daily totals only (`stats:YYYY-MM-DD` in UTC: `vault_saved`, `card_shown`, `card_printed`, `card_downloaded`, `opened`). Nothing in them names a vault or a person; please check that this stays true in `countEvents`, `readStats`, `GET /stats.json`, and the page calls (`conta(...)` in `site/public/app.js` and `site/public/abrir.js`). The unchanged example letter is not counted. The offline opener makes no network requests.
- Out of scope: a compromised browser or computer, losing the phrase, someone who has the phrase. The server is trusted for availability only, and the page is trusted to serve the right JavaScript (the site uses SRI for its own files).

## Known reservations (where I would look first)

1. **Lookup id uses a fixed domain salt.** `id = hex(SHA-256(PBKDF2(secret, "zib/f2/id/<frase|partes>", iter, 256 bits)))[0:40]`. It must be derivable before the record is fetched, so it cannot use the per-vault salt. With 88 bits of entropy this should not give a practical shortcut, but it allows precomputation shared across vaults. The id and the KEK use different salts, so the id does not reveal the KEK.
2. **Own Shamir implementation** over GF(256) (polynomial 0x11b), 16 bytes, one random coefficient per byte, x = 1..4. It has not been reviewed by a specialist. Share words carry `0x10 | x`, 16 bytes, and 7 check bits.
3. **Check word.** Phrase word 9 is 11 bits of `SHA-256("zib/f2/frase" || 11 entropy bytes)`. It is a function of words 1-8, so it should neither add nor remove entropy; it catches a copy error with probability 2047/2048.
4. **AAD.** `zib/f2/conteudo|[2,2,expiresAt]` for the body and `zib/f2/dek|[2,2,expiresAt,"frase"|"partes",alg,iter,salt]` for each wrap. Check the canonical form (JSON array, fixed order, no spaces) and that nothing mutable is left outside the AAD.
5. **Migration 1 → 2.** There is no rewrite. Format 1 records (no `fmt`, 8-word phrase, fixed salt `zib-v2/<purpose>`, AAD `zib-v2/dek` and `zib-v2/conteudo`) are only opened, and new records are always format 2. Check that format 1 and 2 cannot be confused (`record.fmt`, share byte `hi` nibble, 8 vs 9 words).
6. **KDF.** PBKDF2 is not memory-hard. Argon2id has not been adopted because no small, audited WASM library has been chosen.
7. **Parameter bounds.** `checkKdfParams` accepts `1 <= iter <= 10 000 000` and 16-64 byte salts, so a forged record cannot hang the browser. The server enforces `iter >= 600 000` for new records.

## Running the tests

```bash
python -m pip install -e ".[test]"
python -m pytest -q tests/test_crypto.py tests/test_vectors_det.py tests/test_fuzz.py tests/test_pow.py tests/test_server.py
npm ci --prefix web
npm test --prefix web
npm test --prefix site   # Worker, page, headers, SRI, i18n, API v1, offline opener, counters (Node 22, no dependencies)
```

To check that production serves the code in this repository, compare the served files with `site/public/` (see `site/README.md`) and check the `integrity` values in the served `index.html`.

`tests/test_e2e_production.py` talks to the real server and is only run with `ZIB_E2E=1`; you do not need it. Tests that cross JavaScript and Python need Node.js (they are skipped without it). The deterministic vector is re-sealed by both implementations with a fixed random stream and compared byte for byte (`tests/test_vectors_det.py`; the stream is injected from outside, the cipher code is not changed for tests).

## One worked vector: `tests/vectors/det-f2.json`

Throwaway test data, not a real vault. It uses 1000 PBKDF2 iterations so it runs fast; production uses 600 000. Every value below was recomputed independently with Python's `hashlib` and `cryptography`, and the vector is also opened by `web/zib-crypto.js` in the test suite.

**Inputs**

- `phrase` = `anomalia inativo avante milhar campanha cursar escrita piranha libido`
- `expiresAt` = `2031-11-30T12:00:00.000Z`, `iterations` = 1000
- `record.wraps.frase.kdf.salt` = `krDR3v9OT3EVoKgkklmojg==` (hex `92b0d1deff4e4f7115a0a8249259a88e`)

**Step 1, check word.** Word indices in the list: 142, 1030, 221, 1274, 373, 551, 738, 1512 (words 1-8), 1158 (word 9). The 8 indices as 11-bit groups give 88 bits = 11 bytes `11d0186ecfa2ea89d715e8`. `SHA-256("zib/f2/frase" || those 11 bytes)` starts with `90dd4590...`; the top 11 bits are 1158 = `libido`, which equals word 9. The phrase is accepted.

**Step 2, secret.** The 9 normalised words joined with single spaces (UTF-8).

**Step 3, lookup id.** `PBKDF2-SHA256(secret, "zib/f2/id/frase", 1000, 32 bytes)` = `706192b8a328c22f59efed269371c7b9fee9ae5af598d382ad7d34f9e6917644`. `SHA-256` of that, first 40 hex characters = `fbdd5e04e12111b276e1abe6e92d9a1be62c19d5`, which is `ids[0]` in the file.

**Step 4, KEK.** `PBKDF2-SHA256(secret, salt, 1000, 32 bytes)` = `17311e8e7c2eb91fd9106aeeac9bea0d20494ffb6456be54b9770fc098a97293`.

**Step 5, unwrap the DEK.** AES-256-GCM with the KEK, IV `44aeb6e87203f2013921a78f` (base64 `RK626HID8gE5IaeP`), ciphertext+tag = 48 bytes (32 + 16) from `wraps.frase.ct`, and this AAD (UTF-8):

```
zib/f2/dek|[2,2,"2031-11-30T12:00:00.000Z","frase","PBKDF2-SHA256",1000,"krDR3v9OT3EVoKgkklmojg=="]
```

Output, the DEK: `96d6ae4d6f4138b1710ace8537f58f7bbd92d9a207f60f11df529b768ee1ca66`, equal to `rng.dek` in the file.

**Step 6, open the body.** AES-256-GCM with the DEK, IV from `body.iv` (`GJkoWJN+FX09bo2X`), ciphertext from `body.ct`, AAD `zib/f2/conteudo|[2,2,"2031-11-30T12:00:00.000Z"]`. Output: 153 bytes of JSON, equal to the `content` field:

```
{"carta":"Carta determinística de teste: ação, ñ, 中文, 🌳.","ficheiros":[{"nome":"a.bin","tipo":"application/octet-stream","dados":"AAEC/w=="}]}
```

**Negative check.** Changing the year in the wrap's AAD from `2031` to `2032` makes the GCM tag check fail (`InvalidTag`), which is what binds `expiresAt` and the KDF parameters to the wrap.

The same file also has the 4 shares and the second lookup id (`ids[1]`, for the `partes` wrap): any 2 of the 4 shares open the record, 1 does not (`test_python_opens_deterministic_browser_vault_with_phrase_and_every_pair`).
