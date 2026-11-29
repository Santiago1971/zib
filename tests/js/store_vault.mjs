// Creates a vault with the browser code and stores it through /api/v1 (solving the PoW in Node).
// stdin: {base, content}; stdout: {phrase, shares, ids}. Test data only.
import path from 'node:path'; import { createHash } from 'node:crypto'; import { pathToFileURL } from 'node:url';
const web = process.env.ZIB_WEB_DIR || '/workspace/zib-v2';
const Z = await import(pathToFileURL(path.join(web, 'public/zib-crypto.js')));
let input = ''; for await (const c of process.stdin) input += c;
const { base, content } = JSON.parse(input);
const phrase = await Z.newPhrase();
const { record, ids, shares } = await Z.sealVault(phrase, content, { split: true });
const body = JSON.stringify({ ids, record });
const ch = await (await fetch(base + '/api/v1/challenge')).json();
const bh = createHash('sha256').update(body).digest('hex');
const lz = (d) => { let n = 0; for (const b of d) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; } return n; };
let nonce = 0; while (lz(createHash('sha256').update(`${ch.challenge}.${bh}.${nonce}`).digest()) < ch.bits) nonce++;
const r = await fetch(base + '/api/v1/vault', { method: 'POST', body, headers: { 'content-type': 'application/json', 'x-zib-pow-challenge': ch.challenge, 'x-zib-pow-nonce': String(nonce) } });
if (r.status !== 200) { console.error(r.status, await r.text()); process.exit(1); }
process.stdout.write(JSON.stringify({ phrase, shares, ids }));
