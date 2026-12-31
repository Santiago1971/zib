// Verificação local de 1 parte individual: estrutura, índice, integridade, i18n e zero rede.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as Z from '../public/zib-crypto.js';
import * as V1 from './fixtures/zib-crypto-v1.js';
import { verifyOneShare, shareTextFromInput, SHARE_TOTAL, SHARE_THRESHOLD } from '../public/zib-verify.js';
import { makeCardUrl } from '../public/zib-card.js';
import { LANGS, STRINGS, t } from '../public/i18n.js';
import { STRINGS as GUIA } from '../public/guia-i18n.js';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { LANGS as OFF_LANGS, STRINGS as OFF, t as offT } from '../offline/i18n.js';

const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const verify = fs.readFileSync(new URL('../public/zib-verify.js', import.meta.url), 'utf8');
const guia = fs.readFileSync(new URL('../public/guia.html', import.meta.url), 'utf8');
const FORBIDDEN = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|\bcripto\b|blockchain|\bIA\b|\bbots?\b|Etelvina/i;
const SHARE_KEYS = [
  'shareCheck.h', 'shareCheck.lead', 'shareCheck.label', 'shareCheck.ph', 'shareCheck.btn',
  'shareCheck.clear', 'shareCheck.clearAfter', 'shareCheck.checking', 'shareCheck.ok',
  'shareCheck.empty', 'shareCheck.phrase', 'shareCheck.badWord', 'shareCheck.incomplete',
];

const sealShares = async () => {
  const phrase = await Z.newPhrase();
  const { shares } = await Z.sealVault(phrase, { carta: 'folha', ficheiros: [] }, { split: true, iterations: 1000, idIterations: 1000 });
  return { phrase, shares };
};

function withNoNetwork(fn) {
  const calls = [];
  const orig = globalThis.fetch;
  globalThis.fetch = (...args) => { calls.push(args); throw new Error('rede'); };
  return Promise.resolve()
    .then(fn)
    .finally(() => { globalThis.fetch = orig; })
    .then((value) => ({ value, calls }));
}

test('verifyOneShare: partes 1 a 4 do zib-crypto.js real, com espaços e quebras extra', async () => {
  const { shares } = await sealShares();
  assert.equal(shares.length, 4);
  assert.equal(SHARE_TOTAL, 4);
  assert.equal(SHARE_THRESHOLD, 2);
  for (let i = 0; i < 4; i++) {
    const plain = await verifyOneShare(shares[i]);
    assert.equal(plain.ok, true, 'parte ' + (i + 1));
    assert.equal(plain.index, i + 1);
    assert.equal(plain.total, 4);
    assert.equal(plain.threshold, 2);
    assert.equal(plain.format, 2);
    assert.equal('y' in plain, false, 'não devolve os bytes da parte');
    const messy = `\n  ${shares[i].toUpperCase().split(' ').join(' \n\t ')}  \n`;
    const spaced = await verifyOneShare(messy);
    assert.equal(spaced.ok, true);
    assert.equal(spaced.index, i + 1);
  }
});

test('verifyOneShare: aceita o texto de um código QR (#p=) e hífenes, sem rede', async () => {
  const { shares } = await sealShares();
  const url = makeCardUrl('part', shares[2]);
  const fromUrl = await verifyOneShare(url);
  assert.equal(fromUrl.ok, true);
  assert.equal(fromUrl.index, 3);
  const hyphen = shares[0].split(' ').join('-');
  const fromHyphen = await verifyOneShare(hyphen);
  assert.equal(fromHyphen.ok, true);
  assert.equal(fromHyphen.index, 1);
  assert.deepEqual(shareTextFromInput(''), { kind: 'empty', words: '' });
});

test('verifyOneShare: partes antigas de formato 1 continuam legíveis', async () => {
  const old = await V1.sealVault(V1.newPhrase(), { carta: 'antiga', ficheiros: [] }, { split: true, iterations: 1000 });
  for (let i = 0; i < 4; i++) {
    const r = await verifyOneShare(old.shares[i]);
    assert.equal(r.ok, true, 'formato 1 parte ' + (i + 1));
    assert.equal(r.index, i + 1);
    assert.equal(r.format, 1);
  }
});

