// Demonstração 1-clique, abridor offline descarregável, llms.txt e manifesto MCP.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS } from '../public/i18n.js';
import { createDemoVault, openDemoWithShares, demoLetter, DEMO_LETTERS } from '../public/zib-demo.js';
import worker, { SECURITY_HEADERS } from '../worker/worker.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const demoSrc = fs.readFileSync(path.join(root, 'public/zib-demo.js'), 'utf8');
const buildSrc = fs.readFileSync(path.join(root, 'scripts/build.mjs'), 'utf8');
const workerSrc = fs.readFileSync(path.join(root, 'worker/worker.js'), 'utf8');
const llms = fs.readFileSync(path.join(root, 'public/llms.txt'), 'utf8');
const mcpRaw = fs.readFileSync(path.join(root, 'public/.well-known/mcp.json'), 'utf8');
const FORBIDDEN = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|\bcripto\b|blockchain|Etelvina/i;
const IT = 1000;

function memoryLimiter(limit) {
  const n = new Map();
  return { limit: async ({ key, delta = 1 }) => { const v = (n.get(key) || 0) + delta; n.set(key, v); return { success: v <= limit }; } };
}
function testEnv() {
  const store = new Map();
  return {
    ZIB_DEV: '1',
    ZIB_KV: { get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); } },
    ZIB_RL_WRITE: memoryLimiter(50),
    ZIB_RL_READ: memoryLimiter(200),
  };
}

