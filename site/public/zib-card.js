// Zib — geração 100% local de código QR (ISO/IEC 18004, nível M), PDF 1.4 vetorial e fragmentos #.
// Sem dependências nem pedidos externos.

// ---------- fragmento # (nunca query string nem path HTTP) ----------
export function makeCardUrl(kind, words, origin = 'https://zib.botvow.org') {
  const clean = String(words || '').trim().toLowerCase().split(/[-+\s]+/).filter(Boolean).join('-');
  if (!clean) throw new Error('Palavras em falta para o cartão.');
  const prefix = kind === 'part' ? 'p' : 'f';
  const base = String(origin || 'https://zib.botvow.org').replace(/\/+$/, '');
  return `${base}/#${prefix}=${encodeURIComponent(clean)}`;
}

export function parseCardHash(hash) {
  const raw = String(hash || '').replace(/^#/, '');
  const m = /^([fp])=(.+)$/.exec(raw);
  if (!m) return null;
  let decoded;
  try { decoded = decodeURIComponent(m[2]); } catch { return null; }
  const words = decoded.replace(/[-+\s]+/g, ' ').trim();
  if (!words) return null;
  return { kind: m[1] === 'p' ? 'part' : 'phrase', words };
}

// ---------- QR Code (ISO/IEC 18004, modo Byte, correção de erros M, versões 1..15) ----------
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
}
const gfMul = (a, b) => (a && b) ? GF_EXP[GF_LOG[a] + GF_LOG[b]] : 0;

function rsGenPoly(ecLen) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < ecLen; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsRemainder(data, ecLen) {
  const gen = rsGenPoly(ecLen);
  const res = new Uint8Array(ecLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ res[0];
    res.copyWithin(0, 1);
    res[ecLen - 1] = 0;
    if (factor) {
      for (let j = 0; j < ecLen; j++) res[j] ^= gfMul(gen[j + 1], factor);
    }
  }
  return res;
}

// Tabela ISO/IEC 18004 (nível M): [totalCW, ecPerBlock, g1Count, g1Data, g2Count, g2Data]
const QR_M_SPEC = [
  null,
  [26, 10, 1, 16, 0, 0],
  [44, 16, 1, 28, 0, 0],
  [70, 26, 1, 44, 0, 0],
  [100, 18, 2, 32, 0, 0],
  [134, 24, 2, 43, 0, 0],
  [172, 16, 4, 27, 0, 0],
  [196, 18, 4, 31, 0, 0],
  [242, 22, 2, 38, 2, 39],
  [292, 22, 3, 36, 2, 37],
  [346, 26, 4, 43, 1, 44],
  [404, 30, 1, 50, 4, 51],
  [466, 22, 6, 36, 2, 37],
  [532, 22, 8, 37, 1, 38],
  [581, 24, 4, 40, 5, 41],
  [655, 24, 5, 41, 5, 42],
];

const ALIGN_POS = [
  null,
  [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34],
  [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50],
  [6, 30, 54], [6, 32, 58], [6, 34, 62], [6, 26, 46, 66], [6, 26, 48, 70],
];

function bchFormatM(mask) {
  const data = mask & 7; // nível M = 00
  let rem = data << 10;
  for (let i = 4; i >= 0; i--) {
    if (rem & (1 << (i + 10))) rem ^= 0x537 << i;
  }
  return ((data << 10) | rem) ^ 0x5412;
}

function golayVersion(ver) {
  let rem = ver << 12;
  for (let i = 5; i >= 0; i--) {
    if (rem & (1 << (i + 12))) rem ^= 0x1f25 << i;
  }
  return (ver << 12) | rem;
}

