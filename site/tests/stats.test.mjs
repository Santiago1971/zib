import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Z from '../public/zib-crypto.js';
import { STRINGS } from '../public/i18n.js';
import worker, { countEvents, statsKey, STATS_DAILY_CAP, STATS_EVENTS, STATS_CLIENT_EVENTS, readStats } from '../worker/worker.js';

const HUMAN_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const BROWSER = { accept: '*/*', 'user-agent': HUMAN_UA, 'accept-language': 'pt-PT' };
const IT = 1000;
const content = { carta: 'Carta de teste.', ficheiros: [] };

function memoryLimiter(limit) {
  const n = new Map();
  return { limit: async ({ key }) => { const v = (n.get(key) || 0) + 1; n.set(key, v); return { success: v <= limit }; } };
}
function memoryKv(store) {
  return {
    get: async k => store.get(k) ?? null,
    put: async (k, v) => { store.set(k, v); },
    list: async ({ prefix } = {}) => ({ keys: [...store.keys()].filter(k => !prefix || k.startsWith(prefix)).map(name => ({ name })), list_complete: true }),
  };
}
function testEnv(readLimit = 200) {
  const store = new Map();
  return { store, env: { ZIB_DEV: '1', ZIB_KDF_MIN_ITER: String(IT), ZIB_POW_SECRET: 'teste',
    ZIB_KV: memoryKv(store),
    ZIB_RL_WRITE: memoryLimiter(50), ZIB_RL_READ: memoryLimiter(readLimit), ZIB_RL_API: memoryLimiter(50) } };
}
const stats = (store) => JSON.parse(store.get(statsKey(Date.now())) || '{}');
const post = (b, h = {}) => new Request('http://x/api/vault', { method: 'POST', headers: h, body: JSON.stringify(b) });
const count = (b, h = {}) => new Request('http://x/api/count', { method: 'POST', headers: { 'content-type': 'application/json', ...BROWSER, ...h }, body: typeof b === 'string' ? b : JSON.stringify(b) });
const seal = async (split = false) => { const phrase = await Z.newPhrase(); return { phrase, ...(await Z.sealVault(phrase, content, { iterations: IT, split })) }; };

test('contadores: lista fechada de eventos; o resto é rejeitado', async () => {
  assert.deepEqual(STATS_EVENTS, ['vault_saved', 'card_shown', 'card_printed', 'card_downloaded', 'opened']);
  assert.deepEqual(STATS_CLIENT_EVENTS, STATS_EVENTS);
  const { env, store } = testEnv();
  for (const e of STATS_EVENTS) assert.equal((await worker.fetch(count({ e }), env)).status, 204);
  for (const b of [{ e: 'copy' }, { e: 'print' }, { e: 'views' }, { e: 'created.pt' }, { e: 'opened.frase' }, { e: 'vault_saved', ip: '1.1.1.1' }, '{lixo', { e: 'x'.repeat(400) }])
    assert.equal((await worker.fetch(count(b), env)).status, 204);
  const s = stats(store);
  for (const e of STATS_EVENTS) assert.equal(s[e], 1, e);
  assert.equal(s.copy, undefined); assert.equal(s.print, undefined); assert.equal(s.views, undefined);
  assert.equal(s['created.pt'], undefined);
});

test('contadores: ausência de dados pessoais guardados', async () => {
  const { env, store } = testEnv(10000);
  const v = await seal();
  const h = { 'cf-connecting-ip': '203.0.113.7', 'user-agent': HUMAN_UA, referer: 'https://exemplo.invalid/x', cookie: 'sid=abc' };
  assert.equal((await worker.fetch(post({ ids: v.ids, record: v.record, lang: 'pt' }, h), env)).status, 200);
  await worker.fetch(new Request('http://x/api/vault/' + v.ids[0] + '?via=f', { headers: h }), env);
  await worker.fetch(count({ e: 'vault_saved' }, h), env);
  await worker.fetch(count({ e: 'card_shown' }, h), env);
  const keys = [...store.keys()].filter(k => !k.startsWith('v:'));
  assert.deepEqual(keys, [statsKey(Date.now())]);
  assert.match(keys[0], /^stats:\d{4}-\d{2}-\d{2}$/);
  const raw = store.get(keys[0]);
  for (const bad of [v.ids[0], '203.0.113', 'Mozilla', 'Chrome', 'exemplo.invalid', 'sid=abc', 'T0', ':00', 'carta', 'Carta de teste'])
    assert.ok(!raw.includes(bad), bad);
  const s = JSON.parse(raw);
  for (const k of Object.keys(s)) assert.ok(k === '_w' || STATS_EVENTS.includes(k), k);
  for (const val of Object.values(s)) assert.equal(typeof val, 'number');
});

test('contadores: bots e pedidos sem cabeçalhos de browser não incrementam', async () => {
  const { env, store } = testEnv();
  for (const h of [{ 'user-agent': 'curl/8.0', accept: '*/*' }, { 'user-agent': '', accept: '*/*' },
    { 'user-agent': HUMAN_UA }, { accept: '*/*' }, { 'user-agent': 'Googlebot/2.1', accept: '*/*' },
    { 'user-agent': HUMAN_UA, accept: '*/*', 'sec-purpose': 'prefetch' }]) {
    const headers = { 'content-type': 'application/json', ...h };
    assert.equal((await worker.fetch(new Request('http://x/api/count', { method: 'POST', headers, body: JSON.stringify({ e: 'vault_saved' }) }), env)).status, 204);
  }
  assert.equal(store.size, 0);
});

