import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as Z from '../public/zib-crypto.js';
import { LANGS, STRINGS, t } from '../public/i18n.js';
import { makeCardUrl, buildCardPdf } from '../public/zib-card.js';
import { openSavedPhrase, openSavedShares } from '../public/zib-verify.js';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const css = fs.readFileSync(new URL('../public/style.css', import.meta.url), 'utf8');
const robots = fs.readFileSync(new URL('../public/robots.txt', import.meta.url), 'utf8');
const ldMatch = html.match(/<script type="application\/ld\+json">\s*([\s\S]*?)\s*<\/script>/);
const ld = JSON.parse(ldMatch ? ldMatch[1] : 'null');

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
  const date = '18/12/2031', host = 'zibvault.org';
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
          instructions: isPart ? t(l, 'cardp.partFound', { host, date, remind: '18/06/2031' }) : t(l, 'cardp.foundPlain', { host, date, remind: '18/06/2031' }),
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
  assert.match(html, /<script type="application\/ld\+json">/);
  assert.ok(ldMatch, 'JSON-LD inline em falta');
  assert.ok(!/<script type="application\/ld\+json"[^>]*\bsrc=/.test(html), 'JSON-LD inline, sem src');
  assert.ok(!/<script(?![^>]*\btype="application\/ld\+json")(?![^>]*\bsrc=)[^>]*>/.test(html), 'sem scripts JS inline (CSP)');
  assert.doesNotMatch(html, /zib-ld\.json/);
  const types = [].concat(ld['@type']);
  assert.ok(types.includes('WebApplication') && types.includes('SoftwareApplication'));
  assert.equal(ld.isAccessibleForFree, true);
  assert.equal(ld.offers.price, '0');
  assert.equal(ld.license, 'https://opensource.org/licenses/MIT');
  assert.equal(ld.url, 'https://zibvault.org/');
  assert.ok(!('aggregateRating' in ld));
  assert.match(robots, /^User-agent: \*/m);
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Disallow: \/api\/$/m);
  assert.match(robots, /^Sitemap: https:\/\/zibvault\.org\/sitemap\.xml$/m);
  for (const blob of [robots, JSON.stringify(ld)]) assert.ok(!FORBIDDEN.test(blob), 'termo proibido');
  for (const l of LANGS) {
    for (const k of ['open.hint', 'cardp.foundPlain', 'cardp.partFound', 'cardp.foundHtml']) {
      assert.ok(!NEW_COPY_FORBIDDEN.test(STRINGS[l][k]), `${l}.${k}`);
    }
  }
});

const IT = 1000;
const letter = 'A chave da casa da avó está no vaso do patamar.';
const NEW_KEYS = [
  'card.p3', 'dist.h', 'dist.1', 'dist.2', 'dist.3', 'dist.4', 'dist.note',
  'test.h', 'test.lead', 'test.partsFirst', 'test.partsLead', 'test.pick', 'test.sheet',
  'test.partsBtn', 'test.pasteSummary', 'test.part1Ph', 'test.part2Ph', 'test.pasteBtn',
  'test.phraseLead', 'test.phrasePh', 'test.phraseBtn', 'test.checking',
  'test.okPhrase', 'test.okParts', 'test.needTwo',
];
const sealFast = async (split) => {
  const phrase = await Z.newPhrase();
  return { phrase, ...(await Z.sealVault(phrase, { carta: letter, ficheiros: [] }, { split, iterations: IT, idIterations: IT })) };
};

test('Testar antes de guardar: 2 partes válidas abrem; partes iguais ou inválidas falham; a frase simples também se valida', async () => {
  const split = await sealFast(true);
  for (const [i, j] of [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]) {
    const opened = await openSavedShares(split.record, split.shares[i], split.shares[j], IT);
    assert.equal(opened.carta, letter, `par ${i + 1}+${j + 1}`);
  }
  await assert.rejects(() => openSavedShares(split.record, split.shares[0], split.shares[0], IT), /pessoas diferentes/);
  await assert.rejects(() => openSavedShares(split.record, split.shares[1], 'abacate '.repeat(13).trim(), IT));
  const broken = split.shares[2].split(' '); broken[4] = broken[4] === 'mestre' ? 'abelha' : 'mestre';
  await assert.rejects(() => openSavedShares(split.record, split.shares[0], broken.join(' '), IT));

  const plain = await sealFast(false);
  const openedPhrase = await openSavedPhrase(plain.record, plain.phrase, IT);
  assert.equal(openedPhrase.carta, letter);
  await assert.rejects(() => openSavedPhrase(plain.record, plain.phrase.split(' ').slice(0, 8).join(' '), IT), (e) => e?.name === 'ZibInputError' && e.code === 'contagem' && e.n === 8);
  const badPhrase = plain.phrase.split(' '); badPhrase[0] = badPhrase[0] === 'abacate' ? 'abelha' : 'abacate';
  await assert.rejects(() => openSavedPhrase(plain.record, badPhrase.join(' '), IT));
  const other = await Z.newPhrase();
  await assert.rejects(() => openSavedPhrase(plain.record, other, IT));
});

