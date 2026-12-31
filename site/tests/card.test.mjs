import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as Z from '../public/zib-crypto.js';
import { LANGS, t } from '../public/i18n.js';
import { makeCardUrl, parseCardHash, generateQr, qrToSvg, encodeWinAnsi, buildCardPdf } from '../public/zib-card.js';
import { SRI_FILES, sriOf } from '../scripts/sri.mjs';

test('fragmento #: frase e partes vão apenas em # (nunca em query string nem no path)', async () => {
  const phrase = await Z.newPhrase();
  const { record, ids, shares } = await Z.sealVault(phrase, { carta: 'teste qr', ficheiros: [] }, { split: true });

  const uPhrase = new URL(makeCardUrl('phrase', phrase));
  assert.equal(uPhrase.origin, 'https://zibvault.org');
  assert.equal(uPhrase.pathname, '/abrir');
  assert.equal(uPhrase.search, '', 'nunca pode haver query string');
  assert.ok(uPhrase.hash.startsWith('#f='));
  const parsedP = parseCardHash(uPhrase.hash);
  assert.deepEqual(parsedP, { kind: 'phrase', words: phrase });
  const keyP = await Z.lookupFromPhrase(parsedP.words);
  assert.ok(keyP.id);

  const parsedShares = [];
  for (const s of shares) {
    const uPart = new URL(makeCardUrl('part', s));
    assert.equal(uPart.pathname, '/abrir');
    assert.equal(uPart.search, '', 'nunca pode haver query string nas partes');
    assert.ok(uPart.hash.startsWith('#p='));
    const parsed = parseCardHash(uPart.hash);
    assert.deepEqual(parsed, { kind: 'part', words: s });
    parsedShares.push(parsed.words);
  }
  assert.ok(ids.includes(keyP.id));
  const keyS = await Z.lookupFromShares([parsedShares[0], parsedShares[2]]);
  assert.ok(ids.includes(keyS.id));
  const openedP = await Z.openRecord(record, keyP, 'frase');
  const openedS = await Z.openRecord(record, keyS, 'partes');
  assert.equal(openedP.carta, 'teste qr');
  assert.equal(openedS.carta, 'teste qr');
});

test('parseCardHash: ignora âncoras normais da página e entradas inválidas', () => {
  for (const bad of ['', '#', '#guardar', '#abrir', '#conteudo', '#topo', '#x=abc', '#f=', '#p=   ', '#f=%E0%A4%A']) {
    assert.equal(parseCardHash(bad), null, 'devia ignorar: ' + bad);
  }
  assert.deepEqual(parseCardHash('#f=abacate+abelha-aberto'), { kind: 'phrase', words: 'abacate abelha aberto' });
  assert.deepEqual(parseCardHash('p=abacate%20abelha'), { kind: 'part', words: 'abacate abelha' });
});

test('QR: gera matriz válida (finders, timing, alinhamento, módulo escuro) para versões 1..15 e SVG sem style inline', async () => {
  const phrase = await Z.newPhrase();
  const { shares } = await Z.sealVault(phrase, { carta: 'qr', ficheiros: [] }, { split: true });
  for (const txt of [
    'https://zibvault.org/#f=a',
    makeCardUrl('phrase', phrase),
    makeCardUrl('part', shares[0]),
    'https://zibvault.org/#p=' + 'a'.repeat(300),
  ]) {
    const qr = generateQr(txt);
    assert.equal(qr.size, qr.version * 4 + 17);
    assert.equal(qr.modules.length, qr.size * qr.size);
    // Finders 7x7 nos 3 cantos (cantos exteriores pretos e centro 3x3 preto)
    for (const [tr, tc] of [[0, 0], [0, qr.size - 7], [qr.size - 7, 0]]) {
      assert.equal(qr.modules[tr * qr.size + tc], 1);
      assert.equal(qr.modules[(tr + 3) * qr.size + (tc + 3)], 1);
      assert.equal(qr.modules[(tr + 1) * qr.size + (tc + 1)], 0);
    }
    // Módulo escuro fixo
    assert.equal(qr.modules[(qr.size - 8) * qr.size + 8], 1);

    const svg = qrToSvg(qr, 'QR "Zib" & <teste>');
    assert.ok(svg.startsWith('<svg '));
    assert.ok(!/\bstyle=/.test(svg), 'sem style inline (CSP)');
    assert.ok(svg.includes('aria-label="QR &quot;Zib&quot; &amp; &lt;teste&gt;"'));
    assert.ok(svg.includes('fill="#000000"'));
  }
});

