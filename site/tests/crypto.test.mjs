import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Z from '../public/zib-crypto.js';
import * as V1 from './fixtures/zib-crypto-v1.js';   // código antigo (formato 1), congelado
import worker, { SECURITY_HEADERS, validRecord } from '../worker/worker.js';
import { SRI_FILES, sriOf } from '../scripts/sri.mjs';
const IT = 1000; // iterações baixas só nos testes (produção: 600000)
const content = { carta: 'A chave da casa da avó está no vaso do patamar.', ficheiros: [{ nome: 'a.pdf', tipo: 'application/pdf', dados: Z.b64.enc(new Uint8Array([1,2,3,250])) }] };
const seal = async (opts = {}) => { const phrase = await Z.newPhrase(); return { phrase, ...(await Z.sealVault(phrase, content, { iterations: IT, ...opts })) }; };

function memoryLimiter(limit) {
  const n = new Map();
  return { limit: async ({ key, delta = 1 }) => { const v = (n.get(key) || 0) + delta; n.set(key, v); return { success: v <= limit }; } };
}
function testEnv(writeLimit = 50, readLimit = 200, extra = {}) {
  const store = new Map(), puts = [];
  return {
    store, puts,
    env: {
      ZIB_DEV: '1', ZIB_KDF_MIN_ITER: String(IT),
      ZIB_KV: { get: async k => store.get(k) ?? null, put: async (k, v, o) => { puts.push(o); store.set(k, v); } },
      ZIB_RL_WRITE: memoryLimiter(writeLimit),
      ZIB_RL_READ: memoryLimiter(readLimit),
      ...extra,
    },
  };
}
const postReq = (b, headers = {}) => new Request('http://x/api/vault', { method: 'POST', headers, body: JSON.stringify(b) });

// ---------- cifra base ----------
test('AES-GCM: cifra e decifra; texto não aparece no cifrado', async () => {
  const { kek } = await Z.deriveFromSecret('abacate abelha', 'frase', IT);
  const e = await Z.aesEncrypt(kek, new TextEncoder().encode('segredo da avó'));
  assert.ok(!atob(e.ct).includes('segredo'));
  assert.equal(new TextDecoder().decode(await Z.aesDecrypt(kek, e)), 'segredo da avó');
});
test('AES-GCM: chave errada ou cifrado alterado falham', async () => {
  const a = await Z.deriveFromSecret('frase um', 'frase', IT), b = await Z.deriveFromSecret('frase dois', 'frase', IT);
  const e = await Z.aesEncrypt(a.kek, new Uint8Array([9,9,9]));
  await assert.rejects(Z.aesDecrypt(b.kek, e));
  const ct = Z.b64.dec(e.ct); ct[0] ^= 1;
  await assert.rejects(Z.aesDecrypt(a.kek, { iv: e.iv, ct: Z.b64.enc(ct) }));
});
test('Shamir 2-de-4 (inalterado): qualquer par reconstrói; uma parte só não', () => {
  const S = crypto.getRandomValues(new Uint8Array(16)); const sh = Z.shamirSplit(S, 4, 2);
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) assert.deepEqual(Z.shamirCombine([sh[i], sh[j]]), S);
  assert.notDeepEqual(Z.shamirCombine([sh[0]]), S);
  assert.throws(() => Z.shamirCombine([sh[1], sh[1]]));
  assert.equal(new Set(sh.map(s => Z.b64.enc(s.y))).size, 4);
});