function buildCodewords(bytes, ver) {
  const [, ecLen, g1n, g1d, g2n, g2d] = QR_M_SPEC[ver];
  const dataCap = g1n * g1d + g2n * g2d;
  const countBits = ver < 10 ? 8 : 16;
  const bits = [];
  const pushBits = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
  pushBits(0b0100, 4); // modo Byte
  pushBits(bytes.length, countBits);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = dataCap * 8;
  const term = Math.min(4, maxBits - bits.length);
  for (let i = 0; i < term; i++) bits.push(0);
  while (bits.length % 8) bits.push(0);
  const dataCW = new Uint8Array(dataCap);
  let idx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) b = (b << 1) | bits[i + k];
    dataCW[idx++] = b;
  }
  let pad = 0xec;
  while (idx < dataCap) { dataCW[idx++] = pad; pad = pad === 0xec ? 0x11 : 0xec; }

  const dataBlocks = [], ecBlocks = [];
  let off = 0;
  for (let i = 0; i < g1n; i++) { const blk = dataCW.subarray(off, off + g1d); off += g1d; dataBlocks.push(blk); ecBlocks.push(rsRemainder(blk, ecLen)); }
  for (let i = 0; i < g2n; i++) { const blk = dataCW.subarray(off, off + g2d); off += g2d; dataBlocks.push(blk); ecBlocks.push(rsRemainder(blk, ecLen)); }

  const out = [];
  const maxD = Math.max(g1d, g2d);
  for (let i = 0; i < maxD; i++) for (const blk of dataBlocks) if (i < blk.length) out.push(blk[i]);
  for (let i = 0; i < ecLen; i++) for (const blk of ecBlocks) out.push(blk[i]);
  return new Uint8Array(out);
}

const MASK_FN = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2 + (r * c) % 3) === 0,
  (r, c) => (((r * c) % 2 + (r * c) % 3) % 2) === 0,
  (r, c) => (((r + c) % 2 + (r * c) % 3) % 2) === 0,
];

function penalty(grid, n) {
  let score = 0;
  // Regra 1: corridas de >=5 módulos iguais em linhas e colunas
  for (let i = 0; i < n; i++) {
    let runR = 1, runC = 1;
    for (let j = 1; j < n; j++) {
      if (grid[i * n + j] === grid[i * n + j - 1]) { runR++; if (runR === 5) score += 3; else if (runR > 5) score++; } else runR = 1;
      if (grid[j * n + i] === grid[(j - 1) * n + i]) { runC++; if (runC === 5) score += 3; else if (runC > 5) score++; } else runC = 1;
    }
  }
  // Regra 2: blocos 2x2 da mesma cor
  for (let r = 0; r < n - 1; r++) {
    for (let c = 0; c < n - 1; c++) {
      const v = grid[r * n + c];
      if (v === grid[r * n + c + 1] && v === grid[(r + 1) * n + c] && v === grid[(r + 1) * n + c + 1]) score += 3;
    }
  }
  // Regra 3: padrão 1011101 com 4 brancos antes ou depois
  const pat1 = [1,0,1,1,1,0,1,0,0,0,0], pat2 = [0,0,0,0,1,0,1,1,1,0,1];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= n - 11; j++) {
      let m1r = true, m2r = true, m1c = true, m2c = true;
      for (let k = 0; k < 11; k++) {
        const vr = grid[i * n + j + k], vc = grid[(j + k) * n + i];
        if (vr !== pat1[k]) m1r = false;
        if (vr !== pat2[k]) m2r = false;
        if (vc !== pat1[k]) m1c = false;
        if (vc !== pat2[k]) m2c = false;
      }
      if (m1r || m2r) score += 40;
      if (m1c || m2c) score += 40;
    }
  }
  // Regra 4: proporção de módulos escuros
  let dark = 0;
  for (let i = 0; i < grid.length; i++) dark += grid[i];
  const pct = (dark * 100) / grid.length;
  score += Math.floor(Math.abs(pct - 50) / 5) * 10;
  return score;
}

