import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs';
import { LANGS, STRINGS, MODELOS, HTML_LANG, detectLang, t } from '../public/i18n.js';
import worker, { HEAD_I18N, localizeHead } from '../worker/worker.js';
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
// Chaves que podem ficar vazias de propósito numa língua (nota da lista de palavras portuguesa só faz falta em EN/FR).
const MAY_BE_EMPTY = { pt: ['card.wordlist', 'cardp.words'] };

test('i18n: as 3 línguas têm exatamente as mesmas chaves e nenhum texto vazio por engano', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) {
      assert.equal(typeof v, 'string', `${l}.${k}`);
      if (!(MAY_BE_EMPTY[l] || []).includes(k)) assert.ok(v.trim().length > 0, `vazio: ${l}.${k}`);
    }
  }
  for (const k of ['card.wordlist', 'cardp.words']) for (const l of ['en', 'fr']) assert.match(STRINGS[l][k], /portug/i);
});
test('i18n: os mesmos parâmetros {x} e a mesma marcação nas 3 línguas', () => {
  const params = (s) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort().join(',');
  const tags = (s) => [...s.matchAll(/<\/?(\w+)/g)].map(m => m[1]).sort().join(',');
  for (const k of Object.keys(STRINGS.pt)) for (const l of LANGS) {
    assert.equal(params(STRINGS[l][k]), params(STRINGS.pt[k]), `parâmetros ${l}.${k}`);
    assert.equal(tags(STRINGS[l][k]), tags(STRINGS.pt[k]), `marcação ${l}.${k}`);
    if (!k.endsWith('Html')) assert.ok(!/[<>]/.test(STRINGS[l][k]), `texto simples com < >: ${l}.${k}`);
  }
});
test('i18n: todas as chaves usadas no HTML e na app existem; nenhuma chave fica por usar', () => {
  const used = new Set();
  for (const m of html.matchAll(/data-i18n(?:-html)?="([^"]+)"/g)) used.add(m[1]);
  for (const m of html.matchAll(/data-i18n-attr="([^"]+)"/g)) for (const p of m[1].split(';')) used.add(p.split(':')[1]);
  for (const m of app.matchAll(/\bt\('([\w.]+)'/g)) used.add(m[1]);
  for (const k of used) assert.ok(k in STRINGS.pt, 'chave em falta: ' + k);
  const apiCodes = [...fs.readFileSync(new URL('../worker/worker.js', import.meta.url), 'utf8').matchAll(/err\(\d+, '(\w+)'/g)].map(m => m[1]);
  for (const c of apiCodes) if (c !== 'no_route') assert.ok(('api.' + c) in STRINGS.pt, 'código do Worker sem tradução: ' + c);
  const dynamic = ['card.wordlist', 'api.', 'in.', 'cardp.', 'meta.'];
  const unused = Object.keys(STRINGS.pt).filter(k => !used.has(k) && !dynamic.some(d => k.startsWith(d)));
  assert.deepEqual(unused, []);
});
test('i18n: modelos de carta — 8 em cada língua, nomes e textos traduzidos', () => {
  for (const l of LANGS) { assert.equal(MODELOS[l].length, 8, l); for (const [n, v] of MODELOS[l]) assert.ok(n && v.length > 40, `${l}: ${n}`); }
  assert.notDeepEqual(MODELOS.en.map(m => m[0]), MODELOS.pt.map(m => m[0]));
  assert.notDeepEqual(MODELOS.fr.map(m => m[0]), MODELOS.en.map(m => m[0]));
});
test('i18n: deteção da língua do browser (pt-* → PT, fr-* → FR, resto → EN)', () => {
  assert.equal(detectLang(['pt-PT']), 'pt'); assert.equal(detectLang(['pt-BR', 'en']), 'pt');
  assert.equal(detectLang(['fr-CA']), 'fr'); assert.equal(detectLang(['fr-FR', 'pt']), 'fr');
  assert.equal(detectLang(['en-US']), 'en'); assert.equal(detectLang(['de-DE']), 'en');
  assert.equal(detectLang(['de-DE', 'fr']), 'fr'); assert.equal(detectLang([]), 'en'); assert.equal(detectLang(undefined), 'en');
  assert.equal(t('en', 'res.saved', { date: '01/02/2031' }), 'Saved. The letter is closed. Valid until 01/02/2031.');
});
test('i18n: o HTML estático (PT) coincide com o dicionário PT, e o seletor tem lang/hreflang/aria', () => {
  for (const m of html.matchAll(/data-i18n="([^"]+)"[^>]*>([^<]*)</g)) if (m[2].trim()) assert.equal(m[2], STRINGS.pt[m[1]], m[1]);
  for (const l of LANGS) {
    assert.ok(new RegExp(`<a href="/\\?lang=${l}" hreflang="[^"]+" lang="${HTML_LANG[l].split('-')[0]}[^"]*" data-lang="${l}"`).test(html), 'seletor ' + l);
    assert.ok(html.includes(`<link rel="alternate" hreflang="${l === 'pt' ? 'pt-PT' : l}" href="https://zibvault.org/?lang=${l}">`), 'hreflang ' + l);
  }
  assert.ok(html.includes('hreflang="x-default"'));
  assert.ok(/class="langs" role="group" aria-label=/.test(html));
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), 'sem scripts JS inline (CSP)');
  assert.ok(!/<script type="application\/ld\+json"[^>]*\bsrc=/.test(html), 'JSON-LD inline, sem src');
});
test('Worker: HEAD_I18N coincide com i18n.js; /?lang=en|fr devolve o cabeçalho já traduzido', async () => {
  for (const l of LANGS) {
    assert.equal(HEAD_I18N[l].title, STRINGS[l]['meta.title']); assert.equal(HEAD_I18N[l].desc, STRINGS[l]['meta.desc']);
    assert.equal(HEAD_I18N[l].shortDesc, STRINGS[l]['meta.shortDesc']); assert.equal(HEAD_I18N[l].ogAlt, STRINGS[l]['meta.ogAlt']);
    assert.equal(HEAD_I18N[l].html, HTML_LANG[l]);
  }
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const get = async (q) => (await worker.fetch(new Request('https://zib-vault.hmv-pt.workers.dev/' + q), env));
  const fr = await (await get('?lang=fr')).text();
  assert.ok(fr.startsWith('<!DOCTYPE html>\n<html lang="fr-FR">'));
  assert.ok(fr.includes(`<title data-i18n="meta.title">${STRINGS.fr['meta.title']}</title>`));
  assert.ok(fr.includes('<meta property="og:locale" content="fr_FR">'));
  assert.ok(fr.includes('<meta property="og:url" content="https://zibvault.org/?lang=fr">'));
  assert.ok(fr.includes('<link rel="canonical" href="https://zibvault.org/?lang=fr">'));
  // Pedido feito ao workers.dev: o canónico continua a ser zibvault.org (sem redirecionar).
  assert.ok(fr.includes('<meta property="og:image" content="https://zibvault.org/og-image-fr.png">') && !fr.includes('workers.dev'));
  assert.ok(fr.includes('<meta property="og:locale:alternate" content="pt_PT">') && fr.includes('<meta property="og:locale:alternate" content="en_GB">'));
  const en = await get('?lang=en'); assert.equal(en.headers.get('x-frame-options'), 'DENY');
  assert.ok((await en.text()).includes(`content="${STRINGS.en['meta.desc']}"`));
  assert.equal(await (await get('?lang=xx')).text(), html);   // língua desconhecida: HTML intacto
  assert.equal(await (await get('')).text(), html);
  assert.equal(localizeHead(html, 'pt', 'https://x').includes('<html lang="pt-PT">'), true);
});
test('Worker: erros da API levam um code estável (a página traduz)', async () => {
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} } };
  const r = await (await worker.fetch(new Request('http://x/api/vault/' + 'a'.repeat(40)), env)).json();
  assert.equal(r.code, 'not_found');
  const p = await (await worker.fetch(new Request('http://x/api/vault', { method: 'POST', body: '{"ids":[],"record":{}}' }), env)).json();
  assert.equal(p.code, 'invalid');
  const u = await (await worker.fetch(new Request('http://x/api/vault', { method: 'POST', body: '{}' }), { ZIB_KV: env.ZIB_KV })).json();
  assert.equal(u.code, 'unavailable');
});

