// Hub /kit: HTML, JSON-LD, i18n, sitemap, build, Worker e termos proibidos.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS, HTML_LANG } from '../public/kit-i18n.js';
import { STRINGS as HOME } from '../public/i18n.js';
import { STRINGS as GUIA } from '../public/guia-i18n.js';
import { STRINGS as HOW } from '../public/como-funciona-i18n.js';
import { STRINGS as CHECK } from '../public/checklist-i18n.js';
import { STRINGS as ENV } from '../public/envelopes-i18n.js';
import { STRINGS as EM } from '../public/emergencia-i18n.js';
import worker, { KIT_I18N, SECURITY_HEADERS, localizeKitHead } from '../worker/worker.js';
import { KIT_SRI_FILES, sriOf } from '../scripts/sri.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/kit.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const guia = fs.readFileSync(path.join(root, 'public/guia.html'), 'utf8');
const how = fs.readFileSync(path.join(root, 'public/como-funciona.html'), 'utf8');
const checklist = fs.readFileSync(path.join(root, 'public/checklist.html'), 'utf8');
const envelopes = fs.readFileSync(path.join(root, 'public/envelopes.html'), 'utf8');
const emergencia = fs.readFileSync(path.join(root, 'public/emergencia.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/kit.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/kit.js'), 'utf8');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const llms = fs.readFileSync(path.join(root, 'public/llms.txt'), 'utf8');
const buildSrc = fs.readFileSync(path.join(root, 'scripts/build.mjs'), 'utf8');
const workerSrc = fs.readFileSync(path.join(root, 'worker/worker.js'), 'utf8');
const ldMatch = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
const ldRaw = ldMatch ? ldMatch[1] : '';
const FORBIDDEN = new RegExp([
  '\\bb' + 'eta\\b',
  'secu' + 'rity re' + 'view',
  'revis[aã]o de seguran[cç]a',
  '\\bcripto\\b',
  'cripto' + 'moeda',
  '\\bcry' + 'pto\\b',
  'block' + 'chain',
  '\\bIA\\b',
  '\\bbots?\\b',
].join('|'), 'i');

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

