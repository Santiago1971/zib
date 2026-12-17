// Zib v2 — cifra no browser (WebCrypto). Funciona igual em Node >= 20.
// O servidor só recebe: id de procura (hash), blobs cifrados, data de validade e os parâmetros públicos do KDF.
//
// Formatos do registo (ver SECURITY-REVIEW.md, secção 12):
//  - formato 1 (registos sem `fmt`, até 29/11/2026): só leitura. Frase de 8 palavras; PBKDF2-SHA256 600 000 com sal
//    fixo por propósito; AAD fixo. Continua a abrir.
//  - formato 2 (`fmt: 2`, cofres novos): frase de 9 palavras (8 de entropia + 1 de verificação); id de procura por
//    PBKDF2 com sal de domínio fixo (tem de ser calculável antes de ir buscar o registo); chave de embrulho (KEK) por
//    PBKDF2-SHA256 com sal aleatório de 16 bytes por cofre e por embrulho, com algoritmo, iterações e sal guardados no
//    registo; AAD liga versão, formato, expiresAt e os parâmetros do KDF.
import { WORDS } from './wordlist.js';

const C = globalThis.crypto;
const te = new TextEncoder(), td = new TextDecoder();
export const FORMAT = 2;                   // formato dos registos novos
export const KDF_ALG = 'PBKDF2-SHA256';    // Argon2id: ver SECURITY-REVIEW.md 3.6 (sem biblioteca pequena e auditada)
export const KDF_ITER = 600000;            // mínimo aceite no formato 2 (cliente e Worker)
export const KDF_ITER_MAX = 10000000;      // teto, para um registo forjado não pendurar o browser
export const SALT_BYTES = 16;
export const PHRASE_WORDS = 8;             // 8 x 11 bits = 88 bits de entropia
export const PHRASE_WORDS_V2 = 9;          // + 1 palavra de verificação (não reduz os 88 bits)
export const SHARE_WORDS = 13;
export const RETENTION_YEARS = 5;

export const b64 = {
  enc: (u8) => { let s=''; for (let i=0;i<u8.length;i+=8192) s+=String.fromCharCode(...u8.subarray(i,i+8192)); return btoa(s); },
  dec: (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
};
const hex = (u8) => [...u8].map(b=>b.toString(16).padStart(2,'0')).join('');
const sha256 = async (u8) => new Uint8Array(await C.subtle.digest('SHA-256', u8));

// Erro com código, para a UI distinguir «palavra errada» de «cofre não encontrado».
export class ZibInputError extends Error { constructor(code, message, extra={}) { super(message); this.name='ZibInputError'; this.code=code; Object.assign(this, extra); } }

// ---------- palavras <-> bytes (11 bits por palavra) ----------
export function bytesToWords(bytes) {
  let bits=''; for (const b of bytes) bits+=b.toString(2).padStart(8,'0');
  while (bits.length%11) bits+='0';
  const out=[]; for (let i=0;i<bits.length;i+=11) out.push(WORDS[parseInt(bits.slice(i,i+11),2)]);
  return out;
}
export function wordsToBytes(words, nBytes) {
  let bits='';
  for (const w of words) { const i=WORDS.indexOf(w); if (i<0) throw new Error('Palavra desconhecida: '+w); bits+=i.toString(2).padStart(11,'0'); }
  const out=new Uint8Array(nBytes); for (let i=0;i<nBytes;i++) out[i]=parseInt(bits.slice(i*8,i*8+8),2);
  return out;
}
export const normalize = (s) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g,'').split(/[^a-z]+/).filter(Boolean);
const unknownWords = (words) => words.filter(w => !WORDS.includes(w));

