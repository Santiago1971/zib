// Property tests for the browser cipher (fast-check). Not a substitute for a review.
import { createRequire } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const fc = require('fast-check');
const Z = await import(pathToFileURL(path.join(here, 'zib-crypto.js')));

const IT = 1000;
let failed = 0;

async function check(name, fn) {
  try {
    await fn();
    console.log('ok', name);
  } catch (e) {
    failed++;
    console.error('FAIL', name, e);
  }
}

await check('AES-GCM round-trip and tampered ciphertext is rejected', () =>
  fc.assert(fc.asyncProperty(fc.uint8Array({ maxLength: 4096 }), fc.string({ maxLength: 80 }), async (plain, aad) => {
    const { kek } = await Z.deriveFromSecret('teste de propriedade', 'frase', IT);
    const enc = await Z.aesEncrypt(kek, plain, aad);
    const dec = await Z.aesDecrypt(kek, enc, aad);
    if (Buffer.compare(Buffer.from(dec), Buffer.from(plain)) !== 0) throw new Error('round-trip');
    const ct = Z.b64.dec(enc.ct);
    if (ct.length) {
      ct[0] ^= 1;
      await Z.aesDecrypt(kek, { iv: enc.iv, ct: Z.b64.enc(ct) }, aad).then(
        () => { throw new Error('tamper should fail'); },
        () => {},
      );
    }
  }), { numRuns: 40 }),
);

await check('Shamir 2-of-4: every pair recovers; a single share does not', () =>
  fc.assert(fc.property(fc.uint8Array({ minLength: 16, maxLength: 16 }), (secretU8) => {
    const secret = Uint8Array.from(secretU8);
    const sh = Z.shamirSplit(secret, 4, 2);
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        const got = Z.shamirCombine([sh[i], sh[j]]);
        if (Buffer.compare(Buffer.from(got), Buffer.from(secret)) !== 0) throw new Error('pair');
      }
    }
    const one = Z.shamirCombine([sh[0]]);
    if (Buffer.compare(Buffer.from(one), Buffer.from(secret)) === 0) throw new Error('single share opened the secret');
  }), { numRuns: 40 }),
);

await check('format 2: seal and open with the phrase and with 2-of-4; tampered body fails', () =>
  fc.assert(fc.asyncProperty(fc.string({ maxLength: 200 }), async (carta) => {
    const phrase = await Z.newPhrase();
    const content = { carta, ficheiros: [] };
    const s = await Z.sealVault(phrase, content, { split: true, iterations: IT });
    const k = await Z.lookupFromPhrase(phrase, IT);
    const opened = await Z.openRecord(s.record, k, 'frase');
    if (opened.carta !== carta) throw new Error('phrase open');
    const k2 = await Z.lookupFromShares([s.shares[0], s.shares[2]], IT);
    const opened2 = await Z.openRecord(s.record, k2, 'partes');
    if (opened2.carta !== carta) throw new Error('shares open');
    const bad = structuredClone(s.record);
    const ct = Z.b64.dec(bad.body.ct);
    ct[0] ^= 1;
    bad.body.ct = Z.b64.enc(ct);
    await Z.openRecord(bad, k, 'frase').then(
      () => { throw new Error('tamper should fail'); },
      () => {},
    );
  }), { numRuns: 20 }),
);

if (failed) {
  console.error(failed, 'property test(s) failed');
  process.exit(1);
}
console.log('fast-check: all properties passed');