test('Testar antes de guardar: a página confirma no browser, sem novo pedido, e limpa os campos depois do sucesso', () => {
  assert.match(app, /from '\.\/zib-verify\.js'/);
  assert.match(app, /openSavedPhrase\(lastSaved\.record/);
  assert.match(app, /openSavedShares\(lastSaved\.record/);
  assert.match(app, /id="testeEstado" role="alert" aria-live="polite"/);
  assert.match(app, /\$\('testeFrase'\)\.value = ''/);
  assert.match(app, /\$\('testeParte1'\)\.value = ''/);
  assert.match(app, /\$\('testeParte2'\)\.value = ''/);
  assert.match(app, /lastSaved = \{ phrase, shares, expiresAt: record\.expiresAt, record/);
  const verify = fs.readFileSync(new URL('../public/zib-verify.js', import.meta.url), 'utf8');
  assert.match(verify, /lookupFromPhrase/);
  assert.match(verify, /lookupFromShares/);
  assert.match(verify, /openRecord/);
  assert.ok(!/fetch\s*\(/.test(verify), 'a verificação local não pode ir ao servidor');
  assert.ok(!/fetch\s*\(/.test(app.slice(app.indexOf('async function runSaveTest'), app.indexOf('function bindSaveTest'))), 'o teste no ecrã de confirmação não pode ir ao servidor');
});

test('Como distribuir as 4 folhas: bloco presente e com paridade PT-PT / EN / FR', () => {
  assert.match(html, /id="distFolhas"/);
  assert.match(html, /data-i18n="dist.h"/);
  assert.match(html, /data-i18n="card.p3"/);
  assert.match(app, /distHtml\(\)/);
  assert.match(app, /t\('test\.h'\)/);
  const titles = {
    pt: 'Como distribuir as 4 folhas pela família',
    en: 'How to share the 4 sheets with the family',
    fr: 'Comment répartir les 4 feuilles dans la famille',
  };
  for (const l of LANGS) {
    assert.equal(STRINGS[l]['dist.h'], titles[l], l);
    for (const k of ['dist.1', 'dist.2', 'dist.3', 'dist.4', 'dist.note', 'card.p3']) {
      assert.ok(STRINGS[l][k].trim().length > 20, `${l}.${k}`);
    }
    assert.match(STRINGS[l]['dist.note'], /2/);
    assert.match(STRINGS[l]['dist.note'], /1/);
    assert.notEqual(STRINGS.en['dist.h'], STRINGS.pt['dist.h']);
    assert.notEqual(STRINGS.fr['dist.h'], STRINGS.en['dist.h']);
  }
  assert.match(STRINGS.pt['dist.h'], /tu|família|folhas/);
  assert.match(STRINGS.pt['test.lead'], /imprimires|arquivares/);
  assert.match(STRINGS.pt['dist.1'], /envelope|pasta/);
});

test('textos novos: sem termos proibidos em PT-PT, EN e FR', () => {
  const extra = /\bcripto\b|\bIA\b|\bbots?\b/i;
  for (const l of LANGS) {
    for (const k of NEW_KEYS) {
      const s = STRINGS[l][k];
      assert.ok(!FORBIDDEN.test(s) && !NEW_COPY_FORBIDDEN.test(s) && !extra.test(s), `${l}.${k}: ${s}`);
    }
  }
  const verify = fs.readFileSync(new URL('../public/zib-verify.js', import.meta.url), 'utf8');
  for (const blob of [html, app, verify, css]) assert.ok(!FORBIDDEN.test(blob), 'termo proibido no sítio');
});