export function generateQr(text) {
  const bytes = new TextEncoder().encode(String(text));
  let ver = 0;
  for (let v = 1; v < QR_M_SPEC.length; v++) {
    const [, , g1n, g1d, g2n, g2d] = QR_M_SPEC[v];
    const capBits = (g1n * g1d + g2n * g2d) * 8;
    const needBits = 4 + (v < 10 ? 8 : 16) + bytes.length * 8;
    if (needBits <= capBits) { ver = v; break; }
  }
  if (!ver) throw new Error('Conteúdo demasiado grande para código QR.');

  const n = ver * 4 + 17;
  const base = new Uint8Array(n * n);
  const func = new Uint8Array(n * n);
  const setFunc = (r, c, v) => { if (r >= 0 && r < n && c >= 0 && c < n) { base[r * n + c] = v ? 1 : 0; func[r * n + c] = 1; } };

  // Padrões de localização (finders) + separadores
  const drawFinder = (tr, tc) => {
    for (let r = -1; r <= 7; r++) for (let c = -1; c <= 7; c++) {
      const dark = (r >= 0 && r <= 6 && c >= 0 && c <= 6) &&
        (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4));
      setFunc(tr + r, tc + c, dark);
    }
  };
  drawFinder(0, 0);
  drawFinder(0, n - 7);
  drawFinder(n - 7, 0);

  // Padrões de temporização (timing)
  for (let i = 8; i < n - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }

  // Padrões de alinhamento (ignorar apenas os que sobrepõem os 3 finders)
  const ap = ALIGN_POS[ver];
  for (const r of ap) for (const c of ap) {
    if ((r <= 8 && c <= 8) || (r <= 8 && c >= n - 9) || (r >= n - 9 && c <= 8)) continue;
    for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) {
      const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
      setFunc(r + dr, c + dc, dark);
    }
  }

  // Reservar áreas de formato e módulo escuro fixo
  for (let i = 0; i <= 8; i++) {
    if (!func[8 * n + i]) setFunc(8, i, 0);
    if (!func[i * n + 8]) setFunc(i, 8, 0);
  }
  for (let i = 0; i < 8; i++) {
    setFunc(8, n - 1 - i, 0);
    setFunc(n - 1 - i, 8, 0);
  }
  setFunc(n - 8, 8, 1);

  // Informação de versão (versões >= 7)
  if (ver >= 7) {
    const vBits = golayVersion(ver);
    for (let k = 0; k < 18; k++) {
      const bit = (vBits >>> k) & 1;
      const r = Math.floor(k / 3), c = k % 3;
      setFunc(n - 11 + c, r, bit);
      setFunc(r, n - 11 + c, bit);
    }
  }

  // Colocar bits de dados + correção de erros em ziguezague
  const codewords = buildCodewords(bytes, ver);
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((n - 1 - right) >> 1) % 2 === 0;
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (func[r * n + c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        base[r * n + c] = bit;
      }
    }
  }

  // Escolher a melhor das 8 máscaras
  const putFormat = (grid, mask) => {
    const fmt = bchFormatM(mask);
    const b = (i) => (fmt >>> i) & 1;
    // Cópia 1 (em torno do finder superior esquerdo)
    for (let i = 0; i <= 5; i++) grid[8 * n + i] = b(14 - i);
    grid[8 * n + 7] = b(8);
    grid[8 * n + 8] = b(7);
    grid[7 * n + 8] = b(6);
    for (let i = 0; i <= 5; i++) grid[(5 - i) * n + 8] = b(5 - i);
    // Cópia 2 (inferior esquerdo + superior direito, conforme ISO/IEC 18004)
    for (let i = 0; i < 7; i++) grid[(n - 1 - i) * n + 8] = b(i);
    for (let i = 0; i < 8; i++) grid[8 * n + (n - 8 + i)] = b(7 + i);
  };

  let bestGrid = null, bestScore = Infinity, bestMask = 0;
  for (let mask = 0; mask < 8; mask++) {
    const grid = new Uint8Array(base);
    const fn = MASK_FN[mask];
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
      if (!func[r * n + c] && fn(r, c)) grid[r * n + c] ^= 1;
    }
    putFormat(grid, mask);
    const sc = penalty(grid, n);
    if (sc < bestScore) { bestScore = sc; bestGrid = grid; bestMask = mask; }
  }

  return { size: n, version: ver, mask: bestMask, modules: bestGrid };
}

