import test from 'node:test'; import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as Z from '../public/zib-crypto.js';
import worker, { POW_BITS, POW_TTL_MS, API_MAX_RECORD, SECURITY_HEADERS, issueChallenge, verifyPow, leadingZeroBits } from '../worker/worker.js';
const IT = 1000, BITS = 8, SECRET = 'segredo-de-teste';
const content = { carta: 'Cofre enviado pela API v1.', ficheiros: [] };
function limiter(limit) { const n = new Map(); return { limit: async ({ key }) => { const v = (n.get(key) || 0) + 1; n.set(key, v); return { success: v <= limit }; } }; }
function env(extra = {}) {
  const store = new Map();
  return { store, env: { ZIB_DEV: '1', ZIB_KDF_MIN_ITER: String(IT), ZIB_POW_SECRET: SECRET, ZIB_POW_BITS_DEV: String(BITS),
    ZIB_KV: { get: async k => store.get(k) ?? null, put: async (k, v) => store.set(k, v) },
    ZIB_RL_WRITE: limiter(50), ZIB_RL_READ: limiter(200), ZIB_RL_API: limiter(50), ...extra } };
}
// Cliente de referência (igual ao do pacote Python): SHA-256(challenge + "." + hex(SHA-256(body)) + "." + nonce).
function solve(challenge, body, bits) {
  const bh = createHash('sha256').update(body).digest('hex');
  for (let n = 0; ; n++) { const d = createHash('sha256').update(`${challenge}.${bh}.${n}`).digest(); if (leadingZeroBits(d) >= bits) return String(n); }
}
const getChallenge = async (e) => (await worker.fetch(new Request('http://x/api/v1/challenge'), e)).json();
const post = (e, body, h = {}) => worker.fetch(new Request('http://x/api/v1/vault', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body }), e);
async function sealed(opts = {}) { const phrase = await Z.newPhrase(); return { phrase, ...(await Z.sealVault(phrase, content, { iterations: IT, ...opts })) }; }

