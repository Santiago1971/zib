// Guia imprimível /guia: HTML, JSON-LD, i18n, sitemap, build, Worker e termos proibidos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS, HTML_LANG } from '../public/guia-i18n.js';
import { STRINGS as HOME } from '../public/i18n.js';
import worker, { GUIDE_I18N, SECURITY_HEADERS, localizeGuideHead } from '../worker/worker.js';
import { GUIA_SRI_FILES, sriOf } from '../scripts/sri.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/guia.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/guia.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/guia.js'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const buildSrc = fs.readFileSync(path.join(root, 'scripts/build.mjs'), 'utf8');
const workerSrc = fs.readFileSync(path.join(root, 'worker/worker.js'), 'utf8');
const ldMatch = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
const ldRaw = ldMatch ? ldMatch[1] : '';
const FORBIDDEN = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|\bcripto\b|blockchain|\bIA\b|\bbots?\b|Etelvina/i;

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

test('guia: ficheiro existe, HTML válido, skip-link, h1→h2 e foco de teclado', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/guia.html')));
  assertWellFormed(html);
  assert.match(html, /<a class="skip" href="#conteudo"/);
  assert.match(html, /<h1[^>]*>O que guardar num cofre familiar de emergência<\/h1>/);
  const headings = [...html.matchAll(/<h([1-3])\b/g)].map((m) => +m[1]);
  assert.equal(headings[0], 1);
  for (let i = 1; i < headings.length; i++) assert.ok(headings[i] <= headings[i - 1] + 1, 'salto de heading');
  assert.ok(headings.includes(2));
  assert.match(html, /id="btnPrint"/);
  assert.match(js, /window\.print\(\)/);
  assert.match(css, /@media print/);
  assert.match(css, /background:#fff/);
  assert.match(css, /color:#000/);
  assert.match(css, /\.print-actions/);
  assert.match(css, /nav\.site/);
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), 'sem scripts JS inline (CSP)');
  assert.ok(!/<script type="application\/ld\+json"[^>]*\bsrc=/.test(html), 'JSON-LD inline, sem src');
  assert.ok(!/\sstyle=/.test(html), 'sem estilos inline (CSP)');
  assert.ok(!/\sonclick=/.test(html), 'sem handlers inline');
});

test('guia: JSON-LD HowTo e FAQPage válidos, com cofre familiar e herança digital', () => {
  assert.ok(ldRaw, 'JSON-LD inline em falta');
  const ld = JSON.parse(ldRaw);
  assert.equal(ld['@context'], 'https://schema.org');
  const graph = ld['@graph'];
  assert.ok(Array.isArray(graph));
  const how = graph.find((n) => n['@type'] === 'HowTo');
  const faq = graph.find((n) => n['@type'] === 'FAQPage');
  assert.ok(how && faq);
  assert.equal(how.url, 'https://zib.botvow.org/guia');
  assert.ok(how.step.length >= 4);
  assert.equal(faq.mainEntity.length, 3);
  assert.match(JSON.stringify(ld), /cofre familiar de emergência/);
  assert.match(JSON.stringify(ld), /herança digital/);
  assert.match(html, /<script type="application\/ld\+json">/);
  assert.doesNotMatch(html, /guia-ld\.json/);
});

test('guia: ligações para a demo, o abridor offline e a criação do cofre', () => {
  assert.match(html, /href="\/#demo"/);
  assert.match(html, /href="\/zib-abrir-offline\.html"/);
  assert.match(html, /download="zib-abrir-offline\.html"/);
  assert.match(html, /href="\/"/);
  assert.match(html, /data-i18n="next.demo"/);
  assert.match(html, /data-i18n="next.offline"/);
  assert.match(html, /data-i18n="next.create"/);
  assert.match(home, /href="\/guia"/);
  assert.match(home, /data-i18n="nav.guia"/);
  assert.match(home, /data-i18n="footer.guia"/);
  assert.match(home, /id="demo"/);
  assert.match(app, /location\.hash === '#demo'/);
  assert.match(app, /handleDemoHash/);
});