test('HTML estático: etiquetas de pré-visualização (og/twitter) em português; título da página em PT', () => {
  assert.match(html, /<html lang="pt-PT">/);
  assert.ok(html.includes('<title data-i18n="meta.title">Zib — Deixa à tua família o que ela precisa de saber</title>'));
  assert.ok(html.includes('<meta property="og:locale" content="pt_PT">'));
  assert.ok(html.includes('<meta property="og:locale:alternate" content="en_GB">'));
  assert.ok(html.includes('<meta property="og:locale:alternate" content="fr_FR">'));
  assert.ok(html.includes('<meta property="og:title" content="Zib — Deixa à tua família o que ela precisa de saber">'));
  assert.ok(html.includes('<meta property="og:description" content="Cofre gratuito para instruções, contas, seguros e documentos. A carta fica fechada neste computador. Abre-se com um cartão.">'));
  assert.ok(html.includes('<meta name="twitter:title" content="Zib — Deixa à tua família o que ela precisa de saber">'));
  assert.ok(html.includes('<meta name="twitter:description" content="Cofre gratuito, sem conta. A carta fica fechada neste computador. Abre-se com um cartão.">'));
  assert.ok(html.includes('<meta property="og:image" content="https://zibvault.org/og-image-pt.png">') && html.includes('<meta name="twitter:image" content="https://zibvault.org/og-image-pt.png">'));
  assert.ok(!/revis[aã]o de seguran[cç]a/i.test(html) && !/security review/i.test(html));
});

