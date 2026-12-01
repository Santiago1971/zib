// Builds tests/vectors/det-f2.json: a format-2 vault sealed by the browser code with a fixed RNG stream
// (salts, IVs, DEK, Shamir coefficient). Throwaway test data only. Usage: node tests/js/make_det_vector.mjs
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { resolveWeb } from './webdir.mjs';

const Z = await import(pathToFileURL(path.join(resolveWeb(), 'zib-crypto.js')));
const here = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(here, '..', 'vectors', 'det-f2.json');

const labelled = (label, n) => createHash('sha256').update('zib-det-vector/' + label).digest().subarray(0, n);
const hex = (u8) => Buffer.from(u8).toString('hex');

const orig = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
// Fixed, valid 9-word phrase: derive 8 entropy words from a labelled hash, then attach the check word.
globalThis.crypto.getRandomValues = (arr) => { arr.set(labelled('phrase-entropy', arr.length)); return arr; };
const phrase = await Z.newPhrase();
const { format } = await Z.checkPhrase(phrase);
if (format !== 2) throw new Error('phrase is not format 2');

const rng = {
  dek: labelled('dek', 32),
  body_iv: labelled('body-iv', 12),
  frase_salt: labelled('frase-salt', 16),
  frase_iv: labelled('frase-iv', 12),
  share_secret: labelled('share-secret', 16),
  partes_salt: labelled('partes-salt', 16),
  partes_iv: labelled('partes-iv', 12),
  shamir_coeff: labelled('shamir-coeff', 16),
};
const stream = [
  rng.dek, rng.body_iv, rng.frase_salt, rng.frase_iv,
  rng.share_secret, rng.partes_salt, rng.partes_iv, rng.shamir_coeff,
];
let i = 0;
globalThis.crypto.getRandomValues = (arr) => {
  const src = stream[i++];
  if (!src || src.length !== arr.length) {
    throw new Error(`unexpected RNG call #${i}: wanted ${src && src.length}, got ${arr.length}`);
  }
  arr.set(src);
  return arr;
};

const content = {
  carta: 'Carta determinística de teste: ação, ñ, 中文, 🌳.',
  ficheiros: [{ nome: 'a.bin', tipo: 'application/octet-stream', dados: 'AAEC/w==' }],
};
const now = new Date('2026-11-30T12:00:00.000Z');
const iterations = 1000;
const s = await Z.sealVault(phrase, content, { split: true, iterations, now });
if (i !== stream.length) throw new Error(`RNG used ${i} of ${stream.length} values`);
globalThis.crypto.getRandomValues = orig;

const vec = {
  generator: 'web/zib-crypto.js (fixed RNG stream)',
  note: 'Throwaway test data. Not a real vault. Salts, IVs, DEK and Shamir coefficient are SHA-256("zib-det-vector/<label>").',
  iterations,
  now: now.toISOString(),
  phrase,
  content,
  rng: Object.fromEntries(Object.entries(rng).map(([k, v]) => [k, hex(v)])),
  shares: s.shares,
  ids: s.ids,
  record: s.record,
};
fs.writeFileSync(out, JSON.stringify(vec, null, 1) + '\n');
console.log('wrote', out, 'phrase words', phrase.split(' ').length);