// ---------- frase: 8 palavras de entropia + 1 de verificação (formato 2) ----------
// A palavra de verificação são 11 bits de SHA-256("zib/f2/frase" || 11 bytes de entropia). Não acrescenta nem tira
// entropia: é uma função das 8 primeiras. Um erro de cópia numa palavra passa despercebido com probabilidade 1/2048.
async function phraseCheckWord(words8) {
  const ent = wordsToBytes(words8, 11);
  const h = await sha256(Uint8Array.from([...te.encode('zib/f2/frase'), ...ent]));
  return WORDS[(h[0] << 3) | (h[1] >> 5)];
}
export async function newPhrase() {
  const w = bytesToWords(C.getRandomValues(new Uint8Array(11))).slice(0, PHRASE_WORDS);
  return [...w, await phraseCheckWord(w)].join(' ');
}
// Valida a frase antes de qualquer pedido. Devolve { format, words } ou lança ZibInputError.
export async function checkPhrase(str) {
  const words = normalize(str || '');
  const bad = unknownWords(words);
  if (bad.length) throw new ZibInputError('palavra', `Palavra errada: «${bad[0]}» não faz parte da lista. Confirma o cartão.`, { bad });
  if (words.length === PHRASE_WORDS) return { format: 1, words };            // cartões antigos (sem verificação)
  if (words.length === PHRASE_WORDS_V2) {
    if (await phraseCheckWord(words.slice(0, PHRASE_WORDS)) !== words[PHRASE_WORDS])
      throw new ZibInputError('verificacao', 'Palavra errada: a verificação da frase não bate. Confirma as 9 palavras do cartão, pela ordem.');
    return { format: 2, words };
  }
  throw new ZibInputError('contagem', `A frase tem ${words.length} palavras. Os cartões têm 9 (os mais antigos, 8).`, { n: words.length });
}

// ---------- formato 1 (só leitura): derivação com sal fixo ----------
export async function deriveFromSecret(secretStr, purpose, iterations=KDF_ITER) {
  const base = await C.subtle.importKey('raw', te.encode(secretStr), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await C.subtle.deriveBits(
    { name:'PBKDF2', hash:'SHA-256', salt: te.encode('zib-v2/'+purpose), iterations }, base, 512));
  const kek = await C.subtle.importKey('raw', bits.slice(0,32), 'AES-GCM', false, ['encrypt','decrypt']);
  const id = hex(await sha256(bits.slice(32))).slice(0,40);
  return { id, kek };
}

// ---------- formato 2: id de procura e KEK separados ----------
async function pbkdf2(secretStr, saltU8, iterations, nBits) {
  const base = await C.subtle.importKey('raw', te.encode(secretStr), 'PBKDF2', false, ['deriveBits']);
  return new Uint8Array(await C.subtle.deriveBits({ name:'PBKDF2', hash:'SHA-256', salt: saltU8, iterations }, base, nBits));
}
// O id tem de sair só do segredo (o sal do cofre está no registo, que ainda não temos). Sal de domínio fixo por formato.
async function deriveId2(secretStr, purpose, iterations) {
  return hex(await sha256(await pbkdf2(secretStr, te.encode('zib/f2/id/'+purpose), iterations, 256))).slice(0,40);
}
export function checkKdfParams(kdf) {
  if (!kdf || kdf.alg !== KDF_ALG) throw new Error('Parâmetros do cofre desconhecidos.');
  if (!Number.isInteger(kdf.iter) || kdf.iter < 1 || kdf.iter > KDF_ITER_MAX) throw new Error('Parâmetros do cofre inválidos.');
  let salt; try { salt = b64.dec(kdf.salt); } catch { throw new Error('Parâmetros do cofre inválidos.'); }
  if (salt.length < SALT_BYTES || salt.length > 64) throw new Error('Parâmetros do cofre inválidos.');
  return salt;
}
async function deriveKek2(secretStr, kdf) {
  const salt = checkKdfParams(kdf);
  return C.subtle.importKey('raw', await pbkdf2(secretStr, salt, kdf.iter, 256), 'AES-GCM', false, ['encrypt','decrypt']);
}
// AAD canónico (array JSON com ordem fixa): liga v, formato, expiresAt e, nos embrulhos, o propósito e os parâmetros.
const aadBody2 = (expiresAt) => 'zib/f2/conteudo|' + JSON.stringify([2, FORMAT, expiresAt]);
const aadWrap2 = (which, expiresAt, kdf) => 'zib/f2/dek|' + JSON.stringify([2, FORMAT, expiresAt, which, kdf.alg, kdf.iter, kdf.salt]);

export async function aesEncrypt(key, plainU8, aad='zib-v2') {
  const iv=C.getRandomValues(new Uint8Array(12));
  const ct=new Uint8Array(await C.subtle.encrypt({name:'AES-GCM',iv,additionalData:te.encode(aad)},key,plainU8));
  return { iv:b64.enc(iv), ct:b64.enc(ct) };
}
export async function aesDecrypt(key, {iv,ct}, aad='zib-v2') {
  return new Uint8Array(await C.subtle.decrypt({name:'AES-GCM',iv:b64.dec(iv),additionalData:te.encode(aad)},key,b64.dec(ct)));
}

