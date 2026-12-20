import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Z from '../public/zib-crypto.js';
import worker, { countEvents, statsKey, STATS_DAILY_CAP, STATS_EVENTS } from '../worker/worker.js';
const HUMAN_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
function pageEnv() {
  const t = testEnv();
  t.env.ASSETS = { fetch: async (req) => {
    const p = new URL(req.url).pathname;
    if (p === '/' || p === '/index.html') return new Response('<!DOCTYPE html><html></html>', { headers: { 'content-type': 'text/html; charset=utf-8' } });
    if (p === '/app.js') return new Response('//', { headers: { 'content-type': 'text/javascript; charset=utf-8' } });
    return new Response('404', { status: 404 });
  } };
  return t;
}
const pageGet = (path, h = {}, method = 'GET') => new Request('http://x' + path, { method, headers: { accept: 'text/html', 'user-agent': HUMAN_UA, ...h } });
// Contadores agregados (17/12/2026): só totais por dia, sem id de cofre, IP, user-agent, cookies ou hora exata.
const IT = 1000;
const content = { carta: 'Carta de teste.', ficheiros: [] };
function memoryLimiter(limit) {
  const n = new Map();
  return { limit: async ({ key }) => { const v = (n.get(key) || 0) + 1; n.set(key, v); return { success: v <= limit }; } };
}
function testEnv(readLimit = 200) {
  const store = new Map();
  return { store, env: { ZIB_DEV: '1', ZIB_KDF_MIN_ITER: String(IT), ZIB_POW_SECRET: 'teste',
    ZIB_KV: { get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } },
    ZIB_RL_WRITE: memoryLimiter(50), ZIB_RL_READ: memoryLimiter(readLimit), ZIB_RL_API: memoryLimiter(50) } };
}
const stats = (store) => JSON.parse(store.get(statsKey(Date.now())) || '{}');
const post = (b, h = {}) => new Request('http://x/api/vault', { method: 'POST', headers: h, body: JSON.stringify(b) });
const count = (b, h = {}) => new Request('http://x/api/count', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: typeof b === 'string' ? b : JSON.stringify(b) });
const seal = async (split = false) => { const phrase = await Z.newPhrase(); return { phrase, ...(await Z.sealVault(phrase, content, { iterations: IT, split })) }; };

