// Página dedicada /abrir: HTTP 200, 3 ações, i18n, Worker, SRI e ausência de marketing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS, HTML_LANG } from '../public/abrir-i18n.js';
import { STRINGS as HOME } from '../public/i18n.js';
import worker, { ABRIR_I18N, SECURITY_HEADERS, localizeAbrirHead } from '../worker/worker.js';
import { ABRIR_SRI_FILES, sriOf } from '../scripts/sri.mjs';
import { makeCardUrl } from '../public/zib-card.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/abrir.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/abrir.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/abrir.js'), 'utf8');
const baseCss = fs.readFileSync(path.join(root, 'public/css/base.css'), 'utf8');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const FORBIDDEN = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|\bcripto\b|blockchain|\bIA\b|\bbots?\b/i;

function memoryLimiter(limit) {
  const n = new Map();
  return { limit: async ({ key, delta = 1 }) => { const v = (n.get(key) || 0) + delta; n.set(key, v); return { success: v <= limit }; } };
}
function testEnv(assets) {
  return {
    ZIB_DEV: '1',
    ZIB_KV: { get: async () => null, put: async () => {} },
    ZIB_RL_WRITE: memoryLimiter(50),
    ZIB_RL_READ: memoryLimiter(200),
    ASSETS: assets,
  };
}

test('abrir: página existe, 3 ações, letra grande e zero marketing', () => {
  assert.match(html, /<h1[^>]*>Abrir o cofre<\/h1>/);
  assert.match(html, /1\. Introduzir as 9 palavras/);
  assert.match(html, /2\. Ler QR/);
  assert.match(html, /3\. Só tenho uma folha/);
  assert.match(html, /id="frase"/);
  assert.match(html, /id="qrTexto"/);
  assert.match(html, /id="parte1"/);
  assert.match(html, /id="btnAcaoFolha"/);
  assert.doesNotMatch(html, /Não é um chat|Experimentar com um cofre fictício|Guardar um cofre/);
  assert.match(css, /font:1\.28rem/);
  assert.match(css, /background:#fff/);
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html));
  assert.ok(!FORBIDDEN.test(html + css + js));
});

test('abrir: i18n PT/EN/FR e Worker HEAD', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) assert.ok(String(v).trim(), `${l}.${k}`);
    assert.equal(ABRIR_I18N[l].title, STRINGS[l]['meta.title']);
    assert.equal(ABRIR_I18N[l].html, HTML_LANG[l]);
  }
  assert.equal(HOME.pt['nav.save'], 'Guardar');
  assert.equal(HOME.en['nav.open'], 'Open');
  assert.equal(HOME.fr['nav.kit'], 'Kit');
  assert.match(sitemap, /https:\/\/zibvault\.org\/abrir</);
});

test('abrir: cartão aponta para /abrir; marca visível no telemóvel; menu de 3 itens; rodapé sem BotVow', () => {
  assert.equal(new URL(makeCardUrl('phrase', 'abacate abelha aberto')).pathname, '/abrir');
  assert.doesNotMatch(baseCss, /\.mark\{display:none\}/);
  assert.match(baseCss, /\.hero \.mark\{display:block/);
  const nav = home.match(/<div class="navr">([\s\S]*?)<div class="langs"/)[1];
  assert.match(nav, /nav\.save/);
  assert.match(nav, /nav\.open/);
  assert.match(nav, /nav\.kit/);
  assert.doesNotMatch(nav, /nav\.checklist|nav\.envelopes|nav\.emergencia|nav\.how|nav\.guia/);
  assert.doesNotMatch(home, /BotVow|Projetos do mesmo dono|Não é um chat/);
  assert.match(home, /Versão 1\.0/);
  assert.match(home, /um projeto HMV|Um projeto HMV/);
  assert.match(home, /data-i18n="hero.guarantee"/);
  assert.match(home, /id="btnDemo"/);
});

test('Worker: /abrir e /abrir.html com 200, CSP e ?lang=', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/sri.mjs')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const built = fs.readFileSync(path.join(root, 'public/abrir.html'), 'utf8');
  for (const f of ABRIR_SRI_FILES) assert.ok(built.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI ' + f);

  const env = testEnv({
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/abrir.html' || p === '/abrir' ? path.join(root, 'public/abrir.html') : null;
      if (!file) return new Response('404', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  });
  for (const p of ['/abrir', '/abrir.html']) {
    const r = await worker.fetch(new Request('https://zibvault.org' + p), env);
    assert.equal(r.status, 200, p);
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, k);
    const body = await r.text();
    assert.match(body, /Abrir o cofre/);
    assert.match(body, /Só tenho uma folha/);
  }
  const en = await (await worker.fetch(new Request('https://zibvault.org/abrir?lang=en'), env)).text();
  assert.ok(en.includes('<html lang="en-GB">'));
  assert.ok(en.includes(`<title data-i18n="meta.title">${STRINGS.en['meta.title']}</title>`));
  const fr = await (await worker.fetch(new Request('https://zibvault.org/abrir.html?lang=fr'), env)).text();
  assert.ok(fr.includes('<html lang="fr-FR">'));
  assert.equal(localizeAbrirHead(built, 'pt', 'https://zibvault.org').includes('lang=pt'), true);

  const mod = await import(new URL('../deploy/worker.js?abrir=' + Date.now(), import.meta.url).href);
  const bundled = await mod.default.fetch(new Request('http://x/abrir'), testEnv());
  assert.equal(bundled.status, 200);
  assert.match(await bundled.text(), /Introduzir as 9 palavras/);
});
