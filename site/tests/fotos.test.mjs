// Várias fotos no caderno Idas da família: redução local, tecto de 6, cofre antigo continua a abrir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as Z from '../public/zib-crypto.js';
import { LANGS, STRINGS, MODELOS } from '../public/i18n.js';
import {
  MAX_PHOTOS, PHOTO_MAX_SIDE, FILE_MAX, RECORD_MAX,
  isFamilyTripLetter, fitSize, photoFileName, estimateRecordBytes, vaultFits,
  remainingPhotoBudget, reducePhoto,
} from '../public/zib-fotos.js';
import { CSP } from '../worker/worker.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const fotos = fs.readFileSync(path.join(root, 'public/zib-fotos.js'), 'utf8');
const abrir = fs.readFileSync(path.join(root, 'public/abrir.js'), 'utf8');
const offline = fs.readFileSync(path.join(root, 'offline/app.js'), 'utf8');
const IT = 1000;

function mockBitmap(width, height) {
  return { width, height, close() {} };
}

function mockCanvasFactory(sizes) {
  return (w, h) => {
    sizes.push({ w, h });
    return {
      width: w,
      height: h,
      getContext: () => ({ drawImage() {} }),
      async convertToBlob({ type, quality }) {
        const area = w * h;
        const size = Math.max(32, Math.round(area * quality * 0.12));
        return new Blob([new Uint8Array(size)], { type });
      },
    };
  };
}

function fakeFile(name, bytes, type = 'image/jpeg') {
  return new File([new Uint8Array(bytes)], name, { type });
}