test('kit: ficheiro existe, HTML válido, 4 passos e impressão do resumo', () => {
  assert.ok(fs.existsSync(path.join(root, 'public/kit.html')));
  assertWellFormed(html);
  assert.match(html, /<a class="skip" href="#conteudo"/);
  assert.match(html, /<h1[^>]*>Kit familiar Zib em 4 passos — ~15 minutos<\/h1>/);
  const headings = [...html.matchAll(/<h([1-3])\b/g)].map((m) => +m[1]);
  assert.equal(headings[0], 1);
  for (let i = 1; i < headings.length; i++) assert.ok(headings[i] <= headings[i - 1] + 1, 'salto de heading');
  assert.ok(headings.includes(2));
  assert.match(html, /id="btnPrint"/);
  assert.match(html, /Imprimir resumo/);
  assert.match(js, /window\.print\(\)/);
  assert.match(css, /@media print/);
  assert.match(css, /background:#fff/);
  assert.match(css, /color:#000/);
  assert.match(css, /nav\.site/);
  assert.match(css, /grid-template-columns:1fr/);
  assert.match(css, /\.more-links/);
  assert.match(css, /\.more,/);
  assert.match(html, /Passo 1 — Preparar o que vais escrever/);
  assert.match(html, /Passo 2 — Criar e cifrar o cofre/);
  assert.match(html, /Passo 3 — Imprimir e identificar os 4 envelopes/);
  assert.match(html, /Passo 4 — Entregar o guia de emergência e o abridor offline/);
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), 'sem scripts JS inline (CSP)');
  assert.ok(!/<script type="application\/ld\+json"[^>]*\bsrc=/.test(html), 'JSON-LD inline, sem src');
  assert.ok(!/\sstyle=/.test(html), 'sem estilos inline (CSP)');
  assert.ok(!/\sonclick=/.test(html), 'sem handlers inline');
  const htmlNoLd = html.replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/, '');
  assert.ok(!/https?:\/\/(?!zib\.botvow\.org|github\.com\/Santiago1971\/zib)/.test(htmlNoLd.replace(/https:\/\/zib\.botvow\.org[^"'\s]*/g, '').replace('https://github.com/Santiago1971/zib', '')), 'sem recursos externos');
});

test('kit: JSON-LD WebPage e HowTo', () => {
  assert.ok(ldRaw, 'JSON-LD inline em falta');
  const ld = JSON.parse(ldRaw);
  assert.equal(ld['@context'], 'https://schema.org');
  const graph = ld['@graph'];
  assert.ok(Array.isArray(graph));
  const page = graph.find((n) => n['@type'] === 'WebPage');
  const howTo = graph.find((n) => n['@type'] === 'HowTo');
  assert.ok(page && howTo);
  assert.equal(page.url, 'https://zib.botvow.org/kit');
  assert.equal(howTo.url, 'https://zib.botvow.org/kit');
  assert.equal(howTo.totalTime, 'PT15M');
  assert.equal(howTo.step.length, 4);
  const blob = JSON.stringify(ld);
  assert.match(blob, /2 de 4|2-of-4|2 parmi 4/);
  assert.match(blob, /5 anos/);
  assert.match(blob, /AES-GCM/);
  assert.match(html, /<script type="application\/ld\+json">/);
  assert.doesNotMatch(html, /kit-ld\.json/);
});

test('kit: avisos obrigatórios, 4 passos e ligações úteis', () => {
  assert.match(html, /grátis, sem conta/);
  assert.match(html, /cifrado no teu navegador/);
  assert.match(html, /AES-GCM/);
  assert.match(html, /2 de 4 \(Shamir\)/);
  assert.match(html, /5 anos/);
  assert.match(html, /sempre gratuito/);
  assert.match(html, /não substitui um testamento legal/i);
  assert.match(html, /palavras-passe/);
  assert.match(html, /códigos bancários/);
  assert.match(html, /seguros/);
  assert.match(html, /documentos físicos/);
  assert.match(html, /contactos de confiança/);
  assert.match(html, /Parte 1 de 4/);
  assert.match(html, /Parte 4 de 4/);
  assert.match(html, /Recebeste um envelope Zib\? O que fazer em 3 passos/);
  assert.match(html, /100% offline/);
  assert.match(html, /href="\/checklist"/);
  assert.match(html, /href="\/"/);
  assert.match(html, /href="\/#demo"/);
  assert.match(html, /href="\/envelopes"/);
  assert.match(html, /href="\/emergencia"/);
  assert.match(html, /href="\/zib-abrir-offline\.html"/);
  assert.match(html, /download="zib-abrir-offline\.html"/);
  assert.match(html, /href="\/guia"/);
  assert.match(html, /href="\/como-funciona"/);
  assert.match(html, /href="https:\/\/github\.com\/Santiago1971\/zib"/);
  assert.match(home, /href="\/kit"/);
  assert.match(home, /data-i18n="nav.kit"/);
  assert.match(home, /data-i18n="footer.kit"/);
  assert.match(guia, /href="\/kit"/);
  assert.match(guia, /data-i18n="nav.kit"/);
  assert.match(guia, /data-i18n="footer.kit"/);
  assert.match(how, /href="\/kit"/);
  assert.match(how, /data-i18n="nav.kit"/);
  assert.match(how, /data-i18n="footer.kit"/);
  assert.match(checklist, /href="\/kit"/);
  assert.match(checklist, /data-i18n="nav.kit"/);
  assert.match(checklist, /data-i18n="footer.kit"/);
  assert.match(envelopes, /href="\/kit"/);
  assert.match(envelopes, /data-i18n="nav.kit"/);
  assert.match(envelopes, /data-i18n="footer.kit"/);
  assert.match(emergencia, /href="\/kit"/);
  assert.match(emergencia, /data-i18n="nav.kit"/);
  assert.match(emergencia, /data-i18n="footer.kit"/);
});

test('kit: paridade PT-PT / EN / FR e português de Portugal com «tu»', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) {
      assert.equal(typeof v, 'string', `${l}.${k}`);
      assert.ok(v.trim().length > 0, `vazio: ${l}.${k}`);
      assert.ok(!FORBIDDEN.test(v), `${l}.${k}: ${v}`);
    }
  }
  assert.match(STRINGS.pt.h1, /Kit familiar Zib em 4 passos/);
  assert.match(STRINGS.pt.lead, /o que precisas/);
  assert.match(STRINGS.pt.lead, /cifrado no teu navegador/);
  assert.match(STRINGS.pt.print, /Imprimir resumo/);
  assert.match(STRINGS.pt['s1.h'], /Preparar o que vais escrever/);
  assert.match(STRINGS.pt['s2.h'], /Criar e cifrar o cofre/);
  assert.match(STRINGS.pt['s2.p'], /AES-GCM/);
  assert.match(STRINGS.pt['s2.p'], /Shamir/);
  assert.match(STRINGS.pt['s3.h'], /4 envelopes/);
  assert.match(STRINGS.pt['s4.h'], /abridor offline/);
  assert.match(STRINGS.pt.notice, /não substitui um testamento legal/i);
  assert.match(STRINGS.en.h1, /Zib family kit in 4 steps/i);
  assert.match(STRINGS.en['s1.h'], /Prepare what you will write/i);
  assert.match(STRINGS.en.notice, /legal will/i);
  assert.match(STRINGS.fr.h1, /Kit familial Zib en 4 étapes/);
  assert.match(STRINGS.fr['s1.h'], /Préparer ce que vous allez écrire/);
  assert.notEqual(STRINGS.en.h1, STRINGS.pt.h1);
  assert.notEqual(STRINGS.fr.h1, STRINGS.en.h1);
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) {
    if (m[2].trim()) assert.equal(m[2], STRINGS.pt[m[1]], m[1]);
  }
  for (const l of LANGS) {
    assert.ok(html.includes(`href="/kit?lang=${l}"`), 'seletor ' + l);
    assert.equal(KIT_I18N[l].title, STRINGS[l]['meta.title']);
    assert.equal(KIT_I18N[l].desc, STRINGS[l]['meta.desc']);
    assert.equal(KIT_I18N[l].html, HTML_LANG[l]);
  }
  assert.equal(HOME.pt['nav.kit'], 'Kit');
  assert.equal(HOME.en['nav.kit'], 'Kit');
  assert.equal(HOME.fr['nav.kit'], 'Kit');
  assert.equal(GUIA.pt['nav.kit'], HOME.pt['nav.kit']);
  assert.equal(HOW.en['footer.kit'], HOME.en['footer.kit']);
  assert.equal(CHECK.fr['nav.kit'], HOME.fr['nav.kit']);
  assert.equal(ENV.pt['nav.kit'], HOME.pt['nav.kit']);
  assert.equal(EM.pt['footer.kit'], HOME.pt['footer.kit']);
});