test('API v1: desafio assinado, com validade, dificuldade e cabeçalhos de segurança', async () => {
  const { env: e } = env();
  const r = await worker.fetch(new Request('http://x/api/v1/challenge'), e);
  assert.equal(r.status, 200); assert.equal(r.headers.get('x-frame-options'), 'DENY'); assert.equal(r.headers.get('cache-control'), 'no-store');
  const c = await r.json();
  assert.equal(c.bits, BITS); assert.equal(c.maxBytes, API_MAX_RECORD); assert.match(c.challenge, /^[\w-]+\.[\w-]+$/);
  const ms = Date.parse(c.expiresAt) - Date.now(); assert.ok(ms > 9 * 60e3 && ms <= POW_TTL_MS);
  assert.equal(POW_BITS, 23); assert.ok(API_MAX_RECORD < 20 * 1024 * 1024);
});
test('API v1: com prova de trabalho grava (formato 2) e o GET /api/v1/vault/{id} devolve; o cliente abre', async () => {
  const { env: e, store } = env();
  const { phrase, record, ids } = await sealed({ split: true });
  const body = JSON.stringify({ ids, record });
  const { challenge } = await getChallenge(e);
  const r = await post(e, body, { 'x-zib-pow-challenge': challenge, 'x-zib-pow-nonce': solve(challenge, body, BITS) });
  assert.equal(r.status, 200, await r.clone().text()); assert.equal(r.headers.get('content-security-policy').includes("frame-ancestors 'none'"), true);
  assert.equal([...store.keys()].filter(k => k.startsWith('v:')).length, 2);   // + a chave stats: dos contadores agregados
  const g = await (await worker.fetch(new Request('http://x/api/v1/vault/' + ids[0]), e)).json();
  assert.deepEqual(await Z.openRecord(g.record, await Z.lookupFromPhrase(phrase, IT), 'frase'), content);
  // A mesma solução outra vez: 409 (uso único na prática).
  assert.equal((await post(e, body, { 'x-zib-pow-challenge': challenge, 'x-zib-pow-nonce': solve(challenge, body, BITS) })).status, 409);
});
test('API v1: sem prova, prova errada, prova de outro corpo, desafio forjado ou expirado → 403', async () => {
  const { env: e, store } = env();
  const a = await sealed(), b = await sealed();
  const bodyA = JSON.stringify({ ids: a.ids, record: a.record }), bodyB = JSON.stringify({ ids: b.ids, record: b.record });
  const { challenge } = await getChallenge(e);
  const code = async (r) => [r.status, (await r.json()).code];
  assert.deepEqual(await code(await post(e, bodyA)), [403, 'pow_required']);
  let bad = 0; while (leadingZeroBits(createHash('sha256').update(`${challenge}.${createHash('sha256').update(bodyA).digest('hex')}.${bad}`).digest()) >= BITS) bad++;
  assert.deepEqual(await code(await post(e, bodyA, { 'x-zib-pow-challenge': challenge, 'x-zib-pow-nonce': String(bad) })), [403, 'pow_invalid']);
  const nB = solve(challenge, bodyB, BITS);  // solução de B não serve para A
  if (leadingZeroBits(createHash('sha256').update(`${challenge}.${createHash('sha256').update(bodyA).digest('hex')}.${nB}`).digest()) < BITS)
    assert.deepEqual(await code(await post(e, bodyA, { 'x-zib-pow-challenge': challenge, 'x-zib-pow-nonce': nB })), [403, 'pow_invalid']);
  const forged = (await issueChallenge('outro-segredo', Date.now(), BITS)).challenge;
  assert.deepEqual(await code(await post(e, bodyA, { 'x-zib-pow-challenge': forged, 'x-zib-pow-nonce': solve(forged, bodyA, BITS) })), [403, 'pow_invalid']);
  const old = (await issueChallenge(SECRET, Date.now() - POW_TTL_MS - 1000, BITS)).challenge;
  assert.deepEqual(await code(await post(e, bodyA, { 'x-zib-pow-challenge': old, 'x-zib-pow-nonce': solve(old, bodyA, BITS) })), [403, 'pow_expired']);
  const easy = (await issueChallenge(SECRET, Date.now(), 2)).challenge;   // dificuldade abaixo do mínimo
  assert.deepEqual(await code(await post(e, bodyA, { 'x-zib-pow-challenge': easy, 'x-zib-pow-nonce': solve(easy, bodyA, 2) })), [403, 'pow_invalid']);
  assert.equal(store.size, 0);
  // Em produção (sem ZIB_DEV), a dificuldade baixa de dev não é aceite.
  assert.equal(await verifyPow(SECRET, challenge, solve(challenge, bodyA, BITS), new TextEncoder().encode(bodyA), Date.now()), 'pow_invalid');
});
test('API v1: validações de formato 2 iguais às do sítio (formato 1, campos a mais, validade errada → 400)', async () => {
  const { env: e } = env();
  const send = async (payload) => { const body = JSON.stringify(payload); const { challenge } = await getChallenge(e);
    return (await post(e, body, { 'x-zib-pow-challenge': challenge, 'x-zib-pow-nonce': solve(challenge, body, BITS) })).status; };
  const v = await sealed();
  const { fmt: _f, ...noFmt } = v.record;
  assert.equal(await send({ ids: v.ids, record: noFmt }), 400);
  assert.equal(await send({ ids: v.ids, record: { ...v.record, contact: 'x@y.pt' } }), 400);
  assert.equal(await send({ ids: v.ids, record: v.record, turnstile: 'x' }), 400);
  assert.equal(await send({ ids: v.ids, record: { ...v.record, expiresAt: new Date(Date.now() + 864e5).toISOString() } }), 400);
  assert.equal(await send({ ids: v.ids, record: v.record }), 200);
});
test('API v1: limite de tamanho menor do que o do sítio (413) e Rate Limiting próprio (429)', async () => {
  const { env: e } = env({ ZIB_RL_API: limiter(2) });
  const big = 'x'.repeat(API_MAX_RECORD + 10);
  assert.equal((await post(e, big, { 'content-length': String(big.length) })).status, 413);
  const results = [];
  for (let i = 0; i < 3; i++) { const v = await sealed(); const body = JSON.stringify({ ids: v.ids, record: v.record }); const { challenge } = await getChallenge(e);
    results.push((await post(e, body, { 'x-zib-pow-challenge': challenge, 'x-zib-pow-nonce': solve(challenge, body, BITS), 'cf-connecting-ip': '9.9.9.9' })).status); }
  assert.deepEqual(results, [200, 200, 429]);
});
test('API v1 fail-closed: sem ZIB_POW_SECRET (sempre) ou sem ZIB_RL_API/ZIB_RL_READ (fora de dev) → 503', async () => {
  const base = env().env;
  const v = await sealed(); const body = JSON.stringify({ ids: v.ids, record: v.record });
  const { ZIB_POW_SECRET: _s, ...noSecret } = base;
  assert.equal((await worker.fetch(new Request('http://x/api/v1/challenge'), noSecret)).status, 503);
  assert.equal((await post(noSecret, body)).status, 503);
  const prod = { ...base }; delete prod.ZIB_DEV; delete prod.ZIB_POW_BITS_DEV;
  for (const drop of ['ZIB_RL_API', 'ZIB_RL_READ']) { const e = { ...prod }; delete e[drop]; assert.equal((await post(e, body)).status, 503, drop); }
  // Produção completa, sem prova: 403; o desafio sai com a dificuldade real.
  assert.equal((await post(prod, body)).status, 403);
  assert.equal((await (await worker.fetch(new Request('http://x/api/v1/challenge'), prod)).json()).bits, POW_BITS);
  // O sítio continua a exigir Turnstile (a API v1 não abre o /api/vault).
  const site = await worker.fetch(new Request('http://x/api/vault', { method: 'POST', body }), { ...prod, TURNSTILE_SECRET: 't', ZIB_RL_WRITE: limiter(9) });
  assert.equal(site.status, 403); assert.equal((await site.json()).code, 'turnstile_failed');
  for (const [k, val] of Object.entries(SECURITY_HEADERS)) assert.equal((await post(noSecret, body)).headers.get(k), val);
});