test('guia: paridade PT-PT / EN / FR e português de Portugal com «tu»', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) {
      assert.equal(typeof v, 'string', `${l}.${k}`);
      assert.ok(v.trim().length > 0, `vazio: ${l}.${k}`);
      assert.ok(!FORBIDDEN.test(v), `${l}.${k}: ${v}`);
    }
  }
  assert.match(STRINGS.pt.h1, /cofre familiar de emergência/);
  assert.match(STRINGS.pt.lead, /imprimires|preencheres|escreveres/);
  assert.match(STRINGS.pt['never.lead'], /escreveres/);
  assert.match(STRINGS.en.h1, /family emergency vault/i);
  assert.match(STRINGS.en['meta.desc'], /digital inheritance/i);
  assert.match(STRINGS.fr.h1, /coffre familial/);
  assert.notEqual(STRINGS.en.h1, STRINGS.pt.h1);
  assert.notEqual(STRINGS.fr.h1, STRINGS.en.h1);
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
    if (m[2].trim()) assert.equal(m[2], STRINGS.pt[m[1]], m[1]);
  }
  for (const l of LANGS) {
    assert.ok(html.includes(`href="/guia?lang=${l}"`), 'seletor ' + l);
    assert.equal(GUIDE_I18N[l].title, STRINGS[l]['meta.title']);
    assert.equal(GUIDE_I18N[l].desc, STRINGS[l]['meta.desc']);
    assert.equal(GUIDE_I18N[l].html, HTML_LANG[l]);
  }
  assert.equal(HOME.pt['nav.guia'], 'Guia');
  assert.equal(HOME.en['nav.guia'], 'Guide');
  assert.equal(HOME.fr['nav.guia'], 'Guide');
});

test('guia: SEO, sitemap, build, Worker e ausência de termos proibidos', () => {
  assert.match(html, /family emergency vault|cofre familiar de emergência/);
  assert.match(html, /herança digital/);
  assert.match(html, /<link rel="canonical" href="https:\/\/zib\.botvow\.org\/guia">/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /hreflang="pt-PT"/);
  assert.match(sitemap, /https:\/\/zib\.botvow\.org\/guia</);
  assert.doesNotMatch(sitemap, /https:\/\/zib\.botvow\.org\/guia\.html/);
  for (const p of ['/guia.html', '/guia.css', '/guia.js', '/guia-i18n.js']) {
    assert.ok(buildSrc.includes(`'${p}'`), 'build.mjs sem ' + p);
  }
  assert.match(workerSrc, /\/guia/);
  assert.match(workerSrc, /localizeGuideHead/);
  assert.match(workerSrc, /assetPath/);
  const publicCopy = (s) => s.replace(/https?:\/\/[^\s"'<>]+/g, '').replace(/mailto:[^\s"'<>]+/g, '');
  for (const blob of [html, css, js, ldRaw, sitemap]) assert.ok(!FORBIDDEN.test(publicCopy(blob)), 'termo proibido');
  for (const f of GUIA_SRI_FILES) assert.ok(html.includes(`"${f}" integrity=`), 'SRI em falta para ' + f);
});

test('Worker: /guia e /guia.html com Content-Type, CSP e cabeçalhos; ?lang= traduz o cabeçalho', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/sri.mjs')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const built = fs.readFileSync(path.join(root, 'public/guia.html'), 'utf8');
  for (const f of GUIA_SRI_FILES) assert.ok(built.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI ' + f);

  const env = testEnv({
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/guia.html' || p === '/guia' ? path.join(root, 'public/guia.html') : null;
      if (!file) return new Response('404', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  });
  for (const p of ['/guia', '/guia.html']) {
    const r = await worker.fetch(new Request('https://zib.botvow.org' + p), env);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, k);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    const body = await r.text();
    assert.match(body, /O que guardar num cofre familiar de emergência/);
    assert.match(body, /href="\/#demo"/);
  }
  const en = await (await worker.fetch(new Request('https://zib.botvow.org/guia?lang=en'), env)).text();
  assert.ok(en.startsWith('<!DOCTYPE html>\n<html lang="en-GB">'));
  assert.ok(en.includes(`<title data-i18n="meta.title">${STRINGS.en['meta.title']}</title>`));
  assert.ok(en.includes('<link rel="canonical" href="https://zib.botvow.org/guia?lang=en">'));
  const fr = await (await worker.fetch(new Request('https://zib.botvow.org/guia.html?lang=fr'), env)).text();
  assert.ok(fr.includes('<html lang="fr-FR">'));
  assert.equal(localizeGuideHead(built, 'pt', 'https://zib.botvow.org').includes('lang=pt'), true);

  const served = await (await worker.fetch(new Request('https://zib.botvow.org/guia'), env)).text();
  const servedLd = served.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(servedLd, 'JSON-LD inline em /guia');
  assert.equal(JSON.parse(servedLd[1])['@graph'][0]['@type'], 'HowTo');

  const mod = await import(new URL('../deploy/worker.js?guia=' + Date.now(), import.meta.url).href);
  const bundled = await mod.default.fetch(new Request('http://x/guia'), testEnv());
  assert.equal(bundled.status, 200);
  assert.equal(bundled.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(bundled.headers.get('x-frame-options'), 'DENY');
  const bundledHtml = await bundled.text();
  assert.match(bundledHtml, /Imprimir esta lista/);
  const bundledLd = bundledHtml.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(bundledLd, 'JSON-LD inline no pacote');
  assert.equal(JSON.parse(bundledLd[1])['@context'], 'https://schema.org');
  const sm = await (await mod.default.fetch(new Request('http://x/sitemap.xml'), testEnv())).text();
  assert.match(sm, /https:\/\/zib\.botvow\.org\/guia/);
});
