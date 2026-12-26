// Gera os vetores estáticos em vectors/ com o código JavaScript REAL do Zib (public/zib-crypto.js)
// e com a função zipStore copiada tal e qual de public/app.js (a cópia zib-copia.zip).
// Dados puramente fictícios. Uso: node gerar_vetores.mjs
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.resolve(here, '..');
// O código do site está em public/ na árvore de trabalho local e em site/public/ no repositório Santiago1971/zib.
const site = fs.existsSync(path.join(root, 'public/zib-crypto.js')) ? '' : 'site/';
const Z = await import(pathToFileURL(path.join(root, site + 'public/zib-crypto.js')).href);
const out = path.join(here, 'vectors');
fs.mkdirSync(out, { recursive: true });
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const te = new TextEncoder();

// ---- início: cópia literal de zipStore/crc32 de public/app.js ----
function crc32(u8) {
  let c = ~0;
  for (let i = 0; i < u8.length; i++) { c ^= u8[i]; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
  return ~c >>> 0;
}
function zipStore(ficheiros) {
  const enc = new TextEncoder(), partes = [], central = [];
  let offset = 0;
  const u16 = (n) => { const b = new Uint8Array(2); new DataView(b.buffer).setUint16(0, n, true); return b; };
  const u32 = (n) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
  const juntar = (arr) => { const o = new Uint8Array(arr.reduce((s, a) => s + a.length, 0)); let p = 0; for (const a of arr) { o.set(a, p); p += a.length; } return o; };
  for (const f of ficheiros) {
    const nome = enc.encode(f.nome), dados = f.dados, crc = crc32(dados);
    const local = juntar([u32(0x04034b50), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(dados.length), u32(dados.length), u16(nome.length), u16(0), nome, dados]);
    partes.push(local);
    central.push(juntar([u32(0x02014b50), u16(20), u16(20), u16(0), u16(0), u16(0), u16(0), u32(crc), u32(dados.length), u32(dados.length), u16(nome.length), u16(0), u16(0), u16(0), u16(0), u32(0), u32(offset), nome]));
    offset += local.length;
  }
  const dir = juntar(central);
  return juntar([...partes, dir, u32(0x06054b50), u16(0), u16(0), u16(ficheiros.length), u16(ficheiros.length), u32(dir.length), u32(offset), u16(0)]);
}
// ---- fim da cópia literal ----

const NOW = new Date('2026-12-26T12:00:00.000Z');   // validade = 2031-12-26T12:00:00.000Z
const anexoBytes = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x00, 0x01, 0x02, 0xfe, 0xff, 0x0a]);
const anexo2 = te.encode('Lista fictícia de documentos\n- exemplo A\n- exemplo B\n');

const casos = [
  { id: 'v1-carta', split: false, content: { carta: 'Carta fictícia de teste, vetor 1.\nQuerida família: isto é apenas um exemplo, sem dados reais.\nAcentos: ação, coração, avó. Símbolos: €, 中文, 🌳.', ficheiros: [] } },
  { id: 'v2-carta-anexos', split: false, content: { carta: 'Carta fictícia de teste, vetor 2, com dois anexos.', ficheiros: [
      { nome: 'exemplo-ficticio.pdf', tipo: 'application/pdf', dados: Z.b64.enc(anexoBytes) },
      { nome: 'lista-ficticia.txt', tipo: 'text/plain', dados: Z.b64.enc(anexo2) } ] } },
  { id: 'v3-shamir-2de4', split: true, content: { carta: 'Carta fictícia de teste, vetor 3, com partilha 2 de 4.', ficheiros: [
      { nome: 'nota-ficticia.txt', tipo: 'text/plain', dados: Z.b64.enc(te.encode('Anexo fictício do vetor 3.\n')) } ] } },
];

const manifest = {
  descricao: 'Vetores de teste do formato de cofres Zib, gerados pelo código JavaScript real (public/zib-crypto.js) com 600 000 iterações PBKDF2. Dados puramente fictícios; as frases e partes abaixo são de cofres de teste descartáveis.',
  gerado_por: 'offline-verify/gerar_vetores.mjs',
  fonte_js: {},
  vetores: [],
};
for (const f of ['public/zib-crypto.js', 'public/wordlist.js', 'public/app.js', 'public/zib-abrir-offline.html'])
  manifest.fonte_js[f] = sha(fs.readFileSync(path.join(root, site + f)));

for (const c of casos) {
  const phrase = await Z.newPhrase();
  const { record, ids, shares } = await Z.sealVault(phrase, c.content, { split: c.split, now: NOW });
  // prova de ida e volta no próprio JS
  const back = await Z.openRecord(record, await Z.lookupFromPhrase(phrase), 'frase');
  if (JSON.stringify(back) !== JSON.stringify(c.content)) throw new Error('JS não reabriu ' + c.id);
  const dir = path.join(out, c.id); fs.mkdirSync(dir, { recursive: true });
  const files = {};
  const put = (name, data) => { fs.writeFileSync(path.join(dir, name), data); files[name] = sha(data); };
  put('zib-registo.json', JSON.stringify(record));
  put('frase.txt', phrase + '\n');
  const zip = zipStore([{ nome: 'zib-carta.txt', dados: te.encode(c.content.carta || '') }, { nome: 'zib-registo.json', dados: te.encode(JSON.stringify(record)) }]);
  put('zib-copia.zip', zip);
  put('esperado-carta.txt', c.content.carta);
  const esperadoAnexos = [];
  for (const f of c.content.ficheiros) {
    const b = Z.b64.dec(f.dados);
    put('esperado-' + f.nome, b);
    esperadoAnexos.push({ nome: f.nome, tipo: f.tipo, bytes: b.length, sha256: sha(b) });
  }
  const v = { id: c.id, pasta: 'vectors/' + c.id, split: c.split, formato: record.fmt, expiresAt: record.expiresAt,
    kdf_iter: record.wraps.frase.kdf.iter, frase: phrase, ids, esperado: { carta_sha256: sha(te.encode(c.content.carta)), anexos: esperadoAnexos }, ficheiros: files };
  if (shares) {
    shares.forEach((s, i) => put('parte-' + (i + 1) + '.txt', s + '\n'));
    v.partes = shares;
    // todas as 6 combinações abrem no JS
    const combos = [];
    for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
      const o = await Z.openRecord(record, await Z.lookupFromShares([shares[i], shares[j]]), 'partes');
      if (JSON.stringify(o) !== JSON.stringify(c.content)) throw new Error('JS partes');
      combos.push([i + 1, j + 1]);
    }
    v.combinacoes_2_de_4 = combos;
  }
  manifest.vetores.push(v);
}
fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('vetores gerados:', manifest.vetores.map(v => v.id).join(', '));