test('Worker: pré-visualização PT em / e /?lang=pt; EN em /?lang=en; FR em /?lang=fr', async () => {
  const EN = 'Free vault, no account. The letter stays closed on this computer. Opens with a card.';
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const get = async (q) => (await worker.fetch(new Request('https://zibvault.org/' + q), env)).text();
  const root = await get('');
  assert.ok(root.includes(`<meta property="og:description" content="${STRINGS.pt['meta.desc']}">`));
  assert.ok(root.includes(`<meta name="twitter:description" content="${STRINGS.pt['meta.shortDesc']}">`));
  const en = await get('?lang=en');
  assert.ok(en.includes(`<meta property="og:description" content="${EN}">`));
  assert.ok(en.includes(`<meta name="twitter:description" content="${EN}">`));
  assert.ok(en.includes(`<meta name="description" data-i18n-attr="content:meta.desc" content="${STRINGS.en['meta.desc']}">`));
  for (const l of ['pt', 'fr']) {
    const b = await get('?lang=' + l);
    assert.ok(b.includes(`<meta property="og:description" content="${STRINGS[l]['meta.desc']}">`), l);
    assert.ok(b.includes(`<meta name="twitter:description" content="${STRINGS[l]['meta.shortDesc']}">`), l);
  }
});

test('Worker: página 404 em PT, EN e FR (?lang= ou Accept-Language), com ligação para o início; API 404 continua JSON', async () => {
  const { NOT_FOUND_I18N, notFoundLang } = await import('../worker/worker.js');
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response('404', { status: 404 }) } };
  const get = (p, al, method = 'GET') => worker.fetch(new Request('https://zibvault.org' + p, { method, headers: al ? { 'accept-language': al } : {} }), env);
  const cases = [
    ['/nao-existe', undefined, 'pt'], ['/nao-existe?lang=pt', undefined, 'pt'], ['/nao-existe?lang=en', undefined, 'en'], ['/nao-existe?lang=fr', undefined, 'fr'],
    ['/nao-existe', 'fr-FR,fr;q=0.9,en;q=0.8', 'fr'], ['/nao-existe', 'en-US,en;q=0.9', 'en'], ['/nao-existe', 'de-DE,de;q=0.9', 'en'],
    ['/nao-existe', 'en;q=0.5,pt-BR;q=0.9', 'pt'], ['/nao-existe?lang=fr', 'en', 'fr'], ['/nao-existe?lang=xx', 'fr', 'fr'],
  ];
  for (const [p, al, l] of cases) {
    const r = await get(p, al); const b = await r.text(); const t = NOT_FOUND_I18N[l];
    assert.equal(r.status, 404, p);
    assert.match(r.headers.get('content-type'), /^text\/html/, p);
    assert.ok(b.includes(`<html lang="${t.html}">`), `${p} ${al}: html lang`);
    assert.ok(b.includes(`<h1>${t.h1}</h1>`), `${p} ${al}: h1`);
    assert.ok(b.includes(`<a class="btn" href="/?lang=${l}">${t.back}</a>`), `${p} ${al}: ligação para o início`);
    assert.ok(b.includes('href="/css/base.css"') && b.includes('href="/css/tema-zib.css"'), 'estilo do site');
    assert.ok(!/<script/i.test(b) && !/\sstyle=/i.test(b), 'sem scripts nem estilos inline (CSP)');
    assert.equal(r.headers.get('x-frame-options'), 'DENY');
    assert.ok(!/\bbeta\b/i.test(b) && !/security review|revis[aã]o de seguran[cç]a/i.test(b));
  }
  assert.equal(notFoundLang(new URL('https://x/a'), null), 'pt');
  const h = await get('/nao-existe?lang=en', undefined, 'HEAD'); assert.equal(h.status, 404); assert.equal((await h.text()).length, 0);
  const api = await get('/api/nao-existe'); assert.equal(api.status, 404); assert.match(api.headers.get('content-type'), /application\/json/);
});