// ---------- checksum da frase e das partes ----------
test('frase formato 2: 9 palavras, verificação válida, 88 bits de entropia, normalização', async () => {
  const p = await Z.newPhrase(); const w = p.split(' ');
  assert.equal(w.length, 9);
  assert.equal((await Z.checkPhrase(p)).format, 2);
  assert.equal((await Z.checkPhrase('  ' + p.toUpperCase() + ' ')).format, 2);
  // As 8 primeiras continuam a ser 88 bits aleatórios: muitas frases, nenhuma repetida nas 8 primeiras.
  const seen = new Set(); for (let i = 0; i < 300; i++) seen.add((await Z.newPhrase()).split(' ').slice(0, 8).join(' '));
  assert.equal(seen.size, 300);
  const a = await Z.lookupFromPhrase(p, IT), b = await Z.lookupFromPhrase(p.toUpperCase(), IT);
  assert.equal(a.id, b.id); assert.match(a.id, /^[0-9a-f]{40}$/); assert.equal(a.format, 2);
});
test('checksum: palavra trocada ou fora da lista dá «palavra errada» antes de qualquer pedido', async () => {
  const p = await Z.newPhrase(); const w = p.split(' ');
  let detected = 0;
  for (let i = 0; i < 9; i++) for (const sub of ['abacate', 'zumbido', 'mestre']) {
    if (w[i] === sub) continue;
    const bad = [...w]; bad[i] = sub;
    try { await Z.checkPhrase(bad.join(' ')); } catch (e) { assert.equal(e.code, 'verificacao'); assert.match(e.message, /Palavra errada/); detected++; }
  }
  assert.ok(detected >= 24, 'quase todas as trocas são detetadas (1/2048 passa)');
  const swapped = [...w]; [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
  if (swapped[0] !== swapped[1]) await assert.rejects(Z.checkPhrase(swapped.join(' ')), { code: 'verificacao' });
  await assert.rejects(Z.checkPhrase(w.slice(0, 8).join(' ') + ' xyzzy'), { code: 'palavra' });
  await assert.rejects(Z.checkPhrase(w.slice(0, 7).join(' ')), { code: 'contagem' });
  await assert.rejects(Z.lookupFromPhrase(w.slice(0, 8).join(' ') + ' ' + (w[8] === 'abacate' ? 'abelha' : 'abacate'), IT));
});
test('partes formato 2: 13 palavras, ida e volta, verificação deteta erros', async () => {
  const S = crypto.getRandomValues(new Uint8Array(16));
  const w = await Promise.all(Z.shamirSplit(S).map(Z.shareToWords));
  assert.equal(w[0].split(' ').length, 13);
  const a = await Z.wordsToShare(w[3]), b = await Z.wordsToShare(w[1]);
  assert.equal(a.format, 2); assert.deepEqual(Z.shamirCombine([a, b]), S);
  const bad = w[2].split(' '); bad[5] = bad[5] === 'abacate' ? 'abelha' : 'abacate';
  // 7 bits de verificação: uma troca passa com 1/128; noutras posições quase sempre falha.
  let fails = 0; for (let i = 0; i < 13; i++) { const x = w[2].split(' '); x[i] = x[i] === 'mestre' ? 'abelha' : 'mestre';
    try { await Z.wordsToShare(x.join(' ')); } catch { fails++; } }
  assert.ok(fails >= 11);
});

// ---------- formato 2: criar / abrir / AAD ----------
test('formato 2: cria e abre com a frase e com 2 de 4 partes; sal aleatório e parâmetros no registo', async () => {
  const { phrase, record, ids, shares } = await seal({ split: true });
  assert.equal(record.v, 2); assert.equal(record.fmt, 2); assert.equal(ids.length, 2); assert.equal(shares.length, 4);
  for (const w of Object.values(record.wraps)) {
    assert.equal(w.kdf.alg, 'PBKDF2-SHA256'); assert.equal(w.kdf.iter, IT); assert.equal(Z.b64.dec(w.kdf.salt).length, 16);
  }
  assert.notEqual(record.wraps.frase.kdf.salt, record.wraps.partes.kdf.salt);
  const other = await Z.sealVault(phrase, content, { iterations: IT });
  assert.notEqual(other.record.wraps.frase.kdf.salt, record.wraps.frase.kdf.salt, 'sal único por cofre');
  assert.ok(!JSON.stringify(record).includes('vaso') && !JSON.stringify(record).includes(phrase));
  const yrs = (new Date(record.expiresAt) - Date.now()) / (365.25 * 864e5); assert.ok(yrs > 4.9 && yrs < 5.1);
  const k1 = await Z.lookupFromPhrase(phrase, IT); assert.equal(k1.id, ids[0]);
  assert.deepEqual(await Z.openRecord(record, k1, 'frase'), content);
  const k2 = await Z.lookupFromShares([shares[2], shares[0]], IT); assert.equal(k2.id, ids[1]);
  assert.deepEqual(await Z.openRecord(record, k2, 'partes'), content);
  await assert.rejects(Z.lookupFromShares([shares[1], shares[1]], IT));
});
test('formato 2: valor de produção por omissão é 600 000 iterações', async () => {
  assert.equal(Z.KDF_ITER, 600000);
  const { record } = await Z.sealVault(await Z.newPhrase(), content, { idIterations: IT }); // KEK com o valor por omissão
  assert.equal(record.wraps.frase.kdf.iter, 600000);
});
test('AAD: alterar expiresAt, iterações, sal ou formato faz falhar a abertura', async () => {
  const { phrase, record, shares } = await seal({ split: true });
  const k = await Z.lookupFromPhrase(phrase, IT), kp = await Z.lookupFromShares([shares[0], shares[3]], IT);
  const later = new Date(Date.parse(record.expiresAt) + 365 * 864e5).toISOString();
  await assert.rejects(Z.openRecord({ ...record, expiresAt: later }, k, 'frase'));
  await assert.rejects(Z.openRecord({ ...record, expiresAt: later }, kp, 'partes'));
  const w = record.wraps.frase;
  await assert.rejects(Z.openRecord({ ...record, wraps: { ...record.wraps, frase: { ...w, kdf: { ...w.kdf, iter: IT + 1 } } } }, k, 'frase'));
  const salt2 = Z.b64.enc(crypto.getRandomValues(new Uint8Array(16)));
  await assert.rejects(Z.openRecord({ ...record, wraps: { ...record.wraps, frase: { ...w, kdf: { ...w.kdf, salt: salt2 } } } }, k, 'frase'));
  const { fmt: _f, ...noFmt } = record; await assert.rejects(Z.openRecord(noFmt, k, 'frase'));
  // Trocar o corpo por outro cofre com a mesma frase também falha (DEK diferente).
  const other = await Z.sealVault(phrase, { carta: 'outro', ficheiros: [] }, { iterations: IT });
  await assert.rejects(Z.openRecord({ ...record, body: other.record.body }, k, 'frase'));
  assert.deepEqual(await Z.openRecord(record, k, 'frase'), content); // o original continua a abrir
});

// ---------- migração: formato 1 continua a abrir ----------
test('formato 1 (código antigo): cofres existentes continuam a abrir com 8 palavras e com as partes antigas', async () => {
  const phrase = V1.newPhrase(); assert.equal(phrase.split(' ').length, 8);
  const old = await V1.sealVault(phrase, content, { split: true, iterations: IT });
  assert.equal(old.record.fmt, undefined);
  const k = await Z.lookupFromPhrase(phrase, IT);
  assert.equal(k.format, 1); assert.equal(k.id, old.ids[0]);
  assert.deepEqual(await Z.openRecord(old.record, k, 'frase'), content);
  const kp = await Z.lookupFromShares([old.shares[1], old.shares[2]], IT);
  assert.equal(kp.format, 1); assert.equal(kp.id, old.ids[1]);
  assert.deepEqual(await Z.openRecord(old.record, kp, 'partes'), content);
  // Partes de formatos diferentes não se misturam.
  const neu = await seal({ split: true });
  await assert.rejects(Z.lookupFromShares([old.shares[0], neu.shares[1]], IT), { code: 'mistura' });
});
test('formato 1 com 600 000 iterações (valor real dos cofres publicados) abre com o código novo', async () => {
  const phrase = V1.newPhrase(); const old = await V1.sealVault(phrase, content);
  const k = await Z.lookupFromPhrase(phrase);
  assert.equal(k.id, old.ids[0]); assert.deepEqual(await Z.openRecord(old.record, k, 'frase'), content);
});
test('Worker: GET devolve um cofre de formato 1 já guardado e o cliente novo abre-o', async () => {
  const { env, store } = testEnv();
  const phrase = V1.newPhrase(); const old = await V1.sealVault(phrase, content, { iterations: IT });
  store.set('v:' + old.ids[0], JSON.stringify(old.record));
  const g = await (await worker.fetch(new Request('http://x/api/vault/' + old.ids[0]), env)).json();
  assert.equal(g.ok, true);
  assert.deepEqual(await Z.openRecord(g.record, await Z.lookupFromPhrase(phrase, IT), 'frase'), content);
  // Mas escritas novas em formato 1 são recusadas.
  assert.equal((await worker.fetch(postReq({ ids: old.ids.slice(0, 1), record: old.record }), env)).status, 400);
});

// ---------- Worker ----------
test('Worker: guarda formato 2, TTL alinhado com expiresAt; rejeita lixo', async () => {
  const { env, puts } = testEnv();
  const { phrase, record, ids } = await seal();
  assert.equal((await worker.fetch(postReq({ ids, record }), env)).status, 200);
  const ttlDays = puts[0].expirationTtl / 86400; assert.ok(ttlDays > 1826 && ttlDays < 1830, String(ttlDays));
  assert.equal((await worker.fetch(postReq({ ids, record }), env)).status, 409);
  assert.equal((await worker.fetch(postReq({ ids: ['zz'], record }), env)).status, 400);
  assert.equal((await worker.fetch(postReq({ ids: ['a'.repeat(40)], record: { ...record, carta: 'claro' } }), env)).status, 400);
  assert.equal((await worker.fetch(new Request('http://x/api/vault', { method: 'POST', body: '{nao json' }), env)).status, 400);
  const g = await (await worker.fetch(new Request('http://x/api/vault/' + ids[0]), env)).json();
  assert.deepEqual(await Z.openRecord(g.record, await Z.lookupFromPhrase(phrase, IT), 'frase'), content);
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + 'b'.repeat(40)), env)).status, 404);
});
test('Worker: expiresAt tem de ser agora + 5 anos (tolerância de 1 dia)', async () => {
  const { record } = await seal();
  assert.equal(validRecord(record, { minIter: IT }), true);
  const shift = (ms) => ({ ...record, expiresAt: new Date(Date.parse(record.expiresAt) + ms).toISOString() });
  assert.equal(validRecord(shift(6 * 3600e3), { minIter: IT }), true);          // relógio adiantado umas horas
  assert.equal(validRecord(shift(3 * 864e5), { minIter: IT }), false);
  assert.equal(validRecord(shift(-3 * 864e5), { minIter: IT }), false);
  assert.equal(validRecord(shift(365 * 864e5), { minIter: IT }), false);
  assert.equal(validRecord({ ...record, expiresAt: 'amanhã' }, { minIter: IT }), false);
  assert.equal(validRecord({ ...record, expiresAt: '2031-11-29T14:00:00+01:00' }, { minIter: IT }), false);
  // Em produção, iterações abaixo de 600 000 são recusadas.
  assert.equal(validRecord(record), false);
  const prod = await Z.sealVault(await Z.newPhrase(), content, { idIterations: IT });
  assert.equal(validRecord(prod.record), true);
  const w = prod.record.wraps.frase;
  assert.equal(validRecord({ ...prod.record, wraps: { frase: { ...w, kdf: { ...w.kdf, alg: 'MD5' } } } }), false);
  assert.equal(validRecord({ ...prod.record, wraps: { frase: { ...w, kdf: { ...w.kdf, salt: Z.b64.enc(new Uint8Array(8)) } } } }), false);
  assert.equal(validRecord({ ...prod.record, wraps: { frase: { ...w, iv: Z.b64.enc(new Uint8Array(8)) } } }), false);
});
test('Worker: ignora o campo contact e nunca o guarda nem o devolve', async () => {
  const { env, store } = testEnv();
  const { phrase, record, ids } = await seal();
  const post = await worker.fetch(postReq({ ids, record: { ...record, contact: 'alguem@exemplo.pt' } }), env);
  assert.equal(post.status, 200);
  const stored = JSON.parse(store.get('v:' + ids[0]));
  assert.equal('contact' in stored, false);
  assert.deepEqual(Object.keys(stored).sort(), ['body', 'expiresAt', 'fmt', 'v', 'wraps']);
  store.set('v:' + 'c'.repeat(40), JSON.stringify({ ...record, contact: 'legado@exemplo.pt' }));
  const g = await (await worker.fetch(new Request('http://x/api/vault/' + 'c'.repeat(40)), env)).json();
  assert.equal(g.ok, true); assert.equal('contact' in g.record, false);
  assert.deepEqual(await Z.openRecord(g.record, await Z.lookupFromPhrase(phrase, IT), 'frase'), content);
});
test('Worker: o binding de Rate Limiting devolve 429 depois do limite', async () => {
  const { env } = testEnv(2, 1);
  const a = await seal(), b = await seal(), c = await seal();
  const post = (v, ip = '1.1.1.1') => worker.fetch(postReq({ ids: v.ids, record: v.record }, { 'cf-connecting-ip': ip }), env);
  assert.equal((await post(a)).status, 200);
  assert.equal((await post(b)).status, 200);
  assert.equal((await post(c)).status, 429);
  assert.equal((await post(c, '8.8.8.8')).status, 200);
  const get = (id) => worker.fetch(new Request('http://x/api/vault/' + id, { headers: { 'cf-connecting-ip': '1.1.1.1' } }), env);
  assert.equal((await get(a.ids[0])).status, 200);
  assert.equal((await get(a.ids[0])).status, 429);
});
test('Worker fail-closed: sem segredo Turnstile ou sem Rate Limiting (e sem ZIB_DEV) recusa escritas', async () => {
  const v = await Z.sealVault(await Z.newPhrase(), content, { idIterations: IT });
  const full = { ZIB_KV: testEnv().env.ZIB_KV, ZIB_RL_WRITE: memoryLimiter(9), ZIB_RL_READ: memoryLimiter(9), TURNSTILE_SECRET: 'x' };
  for (const drop of ['TURNSTILE_SECRET', 'ZIB_RL_WRITE', 'ZIB_RL_READ']) {
    const env = { ...full }; delete env[drop];
    const r = await worker.fetch(postReq({ ids: v.ids, record: v.record, turnstile: 'tok' }), env);
    assert.equal(r.status, 503, drop);
  }
  // ZIB_DEV só conta com o valor exato '1'.
  const envTrue = { ...full, ZIB_DEV: 'true' }; delete envTrue.TURNSTILE_SECRET;
  assert.equal((await worker.fetch(postReq({ ids: v.ids, record: v.record }), envTrue)).status, 503);
  // Com tudo configurado, sem token Turnstile: 403 (sem chamar a rede).
  assert.equal((await worker.fetch(postReq({ ids: v.ids, record: v.record }), full)).status, 403);
  // As leituras continuam a funcionar (abrir não pode ficar refém de configuração).
  const envNoRl = { ZIB_KV: full.ZIB_KV };
  assert.equal((await worker.fetch(new Request('http://x/api/vault/' + 'd'.repeat(40)), envNoRl)).status, 404);
  // O pacote de deploy nunca define ZIB_DEV.
  assert.ok(!fs.readFileSync(new URL('../scripts/make-deploy.mjs', import.meta.url), 'utf8').includes("name: 'ZIB_DEV'"));
  assert.ok(!/^\s*ZIB_DEV\s*=/m.test(fs.readFileSync(new URL('../worker/wrangler.toml', import.meta.url), 'utf8')));
});