test('verifyOneShare: falhas claras — vazio, truncada, carácter alterado, formato desconhecido, frase', async () => {
  const { phrase, shares } = await sealShares();
  const empty = await verifyOneShare('   \n\t  ');
  assert.equal(empty.ok, false); assert.equal(empty.code, 'empty');

  const truncated = await verifyOneShare(shares[1].split(' ').slice(0, 9).join(' '));
  assert.equal(truncated.ok, false); assert.equal(truncated.code, 'count'); assert.equal(truncated.n, 9);

  const short = await verifyOneShare(shares[1].split(' ').slice(0, 12).join('\n'));
  assert.equal(short.ok, false); assert.equal(short.code, 'count'); assert.equal(short.n, 12);

  const words = shares[3].split(' ');
  const flipped = words[6][0] === 'a' ? 'b' + words[6].slice(1) : 'a' + words[6].slice(1);
  words[6] = flipped;
  const corrupted = await verifyOneShare(words.join(' '));
  assert.equal(corrupted.ok, false);
  assert.ok(['palavra', 'verificacao', 'parte'].includes(corrupted.code), corrupted.code);

  const unknown = await verifyOneShare('isto nao e uma parte zib valida de todo xyzzy');
  assert.equal(unknown.ok, false);

  const asPhrase = await verifyOneShare(phrase);
  assert.equal(asPhrase.ok, false); assert.equal(asPhrase.code, 'phrase');

  const phraseQr = await verifyOneShare(makeCardUrl('phrase', phrase));
  assert.equal(phraseQr.ok, false); assert.equal(phraseQr.code, 'phrase');
});