test('Worker: sem ?lang (rastreadores como o Twitterbot) as metas de partilha da raiz saem em português, com og-image-pt', async () => {
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const IMG = 'https://zibvault.org/og-image-pt.png', T = 'Zib — Deixa à tua família o que ela precisa de saber';
  const get = async (q, headers = {}) => (await worker.fetch(new Request('https://zibvault.org/' + q, { headers }), env)).text();
  for (const [q, h] of [['', {}], ['', { 'user-agent': 'Twitterbot/1.0' }], ['', { 'accept-language': 'pt-PT,pt;q=0.9' }], ['?v=2', { 'user-agent': 'Twitterbot/1.0' }]]) {
    const b = await get(q, h); const w = `/${q} ${JSON.stringify(h)}`;
    for (const m of [`<meta property="og:title" content="${T}">`, `<meta name="twitter:title" content="${T}">`, `<meta property="og:image" content="${IMG}">`,
      `<meta name="twitter:image" content="${IMG}">`, `<meta property="og:locale" content="pt_PT">`, `<meta name="twitter:card" content="summary_large_image">`])
      assert.ok(b.includes(m), `${m} em ${w}`);
    assert.ok(b.includes('og:image:alt" content="Logótipo Zib') && b.includes('og-image-pt.png') && /og:title" content="[^"]*Deixa/.test(b), w);
  }
  const en = await get('?lang=en');
  assert.ok(en.includes('<meta property="og:locale" content="en_GB">'));
  assert.ok(en.includes('<meta property="og:image" content="https://zibvault.org/og-en-v2.png">'));
  const png = fs.readFileSync(new URL('../public/og-image-pt.png', import.meta.url));
  assert.equal(png.readUInt32BE(16), 1200); assert.equal(png.readUInt32BE(20), 630);
});

test('Worker: /?lang=pt e /?lang=fr mantêm as imagens e os textos traduzidos; /?lang=en usa og-en-v2', async () => {
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const get = async (l) => (await worker.fetch(new Request('https://zibvault.org/?lang=' + l), env)).text();
  for (const [l, img] of [['pt', 'og-image-pt.png'], ['fr', 'og-image-fr.png']]) {
    const b = await get(l);
    assert.ok(b.includes(`<meta property="og:image" content="https://zibvault.org/${img}">`) && b.includes(`<meta name="twitter:image" content="https://zibvault.org/${img}">`), l);
    assert.ok(b.includes(`<meta property="og:title" content="${STRINGS[l]['meta.title']}">`), l);
    assert.ok(!b.includes('<meta property="og:image" content="https://zibvault.org/og-en-v2.png">') && !b.includes('<meta name="twitter:image" content="https://zibvault.org/og-en-v2.png">'), l);
  }
  assert.ok((await get('pt')).includes('Deixa à tua família'));
  assert.ok((await get('en')).includes('<meta property="og:image" content="https://zibvault.org/og-en-v2.png">'));
});

test('Worker: ?v=2 põe a og:url no URL pedido com o v (em / e em /?lang=pt|fr); o canonical não muda', async () => {
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const get = async (q) => (await worker.fetch(new Request('https://zibvault.org/' + q, { headers: { 'user-agent': 'Twitterbot/1.0' } }), env)).text();
  const og = (b) => b.match(/<meta property="og:url" content="([^"]*)"/)[1];
  const can = (b) => b.match(/<link rel="canonical" href="([^"]*)"/)[1];
  for (const [q, want] of [['?v=2', 'https://zibvault.org/?v=2'], ['?v=2&lang=en', 'https://zibvault.org/?lang=en&v=2'],
    ['?lang=pt&v=2', 'https://zibvault.org/?lang=pt&v=2'], ['?lang=fr&v=x.y_z-1', 'https://zibvault.org/?lang=fr&v=x.y_z-1']]) {
    const b = await get(q);
    assert.equal(og(b), want, q);
    assert.equal(can(b), can(await get(q.replace(/[?&]v=[^&]*/, '').replace(/^&/, '?'))), 'canonical ' + q);
  }
  const v2 = await get('?v=2');
  assert.ok(v2.includes('<meta property="og:image" content="https://zibvault.org/og-image-pt.png">'));
  assert.ok(v2.includes('<meta property="og:title" content="Zib — Deixa à tua família o que ela precisa de saber">'));
  assert.ok((await get('?lang=pt&v=2')).includes('<meta property="og:image" content="https://zibvault.org/og-image-pt.png">'));
  assert.equal(og(await get('')), 'https://zibvault.org/');
});

test('Worker: v inválido (caracteres fora de [A-Za-z0-9._-], vazio ou mais de 16 caracteres) deixa a og:url como estava', async () => {
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async () => new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const get = async (q) => (await worker.fetch(new Request('https://zibvault.org/' + q), env)).text();
  for (const q of ['?v=', '?v=%22x', '?v=%3Cscript%3E', '?v=a%20b', '?v=' + 'a'.repeat(17), '?v=%C3%A9']) {
    const b = await get(q);
    assert.ok(b.includes('<meta property="og:url" content="https://zibvault.org/">'), q);
  }
  assert.ok((await get('?v=' + 'a'.repeat(16))).includes('content="https://zibvault.org/?v=' + 'a'.repeat(16) + '"'));
});
