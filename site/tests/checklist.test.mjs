// Lista imprimível /checklist: HTML, JSON-LD, i18n, sitemap, build, Worker e termos proibidos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS, HTML_LANG } from '../public/checklist-i18n.js';
import { STRINGS as HOME } from '../public/i18n.js';
import { STRINGS as GUIA } from '../public/guia-i18n.js';
import { STRINGS as HOW } from '../public/como-funciona-i18n.js';
import worker, { CHECKLIST_I18N, SECURITY_HEADERS, localizeChecklistHead } from '../worker/worker.js';
import { CHECKLIST_SRI_FILES, sriOf } from '../scripts/sri.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/checklist.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const guia = fs.readFileSync(path.join(root, 'public/guia.html'), 'utf8');
const how = fs.readFileSync(path.join(root, 'public/como-funciona.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/checklist.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/checklist.js'), 'utf8');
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

test('checklist: ficheiro existe, HTML válido, skip-link, h1→h2 e impressão A4', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/checklist.html')));
  assertWellFormed(html);
  assert.match(html, /<a class="skip" href="#conteudo"/);
  assert.match(html, /<h1[^>]*>Prepara a carta do cofre, numa folha A4<\/h1>/);
  const headings = [...html.matchAll(/<h([1-3])\b/g)].map((m) => +m[1]);
  assert.equal(headings[0], 1);
  for (let i = 1; i < headings.length; i++) assert.ok(headings[i] <= headings[i - 1] + 1, 'salto de heading');
  assert.ok(headings.includes(2));
  assert.match(html, /id="btnPrint"/);
  assert.match(html, /Imprimir folha A4/);
  assert.match(js, /window\.print\(\)/);
  assert.match(css, /@media print/);
  assert.match(css, /@page\{size:A4/);
  assert.match(css, /background:#fff/);
  assert.match(css, /color:#000/);
  assert.match(css, /nav\.site/);
  assert.match(html, /☐/);
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), 'sem scripts JS inline (CSP)');
  assert.ok(!/<script type="application\/ld\+json"[^>]*\bsrc=/.test(html), 'JSON-LD inline, sem src');
  assert.ok(!/\sstyle=/.test(html), 'sem estilos inline (CSP)');
  assert.ok(!/\sonclick=/.test(html), 'sem handlers inline');
  const htmlNoLd = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  assert.ok(!/https?:\/\/(?!zib\.botvow\.org)/.test(htmlNoLd.replace(/https:\/\/zib\.botvow\.org[^"'\s]*/g, '')), 'sem recursos externos');
});

test('checklist: JSON-LD HowTo, ItemList e WebPage', () => {
  assert.ok(ldRaw, 'JSON-LD inline em falta');
  const ld = JSON.parse(ldRaw);
  assert.equal(ld['@context'], 'https://schema.org');
  const graph = ld['@graph'];
  assert.ok(Array.isArray(graph));
  const page = graph.find((n) => n['@type'] === 'WebPage');
  const howTo = graph.find((n) => n['@type'] === 'HowTo');
  const list = graph.find((n) => n['@type'] === 'ItemList');
  assert.ok(page && howTo && list);
  assert.equal(page.url, 'https://zib.botvow.org/checklist');
  assert.equal(howTo.url, 'https://zib.botvow.org/checklist');
  assert.ok(howTo.step.length >= 4);
  assert.equal(list.numberOfItems, 5);
  const blob = JSON.stringify(ld);
  assert.match(blob, /AES-GCM/);
  assert.match(blob, /Shamir/);
  assert.match(blob, /5 anos/);
  assert.match(blob, /testamento legal/);
  assert.match(html, /<script type="application\/ld\+json">/);
  assert.doesNotMatch(html, /checklist-ld\.json/);
});

test('checklist: secções obrigatórias e ligações úteis', () => {
  assert.match(html, /Seguros/);
  assert.match(html, /Bancos e finanças \(sem palavras-passe\)/);
  assert.match(html, /Documentos físicos importantes/);
  assert.match(html, /Contactos de confiança/);
  assert.match(html, /O que NUNCA guardar no cofre/);
  assert.match(html, /não substitui um testamento legal/);
  assert.match(html, /AES-GCM/);
  assert.match(html, /Shamir/);
  assert.match(html, /5 anos/);
  assert.match(html, /href="\/"/);
  assert.match(html, /href="\/#demo"/);
  assert.match(html, /href="\/guia"/);
  assert.match(html, /href="\/como-funciona"/);
  assert.match(html, /href="\/zib-abrir-offline\.html"/);
  assert.match(html, /download="zib-abrir-offline\.html"/);
  assert.match(home, /href="\/checklist"/);
  assert.match(home, /data-i18n="nav.checklist"/);
  assert.match(home, /data-i18n="footer.checklist"/);
  assert.match(guia, /href="\/checklist"/);
  assert.match(guia, /data-i18n="nav.checklist"/);
  assert.match(guia, /data-i18n="footer.checklist"/);
  assert.match(how, /href="\/checklist"/);
  assert.match(how, /data-i18n="nav.checklist"/);
  assert.match(how, /data-i18n="footer.checklist"/);
});

test('checklist: paridade PT-PT / EN / FR e português de Portugal com «tu»', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) {
      assert.equal(typeof v, 'string', `${l}.${k}`);
      assert.ok(v.trim().length > 0, `vazio: ${l}.${k}`);
      assert.ok(!FORBIDDEN.test(v), `${l}.${k}: ${v}`);
    }
  }
  assert.match(STRINGS.pt.h1, /Prepara/);
  assert.match(STRINGS.pt.lead, /Imprime|preenche|escreve/);
  assert.match(STRINGS.pt.print, /Imprimir folha A4/);
  assert.match(STRINGS.pt['ins.h'], /Seguros/);
  assert.match(STRINGS.pt['bank.h'], /sem palavras-passe/);
  assert.match(STRINGS.pt['docs.h'], /Documentos físicos/);
  assert.match(STRINGS.pt['people.h'], /Contactos de confiança/);
  assert.match(STRINGS.pt['never.h2'], /NUNCA guardar/);
  assert.match(STRINGS.pt['never.will'], /não substitui um testamento legal/);
  assert.match(STRINGS.en.h1, /A4 sheet/i);
  assert.match(STRINGS.en['bank.h'], /without passwords/i);
  assert.match(STRINGS.en['never.will'], /legal will/i);
  assert.match(STRINGS.fr.h1, /feuille A4/);
  assert.match(STRINGS.fr['bank.h'], /sans mots de passe/);
  assert.notEqual(STRINGS.en.h1, STRINGS.pt.h1);
  assert.notEqual(STRINGS.fr.h1, STRINGS.en.h1);
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
    if (m[2].trim()) assert.equal(m[2], STRINGS.pt[m[1]], m[1]);
  }
  for (const l of LANGS) {
    assert.ok(html.includes(`href="/checklist?lang=${l}"`), 'seletor ' + l);
    assert.equal(CHECKLIST_I18N[l].title, STRINGS[l]['meta.title']);
    assert.equal(CHECKLIST_I18N[l].desc, STRINGS[l]['meta.desc']);
    assert.equal(CHECKLIST_I18N[l].html, HTML_LANG[l]);
  }
  assert.equal(HOME.pt['nav.checklist'], 'Lista A4');
  assert.equal(HOME.en['nav.checklist'], 'A4 checklist');
  assert.equal(HOME.fr['nav.checklist'], 'Liste A4');
  assert.equal(GUIA.pt['nav.checklist'], HOME.pt['nav.checklist']);
  assert.equal(HOW.en['footer.checklist'], HOME.en['footer.checklist']);
});