test('contadores: cofres criados por língua e com acesso repartido; só depois de gravar', async () => {
  const { env, store } = testEnv();
  const a = await seal(), b = await seal(true), c = await seal(), d = await seal();
  assert.equal((await worker.fetch(post({ ids: a.ids, record: a.record, lang: 'pt' }), env)).status, 200);
  assert.equal((await worker.fetch(post({ ids: b.ids, record: b.record, lang: 'fr' }), env)).status, 200);
  assert.equal((await worker.fetch(post({ ids: c.ids, record: c.record, lang: 'en' }), env)).status, 200);
  assert.equal((await worker.fetch(post({ ids: d.ids, record: d.record, lang: '<script>' }), env)).status, 200);
  assert.equal((await worker.fetch(post({ ids: a.ids, record: a.record, lang: 'pt' }), env)).status, 409);   // repetido: não conta
  assert.equal((await worker.fetch(post({ ids: ['zz'], record: a.record, lang: 'pt' }), env)).status, 400);  // inválido: não conta
  const s = stats(store);
  assert.deepEqual({ pt: s['created.pt'], en: s['created.en'], fr: s['created.fr'], outro: s['created.outro'], shares: s['created.shares'] },
    { pt: 1, en: 1, fr: 1, outro: 1, shares: 1 });
  assert.equal(b.ids.length, 2);
});
test('contadores: aberturas com frase, com partes e sem indicação; 404 não conta', async () => {
  const { env, store } = testEnv();
  const v = await seal(true);
  assert.equal((await worker.fetch(post({ ids: v.ids, record: v.record, lang: 'pt' }), env)).status, 200);
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + v.ids[0] + '?via=f'), env)).status, 200);
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + v.ids[1] + '?via=p'), env)).status, 200);
  assert.equal((await worker.fetch(new Request('http://x/api/v1/vault/' + v.ids[0]), env)).status, 200);
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + 'f'.repeat(40) + '?via=f'), env)).status, 404);
  const s = stats(store);
  assert.deepEqual([s['opened.frase'], s['opened.partes'], s['opened.outro']], [1, 1, 1]);
});
test('contadores: POST /api/count só aceita copy e print, responde sempre 204 e respeita o Rate Limiting', async () => {
  const { env, store } = testEnv(3);
  for (const b of [{ e: 'copy' }, { e: 'print' }, { e: 'created.pt' }]) assert.equal((await worker.fetch(count(b), env)).status, 204);
  for (const b of [{ e: 'copy' }, '{lixo', { e: 'x'.repeat(400) }]) assert.equal((await worker.fetch(count(b), env)).status, 204);
  const s = stats(store);
  assert.equal(s.copy, 1); assert.equal(s.print, 1); assert.equal(s['created.pt'], undefined);
  const r = await worker.fetch(count({ e: 'copy' }), env);
  assert.equal(r.headers.get('content-security-policy')?.includes("default-src 'none'"), true);
  assert.equal(r.headers.get('set-cookie'), null);
});
test('contadores: fora de dev, sem Rate Limiting, o POST /api/count não escreve nada', async () => {
  const store = new Map();
  const env = { ZIB_KV: { get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } } };
  assert.equal((await worker.fetch(count({ e: 'copy' }), env)).status, 204);
  assert.equal(store.size, 0);
});
test('contadores: o registo só tem totais (sem ids, IP, user-agent ou horas) e para no teto diário', async () => {
  const { env, store } = testEnv(10000);
  const v = await seal();
  const h = { 'cf-connecting-ip': '203.0.113.7', 'user-agent': 'NavegadorTeste/1.0' };
  assert.equal((await worker.fetch(post({ ids: v.ids, record: v.record, lang: 'pt' }, h), env)).status, 200);
  await worker.fetch(new Request('http://x/api/vault/' + v.ids[0] + '?via=f', { headers: h }), env);
  await worker.fetch(count({ e: 'copy' }, h), env);
  const keys = [...store.keys()].filter(k => !k.startsWith('v:'));
  assert.deepEqual(keys, [statsKey(Date.now())]);
  assert.match(keys[0], /^stats:\d{4}-\d{2}-\d{2}$/);
  const raw = store.get(keys[0]);
  for (const bad of [v.ids[0], '203.0.113', 'NavegadorTeste', 'T0', ':00']) assert.ok(!raw.includes(bad), bad);
  const s = JSON.parse(raw);
  for (const k of Object.keys(s)) assert.ok(k === '_w' || STATS_EVENTS.includes(k), k);
  for (const val of Object.values(s)) assert.equal(typeof val, 'number');
  // Teto diário: depois de STATS_DAILY_CAP escritas, deixa de escrever (protege as escritas grátis do KV).
  for (let i = 0; i < STATS_DAILY_CAP + 20; i++) await countEvents(env, ['print']);
  assert.equal(JSON.parse(store.get(keys[0]))._w, STATS_DAILY_CAP);
});
test('contadores: uma falha do KV não estraga a gravação nem a abertura', async () => {
  const { env, store } = testEnv();
  const kv = env.ZIB_KV;
  env.ZIB_KV = { get: async k => { if (k.startsWith('stats:')) throw new Error('kv'); return kv.get(k); },
    put: async (k, v, o) => { if (k.startsWith('stats:')) throw new Error('kv'); return kv.put(k, v, o); } };
  const v = await seal();
  assert.equal((await worker.fetch(post({ ids: v.ids, record: v.record, lang: 'pt' }), env)).status, 200);
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + v.ids[0] + '?via=f'), env)).status, 200);
  assert.ok(store.has('v:' + v.ids[0]));
});
test('contadores: em produção correm depois da resposta (ctx.waitUntil)', async () => {
  const { env, store } = testEnv();
  const pend = [];
  const r = await worker.fetch(count({ e: 'print' }), env, { waitUntil: (p) => pend.push(p) });
  assert.equal(r.status, 204); assert.equal(pend.length, 1);
  await Promise.all(pend);
  assert.equal(stats(store).print, 1);
});
test('contadores: visitas humanas à página principal por língua', async () => {
  const { env, store } = pageEnv();
  assert.equal((await worker.fetch(pageGet('/', { 'accept-language': 'pt-PT' }), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/', { 'accept-language': 'en-US' }), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/?lang=fr'), env)).status, 200);
  const s = stats(store);
  assert.deepEqual({ views: s.views, pt: s['views.pt'], en: s['views.en'], fr: s['views.fr'] },
    { views: 3, pt: 1, en: 1, fr: 1 });
});
test('contadores: bots, prefetch, HEAD, Accept sem HTML, /app.js e 404 não contam visitas', async () => {
  const { env, store } = pageEnv();
  for (const ua of ['curl/8.0', 'Wget/1.21', 'python-requests/2.31', 'Googlebot/2.1', 'Twitterbot/1.0',
    'facebookexternalhit/1.1', 'Slackbot-LinkExpanding 1.0', 'UptimeRobot/2.0', ''])
    assert.equal((await worker.fetch(pageGet('/', { 'user-agent': ua }), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/', {}, 'HEAD'), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/', { 'sec-purpose': 'prefetch' }), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/', { purpose: 'prefetch' }), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/', { accept: '*/*' }), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/app.js'), env)).status, 200);
  assert.equal((await worker.fetch(pageGet('/nao-existe'), env)).status, 404);
  const s = stats(store);
  assert.equal(s.views, undefined); assert.equal(s['views.pt'], undefined);
});
test('contadores: visitas usam ctx.waitUntil, mantêm CSP sem set-cookie e o KV em falha não impede HTTP 200', async () => {
  const { env, store } = pageEnv();
  const pend = [];
  const r = await worker.fetch(pageGet('/', { 'accept-language': 'pt-PT' }), env, { waitUntil: (p) => pend.push(p) });
  assert.equal(r.status, 200); assert.equal(pend.length, 1);
  assert.equal(r.headers.get('content-security-policy')?.includes("default-src 'none'"), true);
  assert.equal(r.headers.get('set-cookie'), null);
  await Promise.all(pend);
  assert.equal(stats(store).views, 1); assert.equal(stats(store)['views.pt'], 1);
  const kv = env.ZIB_KV;
  env.ZIB_KV = { get: async k => { if (k.startsWith('stats:')) throw new Error('kv'); return kv.get(k); },
    put: async (k, v, o) => { if (k.startsWith('stats:')) throw new Error('kv'); return kv.put(k, v, o); } };
  assert.equal((await worker.fetch(pageGet('/', { 'accept-language': 'en-US' }), env)).status, 200);
});
test('página: conta cópia e impressão, envia a língua e diz só frase/partes; sem cookies nem id do cofre no contador', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /conta\('print'\); window\.print\(\)/);
  assert.match(app, /conta\('copy'\)/);
  assert.match(app, /JSON\.stringify\(\{ ids, record, turnstile, lang \}\)/);
  assert.match(app, /\?via=' \+ \(which === 'partes' \? 'p' : 'f'\)/);
  assert.match(app, /credentials: 'omit'/);
  assert.ok(!/document\.cookie/.test(app));
  assert.match(app, /JSON\.stringify\(\{ e \}\)/);
});
