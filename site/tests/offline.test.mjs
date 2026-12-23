// Abridor offline (offline/abrir-zib.html): estrutura, CSP e, se houver Chrome + playwright-core, abertura real em file://.
import test from 'node:test'; import assert from 'node:assert/strict';
import fs from 'node:fs'; import os from 'node:os'; import path from 'node:path'; import crypto from 'node:crypto'; import { createRequire } from 'node:module';
import * as Z from '../public/zib-crypto.js';
import * as V1 from './fixtures/zib-crypto-v1.js';
import { execFileSync } from 'node:child_process';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
execFileSync(process.execPath, [path.join(root, 'scripts/make-offline.mjs')], { stdio: 'pipe' });   // o teste testa o que o script gera hoje
const HTML = fs.readFileSync(path.join(root, 'offline/abrir-zib.html'), 'utf8');
const sha = (s) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

test('abrir-zib.html: autónomo, sem rede, CSP restrita', () => {
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(HTML)[1];
  for (const d of ["default-src 'none'", "connect-src 'none'", "form-action 'none'", "base-uri 'none'", "img-src 'none'"]) assert.ok(csp.includes(d), d);
  assert.ok(!/unsafe-inline|unsafe-eval|https?:/.test(csp));
  const strip = (html) => ['zib-crypto.js', 'wordlist.js', 'zib-verify.js'].reduce((s, f) => s.replace(fs.readFileSync(path.join(root, 'public', f), 'utf8'), ''), html)
    .replace(fs.readFileSync(path.join(root, 'offline/i18n.js'), 'utf8'), '');
  const own = strip(HTML);
  assert.ok(!/fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|<link|<img|src=|href=/i.test(own), 'sem pedidos nem recursos externos');
  assert.ok(!/https?:\/\//.test(own), 'sem endereços');
  assert.ok(!/\{\{[A-Z]+\}\}/.test(HTML), 'sem marcadores por preencher');
});
test('abrir-zib.html: incorpora zib-crypto.js, wordlist.js e zib-verify.js sem alterações', () => {
  for (const f of ['zib-crypto.js', 'wordlist.js', 'zib-verify.js']) assert.ok(HTML.includes(fs.readFileSync(path.join(root, 'public', f), 'utf8')), f);
  assert.ok(HTML.includes(fs.readFileSync(path.join(root, 'offline/i18n.js'), 'utf8')), 'i18n.js');
});
test('zib-abrir-offline.html público é o mesmo abridor autónomo', () => {
  const pub = fs.readFileSync(path.join(root, 'public/zib-abrir-offline.html'), 'utf8');
  assert.equal(pub, HTML);
  const strip = (html) => ['zib-crypto.js', 'wordlist.js', 'zib-verify.js'].reduce((s, f) => s.replace(fs.readFileSync(path.join(root, 'public', f), 'utf8'), ''), html);
  assert.ok(!/https?:\/\//.test(strip(pub)));
});

let chromium = null;
try {
  const hint = process.env.ZIB_PLAYWRIGHT_DIR;
  const from = hint
    ? (hint.endsWith('.json') ? hint : path.join(hint, 'package.json'))
    : path.join(root, 'package.json');
  chromium = createRequire(from)('playwright-core').chromium;
} catch { /* sem playwright */ }
const CHROME = '/usr/bin/google-chrome';
const browserTest = (chromium && fs.existsSync(CHROME)) ? test : test.skip;

browserTest('abrir-zib.html abre cofres de formato 1 e 2 em file://, sem pedidos de rede', { timeout: 180000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zib-off-'));
  const content = { carta: 'Carta de teste do abridor: ação, ñ, 中文, 🌳.', ficheiros: [{ nome: 'a.bin', tipo: 'application/octet-stream', dados: Z.b64.enc(new Uint8Array([0, 1, 2, 255])) }] };
  const p2 = await Z.newPhrase(), s2 = await Z.sealVault(p2, content, { split: true });
  const p1 = V1.newPhrase(), s1 = await V1.sealVault(p1, content, { split: true });
  const outra = await Z.newPhrase();
  const w = (n, o) => { const f = path.join(tmp, n); fs.writeFileSync(f, JSON.stringify(o)); return f; };
  const f2 = w('f2.json', s2.record), f2api = w('f2api.json', { ok: true, record: s2.record }), f1 = w('f1.json', s1.record);
  const naoZib = w('x.json', { ola: 1 });

  const browser = await chromium.launch({ executablePath: CHROME, args: ['--no-sandbox'] });
  const page = await browser.newPage(); await page.setViewportSize({ width: 800, height: 900 });
  const pedidos = [], erros = [];
  try {
  page.on('request', (r) => pedidos.push(r.url()));
  page.on('pageerror', (e) => erros.push(String(e)));
  page.on('console', (m) => { if (/Content Security Policy|Refused/i.test(m.text())) erros.push(m.text()); });
  await page.goto('file://' + path.join(root, 'offline/abrir-zib.html'));
  await page.waitForFunction(() => document.getElementById('hVerify').textContent.length === 64);
  assert.equal(await page.textContent('#hCrypto'), sha(fs.readFileSync(path.join(root, 'public/zib-crypto.js'), 'utf8')));
  assert.equal(await page.textContent('#hWords'), sha(fs.readFileSync(path.join(root, 'public/wordlist.js'), 'utf8')));
  assert.equal(await page.textContent('#hVerify'), sha(fs.readFileSync(path.join(root, 'public/zib-verify.js'), 'utf8')));

  const abrir = async (file, modo, campos) => {
    await page.setInputFiles('#ficheiro', file);
    await page.check(`input[name=modo][value=${modo}]`);
    for (const [id, v] of Object.entries(campos)) await page.fill('#' + id, v);
    await page.click('#abrir');
    await page.waitForFunction(() => !document.getElementById('abrir').disabled);
    const ok = await page.isVisible('#resultado');
    return { ok, carta: ok ? await page.textContent('#resultado pre') : null, estado: await page.textContent('#estado') };
  };
  const ok = async (file, modo, campos) => {
    const r = await abrir(file, modo, campos);
    assert.ok(r.ok, r.estado); assert.equal(r.carta, content.carta);
    assert.equal(await page.locator('#resultado button.link').first().textContent(), 'a.bin');
  };
  await ok(f2, 'frase', { frase: p2 });
  await ok(f2api, 'frase', { frase: p2.toUpperCase() });
  await ok(f2, 'partes', { parte1: s2.shares[0], parte2: s2.shares[3] });
  await ok(f1, 'frase', { frase: p1 });
  await ok(f1, 'partes', { parte1: s1.shares[1], parte2: s1.shares[2] });
  // anexo descarrega com o conteúdo certo
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#resultado button.link')]);
  assert.deepEqual([...fs.readFileSync(await dl.path())], [0, 1, 2, 255]);
  // erros: mensagem clara, sem resultado
  for (const [file, modo, campos, esperado] of [
    [f2, 'frase', { frase: outra }, /Não abriu/],
    [f2, 'frase', { frase: p2.split(' ').slice(0, 8).join(' ') }, /formato 2, mas as palavras escritas são de formato 1/],
    [f2, 'partes', { parte1: s2.shares[0], parte2: s2.shares[0] }, /pessoas diferentes/],
    [f2, 'partes', { parte1: s2.shares[0], parte2: s1.shares[1] }, /mesmo cofre/],
    [f1, 'frase', { frase: outra }, /formato 1, mas as palavras escritas são de formato 2/],
    [naoZib, 'frase', { frase: p2 }, /não é um registo/],
  ]) { const r = await abrir(file, modo, campos); assert.ok(!r.ok); assert.match(r.estado, esperado); }

  await page.click('#verificarParte summary');
  await page.fill('#parteSozinha', s2.shares[2]);
  await page.click('#btnVerificarParte');
  await page.waitForFunction(() => /Parte 3 de 4/.test(document.getElementById('parteSozinhaResultado').textContent));
  assert.match(await page.textContent('#parteSozinhaResultado'), /Limiar 2 de 4/);
  assert.match(await page.textContent('#parteSozinhaResultado'), /Formato 2/);
  assert.equal(await page.inputValue('#parteSozinha'), '');
  assert.equal(await page.evaluate(() => document.activeElement && document.activeElement.id), 'parteSozinhaResultado');
  await page.fill('#parteSozinha', s2.shares[2].split(' ').slice(0, 12).join(' '));
  await page.click('#btnVerificarParte');
  await page.waitForFunction(() => /incompleta/.test(document.getElementById('parteSozinhaResultado').textContent));
  await page.click('#btnLimparParte');
  assert.equal(await page.inputValue('#parteSozinha'), '');
  assert.equal(await page.isVisible('#parteSozinhaResultado'), false);

  await page.click('button[data-lang=en]');
  assert.equal(await page.textContent('#verificarParte summary'), 'Check a single share');
  await page.fill('#parteSozinha', s2.shares[0]);
  await page.click('#btnVerificarParte');
  await page.waitForFunction(() => /Part 1 of 4/.test(document.getElementById('parteSozinhaResultado').textContent));
  await page.click('button[data-lang=fr]');
  assert.equal(await page.textContent('#verificarParte summary'), 'Vérifier une part seule');
  assert.match(await page.textContent('#parteSozinhaResultado'), /Part 1 sur 4/);
  await page.click('button[data-lang=pt]');

  const fora = pedidos.filter(u => !/^(file|blob|data):/.test(u));
  assert.deepEqual(fora, [], 'nenhum pedido de rede');
  assert.deepEqual(erros, []);
  } finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
});
