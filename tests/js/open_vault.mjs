// Opens a vault made by Python with the browser code. stdin: {record, phrase?|shares?, iterations}; stdout: content JSON.
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { resolveWeb } from './webdir.mjs';
const Z = await import(pathToFileURL(path.join(resolveWeb(), 'zib-crypto.js')));
let input = ''; for await (const c of process.stdin) input += c;
const { record, phrase, shares, iterations, ids } = JSON.parse(input);
const key = phrase ? await Z.lookupFromPhrase(phrase, iterations) : await Z.lookupFromShares(shares, iterations);
const which = phrase ? 'frase' : 'partes';
if (ids && !ids.includes(key.id)) { console.error('id mismatch'); process.exit(2); }
process.stdout.write(JSON.stringify({ id: key.id, content: await Z.openRecord(record, key, which) }));