test('demo: 4 partes locais; quaisquer 2 abrem; 1 parte é recusada; o módulo não fala com a rede', async () => {
  assert.ok(!/fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/.test(demoSrc), 'zib-demo.js sem rede');
  for (const l of LANGS) {
    const letter = demoLetter(l);
    assert.equal(letter, DEMO_LETTERS[l]);
    assert.match(letter, /fict/i);
    assert.ok(!/palavra-passe real|password123|PIN 1234/i.test(letter));
    const vault = await createDemoVault(letter, { iterations: IT, idIterations: IT });
    assert.equal(vault.shares.length, 4);
    assert.equal(new Set(vault.shares).size, 4);
    for (const [i, j] of [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) {
      const opened = await openDemoWithShares(vault.record, [vault.shares[i], vault.shares[j]], IT);
      assert.equal(opened.carta, letter, `${l} par ${i + 1}+${j + 1}`);
    }
    await assert.rejects(() => openDemoWithShares(vault.record, [vault.shares[0]], IT), (e) => e.code === 'one');
    await assert.rejects(() => openDemoWithShares(vault.record, [vault.shares[0], vault.shares[0]], IT), /pessoas diferentes/);
  }
});

test('demo: botão na página inicial, textos PT-PT/EN/FR, e a abertura da demo não chama a API', () => {
  assert.match(html, /id="btnDemo"/);
  assert.match(html, /data-i18n="demo.btn"/);
  assert.match(html, /Experimentar com um cofre fictício/);
  assert.match(html, /id="demo"/);
  assert.match(html, /id="btnDemoSair"/);
  assert.equal(STRINGS.pt['demo.btn'], 'Experimentar com um cofre fictício');
  assert.match(STRINGS.en['demo.btn'], /fictional vault/i);
  assert.match(STRINGS.fr['demo.btn'], /coffre fictif/i);
  for (const l of LANGS) {
    for (const k of ['demo.btn', 'demo.h2', 'demo.banner', 'demo.lead', 'demo.oneFails', 'demo.exit', 'open.offline', 'res.offline']) {
      assert.ok(STRINGS[l][k].trim().length > 8, `${l}.${k}`);
      assert.ok(!FORBIDDEN.test(STRINGS[l][k]), `${l}.${k}`);
    }
  }
  assert.match(app, /from '\.\/zib-demo\.js'/);
  assert.match(app, /createDemoVault\(demoLetter\(lang\)\)/);
  assert.match(app, /openDemoWithShares\(lastDemo\.record/);
  const demoFns = app.slice(app.indexOf('async function startDemo'), app.indexOf('function exitDemo'));
  assert.ok(!/fetch\s*\(/.test(demoFns), 'a demonstração não pode ir ao servidor');
  assert.ok(!/turnstile/i.test(demoFns), 'a demonstração não usa Turnstile');
  assert.ok(!FORBIDDEN.test(html) && !FORBIDDEN.test(app) && !FORBIDDEN.test(demoSrc));
});

test('offline: make-offline gera zib-abrir-offline.html autónomo, sem dados de cofre, e o build inclui-o', () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/make-offline.mjs')], { stdio: 'pipe' });
  const generated = fs.readFileSync(path.join(root, 'offline/abrir-zib.html'), 'utf8');
  const pub = fs.readFileSync(path.join(root, 'public/zib-abrir-offline.html'), 'utf8');
  assert.equal(pub, generated);
  assert.ok(pub.includes(fs.readFileSync(path.join(root, 'public/zib-crypto.js'), 'utf8')));
  assert.ok(pub.includes(fs.readFileSync(path.join(root, 'public/wordlist.js'), 'utf8')));
  assert.ok(pub.includes(fs.readFileSync(path.join(root, 'public/zib-verify.js'), 'utf8')));
  assert.match(pub, /connect-src 'none'/);
  assert.match(pub, /Verificar uma parte sozinha/);
  assert.ok(!/"v"\s*:\s*2/.test(pub) && !/"wraps"\s*:/.test(pub), 'sem registo de cofre embutido');
  assert.match(buildSrc, /make-offline\.mjs/);
  assert.match(buildSrc, /\/zib-abrir-offline\.html/);
  assert.match(workerSrc, /zib-abrir-offline\.html/);
  assert.match(html, /href="\/zib-abrir-offline\.html"/);
  assert.match(html, /download="zib-abrir-offline\.html"/);
  assert.match(app, /zib-abrir-offline\.html/);
});

test('llms.txt e mcp.json: formato, conteúdo pedido, JSON válido, sem termos proibidos, registados no build', () => {
  assert.match(llms, /^# Zib\n/);
  assert.match(llms, /^> /m);
  for (const needle of [
    'AES-256-GCM', 'Shamir', '2 of 4', 'zero-knowledge', 'No account',
    'zib-vault', 'PyPI', 'uvx zib-vault', 'io.github.Santiago1971/zib',
    'API v1', 'proof of work', 'https://github.com/Santiago1971/zib',
    'https://zib.botvow.org',
  ]) assert.ok(llms.includes(needle), needle);
  assert.ok(!FORBIDDEN.test(llms), 'llms.txt termo proibido');
  const mcp = JSON.parse(mcpRaw);
  assert.equal(mcp.name, 'io.github.Santiago1971/zib');
  assert.equal(mcp.package.name, 'zib-vault');
  assert.equal(mcp.package.registry, 'pypi');
  assert.equal(mcp.command, 'uvx zib-vault');
  assert.equal(mcp.transport, 'stdio');
  assert.equal(mcp.website, 'https://zib.botvow.org');
  assert.equal(mcp.repository, 'https://github.com/Santiago1971/zib');
  const names = mcp.tools.map(t => t.name);
  for (const n of ['zib_new_phrase', 'zib_create_vault', 'zib_store_vault', 'zib_vault_info', 'zib_open_vault']) {
    assert.ok(names.includes(n), n);
  }
  const serverPy = fs.readFileSync(path.join(root, '../src/zib_vault/server.py'), 'utf8');
  for (const n of names) assert.ok(serverPy.includes(`name="${n}"`), 'ferramenta em falta no servidor: ' + n);
  assert.ok(!FORBIDDEN.test(mcpRaw), 'mcp.json termo proibido');
  for (const p of ['/llms.txt', '/.well-known/mcp.json', '/zib-abrir-offline.html', '/zib-demo.js']) {
    assert.ok(buildSrc.includes(`'${p}'`), 'build.mjs sem ' + p);
  }
});

test('Worker: serve llms.txt, mcp.json e o abridor offline com Content-Type e cabeçalhos de segurança', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const mod = await import(new URL('../deploy/worker.js?discover=' + Date.now(), import.meta.url).href);
  const env = testEnv();
  const get = (p) => mod.default.fetch(new Request('http://x' + p), env);
  const llmsRes = await get('/llms.txt');
  assert.equal(llmsRes.status, 200);
  assert.equal(llmsRes.headers.get('content-type'), 'text/plain; charset=utf-8');
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(llmsRes.headers.get(k), v, k);
  assert.match(await llmsRes.text(), /io\.github\.Santiago1971\/zib/);

  const mcpRes = await get('/.well-known/mcp.json');
  assert.equal(mcpRes.status, 200);
  assert.equal(mcpRes.headers.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(mcpRes.headers.get('x-content-type-options'), 'nosniff');
  const mcp = JSON.parse(await mcpRes.text());
  assert.equal(mcp.command, 'uvx zib-vault');

  const off = await get('/zib-abrir-offline.html');
  assert.equal(off.status, 200);
  assert.equal(off.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.match(off.headers.get('content-disposition') || '', /attachment; filename="zib-abrir-offline\.html"/);
  assert.equal(off.headers.get('x-frame-options'), 'DENY');
  const body = await off.text();
  assert.match(body, /Abrir um cofre Zib sem o site/);
  assert.ok(body.includes('zib-crypto') || body.includes('AES-GCM') || body.includes('src-crypto'));

  const viaAssets = {
    ...env,
    ASSETS: { fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/zib-abrir-offline.html' ? path.join(root, 'public/zib-abrir-offline.html')
        : p === '/.well-known/mcp.json' ? path.join(root, 'public/.well-known/mcp.json')
        : p === '/llms.txt' ? path.join(root, 'public/llms.txt') : null;
      if (!file) return new Response('404', { status: 404 });
      const types = { '/llms.txt': 'text/plain; charset=utf-8', '/.well-known/mcp.json': 'application/json; charset=utf-8', '/zib-abrir-offline.html': 'text/html; charset=utf-8' };
      return new Response(fs.readFileSync(file), { headers: { 'content-type': types[p] } });
    } },
  };
  const live = await worker.fetch(new Request('http://x/.well-known/mcp.json'), viaAssets);
  assert.equal(live.status, 200);
  assert.equal(JSON.parse(await live.text()).name, 'io.github.Santiago1971/zib');
});
