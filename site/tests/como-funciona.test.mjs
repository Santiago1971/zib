// Página de transparência /como-funciona: HTML, JSON-LD, i18n, sitemap, build, Worker e termos proibidos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS, HTML_LANG } from '../public/como-funciona-i18n.js';
import { STRINGS as HOME } from '../public/i18n.js';
import { STRINGS as GUIA } from '../public/guia-i18n.js';
import worker, { HOW_I18N, SECURITY_HEADERS, localizeHowHead } from '../worker/worker.js';
import { HOW_SRI_FILES, sriOf } from '../scripts/sri.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/como-funciona.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const guia = fs.readFileSync(path.join(root, 'public/guia.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/como-funciona.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/como-funciona.js'), 'utf8');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const llms = fs.readFileSync(path.join(root, 'public/llms.txt'), 'utf8');
const buildSrc = fs.readFileSync(path.join(root, 'scripts/build.mjs'), 'utf8');
const workerSrc = fs.readFileSync(path.join(root, 'worker/worker.js'), 'utf8');
const ldMatch = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
const ldRaw = ldMatch ? ldMatch[1] : '';
const FORBIDDEN = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|\bcripto\b|criptomoeda|\bcrypto\b|blockchain|\bIA\b|\bbots?\b/i;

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

function assertWellFormed(doc) {
  assert.match(doc, /^<!DOCTYPE html>/i);
  assert.match(doc, /<html lang="pt-PT">/);
  assert.match(doc, /<head>[\s\S]*<\/head>/);
  assert.match(doc, /<body>[\s\S]*<\/body>/);
  assert.match(doc, /<\/html>\s*$/);
  const ids = [...doc.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length, 'ids únicos');
  const stack = [];
  const voidTags = new Set(['meta', 'link', 'img', 'input', 'br', 'hr']);
  for (const m of doc.matchAll(/<\/?([a-zA-Z0-9]+)([^>]*)>/g)) {
    const tag = m[1].toLowerCase();
    if (m[0].startsWith('</')) {
      assert.equal(stack.pop(), tag, 'fecho ' + tag);
    } else if (!voidTags.has(tag) && !m[0].endsWith('/>')) {
      stack.push(tag);
    }
  }
  assert.deepEqual(stack, []);
}