test('kit: SEO, sitemap, llms.txt, build, Worker e ausência de termos proibidos', () => {
  assert.match(html, /<link rel="canonical" href="https:\/\/zib\.botvow\.org\/kit">/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /name="twitter:card"/);
  assert.match(html, /hreflang="pt-PT"/);
  assert.match(sitemap, /https:\/\/zib\.botvow\.org\/kit</);
  assert.doesNotMatch(sitemap, /https:\/\/zib\.botvow\.org\/kit\.html/);
  assert.match(llms, /https:\/\/zib\.botvow\.org\/kit/);
  for (const p of ['/kit.html', '/kit.css', '/kit.js', '/kit-i18n.js']) {
    assert.ok(buildSrc.includes(`'${p}'`), 'build.mjs sem ' + p);
  }
  assert.match(workerSrc, /\/kit/);
  assert.match(workerSrc, /localizeKitHead/);
  assert.match(workerSrc, /assetPath/);
  const publicCopy = (s) => s.replace(/https?:\/\/[^\s"'<>]+/g, '').replace(/mailto:[^\s"'<>]+/g, '');
  for (const blob of [html, css, js, ldRaw, sitemap, llms]) assert.ok(!FORBIDDEN.test(publicCopy(blob)), 'termo proibido');
  for (const f of KIT_SRI_FILES) assert.ok(html.includes(`"${f}" integrity=`), 'SRI em falta para ' + f);
});

test('Worker: /kit e /kit.html com Content-Type, CSP e cabeçalhos; ?lang= traduz o cabeçalho', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/sri.mjs')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const built = fs.readFileSync(path.join(root, 'public/kit.html'), 'utf8');
  for (const f of KIT_SRI_FILES) assert.ok(built.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI ' + f);

  const env = testEnv({
    fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/kit.html' || p === '/kit' ? path.join(root, 'public/kit.html') : null;
      if (!file) return new Response('404', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    },
  });
  for (const p of ['/kit', '/kit.html']) {
    const r = await worker.fetch(new Request('https://zib.botvow.org' + p), env);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), 'text/html; charset=utf-8');
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) assert.equal(r.headers.get(k), v, k);
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.match(r.headers.get('content-security-policy') || '', /default-src 'none'/);
    const body = await r.text();
    assert.match(body, /Kit familiar Zib em 4 passos/);
    assert.match(body, /href="\/#demo"/);
    assert.match(body, /Imprimir resumo/);
    assert.match(body, /Passo 1/);
    assert.match(body, /Passo 4/);
  }
  const en = await (await worker.fetch(new Request('https://zib.botvow.org/kit?lang=en'), env)).text();
  assert.ok(en.startsWith('<!DOCTYPE html>\n<html lang="en-GB">'));
  assert.ok(en.includes(`<title data-i18n="meta.title">${STRINGS.en['meta.title']}</title>`));
  assert.ok(en.includes('<link rel="canonical" href="https://zib.botvow.org/kit?lang=en">'));
  const fr = await (await worker.fetch(new Request('https://zib.botvow.org/kit.html?lang=fr'), env)).text();
  assert.ok(fr.includes('<html lang="fr-FR">'));
  assert.equal(localizeKitHead(built, 'pt', 'https://zib.botvow.org').includes('lang=pt'), true);

  const served = await (await worker.fetch(new Request('https://zib.botvow.org/kit'), env)).text();
  const servedLd = served.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(servedLd, 'JSON-LD inline em /kit');
  assert.equal(JSON.parse(servedLd[1])['@graph'][0]['@type'], 'WebPage');

  const mod = await import(new URL('../deploy/worker.js?kit=' + Date.now(), import.meta.url).href);
  const bundled = await mod.default.fetch(new Request('http://x/kit'), testEnv());
  assert.equal(bundled.status, 200);
  assert.equal(bundled.headers.get('content-type'), 'text/html; charset=utf-8');
  assert.equal(bundled.headers.get('x-frame-options'), 'DENY');
  const bundledHtml = await bundled.text();
  assert.match(bundledHtml, /Imprimir resumo/);
  const bundledLd = bundledHtml.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
  assert.ok(bundledLd, 'JSON-LD inline no pacote');
  assert.equal(JSON.parse(bundledLd[1])['@graph'][0]['@type'], 'WebPage');
  const sm = await (await mod.default.fetch(new Request('http://x/sitemap.xml'), testEnv())).text();
  assert.match(sm, /https:\/\/zib\.botvow\.org\/kit/);
});
