// Gera as imagens estáticas do cartão impresso de exemplo (PT/EN/FR).
// Usa o PDF real do produto (buildCardPdf) com uma frase fictícia determinística.
// Não imprime a frase. Correr a partir de site/: node scripts/make-card-preview.mjs
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as Z from '../public/zib-crypto.js';
import { LANGS, t, DATE_LOCALE } from '../public/i18n.js';
import { makeCardUrl, buildCardPdf } from '../public/zib-card.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pub = path.join(root, 'public');

function examplePhrase() {
  const seed = createHash('sha256').update('zib-cartao-exemplo-ficticio-v1').digest();
  const orig = crypto.getRandomValues.bind(crypto);
  crypto.getRandomValues = (arr) => {
    const out = arr instanceof Uint8Array ? arr : new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    for (let i = 0; i < out.length; i++) out[i] = seed[i % seed.length];
    return arr;
  };
  return Z.newPhrase().finally(() => { crypto.getRandomValues = orig; });
}

const fmt = (iso, lang) => new Date(iso).toLocaleDateString(DATE_LOCALE[lang], { day: '2-digit', month: '2-digit', year: 'numeric' });
const remindIso = (iso) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() - 6); return d.toISOString(); };

const phrase = await examplePhrase();
const n = phrase.split(' ').filter(Boolean).length;
if (n !== Z.PHRASE_WORDS_V2) throw new Error('A frase de exemplo não tem o número de palavras do produto.');
await Z.checkPhrase(phrase);

const expiresAt = '2031-12-31T00:00:00.000Z';
const host = 'zibvault.org';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zib-card-preview-'));

try {
  for (const lang of LANGS) {
    const date = fmt(expiresAt, lang);
    const remind = fmt(remindIso(expiresAt), lang);
    const pdf = buildCardPdf({
      kind: 'phrase',
      title: t(lang, 'cardp.title'),
      words: phrase,
      instructions: t(lang, 'cardp.foundPlain', { host, date, remind }),
      wordsNote: t(lang, 'cardp.words'),
      qrCaption: t(lang, 'cardp.qrCaption'),
      pdfNote: t(lang, 'res.pdfNote'),
      url: makeCardUrl('phrase', phrase, 'https://zibvault.org'),
      footerHost: host,
    });
    const pdfPath = path.join(tmp, `cartao-${lang}.pdf`);
    const pngBase = path.join(tmp, `cartao-${lang}`);
    fs.writeFileSync(pdfPath, pdf);
    execFileSync('pdftoppm', ['-png', '-r', '130', '-f', '1', '-l', '1', pdfPath, pngBase], { stdio: 'pipe' });
    const pngPath = `${pngBase}-1.png`;
    const webpPath = path.join(pub, `cartao-exemplo-${lang}.webp`);
    execFileSync('python3', [path.join(root, 'scripts/crop-card-preview.py'), pngPath, webpPath, lang], { stdio: 'inherit' });
    const size = fs.statSync(webpPath).size;
    console.log(`cartao-exemplo-${lang}.webp ${size} bytes`);
  }
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