// ---------- Shamir 2-de-4 em GF(256) ----------
const EXP=new Uint8Array(512), LOG=new Uint8Array(256);
{ let x=1; for (let i=0;i<255;i++){ EXP[i]=x; LOG[x]=i; x^=x<<1; if (x&0x100) x^=0x11b; } for (let i=255;i<512;i++) EXP[i]=EXP[i-255]; }
const gmul=(a,b)=> (a&&b)?EXP[LOG[a]+LOG[b]]:0;
const gdiv=(a,b)=>{ if(!b) throw new Error('div0'); return a?EXP[(LOG[a]+255-LOG[b])%255]:0; };

export function shamirSplit(secret, n=4, k=2) {
  const coeffs=[...Array(k-1)].map(()=>C.getRandomValues(new Uint8Array(secret.length)));
  const shares=[];
  for (let x=1;x<=n;x++){
    const y=new Uint8Array(secret.length);
    for (let i=0;i<secret.length;i++){ let acc=0, xp=1; acc^=secret[i]; for (const c of coeffs){ xp=gmul(xp,x); acc^=gmul(c[i],xp);} y[i]=acc; }
    shares.push({x,y});
  }
  return shares;
}
export function shamirCombine(shares) {
  if (new Set(shares.map(s=>s.x)).size !== shares.length) throw new Error('As duas partes têm de ser de pessoas diferentes.');
  const len=shares[0].y.length, out=new Uint8Array(len);
  for (let i=0;i<len;i++){ let acc=0;
    for (let j=0;j<shares.length;j++){ let num=1, den=1; const xj=shares[j].x;
      for (let m=0;m<shares.length;m++) if (m!==j){ const xm=shares[m].x; num=gmul(num,xm); den=gmul(den,xm^xj); }
      acc^=gmul(shares[j].y[i], gdiv(num,den)); }
    out[i]=acc; }
  return out;
}
// ---------- partes em palavras ----------
// Formato 1: byte x (1..4) + 16 bytes -> 13 palavras, 7 bits finais a zero (sem verificação).
// Formato 2: byte 0x10|x + 16 bytes + 7 bits de verificação (SHA-256) -> 13 palavras. A matemática de Shamir não muda.
async function shareCheckBits(b17) {
  const h = await sha256(Uint8Array.from([...te.encode('zib/f2/parte'), ...b17])); return h[0] >> 1;
}
export async function shareToWords({x,y}) {
  const b = Uint8Array.from([0x10 | x, ...y]);
  let bits=''; for (const v of b) bits+=v.toString(2).padStart(8,'0');
  bits += (await shareCheckBits(b)).toString(2).padStart(7,'0');
  const out=[]; for (let i=0;i<bits.length;i+=11) out.push(WORDS[parseInt(bits.slice(i,i+11),2)]);
  return out.join(' ');
}
export async function wordsToShare(str) {
  const words = normalize(str || '');
  const bad = unknownWords(words);
  if (bad.length) throw new ZibInputError('palavra', `Palavra errada numa parte: «${bad[0]}» não faz parte da lista.`, { bad });
  if (words.length !== SHARE_WORDS) throw new ZibInputError('contagem', `Cada parte tem 13 palavras (esta tem ${words.length}).`, { n: words.length });
  let bits=''; for (const w of words) bits+=WORDS.indexOf(w).toString(2).padStart(11,'0');
  const b = new Uint8Array(17); for (let i=0;i<17;i++) b[i]=parseInt(bits.slice(i*8,i*8+8),2);
  const pad = parseInt(bits.slice(136), 2), hi = b[0] >> 4, x = b[0] & 15;
  if (x < 1 || x > 4 || hi > 1) throw new ZibInputError('parte', 'Parte inválida. Confirma as 13 palavras.');
  if (hi === 1 && pad !== await shareCheckBits(b))
    throw new ZibInputError('verificacao', 'Palavra errada numa parte: a verificação não bate. Confirma as 13 palavras, pela ordem.');
  return { x, y: b.slice(1), format: hi === 1 ? 2 : 1 };
}