test('caderno Idas da família: até 6 fotos, textos simples nas 3 línguas', () => {
  assert.equal(MAX_PHOTOS, 6);
  assert.equal(PHOTO_MAX_SIDE, 1600);
  assert.equal(STRINGS.pt['save.filesHintMany'], 'Podes juntar até 6 fotos. Ficam mais leves automaticamente.');
  for (const l of LANGS) {
    assert.match(STRINGS[l]['save.filesHintMany'], /6/);
    assert.match(STRINGS[l]['save.imgMany'], /foto|photo/i);
    assert.match(STRINGS[l]['err.photoFit'], /\{name\}/);
    assert.match(STRINGS[l]['fits.p1'], /6/);
    const model = MODELOS[l].find(([n]) => /família|Family trips|Sorties en famille/.test(n))[1];
    assert.match(model, /6/);
  }
  assert.match(app, /from '\.\/zib-fotos\.js'/);
  assert.match(app, /MAX_PHOTOS/);
  assert.match(app, /reducePhoto/);
  assert.match(html, /modulepreload" href="\/zib-fotos\.js"/);
  assert.match(html, /id="img"/);
});

test('deteção do caderno e redução de medidas: lado maior cerca de 1600 px', () => {
  assert.equal(isFamilyTripLetter('IDAS DA FAMÍLIA\nCaderno'), true);
  assert.equal(isFamilyTripLetter('FAMILY TRIPS\nNotebook'), true);
  assert.equal(isFamilyTripLetter('SORTIES EN FAMILLE\nCarnet'), true);
  assert.equal(isFamilyTripLetter('A chave da casa'), false);
  assert.deepEqual(fitSize(800, 600), { width: 800, height: 600, scaled: false });
  const big = fitSize(4000, 3000);
  assert.equal(big.scaled, true);
  assert.equal(Math.max(big.width, big.height), 1600);
  assert.equal(big.width, 1600);
  assert.equal(big.height, 1200);
  const tall = fitSize(1200, 4000);
  assert.equal(tall.height, 1600);
  assert.equal(tall.width, 480);
  assert.equal(photoFileName('praia.PNG', 'image/jpeg'), 'praia.jpg');
  assert.equal(photoFileName('ria.jpg', 'image/webp'), 'ria.webp');
});

test('redução: canvas, qualidade ajustada, resultado abaixo do tecto', async () => {
  const sizes = [];
  const file = fakeFile('barco.jpg', 3 * 1024 * 1024);
  const out = await reducePhoto(file, {
    createImageBitmap: async () => mockBitmap(4000, 3000),
    makeCanvas: mockCanvasFactory(sizes),
    maxBytes: FILE_MAX,
  });
  assert.ok(sizes.length >= 1);
  assert.equal(Math.max(sizes[0].w, sizes[0].h), 1600);
  assert.ok(out.tipo === 'image/webp' || out.tipo === 'image/jpeg');
  assert.match(out.nome, /\.(webp|jpg)$/);
  const raw = Z.b64.dec(out.dados);
  assert.ok(raw.length < file.size, 'a foto reduzida fica mais leve');
  assert.ok(raw.length <= FILE_MAX);
});

test('redução: se a qualidade alta não chega, desce a qualidade ou o tamanho', async () => {
  const qualities = [];
  const file = fakeFile('grande.jpg', 2 * 1024 * 1024);
  const out = await reducePhoto(file, {
    createImageBitmap: async () => mockBitmap(3200, 2400),
    maxBytes: 80 * 1024,
    makeCanvas: (w, h) => ({
      width: w, height: h,
      getContext: () => ({ drawImage() {} }),
      async convertToBlob({ type, quality }) {
        qualities.push(quality);
        const size = Math.round(w * h * quality * 0.2);
        return new Blob([new Uint8Array(size)], { type });
      },
    }),
  });
  assert.ok(qualities.some((q) => q < 0.82), 'a qualidade desce quando é preciso');
  assert.ok(Z.b64.dec(out.dados).length <= 80 * 1024);
});

test('redução: mensagem clara se a foto não cabe mesmo depois de reduzir', async () => {
  const file = fakeFile('enorme.jpg', 1024);
  await assert.rejects(
    () => reducePhoto(file, {
      createImageBitmap: async () => mockBitmap(1600, 1200),
      maxBytes: 100,
      makeCanvas: (w, h) => ({
        width: w, height: h,
        getContext: () => ({ drawImage() {} }),
        async convertToBlob({ type }) {
          return new Blob([new Uint8Array(5000)], { type });
        },
      }),
    }),
    (e) => e.zibKey === 'err.photoFit' && e.zibParams.name === 'enorme.jpg',
  );
});

test('redução: foto original demasiado grande ou ilegível', async () => {
  await assert.rejects(
    () => reducePhoto(fakeFile('pesada.jpg', 10), {
      maxOriginal: 4,
      createImageBitmap: async () => mockBitmap(10, 10),
      makeCanvas: mockCanvasFactory([]),
    }),
    (e) => e.zibKey === 'err.photoOrigBig',
  );
  await assert.rejects(
    () => reducePhoto(fakeFile('má.jpg', 20), {
      createImageBitmap: async () => { throw new Error('decode'); },
      makeCanvas: mockCanvasFactory([]),
    }),
    (e) => e.zibKey === 'err.photoRead',
  );
});

test('seis fotos reduzidas cabem no limite atual do cofre; o conjunto demasiado grande é recusado', async () => {
  const photos = [];
  for (let i = 0; i < 6; i++) {
    photos.push(await reducePhoto(fakeFile(`f${i}.jpg`, 200000), {
      createImageBitmap: async () => mockBitmap(2400, 1800),
      makeCanvas: mockCanvasFactory([]),
    }));
  }
  const carta = MODELOS.pt.find(([n]) => n === 'Idas da família')[1];
  assert.equal(photos.length, 6);
  assert.equal(vaultFits(carta, photos), true);
  assert.ok(estimateRecordBytes(carta, photos) < RECORD_MAX);

  const huge = { nome: 'x.jpg', tipo: 'image/jpeg', dados: Z.b64.enc(new Uint8Array(5 * 1024 * 1024)) };
  assert.equal(vaultFits('carta', [huge, huge, huge, huge]), false);
  assert.equal(remainingPhotoBudget('carta', [huge, huge, huge, huge]), 0);
});

test('cofre com 6 fotos abre; cofre antigo com 1 imagem continua a abrir, também no formato da lista', async () => {
  const phrase = await Z.newPhrase();
  const fotos6 = Array.from({ length: 6 }, (_, i) => ({
    nome: `foto-${i + 1}.jpg`, tipo: 'image/jpeg', dados: Z.b64.enc(new Uint8Array([i, 2, 3, 250])),
  }));
  const sealed = await Z.sealVault(phrase, { carta: 'IDAS DA FAMÍLIA\nSeis fotos.', ficheiros: fotos6 }, { iterations: IT, idIterations: IT });
  const opened = await Z.openRecord(sealed.record, await Z.lookupFromPhrase(phrase, IT), 'frase');
  assert.equal(opened.ficheiros.length, 6);
  assert.deepEqual(opened.ficheiros.map((f) => f.nome), fotos6.map((f) => f.nome));
  assert.equal(opened.ficheiros[5].dados, fotos6[5].dados);

  const oldPhrase = await Z.newPhrase();
  const one = [{ nome: 'unica.jpg', tipo: 'image/jpeg', dados: Z.b64.enc(new Uint8Array([9, 8, 7])) }];
  const old = await Z.sealVault(oldPhrase, { carta: 'Carta antiga com uma imagem.', ficheiros: one }, { iterations: IT, idIterations: IT });
  const oldOpen = await Z.openRecord(old.record, await Z.lookupFromPhrase(oldPhrase, IT), 'frase');
  assert.equal(oldOpen.ficheiros.length, 1);
  assert.equal(oldOpen.ficheiros[0].nome, 'unica.jpg');
});

test('abrir no sítio e no abridor offline lista todos os ficheiros; formato e CSP iguais', () => {
  assert.match(app, /c\.ficheiros\.map/);
  assert.match(abrir, /c\.ficheiros\.map/);
  assert.match(offline, /Array\.isArray\(c\.ficheiros\)/);
  assert.match(fotos, /OffscreenCanvas|createElement\('canvas'\)/);
  assert.ok(!/fetch\s*\(|XMLHttpRequest|WebSocket|sendBeacon/.test(fotos), 'redução sem rede');
  assert.ok(!/https?:\/\//.test(fotos), 'sem serviços de terceiros');
  assert.equal(CSP.includes("img-src 'self' data:"), true);
  assert.equal(CSP.includes('blob:'), false);
  assert.match(app, /JSON\.stringify\(\{ ids, record, turnstile, lang \}\)/);
});