export function qrToSvg(qr, ariaLabel = 'QR', quiet = 4) {
  const n = qr.size, full = n + quiet * 2;
  const parts = [];
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.modules[r * n + c]) { c++; continue; }
      const start = c;
      while (c < n && qr.modules[r * n + c]) c++;
      parts.push(`M${start + quiet} ${r + quiet}h${c - start}v1h-${c - start}z`);
    }
  }
  const escAttr = (s) => String(s).replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  return `<svg class="qr-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" role="img" aria-label="${escAttr(ariaLabel)}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#ffffff"/><path d="${parts.join('')}" fill="#000000"/></svg>`;
}

// ---------- PDF 1.4 vetorial (100% local, WinAnsiEncoding para PT/EN/FR) ----------
const WINANSI_MAP = new Map([
  [0x20ac, 0x80], [0x201a, 0x82], [0x0192, 0x83], [0x201e, 0x84], [0x2026, 0x85],
  [0x2020, 0x86], [0x2021, 0x87], [0x02c6, 0x88], [0x2030, 0x89], [0x0160, 0x8a],
  [0x2039, 0x8b], [0x0152, 0x8c], [0x017d, 0x8e], [0x2018, 0x91], [0x2019, 0x92],
  [0x201c, 0x93], [0x201d, 0x94], [0x2022, 0x95], [0x2013, 0x96], [0x2014, 0x97],
  [0x02dc, 0x98], [0x2122, 0x99], [0x0161, 0x9a], [0x203a, 0x9b], [0x0153, 0x9c],
  [0x017e, 0x9e], [0x0178, 0x9f],
]);

export function encodeWinAnsi(str) {
  let out = '';
  for (const ch of String(str || '')) {
    const cp = ch.codePointAt(0);
    let b;
    if (cp >= 0x20 && cp <= 0x7e) b = cp;
    else if (cp >= 0xa0 && cp <= 0xff) b = cp;
    else if (WINANSI_MAP.has(cp)) b = WINANSI_MAP.get(cp);
    else b = 0x3f; // '?'
    if (b === 0x28 || b === 0x29 || b === 0x5c) out += '\\' + String.fromCharCode(b);
    else if (b >= 0x20 && b <= 0x7e) out += String.fromCharCode(b);
    else out += '\\' + b.toString(8).padStart(3, '0');
  }
  return out;
}

// Estimativa conservadora de largura de caracteres para Helvetica / Helvetica-Bold (em fração do tamanho da fonte)
function charWidthFactor(ch, bold) {
  if (ch === ' ' || ch === '\u00a0') return 0.28;
  if ('iljtI1.,;:\'!|’‘'.includes(ch)) return bold ? 0.29 : 0.26;
  if ('fr()-–'.includes(ch)) return bold ? 0.36 : 0.34;
  if ('mwMW@%—…Œœ'.includes(ch)) return bold ? 0.86 : 0.82;
  if (ch >= 'A' && ch <= 'Z') return bold ? 0.72 : 0.68;
  if ('ÁÀÂÃÄÇÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜ'.includes(ch)) return bold ? 0.72 : 0.68;
  return bold ? 0.58 : 0.55;
}

function measureText(str, fontSize, bold) {
  let w = 0;
  for (const ch of String(str)) w += charWidthFactor(ch, bold) * fontSize;
  return w;
}

function wrapText(text, maxWidth, fontSize, bold = false) {
  const lines = [];
  for (const para of String(text || '').split('\n')) {
    const words = para.split(' ').filter(Boolean);
    if (!words.length) { lines.push(''); continue; }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const cand = line + ' ' + words[i];
      if (measureText(cand, fontSize, bold) <= maxWidth) line = cand;
      else { lines.push(line); line = words[i]; }
    }
    lines.push(line);
  }
  return lines;
}

