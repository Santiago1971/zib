// Re-seals a deterministic vector with the browser code and the same RNG stream. stdin: vector JSON; stdout: {record,ids,shares}.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveWeb } from './webdir.mjs';

const Z = await import(pathToFileURL(path.join(resolveWeb(), 'zib-crypto.js')));
let input = ''; for await (const c of process.stdin) input += c;
const v = JSON.parse(input);
const order = ['dek', 'body_iv', 'frase_salt', 'frase_iv', 'share_secret', 'partes_salt', 'partes_iv', 'shamir_coeff'];
const stream = order.map((k) => Uint8Array.from(Buffer.from(v.rng[k], 'hex')));
let i = 0;
globalThis.crypto.getRandomValues = (arr) => {
  const src = stream[i++];
  if (!src || src.length !== arr.length) throw new Error(`RNG #${i}: wanted ${src && src.length}, got ${arr.length}`);
  arr.set(src);
  return arr;
};
const s = await Z.sealVault(v.phrase, v.content, { split: true, iterations: v.iterations, now: new Date(v.now) });
if (i !== stream.length) throw new Error(`RNG used ${i} of ${stream.length}`);
process.stdout.write(JSON.stringify({ record: s.record, ids: s.ids, shares: s.shares }));
