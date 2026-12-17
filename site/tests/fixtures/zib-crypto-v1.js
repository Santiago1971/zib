// CÓPIA CONGELADA do zib-crypto.js de formato 1 (commit 25548de). Só para testes de compatibilidade.
// Zib v2 — cifra no browser (WebCrypto). Funciona igual em Node >= 20.
// O servidor só recebe: id de procura (hash), blobs cifrados, data de validade.
import { WORDS } from '../../public/wordlist.js';

const C = globalThis.crypto;
const te = new TextEncoder(), td = new TextDecoder();
export const KDF_ITER = 600000;            // PBKDF2-SHA256 (Argon2id fica para quando houver WASM revisto)
export const PHRASE_WORDS = 8;             // 8 x 11 bits = 88 bits
export const RETENTION_YEARS = 5;

export const b64 = {
  enc: (u8) => { let s=''; for (let i=0;i<u8.length;i+=8192) s+=String.fromCharCode(...u8.subarray(i,i+8192)); return btoa(s); },
  dec: (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0)),
};
const hex = (u8) => [...u8].map(b=>b.toString(16).padStart(2,'0')).join('');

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

export function newPhrase() { return bytesToWords(C.getRandomValues(new Uint8Array(11))).slice(0,PHRASE_WORDS).join(' '); }

// ---------- derivação: segredo -> (id de procura, chave AES) ----------
export async function deriveFromSecret(secretStr, purpose, iterations=KDF_ITER) {
  const base = await C.subtle.importKey('raw', te.encode(secretStr), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await C.subtle.deriveBits(
    { name:'PBKDF2', hash:'SHA-256', salt: te.encode('zib-v2/'+purpose), iterations }, base, 512));
  const kek = await C.subtle.importKey('raw', bits.slice(0,32), 'AES-GCM', false, ['encrypt','decrypt']);
  const id = hex(new Uint8Array(await C.subtle.digest('SHA-256', bits.slice(32)))).slice(0,40);
  return { id, kek };
}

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
// Parte = byte x + 16 bytes -> 13 palavras
export const shareToWords = ({x,y}) => bytesToWords(Uint8Array.from([x,...y])).join(' ');
export function wordsToShare(str){ const b=wordsToBytes(normalize(str),17); if(b[0]<1||b[0]>4) throw new Error('Parte inválida'); return {x:b[0], y:b.slice(1)}; }

// ---------- cofre ----------
// conteúdo = { carta, ficheiros:[{nome,tipo,dados(b64)}] } cifrado com DEK aleatória.
// DEK embrulhada pela frase e, se houver partilha, por um segredo S repartido em 4 partes.
export async function sealVault(phrase, content, { split=false, iterations=KDF_ITER } = {}) {
  const dekRaw=C.getRandomValues(new Uint8Array(32));
  const dek=await C.subtle.importKey('raw',dekRaw,'AES-GCM',false,['encrypt']);
  const body=await aesEncrypt(dek, te.encode(JSON.stringify(content)), 'zib-v2/conteudo');
  const p=await deriveFromSecret(normalize(phrase).join(' '),'frase',iterations);
  const wraps={ frase: await aesEncrypt(p.kek, dekRaw, 'zib-v2/dek') };
  const ids=[p.id]; let shares=null;
  if (split){
    const S=C.getRandomValues(new Uint8Array(16));
    const r=await deriveFromSecret(hex(S),'partes',iterations);
    wraps.partes=await aesEncrypt(r.kek, dekRaw, 'zib-v2/dek'); ids.push(r.id);
    shares=shamirSplit(S,4,2).map(shareToWords);
  }
  const expiresAt=new Date(); expiresAt.setUTCFullYear(expiresAt.getUTCFullYear()+RETENTION_YEARS);
  return { record:{ v:2, body, wraps, expiresAt:expiresAt.toISOString() }, ids, shares };
}
async function unwrapOpen(record, kek){
  const dekRaw=await aesDecrypt(kek, record.wrapUsed, 'zib-v2/dek');
  const dek=await C.subtle.importKey('raw',dekRaw,'AES-GCM',false,['decrypt']);
  return JSON.parse(td.decode(await aesDecrypt(dek, record.body, 'zib-v2/conteudo')));
}
export async function lookupFromPhrase(phrase, iterations=KDF_ITER){ return deriveFromSecret(normalize(phrase).join(' '),'frase',iterations); }
export async function lookupFromShares(shareStrs, iterations=KDF_ITER){
  const S=shamirCombine(shareStrs.map(wordsToShare)); return deriveFromSecret(hex(S),'partes',iterations);
}
export async function openRecord(record, { kek }, which){
  return unwrapOpen({ ...record, wrapUsed: record.wraps[which] }, kek);
}