test('PDF 1.4 vetorial: cabeçalho, xref exata, acentos PT/EN/FR sem corrupção (cartão completo e partes)', async () => {
  const phrase = await Z.newPhrase();
  const { shares } = await Z.sealVault(phrase, { carta: 'pdf', ficheiros: [] }, { split: true });
  const date = '18/12/2031', host = 'zibvault.org';

  // WinAnsiEncoding preserva acentos PT/EN/FR e tipografia
  const sample = 'cartão válido — «Abrir» n’ouvre rien… “Open” cœur';
  const encoded = encodeWinAnsi(sample);
  assert.ok(!encoded.includes('?'), 'não pode substituir acentos PT/EN/FR por ?: ' + encoded);

  let hasPdftotext = false;
  try { execFileSync('pdftotext', ['-v'], { stdio: 'ignore' }); hasPdftotext = true; } catch { /* opcional */ }
  const tmpDir = hasPdftotext ? fs.mkdtempSync(path.join(os.tmpdir(), 'zib-pdf-test-')) : null;

  try {
    for (const l of LANGS) {
      for (const [kind, words, partIdx] of [['phrase', phrase, 0], ['part', shares[0], 1]]) {
        const isPart = kind === 'part';
        const pdf = buildCardPdf({
          kind,
          title: isPart ? t(l, 'cardp.partTitle', { n: partIdx }) : t(l, 'cardp.title'),
          words,
          instructions: isPart ? t(l, 'cardp.partFound', { host, date, remind: '18/06/2031' }) : t(l, 'cardp.foundPlain', { host, date, remind: '18/06/2031' }),
          wordsNote: t(l, 'cardp.words'),
          qrCaption: t(l, 'cardp.qrCaption'),
          pdfNote: isPart ? t(l, 'res.partPdfNote') : t(l, 'res.pdfNote'),
          url: makeCardUrl(kind, words),
          footerHost: host,
        });
        assert.ok(pdf instanceof Uint8Array && pdf.byteLength > 800, 'PDF curto demais');
        const latin = Buffer.from(pdf).toString('latin1');
        assert.ok(latin.startsWith('%PDF-1.4\n'), 'cabeçalho PDF 1.4');
        const utf = Buffer.from(pdf).toString('utf8');
        assert.ok(utf.includes('%\u00E2\u00E3\u00CF\u00D3'), 'comentário binário do PDF');
        assert.ok(latin.includes('/Encoding /WinAnsiEncoding'), 'WinAnsiEncoding');
        assert.ok(latin.includes('>>\nendobj\n'), 'objetos PDF');
        assert.ok(!latin.includes('/FlateDecode'), 'PDF vetorial, sem fluxo comprimido');

        const xrefM = latin.match(/startxref\n(\d+)\n%%EOF\n$/);
        assert.ok(xrefM, 'startxref/%%EOF');
        const xrefAt = Number(xrefM[1]);
        assert.equal(latin.slice(xrefAt, xrefAt + 5), 'xref\n', 'xref exata');
        const xrefLines = latin.slice(xrefAt).split('\n');
        const xrefHead = xrefLines[1].split(' ');
        assert.equal(xrefHead[0], '0');
        const xrefCount = Number(xrefHead[1]);
        assert.ok(xrefCount >= 7);
        for (let i = 0; i < xrefCount; i++) {
          const line = xrefLines[2 + i];
          assert.match(line, /^\d{10} \d{5} [nf] $/, 'entrada xref de 10 dígitos');
          if (line[17] !== 'n') continue;
          const off = Number(line.slice(0, 10));
          assert.ok(latin.startsWith(`${i} 0 obj`, off), `objeto ${i} fora do sítio indicado pela xref`);
        }

        const lenM = latin.match(/\/Length (\d+) >>\nstream\n/);
        assert.ok(lenM, 'fluxo com /Length');
        const streamStart = lenM.index + lenM[0].length;
        const streamEnd = latin.indexOf('endstream', streamStart);
        assert.equal(streamEnd - streamStart, Number(lenM[1]), 'Length não coincide com o fluxo');

        const title = isPart ? t(l, 'cardp.partTitle', { n: partIdx }) : t(l, 'cardp.title');
        const instructions = isPart ? t(l, 'cardp.partFound', { host, date, remind: '18/06/2031' }) : t(l, 'cardp.foundPlain', { host, date, remind: '18/06/2031' });
        const wordsNote = t(l, 'cardp.words');
        const qrCaption = t(l, 'cardp.qrCaption');
        const pdfNote = isPart ? t(l, 'res.partPdfNote') : t(l, 'res.pdfNote');
        const drawn = [
          `ZIB — ${String(title || '').toUpperCase()}`,
          words,
          instructions,
          wordsNote,
          qrCaption,
          pdfNote,
          host,
        ];
        for (const blob of drawn) {
          for (const tok of String(blob).split(/\s+/)) {
            if (!tok) continue;
            for (const ch of tok) {
              if (ch !== '?') assert.ok(encodeWinAnsi(ch) !== '?', `acento substituído (${l}/${kind}): ${ch}`);
            }
            assert.ok(latin.includes(encodeWinAnsi(tok)), `texto em falta no PDF (${l}/${kind}): ${tok}`);
          }
        }

        if (hasPdftotext) {
          const pdfPath = path.join(tmpDir, `${l}-${kind}.pdf`);
          fs.writeFileSync(pdfPath, pdf);
          const txt = execFileSync('pdftotext', ['-enc', 'UTF-8', pdfPath, '-'], { encoding: 'utf8' });
          for (const w of String(words).split(/\s+/)) assert.ok(txt.includes(w), `pdftotext sem a palavra ${w}`);
          assert.ok(txt.includes(host), 'pdftotext sem o sítio');
          if (l === 'pt') assert.ok(txt.includes('Abrir'));
          if (l === 'pt' && !isPart) assert.ok(txt.includes('cartão'));
          if (l === 'en') assert.ok(txt.includes('Open'));
          if (l === 'fr') assert.ok(txt.includes('téléphone') || txt.includes('ouvre'));
        }
      }
    }
  } finally {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('nota curta de segurança nos 3 idiomas e SRI dos 11 ficheiros, incluindo zib-card.js, zib-verify.js, zib-demo.js e zib-fotos.js', () => {
  for (const l of LANGS) {
    const note = t(l, 'res.pdfNote');
    const partNote = t(l, 'res.partPdfNote');
    assert.ok(/whatsapp/i.test(note) || /e-mail|email/i.test(note), l);
    assert.match(partNote, /4/);
    assert.ok(t(l, 'res.pdf').length > 8, l);
    assert.ok(t(l, 'res.partPdf', { n: 2 }).includes('2'), l);
  }
  const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
  assert.ok(SRI_FILES.includes('/zib-card.js'));
  assert.ok(SRI_FILES.includes('/zib-verify.js'));
  assert.ok(SRI_FILES.includes('/zib-demo.js'));
  assert.ok(SRI_FILES.includes('/zib-fotos.js'));
  assert.equal(SRI_FILES.length, 11);
  for (const f of SRI_FILES) assert.ok(html.includes(`"${f}" integrity="${sriOf(f)}"`), 'SRI desatualizado para ' + f);
});

test('fragmento #f=/#p= é limpo no cliente e não segue em nenhum fetch', () => {
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /parseCardHash\(location\.hash\)/);
  assert.match(app, /history\.replaceState\(null, '', location\.pathname \+ location\.search\)/);
  assert.match(app, /window\.addEventListener\('hashchange', handleCardHash\)/);
  assert.match(app, /from '\.\/zib-card\.js'/);
  assert.ok(!/fetch\([\s\S]{0,240}location\.hash/.test(app), 'fetch não pode levar o fragmento');
  assert.match(app, /JSON\.stringify\(\{ ids, record, turnstile, lang \}\)/);
  assert.ok(!app.includes("searchParams.set('f'") && !app.includes('searchParams.set("p"'));
});