// ---------- cofre ----------
// conteúdo = { carta, ficheiros:[{nome,tipo,dados(b64)}] } cifrado com DEK aleatória.
// DEK embrulhada pela frase e, se houver partilha, por um segredo S repartido em 4 partes.
export function expiryFrom(now = new Date()) {
  const d = new Date(now); d.setUTCFullYear(d.getUTCFullYear() + RETENTION_YEARS); return d.toISOString();
}
async function wrap2(secretStr, which, dekRaw, expiresAt, iterations) {
  const kdf = { alg: KDF_ALG, iter: iterations, salt: b64.enc(C.getRandomValues(new Uint8Array(SALT_BYTES))) };
  const kek = await deriveKek2(secretStr, kdf);
  return { ...(await aesEncrypt(kek, dekRaw, aadWrap2(which, expiresAt, kdf))), kdf };
}
// Cria sempre um registo de formato 2. `phrase` tem de ser uma frase de 9 palavras com verificação válida.
// `iterations` (KEK) e `idIterations` (id) só se baixam nos testes.
export async function sealVault(phrase, content, { split=false, iterations=KDF_ITER, idIterations=iterations, now=new Date() } = {}) {
  const { format, words } = await checkPhrase(phrase);
  if (format !== 2) throw new Error('Os cofres novos usam a frase de 9 palavras.');
  const secret = words.join(' ');
  const expiresAt = expiryFrom(now);
  const dekRaw=C.getRandomValues(new Uint8Array(32));
  const dek=await C.subtle.importKey('raw',dekRaw,'AES-GCM',false,['encrypt']);
  const body=await aesEncrypt(dek, te.encode(JSON.stringify(content)), aadBody2(expiresAt));
  const wraps={ frase: await wrap2(secret, 'frase', dekRaw, expiresAt, iterations) };
  const ids=[await deriveId2(secret, 'frase', idIterations)]; let shares=null;
  if (split){
    const S=C.getRandomValues(new Uint8Array(16));
    wraps.partes=await wrap2(hex(S), 'partes', dekRaw, expiresAt, iterations);
    ids.push(await deriveId2(hex(S), 'partes', idIterations));
    shares=await Promise.all(shamirSplit(S,4,2).map(shareToWords));
  }
  return { record:{ v:2, fmt:FORMAT, expiresAt, body, wraps }, ids, shares };
}

// Chaves de abertura. Formato 1: { format:1, id, kek }. Formato 2: { format:2, id, secret } (a KEK sai do registo).
// `iterations`: formato 1 = iterações do KDF antigo; formato 2 = iterações do id. Só se baixam nos testes.
export async function lookupFromPhrase(phrase, iterations=KDF_ITER){
  const { format, words } = await checkPhrase(phrase);
  if (format === 1) return { format, ...(await deriveFromSecret(words.join(' '),'frase',iterations)) };
  const secret = words.join(' ');
  return { format, id: await deriveId2(secret, 'frase', iterations), secret };
}
export async function lookupFromShares(shareStrs, iterations=KDF_ITER){
  const sh = await Promise.all(shareStrs.map(wordsToShare));
  if (new Set(sh.map(s => s.format)).size !== 1) throw new ZibInputError('mistura', 'As duas partes não são do mesmo cofre.');
  const S = hex(shamirCombine(sh));
  if (sh[0].format === 1) return { format: 1, ...(await deriveFromSecret(S,'partes',iterations)) };
  return { format: 2, id: await deriveId2(S, 'partes', iterations), secret: S };
}
export async function openRecord(record, key, which){
  const wrap = record?.wraps?.[which];
  if (!wrap) throw new Error('Este cofre não tem esse acesso.');
  let dekRaw, aadBody;
  if (key.format === 1 || key.format === undefined) {
    if (record.fmt !== undefined) throw new Error('Formato do cofre inesperado.');
    dekRaw = await aesDecrypt(key.kek, wrap, 'zib-v2/dek'); aadBody = 'zib-v2/conteudo';
  } else {
    if (record.fmt !== 2 || record.v !== 2 || typeof record.expiresAt !== 'string') throw new Error('Formato do cofre inesperado.');
    const kek = await deriveKek2(key.secret, wrap.kdf);
    dekRaw = await aesDecrypt(kek, wrap, aadWrap2(which, record.expiresAt, wrap.kdf)); aadBody = aadBody2(record.expiresAt);
  }
  const dek=await C.subtle.importKey('raw',dekRaw,'AES-GCM',false,['decrypt']);
  return JSON.parse(td.decode(await aesDecrypt(dek, record.body, aadBody)));
}