test('como-funciona: ficheiro existe, HTML válido, skip-link, h1→h2 e foco de teclado', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/como-funciona.html')));
  assertWellFormed(html);
  assert.match(html, /<a class="skip" href="#conteudo"/);
  assert.match(html, /<h1[^>]*>Como funciona o Zib — verifica tu próprio<\/h1>/);
  const headings = [...html.matchAll(/<h([1-3])\b/g)].map((m) => +m[1]);
  assert.equal(headings[0], 1);
  for (let i = 1; i < headings.length; i++) assert.ok(headings[i] <= headings[i - 1] + 1, 'salto de heading');
  assert.ok(headings.includes(2));
  assert.match(html, /id="btnPrint"/);
  assert.match(js, /window\.print\(\)/);
  assert.match(css, /@media print/);
  assert.match(css, /background:#fff/);
  assert.match(css, /color:#000/);
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), 'sem scripts JS inline (CSP)');
  assert.ok(!/<script type="application\/ld\+json"[^>]*\bsrc=/.test(html), 'JSON-LD inline, sem src');
  assert.ok(!/\sstyle=/.test(html), 'sem estilos inline (CSP)');
  assert.ok(!/\sonclick=/.test(html), 'sem handlers inline');
  const htmlNoLd = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  assert.ok(!/https?:\/\/(?!zibvault\.org|github\.com\/Santiago1971\/zib)/.test(htmlNoLd.replace(/https:\/\/zibvault\.org[^"'\s]*/g, '').replace('https://github.com/Santiago1971/zib', '')), 'sem recursos externos');
});

test('como-funciona: JSON-LD FAQPage com privacidade, modo avião, Shamir, 5 anos e gratuidade', () => {
  assert.ok(ldRaw, 'JSON-LD inline em falta');
  const ld = JSON.parse(ldRaw);
  assert.equal(ld['@context'], 'https://schema.org');
  assert.equal(ld['@type'], 'FAQPage');
  assert.equal(ld.url, 'https://zibvault.org/como-funciona');
  assert.equal(ld.mainEntity.length, 8);
  const blob = JSON.stringify(ld);
  assert.match(blob, /modo avião|file:\/\//);
  assert.match(blob, /Shamir/);
  assert.match(blob, /5 anos/);
  assert.match(blob, /gratuito/);
  assert.match(blob, /frase/);
  assert.match(html, /<script type="application\/ld\+json">/);
  assert.doesNotMatch(html, /como-funciona-ld\.json/);
});

test('como-funciona: passo a passo de modo avião / file:// e ligações úteis', () => {
  assert.match(html, /modo avião/);
  assert.match(html, /file:\/\//);
  assert.match(html, /zib-abrir-offline\.html/);
  assert.match(html, /separador Rede/);
  assert.match(html, /AES-GCM/);
  assert.match(html, /Shamir/);
  assert.match(html, /5 anos/);
  assert.match(html, /testamento legal/);
  assert.match(html, /palavras-passe/);
  assert.match(html, /href="\/#demo"/);
  assert.match(html, /href="\/guia"/);
  assert.match(html, /href="\/zib-abrir-offline\.html"/);
  assert.match(html, /download="zib-abrir-offline\.html"/);
  assert.match(html, /href="https:\/\/github\.com\/Santiago1971\/zib"/);
  assert.match(home, /href="\/como-funciona"/);
  assert.match(home, /data-i18n="footer.how"/);
  assert.match(home, /data-i18n="footer.how"/);
  assert.match(guia, /href="\/como-funciona"/);
  assert.match(guia, /data-i18n="footer.how"/);
  assert.match(guia, /data-i18n="footer.how"/);
});

test('como-funciona: paridade PT-PT / EN / FR e português de Portugal com «tu»', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) {
      assert.equal(typeof v, 'string', `${l}.${k}`);
      assert.ok(v.trim().length > 0, `vazio: ${l}.${k}`);
      assert.ok(!FORBIDDEN.test(v), `${l}.${k}: ${v}`);
    }
  }
  assert.match(STRINGS.pt.h1, /verifica tu próprio/);
  assert.match(STRINGS.pt.lead, /confirmar/);
  assert.match(STRINGS.pt['try.1'], /Descarrega/);
  assert.match(STRINGS.pt['try.2'], /Desliga/);
  assert.match(STRINGS.en.h1, /check it yourself/i);
  assert.match(STRINGS.en['try.h2'], /aeroplane mode|file:\/\//i);
  assert.match(STRINGS.fr.h1, /vérifiez vous-même/);
  assert.notEqual(STRINGS.en.h1, STRINGS.pt.h1);
  assert.notEqual(STRINGS.fr.h1, STRINGS.en.h1);
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
    if (m[2].trim()) assert.equal(m[2], STRINGS.pt[m[1]], m[1]);
  }
  for (const l of LANGS) {
    assert.ok(html.includes(`href="/como-funciona?lang=${l}"`), 'seletor ' + l);
    assert.equal(HOW_I18N[l].title, STRINGS[l]['meta.title']);
    assert.equal(HOW_I18N[l].desc, STRINGS[l]['meta.desc']);
    assert.equal(HOW_I18N[l].html, HTML_LANG[l]);
  }
  assert.equal(HOME.pt['nav.how'], 'Como funciona');
  assert.equal(HOME.en['nav.how'], 'How it works');
  assert.equal(HOME.fr['nav.how'], 'Comment ça marche');
  assert.equal(GUIA.pt['nav.how'], 'Como funciona');
  assert.equal(GUIA.en['footer.how'], 'How it works: check for yourself that nothing leaves the browser');
  assert.equal(HOME.en['footer.how'], 'How it works: check for yourself that nothing leaves this computer');
});

test('como-funciona: SEO, sitemap, llms.txt, build, Worker e ausência de termos proibidos', () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/zibvault\.org\/como-funciona">/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /hreflang="pt-PT"/);
  assert.match(sitemap, /https:\/\/zibvault\.org\/como-funciona</);
  assert.doesNotMatch(sitemap, /https:\/\/zibvault\.org\/como-funciona\.html/);
  assert.match(llms, /https:\/\/zibvault\.org\/como-funciona/);
  for (const p of ['/como-funciona.html', '/como-funciona.css', '/como-funciona.js', '/como-funciona-i18n.js']) {
    assert.ok(buildSrc.includes(`'${p}'`), 'build.mjs sem ' + p);
  }
  assert.match(workerSrc, /\/como-funciona/);
  assert.match(workerSrc, /localizeHowHead/);
  assert.match(workerSrc, /assetPath/);
  const publicCopy = (s) => s.replace(/https?:\/\/[^\s"'<>]+/g, '').replace(/mailto:[^\s"'<>]+/g, '');
  for (const blob of [html, css, js, ldRaw, sitemap, llms]) assert.ok(!FORBIDDEN.test(publicCopy(blob)), 'termo proibido');
  for (const f of HOW_SRI_FILES) assert.ok(html.includes(`"${f}" integrity=`), 'SRI em falta para ' + f);
});

test('Worker: /como-funciona e /como-funciona.html com Content-Type, CSP e cabeçalhos; ?lang= traduz o cabeçalho', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/sri.mjs')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const built = fs.readFileSync(path.join(root, 'public/como-funciona.html'), 'utf8');
  for (const f of HOW_SRI_FILES) assert.ok(built.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI ' + f);

  const env = testEnv({
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/como-funciona.html' || p === '/como-funciona' ? path.join(root, 'public/como-funciona.html') : null;
      if (!file) return new Response('404', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  });
  for (const p of ['/como-funciona', '/como-funciona.html']) {
    const r = await worker.fetch(new Request('https://zibvault.org' + p), env);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, k);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/);
    const body = await r.text();
    assert.match(body, /Como funciona o Zib/);
    assert.match(body, /href="\/#demo"/);
    assert.match(body, /file:\/\//);
  }
  const en = await (await worker.fetch(new Request('https://zibvault.org/como-funciona?lang=en'), env)).text();
  assert.ok(en.startsWith('<!DOCTYPE html>\n<html lang="en-GB">'));
  assert.ok(en.includes(`<title data-i18n="meta.title">${STRINGS.en['meta.title']}</title>`));
  assert.ok(en.includes('<link rel="canonical" href="https://zibvault.org/como-funciona?lang=en">'));
  const fr = await (await worker.fetch(new Request('https://zibvault.org/como-funciona.html?lang=fr'), env)).text();
  assert.ok(fr.includes('<html lang="fr-FR">'));
  assert.equal(localizeHowHead(built, 'pt', 'https://zibvault.org').includes('lang=pt'), true);

  const served = await (await worker.fetch(new Request('https://zibvault.org/como-funciona'), env)).text();
  const servedLd = served.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(servedLd, 'JSON-LD inline em /como-funciona');
  assert.equal(JSON.parse(servedLd[1])['@type'], 'FAQPage');

  const mod = await import(new URL('../deploy/worker.js?como=' + Date.now(), import.meta.url).href);
  const bundled = await mod.default.fetch(new Request('http://x/como-funciona'), testEnv());
  assert.equal(bundled.status, 200);
  assert.equal(bundled.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(bundled.headers.get('x-frame-options'), 'DENY');
  const bundledHtml = await bundled.text();
  assert.match(bundledHtml, /Imprimir esta página/);
  const bundledLd = bundledHtml.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(bundledLd, 'JSON-LD inline no pacote');
  assert.equal(JSON.parse(bundledLd[1])['@type'], 'FAQPage');
  const sm = await (await mod.default.fetch(new Request('http://x/sitemap.xml'), testEnv())).text();
  assert.match(sm, /https:\/\/zibvault\.org\/como-funciona/);
});
