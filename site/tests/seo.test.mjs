// SEO: JSON-LD inline nas 7 páginas principais, sitemap só com URLs HTML canónicos, OG da raiz intacto.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import worker, { CSP } from '../worker/worker.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pages = [
  ['index.html', 'https://zibvault.org/'],
  ['guia.html', 'https://zibvault.org/guia'],
  ['como-funciona.html', 'https://zibvault.org/como-funciona'],
  ['checklist.html', 'https://zibvault.org/checklist'],
  ['envelopes.html', 'https://zibvault.org/envelopes'],
  ['emergencia.html', 'https://zibvault.org/emergencia'],
  ['kit.html', 'https://zibvault.org/kit'],
  ['abrir.html', 'https://zibvault.org/abrir'],
  ['privacidade.html', 'https://zibvault.org/privacidade'],
];
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const CANONICAL = [
  'https://zibvault.org/',
  'https://zibvault.org/?lang=pt',
  'https://zibvault.org/?lang=en',
  'https://zibvault.org/?lang=fr',
  'https://zibvault.org/guia',
  'https://zibvault.org/como-funciona',
  'https://zibvault.org/checklist',
  'https://zibvault.org/envelopes',
  'https://zibvault.org/emergencia',
  'https://zibvault.org/kit',
  'https://zibvault.org/abrir',
  'https://zibvault.org/privacidade',
];

function inlineLd(html, label) {
  const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
  const ld = [];
  for (const [, attrs, body] of scripts) {
    const isLd = /\btype\s*=\s*"application\/ld\+json"/.test(attrs);
    if (isLd) {
      assert.equal(attrs.trim(), 'type="application/ld+json"', label + ': JSON-LD só com type, sem src');
      assert.ok(!/\bsrc\s*=/.test(attrs), label + ': JSON-LD sem src');
      const parsed = JSON.parse(body);
      assert.equal(parsed['@context'], 'https://schema.org', label);
      ld.push(parsed);
    } else {
      assert.match(attrs, /\bsrc\s*=/, label + ': script JS tem de ter src');
      assert.equal(body.trim(), '', label + ': script JS sem corpo inline');
    }
  }
  assert.equal(ld.length, 1, label + ': um bloco JSON-LD');
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), label + ': sem JS inline');
  return ld[0];
}

test('SEO: JSON-LD inline válido, sem src, nas páginas principais', () => {
  for (const [file, url] of pages) {
    const html = fs.readFileSync(path.join(root, 'public', file), 'utf8');
    const ld = inlineLd(html, file);
    const blob = JSON.stringify(ld);
    assert.ok(blob.includes(url) || ld.url === url || (Array.isArray(ld['@graph']) && ld['@graph'].some((n) => n.url === url)), file + ': url canónica no JSON-LD');
  }
  for (const leftover of ['zib-ld.json', 'guia-ld.json', 'como-funciona-ld.json', 'checklist-ld.json', 'envelopes-ld.json', 'emergencia-ld.json', 'kit-ld.json']) {
    assert.ok(!fs.existsSync(path.join(root, 'public', leftover)), leftover + ' já não é servido à parte');
  }
});

test('SEO: sitemap.xml só com URLs HTML canónicos e hreflang intacto', () => {
  const locs = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(locs, CANONICAL);
  for (const banned of ['/guia.html', '/como-funciona.html', '/checklist.html', '/envelopes.html', '/emergencia.html', '/kit.html', '/llms.txt', '/.well-known/mcp.json', '/zib-abrir-offline.html']) {
    assert.ok(!sitemap.includes('https://zibvault.org' + banned), banned);
  }
  assert.equal([...sitemap.matchAll(/hreflang="pt-PT"/g)].length, CANONICAL.length);
  assert.equal([...sitemap.matchAll(/hreflang="en"/g)].length, CANONICAL.length);
  assert.equal([...sitemap.matchAll(/hreflang="fr"/g)].length, CANONICAL.length);
  assert.equal([...sitemap.matchAll(/hreflang="x-default"/g)].length, CANONICAL.length);
  assert.match(sitemap, /<loc>https:\/\/zibvault\.org\/guia<\/loc>[\s\S]*hreflang="x-default" href="https:\/\/zibvault\.org\/guia"/);
  assert.match(sitemap, /<loc>https:\/\/zibvault\.org\/kit<\/loc>[\s\S]*hreflang="pt-PT" href="https:\/\/zibvault\.org\/kit\?lang=pt"/);
});

test('SEO: Open Graph da raiz / em português, com og-image-pt', () => {
  assert.ok(home.includes('<meta property="og:locale" content="pt_PT">'));
  assert.ok(home.includes('<meta property="og:title" content="Zib — Deixa à tua família o que ela precisa de saber">'));
  assert.ok(home.includes('<meta property="og:description" content="Cofre gratuito para instruções, contas, seguros e documentos. A carta fica fechada neste computador. Abre-se com um cartão.">'));
  assert.ok(home.includes('<meta property="og:image" content="https://zibvault.org/og-image-pt.png">'));
});

test('SEO: CSP mantém script-src \'self\' sem unsafe-inline', () => {
  assert.match(CSP, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.ok(!CSP.includes('unsafe-inline'));
  assert.ok(!CSP.includes('unsafe-eval'));
});

test('Worker: 301 de zib.botvow.org e www.zibvault.org para https://zibvault.org', async () => {
  const env = { ZIB_DEV: '1', ZIB_KV: { get: async () => null, put: async () => {} } };
  for (const host of ['zib.botvow.org', 'www.zibvault.org']) {
    const r = await worker.fetch(new Request(`https://${host}/guia?lang=fr&v=2`), env);
    assert.equal(r.status, 301, host);
    assert.equal(r.headers.get('location'), 'https://zibvault.org/guia?lang=fr&v=2', host);
    assert.equal(r.headers.get('x-frame-options'), 'DENY', host);
  }
  const api = await worker.fetch(new Request('https://zib.botvow.org/api/v1/challenge?x=1'), env);
  assert.equal(api.status, 301);
  assert.equal(api.headers.get('location'), 'https://zibvault.org/api/v1/challenge?x=1');
  const canonical = await worker.fetch(new Request('https://zibvault.org/robots.txt'), {
    ...env,
    ASSETS: { fetch: async () => new Response('User-agent: *\n', { headers: { 'content-type': 'text/plain' } }) },
  });
  assert.equal(canonical.status, 200);
  const workersDev = await worker.fetch(new Request('https://zib-vault.hmv-pt.workers.dev/robots.txt'), {
    ...env,
    ASSETS: { fetch: async () => new Response('User-agent: *\n', { headers: { 'content-type': 'text/plain' } }) },
  });
  assert.equal(workersDev.status, 200);
});