test('contadores: POST /api/count responde sempre 204, respeita o Rate Limiting e não põe cookies', async () => {
  const { env, store } = testEnv(3);
  for (const e of ['card_printed', 'card_downloaded', 'opened']) assert.equal((await worker.fetch(count({ e }), env)).status, 204);
  const s = stats(store);
  assert.equal(s.card_printed, 1); assert.equal(s.card_downloaded, 1); assert.equal(s.opened, 1);
  const r = await worker.fetch(count({ e: 'opened' }), env);
  assert.equal(r.status, 204);
  assert.equal(r.headers.get('content-security-policy')?.includes("default-src 'none'"), true);
  assert.equal(r.headers.get('set-cookie'), null);
  assert.equal(stats(store).opened, 1);
});

test('contadores: fora de dev, sem Rate Limiting, o POST /api/count não escreve nada', async () => {
  const store = new Map();
  const env = { ZIB_KV: memoryKv(store) };
  assert.equal((await worker.fetch(count({ e: 'card_shown' }), env)).status, 204);
  assert.equal(store.size, 0);
});

test('contadores: teto diário e falha do KV não estragam o sítio', async () => {
  const { env, store } = testEnv(10000);
  const key = statsKey(Date.now());
  for (let i = 0; i < STATS_DAILY_CAP + 20; i++) await countEvents(env, ['card_printed']);
  assert.equal(JSON.parse(store.get(key))._w, STATS_DAILY_CAP);
  const kv = env.ZIB_KV;
  env.ZIB_KV = { get: async k => { if (k.startsWith('stats:')) throw new Error('kv'); return kv.get(k); },
    put: async (k, v, o) => { if (k.startsWith('stats:')) throw new Error('kv'); return kv.put(k, v, o); },
    list: kv.list };
  const v = await seal();
  assert.equal((await worker.fetch(post({ ids: v.ids, record: v.record, lang: 'pt' }), env)).status, 200);
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + v.ids[0]), env)).status, 200);
  assert.ok(store.has('v:' + v.ids[0]));
  const missing = { ZIB_DEV: '1', ZIB_RL_READ: memoryLimiter(50) };
  assert.equal((await worker.fetch(count({ e: 'opened' }), missing)).status, 204);
});

test('contadores: em produção correm depois da resposta (ctx.waitUntil)', async () => {
  const { env, store } = testEnv();
  const pend = [];
  const r = await worker.fetch(count({ e: 'card_printed' }), env, { waitUntil: (p) => pend.push(p) });
  assert.equal(r.status, 204); assert.equal(pend.length, 1);
  await Promise.all(pend);
  assert.equal(stats(store).card_printed, 1);
});

test('/stats.json: só leitura, totais por dia, sem dados pessoais, cache curta', async () => {
  const { env, store } = testEnv();
  await worker.fetch(count({ e: 'vault_saved' }), env);
  await worker.fetch(count({ e: 'opened' }), env);
  const r = await worker.fetch(new Request('http://x/stats.json'), env);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('cache-control') || '', /max-age=60/);
  assert.equal(r.headers.get('set-cookie'), null);
  const body = await r.json();
  assert.equal(body.timezone, 'UTC');
  assert.deepEqual(body.events, STATS_EVENTS);
  assert.equal(body.days.length, 1);
  assert.equal(body.days[0].date, statsKey(Date.now()).slice(6));
  assert.equal(body.days[0].vault_saved, 1);
  assert.equal(body.days[0].opened, 1);
  assert.equal(body.days[0]._w, undefined);
  const raw = JSON.stringify(body);
  for (const bad of ['203.0.113', 'Mozilla', 'cookie', 'user-agent']) assert.ok(!raw.toLowerCase().includes(bad.toLowerCase()), bad);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
    const w = await worker.fetch(new Request('http://x/stats.json', { method, body: method === 'DELETE' ? undefined : '{}' }), env);
    assert.equal(w.status, 405, method);
  }
  assert.equal(stats(store).vault_saved, 1);
  const head = await worker.fetch(new Request('http://x/stats.json', { method: 'HEAD' }), env);
  assert.equal(head.status, 200);
  const empty = await readStats({});
  assert.deepEqual(empty.days, []);
});

test('página: ignora o exemplo inalterado; conta Guardar, cartão e /abrir; sem cookies; abridor offline sem pedidos', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  const abrir = fs.readFileSync(new URL('../public/abrir.js', import.meta.url), 'utf8');
  const offline = fs.readFileSync(new URL('../public/zib-abrir-offline.html', import.meta.url), 'utf8');
  const offlineSrc = fs.readFileSync(new URL('../offline/abrir-zib.html', import.meta.url), 'utf8');
  assert.match(app, /letterIsExample/);
  assert.match(app, /if \(!exemplo\) conta\('vault_saved'\)/);
  assert.match(app, /if \(!exemplo\) conta\('card_shown'\)/);
  assert.match(app, /conta\('card_printed'\)/);
  assert.match(app, /conta\('card_downloaded'\)/);
  assert.match(app, /credentials: 'omit'/);
  assert.match(app, /JSON\.stringify\(\{ e \}\)/);
  assert.ok(!/conta\('copy'\)/.test(app));
  assert.ok(!/conta\('print'\)/.test(app));
  assert.ok(!/document\.cookie/.test(app));
  assert.match(abrir, /conta\('opened'\)/);
  assert.match(abrir, /credentials: 'omit'/);
  assert.match(abrir, /JSON\.stringify\(\{ e \}\)/);
  assert.ok(!/\/api\/count/.test(offline));
  assert.ok(!/\/api\/count/.test(offlineSrc));
  assert.match(offlineSrc, /connect-src 'none'/);
  assert.equal(STRINGS.pt['hero.stats'], 'Contamos só quantos cofres e cartões são criados por dia, sem saber quem os cria nem o que escrevem.');
});