// ---------- cabeçalhos ----------
function assertSecurityHeaders(r, what) {
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, `${what}: ${k}`);
  const csp = r.headers.get('content-security-policy');
  for (const d of ["frame-ancestors 'none'", "object-src 'none'", "base-uri 'none'", "default-src 'none'"]) assert.ok(csp.includes(d), d);
  assert.ok(!csp.includes('unsafe-inline') && !csp.includes('unsafe-eval') && !csp.includes('googleapis'));
  assert.equal(r.headers.get('x-frame-options'), 'DENY'); assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
}
test('cabeçalhos: página e ficheiros via ASSETS, API e 404 levam CSP, nosniff, X-Frame-Options, Referrer-Policy', async () => {
  const { env } = testEnv();
  env.ASSETS = { fetch: async (req) => { const p = new URL(req.url).pathname;
    return p === '/' || p === '/logo-128.png' ? new Response('ok', { headers: { 'content-type': p === '/' ? 'text/html' : 'image/png' } }) : new Response('404', { status: 404 }); } };
  for (const p of ['/', '/logo-128.png', '/nao-existe', '/api/vault/' + 'e'.repeat(40), '/api/x']) assertSecurityHeaders(await worker.fetch(new Request('http://x' + p), env), p);
  const { ids, record } = await seal();
  assertSecurityHeaders(await worker.fetch(postReq({ ids, record }), env), 'POST');
  assertSecurityHeaders(await worker.fetch(postReq({ ids, record }), { ZIB_KV: env.ZIB_KV }), 'POST 503');
});
test('cabeçalhos: o pacote de deploy (ASSETS_MAP) também leva os cabeçalhos', async () => {
  const { execSync } = await import('node:child_process');
  execSync('node scripts/build.mjs', { cwd: new URL('..', import.meta.url).pathname, stdio: 'ignore' });
  const mod = await import(new URL('../deploy/worker.js?t=' + Date.now(), import.meta.url).href);
  const env = testEnv().env;
  for (const p of ['/', '/guia', '/guia.html', '/guia.css', '/guia.js', '/como-funciona', '/como-funciona.html', '/como-funciona.css', '/como-funciona.js', '/checklist', '/checklist.html', '/checklist.css', '/checklist.js', '/envelopes', '/envelopes.html', '/envelopes.css', '/envelopes.js', '/emergencia', '/emergencia.html', '/emergencia.css', '/emergencia.js', '/kit', '/kit.html', '/kit.css', '/kit.js', '/abrir', '/abrir.html', '/abrir.css', '/abrir.js', '/privacidade', '/privacidade.html', '/privacidade.js', '/privacidade-i18n.js', '/style.css', '/app.js', '/hmv-logo.png', '/og-image.png', '/cartao-exemplo-pt.webp', '/cartao-exemplo-en.webp', '/cartao-exemplo-fr.webp', '/fonts/outfit-latin.woff2', '/llms.txt', '/sitemap.xml', '/robots.txt', '/.well-known/mcp.json', '/zib-abrir-offline.html', '/zib-demo.js']) {
    const r = await mod.default.fetch(new Request('http://x' + p), env);
    assert.equal(r.status, 200, p); assertSecurityHeaders(r, 'bundle ' + p);
  }
  const llms = await mod.default.fetch(new Request('http://x/llms.txt'), env);
  assert.equal(llms.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.match(await llms.text(), /uvx zib-vault/);
  const mcp = await mod.default.fetch(new Request('http://x/.well-known/mcp.json'), env);
  assert.equal(mcp.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(JSON.parse(await mcp.text()).name, 'io.github.Santiago1971/zib');
  const offline = await mod.default.fetch(new Request('http://x/zib-abrir-offline.html'), env);
  assert.equal(offline.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(offline.headers.get('content-disposition') || '', /zib-abrir-offline\.html/);
  const sm = await mod.default.fetch(new Request('http://x/sitemap.xml'), env);
  assert.equal(sm.headers.get('content-type'), 'application/xml; charset=utf-8');
  const smText = await sm.text();
  assert.doesNotMatch(smText, /https:\/\/zibvault\.org\/llms\.txt/);
  assert.doesNotMatch(smText, /https:\/\/zibvault\.org\/\.well-known\/mcp\.json/);
  assert.doesNotMatch(smText, /https:\/\/zibvault\.org\/zib-abrir-offline\.html/);
  assert.doesNotMatch(smText, /\.html</);
  assert.match(smText, /https:\/\/zibvault\.org\/guia</);
  assert.match(smText, /https:\/\/zibvault\.org\/como-funciona</);
  assert.match(smText, /https:\/\/zibvault\.org\/checklist</);
  assert.match(smText, /https:\/\/zibvault\.org\/envelopes</);
  assert.match(smText, /https:\/\/zibvault\.org\/emergencia</);
  assert.match(smText, /https:\/\/zibvault\.org\/kit</);
  assert.match(smText, /https:\/\/zibvault\.org\/abrir</);
  assert.match(smText, /https:\/\/zibvault\.org\/privacidade</);
  const robots = await mod.default.fetch(new Request('http://x/robots.txt'), env);
  assert.equal(robots.headers.get('content-type'), 'text/plain; charset=utf-8');
  assert.match(await robots.text(), /Sitemap: https:\/\/zibvault\.org\/sitemap\.xml/);
  const html = await (await mod.default.fetch(new Request('http://x/'), env)).text();
  const ldMatch = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(ldMatch, 'JSON-LD inline na raiz');
  const ldj = JSON.parse(ldMatch[1]);
  assert.equal(ldj.offers.price, '0');
  assert.equal(ldj.isAccessibleForFree, true);
  assert.ok(html.includes('Versão 1.0.'));
  assert.ok(html.includes('<meta property="og:locale" content="pt_PT">'));
  assert.ok(html.includes('<meta property="og:title" content="Zib — Deixa à tua família o que ela precisa de saber">'));
  assert.ok(html.includes('<meta property="og:description" content="Cofre gratuito para instruções, contas, seguros e documentos. A carta fica fechada neste computador. Abre-se com um cartão.">'));
  assert.ok(html.includes('<meta property="og:image" content="https://zibvault.org/og-image-pt.png">'));
  assert.ok(!/security review/i.test(html) && !/revis[aã]o de seguran[cç]a/i.test(html));
});
test('SRI: index.html tem integrity atualizado para os ficheiros locais; sem Google Fonts', () => {
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  for (const f of SRI_FILES) assert.ok(html.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI desatualizado para ' + f + ' — correr node scripts/sri.mjs');
  assert.ok(!html.includes('fonts.googleapis.com') && !html.includes('fonts.gstatic.com'));
  assert.ok(!fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8').includes('googleapis'));
  assert.ok(!/style="/.test(fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8')), 'sem estilos inline (CSP)');
});
