// Generates tests/vectors/*.json with the browser code (web/zib-crypto.js).
// Usage: node tests/js/make_vectors.mjs
// The phrases and parts in the vectors are throwaway test data.
import fs from 'node:fs'; import path from 'node:path'; import { pathToFileURL } from 'node:url';
import { resolveWeb } from './webdir.mjs';
const root = path.join(path.dirname(new URL(import.meta.url).pathname), '..', '..');
const Z = await import(pathToFileURL(path.join(resolveWeb(), 'zib-crypto.js')));
const V1 = await import(pathToFileURL(path.join(root, 'tests/fixtures/zib-crypto-v1.js')));
const out = path.join(path.dirname(new URL(import.meta.url).pathname), '..', 'vectors');
const content = { carta: 'Olá! Carta de teste com acentos: ção, ü, € e emoji 🌳.\nSegunda linha.',
  ficheiros: [{ nome: 'nota.txt', tipo: 'text/plain', dados: Buffer.from('ficheiro de teste\n').toString('base64') }] };
const write = (name, obj) => fs.writeFileSync(path.join(out, name), JSON.stringify(obj, null, 1) + '\n');
for (const [name, iterations] of [['js-f2-fast.json', 1000], ['js-f2-full.json', 600000]]) {
  const phrase = await Z.newPhrase();
  const s = await Z.sealVault(phrase, content, { split: true, iterations });
  write(name, { generator: 'web/zib-crypto.js', iterations, phrase, shares: s.shares, ids: s.ids, record: s.record, content });
}
const p1 = V1.newPhrase();
const s1 = await V1.sealVault(p1, content, { split: true, iterations: 1000 });
write('js-f1.json', { generator: 'tests/fixtures/zib-crypto-v1.js', iterations: 1000, phrase: p1, shares: s1.shares, ids: s1.ids, record: s1.record, content });
// Known-answer vectors for the deterministic pieces.
const kat = { normalize: Z.normalize('  Ábaco, ÁGUA-viva\tçedilha  '), checkWord: [], id2: [], shares: [] };
for (let i = 0; i < 5; i++) { const ph = await Z.newPhrase(); kat.checkWord.push(ph); kat.id2.push({ phrase: ph, id: (await Z.lookupFromPhrase(ph, 1000)).id }); }
kat.expiry = ['2024-02-29T12:34:56.789Z', '2026-11-29T00:00:00.000Z', '2027-12-31T23:59:59.999Z'].map(t => [t, Z.expiryFrom(new Date(t))]);
write('js-kat.json', kat);
console.log('ok');
