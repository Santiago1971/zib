// Modelo «Idas da família»: caderno de uma ida curta, nas 3 línguas.
// A ligação a estanoir.org é só um <a> estático: sem pedidos, scripts, imagens ou parâmetros.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LANGS, STRINGS, MODELOS } from '../public/i18n.js';
import { CSP } from '../worker/worker.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'public/app.js'), 'utf8');
const i18n = fs.readFileSync(path.join(root, 'public/i18n.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'worker/worker.js'), 'utf8');

const NAMES = { pt: 'Idas da família', en: 'Family trips', fr: 'Sorties en famille' };
const NEED = {
  pt: [/1 a 3 dias/, /Quem foi/, /Onde ficámos/, /Dia 1/, /Dia 2/, /Dia 3/, /Jantar|Almoço/, /Notas e memórias/, /Fotos/, /6 fotos/, /palavras-passe/, /PIN/, /Ana/, /Aveiro/],
  en: [/1 to 3 days/, /Who went/, /Where we stayed/, /Day 1/, /Day 2/, /Day 3/, /Dinner|Lunch/, /Notes and memories/, /Photos/, /6 photos/, /passwords/, /PINs/, /Ana/, /Aveiro/],
  fr: [/1 à 3 jours/, /Qui est venu/, /Où nous avons dormi/, /Jour 1/, /Jour 2/, /Jour 3/, /Dîner|Déjeuner/, /Notes et souvenirs/, /Photos/, /6 photos/, /mots de passe/, /PIN/, /Ana/, /Aveiro/],
};
const SECRETISH = /palavra-passe\s*:|password\s*:|mot de passe\s*:|c[oó]digo do cart[aã]o\s*:|card number\s*:|n[uú]mero do cart[aã]o\s*:|\bCVV\b|\bCVC\b/i;

function tripModel(lang) {
  const found = MODELOS[lang].find(([n]) => n === NAMES[lang]);
  assert.ok(found, `modelo em falta: ${lang}`);
  return found[1];
}

test('modelo Idas da família: presente nas 3 línguas, com o mesmo lugar na lista', () => {
  for (const l of LANGS) {
    assert.equal(MODELOS[l].length, 8, l);
    assert.equal(MODELOS[l][7][0], NAMES[l], l);
    const text = tripModel(l);
    assert.ok(text.length > 200, l);
    for (const re of NEED[l]) assert.match(text, re, `${l}: ${re}`);
    assert.ok(!/#/.test(text), `${l}: sem # solto`);
    assert.ok(!SECRETISH.test(text), `${l}: o modelo não pede segredos`);
    assert.match(text, /opcional|optional|facultatif/i, l);
  }
  assert.notEqual(tripModel('en'), tripModel('pt'));
  assert.notEqual(tripModel('fr'), tripModel('en'));
});

test('modelo Idas da família: o primeiro ecrã continua com o exemplo atual; o modelo está na lista', () => {
  assert.match(html, /id="carta"/);
  assert.ok(html.includes(STRINGS.pt['save.example'].split('\n')[0]));
  assert.match(html, /id="queroMaisAntes"/);
  assert.match(html, /id="modelos"/);
  assert.match(app, /MODELOS\[lang\]/);
  assert.equal(STRINGS.pt['save.example'].includes('IDAS DA FAMÍLIA'), false);
});

test('ligação a estanoir.org: âncora estática, sem parâmetros, com noopener noreferrer', () => {
  const links = [...html.matchAll(/<a\b[^>]*href="https:\/\/estanoir\.org[^"]*"[^>]*>/g)];
  assert.equal(links.length, 1, 'uma só ligação');
  const tag = links[0][0];
  assert.match(tag, /href="https:\/\/estanoir\.org"/);
  assert.ok(!/\?/.test(tag), 'sem parâmetros');
  assert.match(tag, /rel="noopener noreferrer"/);
  assert.match(html, /data-i18n="save.tripIdeas"/);
  assert.equal(STRINGS.pt['save.tripIdeas'], 'Ideias de idas de 1 a 3 dias: estanoir.org');
  for (const l of LANGS) {
    assert.match(STRINGS[l]['save.tripIdeas'], /estanoir\.org/);
    assert.ok(!/#/.test(STRINGS[l]['save.tripIdeas']), l);
  }
});

test('estanoir.org: nenhum pedido, script, imagem, fonte ou CSP alargada', () => {
  const blobs = { html, app, i18n, css, worker };
  for (const [name, blob] of Object.entries(blobs)) {
    assert.ok(!/<script[^>]+estanoir\.org/i.test(blob), name + ': sem script');
    assert.ok(!/<img[^>]+estanoir\.org/i.test(blob), name + ': sem imagem');
    assert.ok(!/<link[^>]+estanoir\.org/i.test(blob), name + ': sem link de recurso');
    assert.ok(!/fetch\s*\(\s*['"][^'"]*estanoir\.org/i.test(blob), name + ': sem fetch');
    assert.ok(!/url\([^)]*estanoir\.org/i.test(blob), name + ': sem url()');
    assert.ok(!/preconnect[^>]*estanoir/i.test(blob), name + ': sem preconnect');
    assert.ok(!/dns-prefetch[^>]*estanoir/i.test(blob), name + ': sem dns-prefetch');
  }
  assert.ok(!/estanoir\.org/.test(CSP), 'CSP sem estanoir.org');
  assert.ok(!/estanoir\.org/.test(app), 'app.js sem estanoir.org');
  assert.ok(!/estanoir\.org/.test(css), 'CSS sem estanoir.org');
  const hrefs = [...html.matchAll(/\b(?:src|href)="([^"]*estanoir[^"]*)"/gi)].map((m) => m[1]);
  assert.deepEqual(hrefs, ['https://estanoir.org']);
});