test('checklist: SEO, sitemap, llms.txt, build, Worker e ausência de termos proibidos', () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/zib\.botvow\.org\/checklist">/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /hreflang="pt-PT"/);
  assert.match(sitemap, /https:\/\/zib\.botvow\.org\/checklist</);
  assert.doesNotMatch(sitemap, /https:\/\/zib\.botvow\.org\/checklist\.html/);
  assert.match(llms, /https:\/\/zib\.botvow\.org\/checklist/);
  for (const p of ['/checklist.html', '/checklist.css', '/checklist.js', '/checklist-i18n.js']) {
    assert.ok(buildSrc.includes(`'${p}'`), 'build.mjs sem ' + p);
  }
  assert.match(workerSrc, /\/checklist/);
  assert.match(workerSrc, /localizeChecklistHead/);
  assert.match(workerSrc, /assetPath/);
  const publicCopy = (s) => s.replace(/https?:\/\/[^\s"'<>]+/g, '').replace(/mailto:[^\s"'<>]+/g, '');
  for (const blob of [html, css, js, ldRaw, sitemap, llms]) assert.ok(!FORBIDDEN.test(publicCopy(blob)), 'termo proibido');
  for (const f of CHECKLIST_SRI_FILES) assert.ok(html.includes(`"${f}" integrity=`), 'SRI em falta para ' + f);
});

test('Worker: /checklist e /checklist.html com Content-Type, CSP e cabeçalhos; ?lang= traduz o cabeçalho', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/sri.mjs')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const built = fs.readFileSync(path.join(root, 'public/checklist.html'), 'utf8');
  for (const f of CHECKLIST_SRI_FILES) assert.ok(built.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI ' + f);

  const env = testEnv({
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/checklist.html' || p === '/checklist' ? path.join(root, 'public/checklist.html') : null;
      if (!file) return new Response('404', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  });
  for (const p of ['/checklist', '/checklist.html']) {
    const r = await worker.fetch(new Request('https://zib.botvow.org' + p), env);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, k);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/);
    const body = await r.text();
    assert.match(body, /Prepara a carta do cofre/);
    assert.match(body, /href="\/#demo"/);
    assert.match(body, /Imprimir folha A4/);
  }
  const en = await (await worker.fetch(new Request('https://zib.botvow.org/checklist?lang=en'), env)).text();
  assert.ok(en.startsWith('<!DOCTYPE html>\n<html lang="en-GB">'));
  assert.ok(en.includes(`<title data-i18n="meta.title">${STRINGS.en['meta.title']}</title>`));
  assert.ok(en.includes('<link rel="canonical" href="https://zib.botvow.org/checklist?lang=en">'));
  const fr = await (await worker.fetch(new Request('https://zib.botvow.org/checklist.html?lang=fr'), env)).text();
  assert.ok(fr.includes('<html lang="fr-FR">'));
  assert.equal(localizeChecklistHead(built, 'pt', 'https://zib.botvow.org').includes('lang=pt'), true);

  const served = await (await worker.fetch(new Request('https://zib.botvow.org/checklist'), env)).text();
  const servedLd = served.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(servedLd, 'JSON-LD inline em /checklist');
  assert.equal(JSON.parse(servedLd[1])['@graph'][0]['@type'], 'WebPage');

  const mod = await import(new URL('../deploy/worker.js?checklist=' + Date.now(), import.meta.url).href);
  const bundled = await mod.default.fetch(new Request('http://x/checklist'), testEnv());
  assert.equal(bundled.status, 200);
  assert.equal(bundled.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(bundled.headers.get('x-frame-options'), 'DENY');
  const bundledHtml = await bundled.text();
  assert.match(bundledHtml, /Imprimir folha A4/);
  const bundledLd = bundledHtml.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(bundledLd, 'JSON-LD inline no pacote');
  assert.equal(JSON.parse(bundledLd[1])['@graph'][0]['@type'], 'WebPage');
  const sm = await (await mod.default.fetch(new Request('http://x/sitemap.xml'), testEnv())).text();
  assert.match(sm, /https:\/\/zib\.botvow\.org\/checklist/);
});
