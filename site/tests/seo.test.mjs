// SEO: JSON-LD inline nas 7 páginas principais, sitemap só com URLs HTML canónicos, OG da raiz intacto.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CSP } from '../worker/worker.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const pages = [
  ['index.html', 'https://zib.botvow.org/'],
  ['guia.html', 'https://zib.botvow.org/guia'],
  ['como-funciona.html', 'https://zib.botvow.org/como-funciona'],
  ['checklist.html', 'https://zib.botvow.org/checklist'],
  ['envelopes.html', 'https://zib.botvow.org/envelopes'],
  ['emergencia.html', 'https://zib.botvow.org/emergencia'],
  ['kit.html', 'https://zib.botvow.org/kit'],
];
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const CANONICAL = [
  'https://zib.botvow.org/',
  'https://zib.botvow.org/?lang=pt',
  'https://zib.botvow.org/?lang=en',
  'https://zib.botvow.org/?lang=fr',
  'https://zib.botvow.org/guia',
  'https://zib.botvow.org/como-funciona',
  'https://zib.botvow.org/checklist',
  'https://zib.botvow.org/envelopes',
  'https://zib.botvow.org/emergencia',
  'https://zib.botvow.org/kit',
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

test('SEO: JSON-LD inline válido, sem src, nas 7 páginas principais', () => {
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
    assert.ok(!sitemap.includes('https://zib.botvow.org' + banned), banned);
  }
  assert.equal([...sitemap.matchAll(/hreflang="pt-PT"/g)].length, CANONICAL.length);
  assert.equal([...sitemap.matchAll(/hreflang="en"/g)].length, CANONICAL.length);
  assert.equal([...sitemap.matchAll(/hreflang="fr"/g)].length, CANONICAL.length);
  assert.equal([...sitemap.matchAll(/hreflang="x-default"/g)].length, CANONICAL.length);
  assert.match(sitemap, /<loc>https:\/\/zib\.botvow\.org\/guia<\/loc>[\s\S]*hreflang="x-default" href="https:\/\/zib\.botvow\.org\/guia"/);
  assert.match(sitemap, /<loc>https:\/\/zib\.botvow\.org\/kit<\/loc>[\s\S]*hreflang="pt-PT" href="https:\/\/zib\.botvow\.org\/kit\?lang=pt"/);
});

test('SEO: Open Graph da raiz / permanece em inglês para os cartões do X', () => {
  assert.ok(home.includes('<meta property="og:locale" content="en_GB">'));
  assert.ok(home.includes('<meta property="og:title" content="Zib — Leave your family what they need to know">'));
  assert.ok(home.includes('<meta property="og:description" content="Free vault, encrypted in your browser. Opens with a phrase you keep on a card. No account.">'));
  assert.ok(home.includes('<meta property="og:image" content="https://zib.botvow.org/og-en-v2.png">'));
});

test('SEO: CSP mantém script-src \'self\' sem unsafe-inline', () => {
  assert.match(CSP, /script-src 'self' https:\/\/challenges\.cloudflare\.com/);
  assert.ok(!CSP.includes('unsafe-inline'));
  assert.ok(!CSP.includes('unsafe-eval'));
});