const f2 = (n) => Number(n).toFixed(2);

export function buildCardPdf({
  kind = 'phrase',
  title,
  words,
  instructions,
  wordsNote = '',
  qrCaption = '',
  pdfNote = '',
  url,
  footerHost = 'zib.botvow.org',
}) {
  const qr = generateQr(url || makeCardUrl(kind, words));

  // Página A4 (595.28 x 841.89 pt)
  const W = 595.28, H = 841.89;
  const cardX = 52, cardW = W - 104; // 491.28 pt
  const padX = 24, padTop = 24, padBot = 24;
  const qrBoxSize = 132;
  const gap = 22;
  const leftX = cardX + padX;
  const leftW = cardW - padX * 2 - qrBoxSize - gap; // ~289 pt
  const qrBoxX = cardX + cardW - padX - qrBoxSize;

  const isPart = kind === 'part';
  const wordsSize = isPart ? 14 : 16;
  const wordsLead = isPart ? 20 : 23;
  const instrSize = 11;
  const instrLead = 15.5;
  const noteSize = 9.2;
  const noteLead = 13;
  const capSize = 8.5;
  const capLead = 11;

  const wordsLines = wrapText(words, leftW, wordsSize, true);
  const instrLines = wrapText(instructions, leftW, instrSize, false);
  const wordsNoteLines = wordsNote ? wrapText(wordsNote, leftW, noteSize, false) : [];
  const capLines = qrCaption ? wrapText(qrCaption, qrBoxSize + 8, capSize, false) : [];

  const leftHeight =
    14 + // eyebrow
    14 + // gap
    wordsLines.length * wordsLead +
    14 + // rule + gap
    instrLines.length * instrLead +
    (wordsNoteLines.length ? 8 + wordsNoteLines.length * noteLead : 0);

  const rightHeight = qrBoxSize + (capLines.length ? 8 + capLines.length * capLead : 0);
  const innerH = Math.max(leftHeight, rightHeight);
  const cardH = Math.max(205, innerH + padTop + padBot);
  const cardTop = H - 72;
  const cardY = cardTop - cardH;

  const ops = [];
  // Marcas de corte pretas, fora do cartão, para impressão a preto e branco e recorte seguro.
  const crop = 10, gapCrop = 4;
  ops.push('0 0 0 RG 0.6 w');
  for (const [x, y, dx, dy] of [
    [cardX, cardY + cardH, -1, 1], [cardX + cardW, cardY + cardH, 1, 1],
    [cardX, cardY, -1, -1], [cardX + cardW, cardY, 1, -1],
  ]) {
    ops.push(`${f2(x + dx * gapCrop)} ${f2(y)} m ${f2(x + dx * (gapCrop + crop))} ${f2(y)} l S`);
    ops.push(`${f2(x)} ${f2(y + dy * gapCrop)} m ${f2(x)} ${f2(y + dy * (gapCrop + crop))} l S`);
  }
  // Fundo branco + moldura preta: lê-se bem em impressão a preto e branco.
  ops.push('1 1 1 rg');
  ops.push(`${f2(cardX)} ${f2(cardY)} ${f2(cardW)} ${f2(cardH)} re f`);
  ops.push('0 0 0 RG 2 w');
  ops.push(`${f2(cardX)} ${f2(cardY)} ${f2(cardW)} ${f2(cardH)} re S`);
  ops.push('0 0 0 RG 0.8 w');
  ops.push(`${f2(cardX + 6)} ${f2(cardY + 6)} ${f2(cardW - 12)} ${f2(cardH - 12)} re S`);

  const drawText = (font, size, x, y, str, rgb) => {
    ops.push(`${rgb} rg BT /${font} ${f2(size)} Tf ${f2(x)} ${f2(y)} Td (${encodeWinAnsi(str)}) Tj ET`);
  };

  // Coluna esquerda: cabeçalho, palavras, separador, instruções
  let cy = cardTop - padTop - 9;
  drawText('F2', 9.5, leftX, cy, `ZIB — ${String(title || '').toUpperCase()}`, '0 0 0');
  cy -= 24;
  for (const line of wordsLines) {
    drawText('F2', wordsSize, leftX, cy, line, '0 0 0');
    cy -= wordsLead;
  }
  cy += 6;
  ops.push(`0 0 0 RG 0.6 w ${f2(leftX)} ${f2(cy)} m ${f2(leftX + leftW)} ${f2(cy)} l S`);
  cy -= 15;
  for (const line of instrLines) {
    drawText('F1', instrSize, leftX, cy, line, '0 0 0');
    cy -= instrLead;
  }
  if (wordsNoteLines.length) {
    cy -= 5;
    for (const line of wordsNoteLines) {
      drawText('F1', noteSize, leftX, cy, line, '0 0 0');
      cy -= noteLead;
    }
  }

  // Coluna direita: código QR vetorial com zona de silêncio branca (4 módulos)
  const qrTop = cardTop - padTop;
  const qrY = qrTop - qrBoxSize;
  ops.push('1 1 1 rg');
  ops.push(`${f2(qrBoxX)} ${f2(qrY)} ${f2(qrBoxSize)} ${f2(qrBoxSize)} re f`);
  ops.push('0.85 0.85 0.85 RG 0.5 w');
  ops.push(`${f2(qrBoxX)} ${f2(qrY)} ${f2(qrBoxSize)} ${f2(qrBoxSize)} re S`);

  const quiet = 4;
  const modSize = qrBoxSize / (qr.size + quiet * 2);
  ops.push('0 0 0 rg');
  for (let r = 0; r < qr.size; r++) {
    let c = 0;
    while (c < qr.size) {
      if (!qr.modules[r * qr.size + c]) { c++; continue; }
      const start = c;
      while (c < qr.size && qr.modules[r * qr.size + c]) c++;
      const rx = qrBoxX + (start + quiet) * modSize;
      const ry = qrTop - (r + quiet + 1) * modSize;
      const rw = (c - start) * modSize;
      ops.push(`${f2(rx)} ${f2(ry)} ${f2(rw)} ${f2(modSize)} re f`);
    }
  }

  // Legenda curta por baixo do QR
  let capY = qrY - 12;
  for (const line of capLines) {
    const lw = measureText(line, capSize, false);
    const lx = qrBoxX + Math.max(0, (qrBoxSize - lw) / 2);
    drawText('F1', capSize, lx, capY, line, '0 0 0');
    capY -= capLead;
  }

  // Nota de segurança fora do cartão (na folha A4)
  if (pdfNote) {
    const noteLines = wrapText(pdfNote, cardW, 9.5, false);
    let ny = cardY - 26;
    for (const line of noteLines) {
      drawText('F1', 9.5, cardX, ny, line, '0 0 0');
      ny -= 14;
    }
    ny -= 6;
    drawText('F1', 8.5, cardX, ny, footerHost, '0 0 0');
  }

  const stream = ops.join('\n') + '\n';
  const enc = new TextEncoder();
  const streamBytes = enc.encode(stream);

  const objs = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${f2(W)} ${f2(H)}] /Resources << /Font << /F1 4 0 R /F2 5 0 R >> >> /Contents 6 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n',
    `6 0 obj\n<< /Length ${streamBytes.length} >>\nstream\n${stream}endstream\nendobj\n`,
  ];

  const chunks = [];
  let offset = 0;
  const pushStr = (s) => { const b = enc.encode(s); chunks.push(b); offset += b.length; };
  pushStr('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  const offsets = [0];
  for (const o of objs) { offsets.push(offset); pushStr(o); }
  const xrefOffset = offset;
  pushStr(`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`);
  for (let i = 1; i <= objs.length; i++) pushStr(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  pushStr(`trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`);

  const out = new Uint8Array(offset);
  let p = 0;
  for (const c of chunks) { out.set(c, p); p += c.length; }
  return out;
}