test('verifyOneShare: zero chamadas de rede', async () => {
  const { shares } = await sealShares();
  const { value, calls } = await withNoNetwork(async () => {
    const ok = await verifyOneShare(shares[0]);
    const bad = await verifyOneShare('texto vazio de sentido');
    return { ok, bad };
  });
  assert.equal(value.ok.ok, true);
  assert.equal(value.bad.ok, false);
  assert.deepEqual(calls, []);
  assert.ok(!/fetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket/.test(verify), 'zib-verify.js sem rede');
  const run = app.slice(app.indexOf('async function runShareCheck'), app.indexOf('function clearShareCheck'));
  assert.ok(!/fetch\s*\(|conta\(/.test(run), 'a verificação de 1 parte não pode ir ao servidor');
});

test('página: bloco acessível, limpeza após sucesso e foco no resultado', () => {
  assert.match(html, /id="verificarParte"/);
  assert.match(html, /data-i18n="shareCheck.h"/);
  assert.match(html, /id="parteSozinha"[^>]*spellcheck="false"/);
  assert.match(html, /id="parteSozinha"[^>]*autocomplete="off"/);
  assert.match(html, /id="btnVerificarParte"/);
  assert.match(html, /id="btnLimparParte"/);
  assert.match(html, /id="limparAposOk"/);
  assert.match(html, /id="parteSozinhaResultado"[^>]*role="alert"/);
  assert.match(html, /id="parteSozinhaResultado"[^>]*aria-live="polite"/);
  assert.match(html, /id="parteSozinhaResultado"[^>]*tabindex="-1"/);
  assert.match(app, /verifyOneShare/);
  assert.match(app, /\$\('parteSozinha'\)\.value = ''/);
  assert.match(app, /focusResult\(out\)/);
  assert.match(guia, /data-i18n="share.check"/);
});

test('i18n: paridade PT-PT / EN / FR e português de Portugal com «tu»', () => {
  const titles = {
    pt: 'Confirmar uma folha sozinha',
    en: 'Confirm a single sheet',
    fr: 'Confirmer une feuille seule',
  };
  for (const l of LANGS) {
    assert.equal(STRINGS[l]['shareCheck.h'], titles[l], l);
    for (const k of SHARE_KEYS) {
      assert.ok(STRINGS[l][k].trim().length > 0, `${l}.${k}`);
      assert.ok(!FORBIDDEN.test(STRINGS[l][k]), `${l}.${k}: ${STRINGS[l][k]}`);
    }
    assert.match(STRINGS[l]['shareCheck.ok'], /\{n\}/);
    assert.ok(GUIA[l]['share.check'].trim().length > 20, l);
    assert.ok(!FORBIDDEN.test(GUIA[l]['share.check']), l);
  }
  assert.match(STRINGS.pt['shareCheck.lead'], /Tens|Confirma/);
  assert.match(STRINGS.pt['shareCheck.ok'], /folha \{n\} de 4 está completa e sem erros/);
  assert.match(STRINGS.pt['shareCheck.incomplete'], /incompleta ou tem uma palavra mal copiada/);
  assert.equal(t('pt', 'shareCheck.ok', { n: 2 }), STRINGS.pt['shareCheck.ok'].replace('{n}', '2'));
  assert.notEqual(STRINGS.en['shareCheck.h'], STRINGS.pt['shareCheck.h']);
  assert.notEqual(STRINGS.fr['shareCheck.h'], STRINGS.en['shareCheck.h']);
  const siteForbidden = /\bbeta\b|security review|revis[aã]o de seguran[cç]a|blockchain|Etelvina/i;
  for (const blob of [html, app, verify, guia]) assert.ok(!siteForbidden.test(blob), 'termo proibido');
});

// ---------- o mesmo verificador no abridor 100% offline ----------
const siteRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
execFileSync(process.execPath, [path.join(siteRoot, 'scripts/make-offline.mjs')], { stdio: 'pipe' });
const OFF_HTML = fs.readFileSync(path.join(siteRoot, 'offline/abrir-zib.html'), 'utf8');
const OFF_PUB = fs.readFileSync(path.join(siteRoot, 'public/zib-abrir-offline.html'), 'utf8');
const OFF_APP = fs.readFileSync(path.join(siteRoot, 'offline/app.js'), 'utf8');
const OFF_I18N = fs.readFileSync(path.join(siteRoot, 'offline/i18n.js'), 'utf8');
const OFF_TMPL = fs.readFileSync(path.join(siteRoot, 'offline/template.html'), 'utf8');
const SHARE_OFF_KEYS = [
  'share.h', 'share.lead', 'share.label', 'share.ph', 'share.btn', 'share.clear', 'share.clearAfter',
  'share.checking', 'share.ok', 'share.empty', 'share.phrase', 'share.badWord', 'share.incomplete',
];

function extractPlain(html, id) {
  const m = html.match(new RegExp(`<script type="text/plain" id="${id}">([\\s\\S]*?)</script>`));
  assert.ok(m, 'bloco ' + id);
  return m[1];
}
function dataUrl(src) {
  return 'data:text/javascript;base64,' + Buffer.from(src, 'utf8').toString('base64');
}
async function loadEmbeddedVerify(html) {
  const wordsUrl = dataUrl(extractPlain(html, 'src-wordlist'));
  const cry = extractPlain(html, 'src-crypto').replace("import { WORDS } from './wordlist.js';", `import { WORDS } from '${wordsUrl}';`);
  const cryUrl = dataUrl(cry);
  const ver = extractPlain(html, 'src-verify').replace("import * as Z from './zib-crypto.js';", `import * as Z from '${cryUrl}';`);
  return import(dataUrl(ver));
}

test('offline: o HTML gerado traz o verificador de 1 parte, CSP sem rede e zero marcadores', () => {
  for (const doc of [OFF_HTML, OFF_PUB]) {
    assert.equal(doc, OFF_HTML);
    assert.match(doc, /connect-src 'none'/);
    assert.match(doc, /id="verificarParte"/);
    assert.match(doc, /Verificar uma parte sozinha/);
    assert.match(doc, /id="parteSozinha"[^>]*spellcheck="false"/);
    assert.match(doc, /id="parteSozinha"[^>]*autocomplete="off"/);
    assert.match(doc, /id="btnVerificarParte"/);
    assert.match(doc, /id="btnLimparParte"/);
    assert.match(doc, /id="parteSozinhaResultado"[^>]*role="alert"/);
    assert.match(doc, /id="parteSozinhaResultado"[^>]*aria-live="polite"/);
    assert.match(doc, /id="parteSozinhaResultado"[^>]*tabindex="-1"/);
    assert.match(doc, /data-lang="pt"/);
    assert.match(doc, /data-lang="en"/);
    assert.match(doc, /data-lang="fr"/);
    assert.ok(doc.includes(verify), 'zib-verify.js incorporado sem alterações');
    assert.match(doc, /verifyOneShare/);
    assert.match(doc, /wordsToShare/);
    assert.ok(!/\{\{[A-Z]+\}\}/.test(doc), 'marcador por preencher');
    assert.ok(!/<script[^>]+src=/i.test(doc), 'sem scripts externos');
    assert.ok(!/<link\b/i.test(doc), 'sem CSS externo');
    const own = doc.replace(fs.readFileSync(path.join(siteRoot, 'public/zib-crypto.js'), 'utf8'), '')
      .replace(fs.readFileSync(path.join(siteRoot, 'public/wordlist.js'), 'utf8'), '')
      .replace(verify, '').replace(OFF_I18N, '');
    assert.ok(!/https?:\/\//.test(own), 'sem endereços');
    assert.ok(!FORBIDDEN.test(own), 'termo proibido no HTML offline');
  }
  assert.match(OFF_APP, /V\.verifyOneShare/);
  assert.match(OFF_APP, /parteSozinha'\)\.value = ''/);
  assert.match(buildHasMakeOffline(), /make-offline\.mjs/);
});

function buildHasMakeOffline() {
  return fs.readFileSync(path.join(siteRoot, 'scripts/build.mjs'), 'utf8');
}

test('offline i18n: paridade PT-PT («tu»), EN e FR no abridor', () => {
  const titles = { pt: 'Verificar uma parte sozinha', en: 'Check a single share', fr: 'Vérifier une part seule' };
  const ref = Object.keys(OFF.pt).sort();
  for (const l of OFF_LANGS) {
    assert.deepEqual(Object.keys(OFF[l]).sort(), ref, l);
    assert.equal(OFF[l]['share.h'], titles[l], l);
    for (const k of SHARE_OFF_KEYS) {
      assert.ok(OFF[l][k].trim().length > 0, `${l}.${k}`);
      assert.ok(!FORBIDDEN.test(OFF[l][k]), `${l}.${k}`);
    }
    for (const [k, v] of Object.entries(OFF[l])) {
      assert.equal(typeof v, 'string', `${l}.${k}`);
      assert.ok(v.trim().length > 0, `vazio: ${l}.${k}`);
      assert.ok(!FORBIDDEN.test(v), `${l}.${k}: ${v}`);
    }
    assert.match(OFF[l]['share.ok'], /\{n\}/);
    assert.match(OFF[l]['share.ok'], /\{k\}/);
    assert.match(OFF[l]['share.ok'], /\{fmt\}/);
    assert.match(OFF[l]['aviso.txt'], /testamento|will|testament/i);
  }
  assert.match(OFF.pt['share.lead'], /Tens|Confirma/);
  assert.match(OFF.pt['share.ok'], /Parte \{n\} de \{total\}/);
  assert.match(OFF.pt['share.ok'], /Limiar \{k\} de \{total\}/);
  assert.match(OFF.pt.lead, /no teu computador/);
  assert.equal(offT('pt', 'share.ok', { n: 2, total: 4, k: 2, fmt: 2 }), OFF.pt['share.ok'].replace('{n}', '2').replaceAll('{total}', '4').replace('{k}', '2').replace('{fmt}', '2'));
  assert.notEqual(OFF.en['share.h'], OFF.pt['share.h']);
  assert.notEqual(OFF.fr['share.h'], OFF.en['share.h']);
  for (const blob of [OFF_TMPL, OFF_APP, OFF_I18N]) assert.ok(!FORBIDDEN.test(blob), 'termo proibido');
});

test('offline: verifyOneShare embutido — partes 1..4, truncada, corrompida, vazia', async () => {
  const embedded = await loadEmbeddedVerify(OFF_HTML);
  const { shares } = await sealShares();
  for (let i = 0; i < 4; i++) {
    const site = await verifyOneShare(shares[i]);
    const off = await embedded.verifyOneShare(shares[i]);
    assert.deepEqual(off, site, 'paridade com o sítio, parte ' + (i + 1));
    assert.equal(off.ok, true);
    assert.equal(off.index, i + 1);
    assert.equal(off.total, 4);
    assert.equal(off.threshold, 2);
    assert.equal(off.format, 2);
    assert.equal('y' in off, false);
  }
  const empty = await embedded.verifyOneShare('  \n\t ');
  assert.equal(empty.ok, false); assert.equal(empty.code, 'empty');
  const truncated = await embedded.verifyOneShare(shares[1].split(' ').slice(0, 9).join(' '));
  assert.equal(truncated.ok, false); assert.equal(truncated.code, 'count'); assert.equal(truncated.n, 9);
  const words = shares[3].split(' ');
  words[6] = (words[6][0] === 'a' ? 'b' : 'a') + words[6].slice(1);
  const corrupted = await embedded.verifyOneShare(words.join(' '));
  assert.equal(corrupted.ok, false);
  assert.ok(['palavra', 'verificacao', 'parte'].includes(corrupted.code), corrupted.code);
  const old = await V1.sealVault(V1.newPhrase(), { carta: 'antiga', ficheiros: [] }, { split: true, iterations: 1000 });
  const v1 = await embedded.verifyOneShare(old.shares[0]);
  assert.equal(v1.ok, true); assert.equal(v1.format, 1); assert.equal(v1.index, 1);
});
