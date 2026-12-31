// Página /privacidade: textos PT/EN/FR, Worker, SRI e frase obrigatória.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS, STRINGS, HTML_LANG } from '../public/privacidade-i18n.js';
import { STRINGS as HOME } from '../public/i18n.js';
import worker, { PRIVACY_I18N, localizePrivacyHead } from '../worker/worker.js';
import { PRIVACY_SRI_FILES, sriOf } from '../scripts/sri.mjs';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/privacidade.html'), 'utf8');
const home = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'public/privacidade.js'), 'utf8');
const sitemap = fs.readFileSync(path.join(root, 'public/sitemap.xml'), 'utf8');
const FRASE = 'Contamos só quantos cofres e cartões são criados por dia, sem saber quem os cria nem o que escrevem.';

test('privacidade: frase PT obrigatória e traduções EN/FR naturais', () => {
  assert.equal(STRINGS.pt.lead, FRASE);
  assert.equal(HOME.pt['hero.stats'], FRASE);
  assert.match(html, new RegExp(FRASE.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  assert.match(STRINGS.en.lead, /only count how many vaults and cards/i);
  assert.match(STRINGS.fr.lead, /comptons seulement combien de coffres et de cartes/i);
  assert.ok(!/#/.test(STRINGS.pt.lead + STRINGS.en.lead + STRINGS.fr.lead));
  assert.match(html, /gratuito, sem conta/);
  assert.match(home, /href="\/privacidade"/);
  assert.match(sitemap, /https:\/\/zibvault\.org\/privacidade</);
  assert.ok(!/fetch\s*\(|XMLHttpRequest|sendBeacon/.test(js), 'a página de privacidade não conta visitas');
});

test('privacidade: i18n PT/EN/FR e Worker HEAD', () => {
  const ref = Object.keys(STRINGS.pt).sort();
  for (const l of LANGS) {
    assert.deepEqual(Object.keys(STRINGS[l]).sort(), ref, l);
    for (const [k, v] of Object.entries(STRINGS[l])) assert.ok(String(v).trim(), `${l}.${k}`);
    assert.equal(PRIVACY_I18N[l].title, STRINGS[l]['meta.title']);
    assert.equal(PRIVACY_I18N[l].html, HTML_LANG[l]);
  }
});

test('Worker: /privacidade com 200, CSP e ?lang=', async () => {
  execFileSync(process.execPath, [path.join(root, 'scripts/sri.mjs')], { cwd: root, stdio: 'ignore' });
  execFileSync(process.execPath, [path.join(root, 'scripts/build.mjs')], { cwd: root, stdio: 'ignore' });
  const built = fs.readFileSync(path.join(root, 'public/privacidade.html'), 'utf8');
  for (const f of PRIVACY_SRI_FILES) assert.ok(built.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI ' + f);
  const env = {
    ZIB_DEV: '1',
    ZIB_KV: { get: async () => null, put: async () => {} },
    ASSETS: { fetch: async (req) => {
      const p = new URL(req.url).pathname;
      const file = p === '/privacidade.html' || p === '/privacidade' ? path.join(root, 'public/privacidade.html') : null;
      if (!file) return new Response('404', { status: 404 });
      return new Response(fs.readFileSync(file), { headers: { 'content-type': 'text/html; charset=utf-8' } });
    } },
  };
  for (const p of ['/privacidade', '/privacidade.html']) {
    const r = await worker.fetch(new Request('https://zibvault.org' + p), env);
    assert.equal(r.status, 200, p);
    assert.match(r.headers.get('content-security-policy') || '', /connect-src 'self'/);
  }
  const en = await (await worker.fetch(new Request('https://zibvault.org/privacidade?lang=en'), env)).text();
  assert.ok(en.includes('<html lang="en-GB">'));
  assert.ok(en.includes(STRINGS.en['meta.title']));
  const localized = localizePrivacyHead(built, 'fr', 'https://zibvault.org');
  assert.ok(localized.includes('Confidentialité sur Zib'));
});
