// Primeiro uso: carta de exemplo, Guardar visível, cartão impresso, ecrã só com o cartão, «Quero mais».
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as Z from '../public/zib-crypto.js';
import { LANGS, STRINGS } from '../public/i18n.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
const cryptoSrc = fs.readFileSync(path.join(root, 'public/zib-crypto.js'), 'utf8');
const webCrypto = fs.readFileSync(path.join(root, '../web/zib-crypto.js'), 'utf8');

test('frase nova: o código gera 9 palavras (8 + 1 de verificação)', async () => {
  assert.match(cryptoSrc, /export const PHRASE_WORDS_V2 = 9/);
  assert.match(webCrypto, /export const PHRASE_WORDS_V2 = 9/);
  assert.equal(Z.PHRASE_WORDS_V2, 9);
  const phrase = await Z.newPhrase();
  assert.equal(phrase.split(' ').filter(Boolean).length, 9);
  const checked = await Z.checkPhrase(phrase);
  assert.equal(checked.words.length, 9);
});

test('primeiro ecrã: carta de exemplo editável, aviso curto, Guardar e imagem estática do cartão', () => {
  const guardarAt = html.indexOf('id="guardar"');
  const abrirAt = html.indexOf('id="abrir"');
  const howAt = html.indexOf('data-i18n="how.h2"');
  assert.ok(guardarAt > 0 && guardarAt < abrirAt, 'Guardar aparece antes de Abrir');
  assert.ok(guardarAt < howAt, 'a carta aparece antes de Como funciona');
  assert.match(html, /id="carta"/);
  assert.match(html, /id="exemploAviso"/);
  assert.match(html, /data-i18n="save.exampleHint"/);
  assert.match(html, /id="btnGuardar"/);
  assert.match(html, /id="cartaoExemplo"/);
  assert.match(html, /src="\/cartao-exemplo-pt\.webp"/);
  assert.match(html, /data-i18n-attr="alt:preview.alt"/);
  assert.match(html, /id="queroMaisAntes"/);
  assert.match(html, /data-i18n="save.more"/);
  const imgTag = html.match(/<img id="cartaoExemplo"[^>]*>/)[0];
  assert.ok(!/\.gif|\.mp4|video/i.test(imgTag));
  const btnAt = html.indexOf('id="btnGuardar"');
  const imgAt = html.indexOf('id="cartaoExemplo"');
  assert.ok(btnAt < imgAt, 'a imagem do cartão fica por baixo de Guardar');
  for (const l of LANGS) {
    assert.ok(STRINGS[l]['save.example'].includes(STRINGS[l]['ex.1']), l);
    assert.match(STRINGS[l]['save.exampleHint'], /exemplo|example|exemple/i);
    assert.match(STRINGS[l]['after.lead'], /9/);
    assert.ok(STRINGS[l]['preview.alt'].length > 20, l);
    assert.ok(!/#/.test(STRINGS[l]['save.exampleHint'] + STRINGS[l]['after.lead'] + STRINGS[l]['save.more'] + STRINGS[l]['preview.caption']));
  }
  assert.equal(STRINGS.pt['save.more'], 'Quero mais');
  assert.match(STRINGS.en['save.more'], /I want more|More options/);
  assert.match(STRINGS.fr['save.more'], /Plus d’options|Je veux plus|Plus d'options/);
  assert.match(app, /save\.example/);
  assert.match(app, /save\.exampleAsk/);
  assert.match(app, /letterIsExample/);
});

test('imagens do cartão: WebP estático nas 3 línguas, tamanho otimizado, geradas pelo PDF real', () => {
  for (const l of LANGS) {
    const file = path.join(root, `public/cartao-exemplo-${l}.webp`);
    const buf = fs.readFileSync(file);
    assert.ok(buf.length > 8000 && buf.length < 120000, `${l} tamanho ${buf.length}`);
    assert.equal(buf.subarray(0, 4).toString('ascii'), 'RIFF');
    assert.equal(buf.subarray(8, 12).toString('ascii'), 'WEBP');
  }
  const gen = fs.readFileSync(path.join(root, 'scripts/make-card-preview.mjs'), 'utf8');
  assert.match(gen, /buildCardPdf/);
  assert.match(gen, /PHRASE_WORDS_V2/);
  assert.ok(!/console\.log\([^)]*phrase/.test(gen));
});

test('depois de guardar: só o cartão e a instrução de ler as 9 palavras; o resto fica em Quero mais', () => {
  assert.match(html, /id="ecraCartao"/);
  assert.match(html, /data-i18n="after.lead"/);
  assert.match(STRINGS.pt['after.lead'], /Imprime o cartão/);
  assert.match(STRINGS.pt['after.lead'], /voz alta/);
  assert.match(STRINGS.pt['after.lead'], /9 palavras/);
  assert.match(app, /function showCardScreen/);
  assert.match(app, /id="queroMaisDepois"/);
  assert.match(app, /id="baixarCopiaLocal"/);
  assert.match(app, /id="copiaLocalMais"/);
  assert.match(app, /\/kit\?lang=/);
  assert.match(app, /\/checklist\?lang=/);
  assert.match(app, /\/envelopes\?lang=/);
  assert.match(app, /\/emergencia\?lang=/);
  assert.match(app, /t\('test\.h'\)/);
  assert.match(css, /body\.ecra-cartao main > :not\(#ecraCartao\)\{display:none\}/);
  const render = app.slice(app.indexOf('function renderSaved'), app.indexOf('function letterIsExample'));
  const cardAt = render.indexOf('cartao(t(\'cardp.title\')');
  const moreAt = render.indexOf('queroMaisDepois');
  const copyAt = render.indexOf('baixarCopiaLocal');
  assert.ok(cardAt > 0 && moreAt > cardAt, 'Quero mais vem depois do cartão');
  assert.ok(copyAt > moreAt, 'a cópia local fica dentro de Quero mais');
  assert.match(render, /id="imprimir"/);
});

test('Quero mais no primeiro ecrã guarda modelos, ficheiros, 2 de 4, kit e demo, sem perder ids', () => {
  const block = html.slice(html.indexOf('id="queroMaisAntes"'), html.indexOf('id="ecraCartao"'));
  for (const id of ['modelos', 'docs', 'img', 'split', 'acessoUm', 'distFolhas', 'btnDemo', 'btnGuia']) {
    assert.match(block, new RegExp(`id="${id}"`), id);
  }
  assert.match(block, /href="\/kit"/);
  assert.match(block, /href="\/checklist"/);
  assert.match(block, /href="\/envelopes"/);
  assert.match(block, /href="\/emergencia"/);
  assert.match(html, /href="\/abrir"/);
});
