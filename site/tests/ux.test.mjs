import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as Z from '../public/zib-crypto.js';
import { LANGS, STRINGS, t } from '../public/i18n.js';
import { makeCardUrl, buildCardPdf } from '../public/zib-card.js';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const robots = fs.readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
const ld = JSON.parse(fs.readFileSync(new URL('../public/zib-ld.json', import.meta.url), 'utf8'));

const FORBIDDEN = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|blockchain|Etelvina/i;
const NEW_COPY_FORBIDDEN = /\bbeta\b|security review|criptomoeda|blockchain|\bbots?\b|Etelvina/i;

test('cartão e PDF: instruções em 3 passos, nas 3 línguas, para a frase e para cada parte', () => {
  for (const l of LANGS) {
    for (const key of ['cardp.foundPlain', 'cardp.partFound']) {
      const s = STRINGS[l][key];
      assert.match(s, /(?:^|\n)1\. /, `${l}.${key} passo 1`);
      assert.match(s, /\n2\. /, `${l}.${key} passo 2`);
      assert.match(s, /\n3\. /, `${l}.${key} passo 3`);
      assert.match(s, /\{host\}/);
      assert.match(s, /\{date\}/);
    }
    const htmlSteps = STRINGS[l]['cardp.foundHtml'];
    assert.match(htmlSteps, /<br>1\. /);
    assert.match(htmlSteps, /<br>2\. /);
    assert.match(htmlSteps, /<br>3\. /);
    assert.ok(STRINGS[l]['open.hint'].length > 20, l);
  }
  assert.match(html, /data-i18n="open.hint"/);
  assert.match(css, /white-space:pre-line/);
});

test('PDF imprimível: texto preto, fundo branco, marcas de corte e os 3 passos no cartão e nas partes', async () => {
  const phrase = await Z.newPhrase();
  const { shares } = await Z.sealVault(phrase, { carta: 'ux', ficheiros: [] }, { split: true });
  const date = '18/12/2031', host = 'zib.botvow.org';
  let hasPdftotext = false;
  try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); hasPdftotext = true; } catch { /* opcional */ }
  const tmpDir = hasPdftotext ? fs.mkdtempSync(path.join(os.tmpdir(), 'zib-ux-pdf-')) : null;
  try {
    for (const l of LANGS) {
      for (const [kind, words, n] of [['phrase', phrase, 0], ['part', shares[1], 2]]) {
        const isPart = kind === 'part';
        const pdf = buildCardPdf({
          kind,
          title: isPart ? t(l, 'cardp.partTitle', { n }) : t(l, 'cardp.title'),
          words,
          instructions: isPart ? t(l, 'cardp.partFound', { host, date }) : t(l, 'cardp.foundPlain', { host, date }),
          wordsNote: t(l, 'cardp.words'),
          qrCaption: t(l, 'cardp.qrCaption'),
          pdfNote: isPart ? t(l, 'res.partPdfNote') : t(l, 'res.pdfNote'),
          url: makeCardUrl(kind, words),
          footerHost: host,
        });
        const latin = Buffer.from(pdf).toString('latin1');
        assert.ok(latin.includes('0 0 0 rg'), 'texto e QR a preto');
        assert.ok(latin.includes('1 1 1 rg'), 'fundo branco');
        assert.ok(!latin.includes('0.553 0.396 0.063'), 'sem dourado no PDF (melhor a preto e branco)');
        assert.ok(!latin.includes('0.984 0.969 0.941'), 'sem fundo creme no PDF');
        assert.ok((latin.match(/ l S/g) || []).length >= 9, 'marcas de corte nos 4 cantos');
        if (hasPdftotext) {
          const pdfPath = path.join(tmpDir, `${l}-${kind}.pdf`);
          fs.writeFileSync(pdfPath, pdf);
          const txt = execFileSync('pdftotext', ['-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8' });
          assert.match(txt, /1\./);
          assert.match(txt, /2\./);
          assert.match(txt, /3\./);
        }
      }
    }
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('a11y: erros de guardar na página (sem alert), campos da frase sem corretor, foco no resultado', () => {
  assert.match(html, /id="avisoGuardar"[^>]*role="alert"/);
  assert.match(html, /id="resultado"[^>]*tabindex="-1"/);
  assert.match(html, /id="aberto"[^>]*tabindex="-1"/);
  for (const id of ['frase', 'parte1', 'parte2']) {
    assert.match(html, new RegExp(`id="${id}"[^>]*spellcheck="false"`));
    assert.match(html, new RegExp(`id="${id}"[^>]*autocomplete="off"`));
  }
  assert.ok(!/\balert\(/.test(app), 'a página já não usa alert()');
  assert.match(app, /function showSaveError/);
  assert.match(app, /function showOpenError/);
  assert.match(app, /function focusResult/);
  assert.match(app, /lastOpenError\(\)/);
  assert.match(app, /lastSaveError\(\)/);
  assert.match(html, /role="alert"/);
  assert.match(css, /@media print\{[\s\S]*#cartao\{[^}]*background:#fff;color:#000/);
});

test('SEO: JSON-LD gratuito e open-source, robots.txt com Sitemap, sem termos proibidos', () => {
  assert.match(html, /<script type="application\/ld\+json" src="\/zib-ld\.json"><\/script>/);
  assert.ok(!/<script(?![^>]*\bsrc=)[^>]*>/.test(html), 'JSON-LD externo para respeitar a CSP');
  const types = [].concat(ld['@type']);
  assert.ok(types.includes('WebApplication') && types.includes('SoftwareApplication'));
  assert.equal(ld.isAccessibleForFree, true);
  assert.equal(ld.offers.price, '0');
  assert.equal(ld.license, 'https://opensource.org/licenses/MIT');
  assert.equal(ld.url, 'https://zib.botvow.org/');
  assert.ok(!('aggregateRating' in ld));
  assert.match(robots, /^User-agent: \*/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Disallow: \/api\/$/m);
  assert.match(robots, /^Sitemap: https:\/\/zib\.botvow\.org\/sitemap\.xml$/m);
  for (const blob of [robots, JSON.stringify(ld)]) assert.ok(!FORBIDDEN.test(blob), 'termo proibido');
  for (const l of LANGS) {
    for (const k of ['open.hint', 'cardp.foundPlain', 'cardp.partFound', 'cardp.foundHtml']) {
      assert.ok(!NEW_COPY_FORBIDDEN.test(STRINGS[l][k]), `${l}.${k}`);
    }
  }
});
