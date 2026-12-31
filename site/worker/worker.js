// Zib v2 — Cloudflare Worker (página + API).
// Bindings: ZIB_KV, ZIB_RL_WRITE, ZIB_RL_READ, ZIB_RL_API; secrets TURNSTILE_SECRET e ZIB_POW_SECRET.
// Rotas: POST /api/vault (sítio, Turnstile); GET /api/v1/challenge + POST /api/v1/vault (API, prova de trabalho);
// GET /api/vault/{id} e /api/v1/vault/{id} (leitura); POST /api/count (contadores agregados da página);
// GET /stats.json (totais por dia, só leitura).
// Guarda só texto cifrado. Nunca recebe a frase nem o texto em claro.
// Não aceita nem guarda um campo de contacto em texto.
//
// Falha fechada: sem TURNSTILE_SECRET ou sem os bindings de Rate Limiting, recusa escritas (503).
// Só com a flag explícita ZIB_DEV === '1' (servidor local e testes) é que essas defesas podem faltar.
// O deploy (scripts/make-deploy.mjs) nunca define ZIB_DEV.
const MAX_RECORD = 20 * 1024 * 1024;           // limite do registo cifrado
const ID_RE = /^[0-9a-f]{40}$/;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const KDF_ALG = 'PBKDF2-SHA256';
const KDF_ITER_MIN = 600000, KDF_ITER_MAX = 10000000;
const RETENTION_YEARS = 5;
const EXPIRY_TOLERANCE_MS = 24 * 3600 * 1000;  // relógio do browser vs. servidor
const TTL_MARGIN_S = 2 * 86400;                // o KV guarda 2 dias para além do expiresAt

// Cabeçalhos de segurança em TODAS as respostas (página, ficheiros, ASSETS e API).
// O script do Turnstile vem de challenges.cloudflare.com e não admite SRI (muda sem aviso); fica limitado pela CSP.
export const CSP = [
  "default-src 'none'", "script-src 'self' https://challenges.cloudflare.com", "frame-src https://challenges.cloudflare.com",
  "style-src 'self'", "font-src 'self'", "img-src 'self' data:", "connect-src 'self'", "manifest-src 'self'",
  "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'", "object-src 'none'",
].join('; ');
export const SECURITY_HEADERS = {
  'content-security-policy': CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'strict-transport-security': 'max-age=31536000',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};
function secure(res) {
  const r = new Response(res.body, res);       // cópia mutável (as respostas de ASSETS são imutáveis)
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) r.headers.set(k, v);
  return r;
}
const json = (o, status = 200) => new Response(JSON.stringify(o), {
  status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' } });

// Erros da API: `code` estável (a página traduz para PT/EN/FR) + `error` em PT para quem lê o JSON à mão.
const err = (status, code, error) => json({ ok: false, code, error }, status);

const isDev = (env) => env.ZIB_DEV === '1';

// ---------- prova de trabalho (API v1) ----------
// Sem estado: o Worker assina o desafio (HMAC-SHA256 com ZIB_POW_SECRET) com validade de 10 min e dificuldade.
// A solução liga o desafio ao SHA-256 do corpo exato do pedido (ids + registo cifrado). Como cada id só pode
// ser gravado uma vez (409), uma solução não serve para outro cofre e repeti-la para o mesmo dá 409: na prática,
// uso único, sem guardar nonces no KV (que é eventualmente consistente e tem poucas escritas grátis).
export const POW_BITS = 23;                     // ~8 M SHA-256 em média: alguns segundos num portátil (Python)
export const POW_TTL_MS = 10 * 60 * 1000;
export const API_MAX_RECORD = 5 * 1024 * 1024;  // menor do que o do sítio (20 MiB)
const te = new TextEncoder();
const b64u = (u8) => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const hexOf = (buf) => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
const hmacKey = (secret, use) => crypto.subtle.importKey('raw', te.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [use]);
export function leadingZeroBits(u8) {
  let n = 0; for (const b of u8) { if (b === 0) { n += 8; continue; } return n + Math.clz32(b) - 24; } return n;
}
export async function issueChallenge(secret, now, bits = POW_BITS) {
  const exp = now + POW_TTL_MS;
  const payload = b64u(te.encode(JSON.stringify({ v: 1, n: b64u(crypto.getRandomValues(new Uint8Array(16))), exp, bits })));
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', await hmacKey(secret, 'sign'), te.encode('zib-pow/v1|' + payload)));
  return { challenge: payload + '.' + b64u(sig), bits, expiresAt: new Date(exp).toISOString() };
}
// Devolve null se a prova é válida; senão o código do erro.
export async function verifyPow(secret, token, nonce, bodyU8, now, minBits = POW_BITS) {
  if (!token || !nonce) return 'pow_required';
  if (typeof token !== 'string' || token.length > 512 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) || !/^\d{1,16}$/.test(nonce)) return 'pow_invalid';
  const [payload, sig] = token.split('.');
  let ok = false;
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(secret, 'verify'), unb64u(sig), te.encode('zib-pow/v1|' + payload)); } catch { ok = false; }
  if (!ok) return 'pow_invalid';
  let c; try { c = JSON.parse(new TextDecoder().decode(unb64u(payload))); } catch { return 'pow_invalid'; }
  if (c?.v !== 1 || !Number.isInteger(c.exp) || !Number.isInteger(c.bits) || c.bits < minBits) return 'pow_invalid';
  if (c.exp < now || c.exp > now + POW_TTL_MS + 60000) return 'pow_expired';
  const bodyHash = hexOf(await crypto.subtle.digest('SHA-256', bodyU8));
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', te.encode(`${token}.${bodyHash}.${nonce}`)));
  return leadingZeroBits(d) >= c.bits ? null : 'pow_invalid';
}
// Só em dev/testes (ZIB_DEV='1') se pode baixar a dificuldade, para os testes correrem depressa.
const powBits = (env) => (isDev(env) && env.ZIB_POW_BITS_DEV ? +env.ZIB_POW_BITS_DEV : POW_BITS);
function apiDefencesMissing(env) {
  if (!env.ZIB_POW_SECRET) return true;                       // sem segredo não há desafios: recusa sempre
  if (isDev(env)) return false;
  return !env.ZIB_RL_API?.limit || !env.ZIB_RL_READ?.limit;
}
function writeDefencesMissing(env) {
  if (isDev(env)) return false;
  return !env.TURNSTILE_SECRET || !env.ZIB_RL_WRITE?.limit || !env.ZIB_RL_READ?.limit;
}
async function rateLimited(env, ip, kind) {
  const limiter = kind === 'w' ? env.ZIB_RL_WRITE : kind === 'api' ? env.ZIB_RL_API : env.ZIB_RL_READ;
  if (!limiter?.limit) return false;           // escritas já foram recusadas antes se faltar fora de dev
  const { success } = await limiter.limit({ key: ip });
  return !success;
}
async function turnstileOk(env, token, ip) {
  if (!env.TURNSTILE_SECRET) return isDev(env); // fora de dev, sem segredo = recusa
  if (!token || typeof token !== 'string') return false;
  const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: new URLSearchParams({ secret: env.TURNSTILE_SECRET, response: token, remoteip: ip }) });
  return (await r.json()).success === true;
}
function withoutContact(rec) {
  if (!rec || typeof rec !== 'object' || !('contact' in rec)) return rec;
  const { contact: _ignored, ...rest } = rec;
  return rest;
}
function b64Len(s) {
  if (typeof s !== 'string' || !B64_RE.test(s) || s.length % 4) return -1;
  return s.length / 4 * 3 - (s.endsWith('==') ? 2 : s.endsWith('=') ? 1 : 0);
}
const blob = (b, extraKeys = []) => b && typeof b === 'object' && b64Len(b.iv) === 12 && b64Len(b.ct) >= 16
  && Object.keys(b).every(k => ['iv', 'ct', ...extraKeys].includes(k));
function kdfOk(k, minIter) {
  if (!k || typeof k !== 'object' || Object.keys(k).some(x => !['alg', 'iter', 'salt'].includes(x))) return false;
  const sl = b64Len(k.salt);
  return k.alg === KDF_ALG && Number.isInteger(k.iter) && k.iter >= minIter && k.iter <= KDF_ITER_MAX && sl >= 16 && sl <= 64;
}
export function expectedExpiry(now) {
  const d = new Date(now); d.setUTCFullYear(d.getUTCFullYear() + RETENTION_YEARS); return d.getTime();
}
// Formato 2 (o único aceite em escritas novas). O formato 1 só se lê (GET devolve o que está guardado).
export function validRecord(rec, { now = Date.now(), minIter = KDF_ITER_MIN } = {}) {
  if (!rec || typeof rec !== 'object' || rec.v !== 2 || rec.fmt !== 2) return false;
  if (!Object.keys(rec).every(k => ['v', 'fmt', 'body', 'wraps', 'expiresAt'].includes(k))) return false;
  if (!blob(rec.body) || !rec.wraps || typeof rec.wraps !== 'object') return false;
  if (!Object.keys(rec.wraps).every(k => k === 'frase' || k === 'partes')) return false;
  for (const w of Object.values(rec.wraps)) if (!blob(w, ['kdf']) || !kdfOk(w.kdf, minIter)) return false;
  if (!rec.wraps.frase) return false;
  if (typeof rec.expiresAt !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{3})?Z$/.test(rec.expiresAt)) return false;
  const exp = Date.parse(rec.expiresAt);
  return Number.isFinite(exp) && Math.abs(exp - expectedExpiry(now)) <= EXPIRY_TOLERANCE_MS;
}

// Cabeçalho da página por língua (/?lang=pt|en|fr): <html lang>, title, description, og:* e canonical já vêm
// certos do servidor, para motores de busca e pré-visualizações de partilha (que não correm JavaScript).
// Tem de coincidir com public/i18n.js (há um teste que o confirma).
export const HEAD_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png', title: 'Zib — Deixa à tua família o que ela precisa de saber',
    desc: 'Cofre gratuito para instruções, contas, seguros e documentos. A carta fica fechada neste computador. Abre-se com um cartão.',
    shortDesc: 'Cofre gratuito, sem conta. A carta fica fechada neste computador. Abre-se com um cartão.',
    ogAlt: 'Logótipo Zib: Z dourado com fechadura, e o texto Deixa à tua família o que ela precisa de saber.' },
  // socialDesc: pré-visualização de partilha (og:description e twitter:description). Em inglês é a de / (decisão de 07/12/2026),
  // para ser igual em / e em /?lang=en (B5 da auditoria de 08/12/2026). <meta name="description"> continua a usar desc.
  en: { html: 'en-GB', og: 'en_GB', img: 'og-en-v2.png', title: 'Zib — Leave your family what they need to know',
    desc: 'A free vault for instructions, accounts, insurance and documents. The letter stays closed on this computer. Opened with a card.',
    shortDesc: 'Free vault, no account. The letter stays closed on this computer. Opened with a card.',
    socialDesc: 'Free vault, no account. The letter stays closed on this computer. Opens with a card.',
    ogAlt: 'Zib logo: a gold Z with a keyhole, and the words “Leave your family what they need to know.”' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png', title: 'Zib — Laissez à vos proches ce qu’ils doivent savoir',
    desc: 'Un coffre gratuit pour vos instructions, comptes, assurances et documents. La lettre reste fermée sur cet ordinateur. Il s’ouvre avec une carte.',
    shortDesc: 'Coffre gratuit, sans compte. La lettre reste fermée sur cet ordinateur. Il s’ouvre avec une carte.',
    ogAlt: 'Logo Zib\u00a0: un Z doré avec une serrure, et le texte «\u00a0Laissez à vos proches ce qu’ils doivent savoir.\u00a0»' },
};
export const GUIDE_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'O que guardar num cofre familiar de emergência — Zib',
    desc: 'Guia prático e imprimível: o que incluir num cofre familiar de emergência para a herança digital, o que nunca guardar, e como partilhar o acesso 2 de 4. Gratuito, sem conta.',
    ogAlt: 'Guia Zib: lista imprimível do que guardar num cofre familiar de emergência.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'What to keep in a family emergency vault — Zib',
    desc: 'A practical printable guide: what to include in a family emergency vault for digital inheritance, what never to store, and how to share 2-of-4 access. Free, no account.',
    ogAlt: 'Zib guide: a printable checklist of what to keep in a family emergency vault.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Que garder dans un coffre familial d’urgence — Zib',
    desc: 'Guide pratique et imprimable\u00a0: que mettre dans un coffre familial d’urgence pour l’héritage numérique, ce qu’il ne faut jamais garder, et comment partager l’accès 2 parmi 4. Gratuit, sans compte.',
    ogAlt: 'Guide Zib\u00a0: liste imprimable de ce qu’il faut garder dans un coffre familial d’urgence.' },
};
export const HOW_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Como funciona o Zib — verifica tu próprio',
    desc: 'Passo a passo para confirmares, em modo avião ou com file://, que a frase, a carta e os ficheiros não saem do teu dispositivo. AES-GCM no browser, partilha 2 de 4, 5 anos, gratuito.',
    ogAlt: 'Página Zib: como verificar que nada sai do navegador.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'How Zib works — check it yourself',
    desc: 'A step-by-step check, in aeroplane mode or with file://, that the phrase, the letter and the files never leave your device. AES-GCM in the browser, 2-of-4 sharing, 5 years, free.',
    ogAlt: 'Zib page: how to check that nothing leaves the browser.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Comment fonctionne Zib — vérifiez vous-même',
    desc: 'Marche à suivre pour confirmer, en mode avion ou avec file://, que la phrase, la lettre et les fichiers ne quittent pas votre appareil. AES-GCM dans le navigateur, partage 2 parmi 4, 5 ans, gratuit.',
    ogAlt: 'Page Zib\u00a0: comment vérifier que rien ne quitte le navigateur.' },
};
export const CHECKLIST_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Lista A4 para preparar o cofre Zib',
    desc: 'Folha imprimível numa página A4: o que incluir na carta do cofre antes de cifrar, o que nunca guardar, e os avisos do Zib. Gratuito, sem conta.',
    ogAlt: 'Lista Zib numa folha A4: o que incluir na carta do cofre e o que nunca guardar.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'A4 checklist to prepare a Zib vault',
    desc: 'A printable A4 sheet: what to include in the vault letter before you encrypt it, what never to store, and the Zib notices. Free, no account.',
    ogAlt: 'Zib A4 checklist: what to include in the vault letter and what never to store.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Liste A4 pour préparer le coffre Zib',
    desc: 'Feuille imprimable sur une page A4\u00a0: que mettre dans la lettre du coffre avant de la chiffrer, ce qu’il ne faut jamais garder, et les avis de Zib. Gratuit, sans compte.',
    ogAlt: 'Liste Zib sur une feuille A4\u00a0: que mettre dans la lettre du coffre et ce qu’il ne faut jamais garder.' },
};
export const ENVELOPES_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Etiquetas A4 para os 4 envelopes do cofre Zib',
    desc: 'Folha imprimível numa página A4 com 4 etiquetas recortáveis para os envelopes das partes 2 de 4. Preenche à mão. Gratuito, sem conta.',
    ogAlt: 'Folha Zib A4 com 4 etiquetas recortáveis para os envelopes das partes 2 de 4.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'A4 labels for the 4 Zib vault envelopes',
    desc: 'A printable A4 sheet with 4 cut-out labels for the 2-of-4 part envelopes. Fill them in by hand. Free, no account.',
    ogAlt: 'Zib A4 sheet with 4 cut-out labels for the 2-of-4 part envelopes.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Étiquettes A4 pour les 4 enveloppes du coffre Zib',
    desc: 'Feuille imprimable sur une page A4 avec 4 étiquettes à découper pour les enveloppes des parts 2 parmi 4. À remplir à la main. Gratuit, sans compte.',
    ogAlt: 'Feuille Zib A4 avec 4 étiquettes à découper pour les enveloppes des parts 2 parmi 4.' },
};
export const EMERGENCIA_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Recebeste um envelope Zib? O que fazer em 3 passos',
    desc: 'Folha calma e imprimível numa página A4: uma parte sozinha não abre nada, junta 2 das 4 partes, abre online ou sem internet, e guarda uma cópia da carta. Gratuito, sem conta.',
    ogAlt: 'Folha Zib A4: o que fazer se recebeste um envelope, em 3 passos.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'Received a Zib envelope? What to do in 3 steps',
    desc: 'A calm printable A4 sheet: one part alone opens nothing, combine any 2 of the 4 parts, open online or offline, and keep a copy of the letter. Free, no account.',
    ogAlt: 'Zib A4 sheet: what to do if you received an envelope, in 3 steps.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Vous avez reçu une enveloppe Zib ? Que faire en 3 étapes',
    desc: 'Feuille calme et imprimable sur une page A4\u00a0: une part seule n’ouvre rien, réunissez 2 des 4 parts, ouvrez en ligne ou hors ligne, et gardez une copie de la lettre. Gratuit, sans compte.',
    ogAlt: 'Feuille Zib A4\u00a0: que faire si vous avez reçu une enveloppe, en 3 étapes.' },
};
export const ABRIR_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Abrir um cofre Zib',
    desc: 'Página simples para abrir um cofre: introduz as 9 palavras, lê o código QR, ou junta 2 folhas se só tens uma. Cofre gratuito, sem conta.',
    ogAlt: 'Página Zib para abrir um cofre com as 9 palavras, o código QR ou 2 folhas.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'Open a Zib vault',
    desc: 'A simple page to open a vault: type the 9 words, scan the QR code, or combine 2 sheets if you only have one. Free vault, no account.',
    ogAlt: 'Zib page to open a vault with the 9 words, the QR code or 2 sheets.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Ouvrir un coffre Zib',
    desc: 'Page simple pour ouvrir un coffre\u00a0: saisissez les 9 mots, lisez le code QR, ou réunissez 2 feuilles si vous n’en avez qu’une. Coffre gratuit, sans compte.',
    ogAlt: 'Page Zib pour ouvrir un coffre avec les 9 mots, le code QR ou 2 feuilles.' },
};
export const KIT_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Kit familiar Zib em 4 passos — ~15 minutos',
    desc: 'Reúne tudo o que precisas para deixar à família a informação essencial de emergência: lista A4, cofre cifrado, envelopes e guia. Grátis, sem conta, cifrado no teu navegador.',
    ogAlt: 'Kit familiar Zib: 4 passos em cerca de 15 minutos para deixar à família a informação essencial.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'Zib family kit in 4 steps — ~15 minutes',
    desc: 'Everything you need to leave your family the essential emergency information: A4 checklist, encrypted vault, envelopes and guide. Free, no account, encrypted in your browser.',
    ogAlt: 'Zib family kit: 4 steps in about 15 minutes to leave your family the essential information.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Kit familial Zib en 4 étapes — ~15 minutes',
    desc: 'Tout ce qu’il vous faut pour laisser à vos proches l’information essentielle d’urgence\u00a0: liste A4, coffre chiffré, enveloppes et guide. Gratuit, sans compte, chiffré dans votre navigateur.',
    ogAlt: 'Kit familial Zib\u00a0: 4 étapes en environ 15 minutes pour laisser à vos proches l’information essentielle.' },
};
export const PRIVACY_I18N = {
  pt: { html: 'pt-PT', og: 'pt_PT', img: 'og-image-pt.png',
    title: 'Privacidade no Zib',
    desc: 'Contamos só quantos cofres e cartões são criados por dia, sem saber quem os cria nem o que escrevem. Cofre gratuito, sem conta.',
    ogAlt: 'Página Zib: o que é contado, e o que nunca é guardado.' },
  en: { html: 'en-GB', og: 'en_GB', img: 'og-image-en.png',
    title: 'Privacy at Zib',
    desc: 'We only count how many vaults and cards are created each day, without knowing who creates them or what they write. Free vault, no account.',
    ogAlt: 'Zib page: what is counted, and what is never kept.' },
  fr: { html: 'fr-FR', og: 'fr_FR', img: 'og-image-fr.png',
    title: 'Confidentialité sur Zib',
    desc: 'Nous comptons seulement combien de coffres et de cartes sont créés chaque jour, sans savoir qui les crée ni ce qu’ils écrivent. Coffre gratuit, sans compte.',
    ogAlt: 'Page Zib\u00a0: ce qui est compté, et ce qui n’est jamais gardé.' },
};
const escAttr = (v) => v.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
export function localizeHead(html, lang, origin) {
  const h = HEAD_I18N[lang]; if (!h) return html;
  const others = Object.keys(HEAD_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.socialDesc ?? h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.socialDesc ?? h.shortDesc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + HEAD_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeGuideHead(html, lang, origin) {
  const h = GUIDE_I18N[lang]; if (!h) return html;
  const others = Object.keys(GUIDE_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/guia?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + GUIDE_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/guia?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeHowHead(html, lang, origin) {
  const h = HOW_I18N[lang]; if (!h) return html;
  const others = Object.keys(HOW_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/como-funciona?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + HOW_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/como-funciona?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeChecklistHead(html, lang, origin) {
  const h = CHECKLIST_I18N[lang]; if (!h) return html;
  const others = Object.keys(CHECKLIST_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/checklist?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + CHECKLIST_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/checklist?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeEnvelopesHead(html, lang, origin) {
  const h = ENVELOPES_I18N[lang]; if (!h) return html;
  const others = Object.keys(ENVELOPES_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/envelopes?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + ENVELOPES_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/envelopes?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeEmergenciaHead(html, lang, origin) {
  const h = EMERGENCIA_I18N[lang]; if (!h) return html;
  const others = Object.keys(EMERGENCIA_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/emergencia?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + EMERGENCIA_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/emergencia?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeAbrirHead(html, lang, origin) {
  const h = ABRIR_I18N[lang]; if (!h) return html;
  const others = Object.keys(ABRIR_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/abrir?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + ABRIR_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/abrir?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizeKitHead(html, lang, origin) {
  const h = KIT_I18N[lang]; if (!h) return html;
  const others = Object.keys(KIT_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/kit?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + KIT_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/kit?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function localizePrivacyHead(html, lang, origin) {
  const h = PRIVACY_I18N[lang]; if (!h) return html;
  const others = Object.keys(PRIVACY_I18N).filter(l => l !== lang);
  let alt = 0;
  const meta = (attr, name, val) => (s) => s.replace(new RegExp(`(<meta ${attr}="${name}"[^>]*?content=")[^"]*(")`), `$1${escAttr(val)}$2`);
  const steps = [
    (s) => s.replace(/<html lang="[^"]*">/, `<html lang="${h.html}">`),
    (s) => s.replace(/(<title[^>]*>)[^<]*(<\/title>)/, `$1${escAttr(h.title)}$2`),
    meta('name', 'description', h.desc), meta('property', 'og:title', h.title), meta('property', 'og:description', h.desc),
    meta('property', 'og:locale', h.og), meta('property', 'og:url', `${origin}/privacidade?lang=${lang}`), meta('property', 'og:image:alt', h.ogAlt),
    meta('property', 'og:image', `${origin}/${h.img}`), meta('name', 'twitter:image', `${origin}/${h.img}`),
    meta('name', 'twitter:title', h.title), meta('name', 'twitter:description', h.desc),
    (s) => s.replace(/(<meta property="og:locale:alternate" content=")[^"]*(")/g, (_, a, b) => a + PRIVACY_I18N[others[alt++]].og + b),
    (s) => s.replace(/(<link rel="canonical" href=")[^"]*(")/, `$1${origin}/privacidade?lang=${lang}$2`),
  ];
  return steps.reduce((acc, f) => f(acc), html);
}
export function assetPath(pathname) {
  if (pathname === '/') return '/index.html';
  if (pathname === '/guia') return '/guia.html';
  if (pathname === '/como-funciona') return '/como-funciona.html';
  if (pathname === '/checklist') return '/checklist.html';
  if (pathname === '/envelopes') return '/envelopes.html';
  if (pathname === '/emergencia') return '/emergencia.html';
  if (pathname === '/kit') return '/kit.html';
  if (pathname === '/abrir') return '/abrir.html';
  if (pathname === '/privacidade') return '/privacidade.html';
  return pathname;
}

// Endereço canónico do site. O workers.dev continua a servir tudo sem redirecionar (clientes antigos
// da API e links já partilhados), mas canonical, og:url, og:image e hreflang apontam sempre para aqui.
// zib.botvow.org e www.zibvault.org redirecionam com 301 para esta origem, preservando caminho e query.
export const CANONICAL_ORIGIN = 'https://zibvault.org';
const REDIRECT_HOSTS = new Set(['zib.botvow.org', 'www.zibvault.org']);
function canonicalRedirect(url) {
  if (!REDIRECT_HOSTS.has(url.hostname)) return null;
  return Response.redirect(CANONICAL_ORIGIN + url.pathname + url.search, 301);
}

// Página 404 em PT, EN e FR (B7 da auditoria de 08/12/2026). Língua: ?lang=pt|en|fr; senão, Accept-Language
// (pt-* → PT, fr-* → FR, outra língua → EN, como detectLang em public/i18n.js); sem nenhum dos dois → PT, como antes.
export const NOT_FOUND_I18N = {
  pt: { html: 'pt-PT', title: 'Página não encontrada — Zib', banner: 'Cofre gratuito, sem conta.',
    home: 'Zib — início', logoAlt: 'Logótipo Zib', langs: 'Língua', h1: 'Esta página não existe.',
    text: 'O endereço pode estar errado ou a página pode ter mudado de sítio.', back: 'Voltar ao início' },
  en: { html: 'en-GB', title: 'Page not found — Zib', banner: 'Free vault, no account.',
    home: 'Zib — home', logoAlt: 'Zib logo', langs: 'Language', h1: 'This page does not exist.',
    text: 'The address may be wrong, or the page may have moved.', back: 'Back to the home page' },
  fr: { html: 'fr-FR', title: 'Page introuvable — Zib', banner: 'Coffre gratuit, sans compte.',
    home: 'Zib — accueil', logoAlt: 'Logo Zib', langs: 'Langue', h1: 'Cette page n’existe pas.',
    text: 'L’adresse est peut-être incorrecte ou la page a peut-être changé d’emplacement.', back: 'Retour à l’accueil' },
};
const LANG_NAMES = { pt: 'PT — Português', en: 'EN — English', fr: 'FR — Français' };
export function notFoundLang(url, acceptLanguage) {
  const q = url.searchParams.get('lang');
  if (q && Object.hasOwn(NOT_FOUND_I18N, q.toLowerCase())) return q.toLowerCase();
  if (!acceptLanguage || !acceptLanguage.trim()) return 'pt';
  const prefs = acceptLanguage.split(',').map((part, i) => {
    const [tag, ...ps] = part.trim().split(';');
    const qm = ps.map(x => x.trim()).find(x => x.startsWith('q='));
    const w = qm ? parseFloat(qm.slice(2)) : 1;
    return { tag: tag.trim().toLowerCase(), w: Number.isFinite(w) ? w : 0, i };
  }).filter(p => p.tag && p.w > 0).sort((a, b) => b.w - a.w || a.i - b.i);
  for (const p of prefs) { const b = p.tag.split('-')[0]; if (Object.hasOwn(NOT_FOUND_I18N, b)) return b; }
  return 'en';
}
function notFoundPage(req, url) {
  const lang = notFoundLang(url, req.headers.get('accept-language'));
  const t = NOT_FOUND_I18N[lang];
  // Seletor de língua relativo («?lang=xx»): fica no mesmo endereço sem repetir o caminho pedido no HTML.
  const sw = ['pt', 'en', 'fr'].map(l => `<a href="?lang=${l}" hreflang="${l === 'en' ? 'en' : NOT_FOUND_I18N[l].html}" lang="${NOT_FOUND_I18N[l].html}" aria-label="${LANG_NAMES[l]}"${l === lang ? ' aria-current="true"' : ''}>${l.toUpperCase()}</a>`).join('\n      <span aria-hidden="true">|</span>\n      ');
  const html = `<!DOCTYPE html>
<html lang="${t.html}">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escAttr(t.title)}</title>
<meta name="robots" content="noindex">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<meta name="theme-color" content="#0F2A44">
<link rel="stylesheet" href="/css/base.css">
<link rel="stylesheet" href="/css/tema-zib.css">
</head>
<body>
<header class="bar">${escAttr(t.banner)}</header>
<div class="wrap">
<nav class="site">
  <a class="brand" href="/?lang=${lang}" aria-label="${escAttr(t.home)}">
    <img src="/logo-128.png" alt="${escAttr(t.logoAlt)}" width="44" height="44">
    Zib
  </a>
  <div class="navr">
    <div class="langs" role="group" aria-label="${escAttr(t.langs)}">
      ${sw}
    </div>
  </div>
</nav>
<main id="conteudo">
<section>
  <p class="eyebrow">404</p>
  <h1>${escAttr(t.h1)}</h1>
  <p class="lead">${escAttr(t.text)}</p>
  <p class="actions"><a class="btn" href="/?lang=${lang}">${escAttr(t.back)}</a></p>
</section>
</main>
</div>
</body>
</html>
`;
  return new Response(req.method === 'HEAD' ? null : html, { status: 404, headers: {
    'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'vary': 'Accept-Language', 'content-language': t.html } });
}

const ASSETS_MAP = null; // substituído pelo scripts/build.mjs no pacote de deploy

async function serveAsset(req, env, url) {
  let res;
  const mapped = assetPath(url.pathname);
  if (ASSETS_MAP) {
    const a = ASSETS_MAP[mapped];
    if (!a) return notFoundPage(req, url);
    const body = a.b64 ? Uint8Array.from(atob(a.b64), c => c.charCodeAt(0)) : a.b;
    res = new Response(body, { headers: { 'content-type': a.t, 'cache-control': a.b64 ? 'public, max-age=86400' : 'no-cache' } });
  } else {
    const assetReq = mapped === url.pathname ? req : new Request(new URL(mapped + url.search, url.origin), req);
    res = env.ASSETS ? await env.ASSETS.fetch(assetReq) : new Response('Not found', { status: 404 });
    if (res.status === 404) return notFoundPage(req, url);
  }
  if (res.ok && url.pathname === '/zib-abrir-offline.html') {
    const headers = new Headers(res.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    headers.set('content-disposition', 'attachment; filename="zib-abrir-offline.html"');
    res = new Response(req.method === 'HEAD' ? null : res.body, { status: res.status, headers });
  }
  const lang = url.searchParams.get('lang');
  const home = url.pathname === '/' || url.pathname === '/index.html';
  const guide = url.pathname === '/guia' || url.pathname === '/guia.html';
  const how = url.pathname === '/como-funciona' || url.pathname === '/como-funciona.html';
  const checklist = url.pathname === '/checklist' || url.pathname === '/checklist.html';
  const envelopes = url.pathname === '/envelopes' || url.pathname === '/envelopes.html';
  const emergencia = url.pathname === '/emergencia' || url.pathname === '/emergencia.html';
  const kit = url.pathname === '/kit' || url.pathname === '/kit.html';
  const abrir = url.pathname === '/abrir' || url.pathname === '/abrir.html';
  const privacidade = url.pathname === '/privacidade' || url.pathname === '/privacidade.html';
  if (res.ok && home && HEAD_I18N[lang]) {
    const html = localizeHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && guide && GUIDE_I18N[lang]) {
    const html = localizeGuideHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && how && HOW_I18N[lang]) {
    const html = localizeHowHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && checklist && CHECKLIST_I18N[lang]) {
    const html = localizeChecklistHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && envelopes && ENVELOPES_I18N[lang]) {
    const html = localizeEnvelopesHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && emergencia && EMERGENCIA_I18N[lang]) {
    const html = localizeEmergenciaHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && kit && KIT_I18N[lang]) {
    const html = localizeKitHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && abrir && ABRIR_I18N[lang]) {
    const html = localizeAbrirHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && privacidade && PRIVACY_I18N[lang]) {
    const html = localizePrivacyHead(await res.text(), lang, CANONICAL_ORIGIN);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  if (res.ok && (guide || how || checklist || envelopes || emergencia || kit || abrir || privacidade)) {
    const headers = new Headers(res.headers);
    headers.set('content-type', 'text/html; charset=utf-8');
    res = new Response(req.method === 'HEAD' ? null : res.body, { status: res.status, headers });
  }
  // Parâmetro de versão dos posts (?v=2): a og:url segue o URL pedido (só o v), para as redes sociais não
  // reaproveitarem a cópia em cache da pré-visualização de / (08/12/2026). O canonical não muda.
  const v = url.searchParams.get('v');
  if (res.ok && home && v !== null && V_RE.test(v)) {
    const html = (await res.text()).replace(/(<meta property="og:url" content=")([^"]*)(")/,
      (_, a, u, b) => a + u + (u.includes('?') ? '&' : '?') + 'v=' + v + b);
    res = new Response(html, { status: res.status, headers: res.headers });
  }
  return res;
}

// Só [A-Za-z0-9._-], de 1 a 16 caracteres; se for inválido, a og:url fica como estava.
const V_RE = /^[A-Za-z0-9._-]{1,16}$/;

// ---------- contadores agregados e anónimos ----------
// Só totais por dia (UTC), numa chave do KV já existente: stats:AAAA-MM-DD = { "<evento>": n, ..., "_w": escritas }.
// Lista fechada: vault_saved, card_shown, card_printed, card_downloaded, opened.
// Nunca se guarda id de cofre, IP, user-agent, cookie, referrer, fragmento, hora exata nem hash de dados da pessoa.
// O IP só serve, como já servia, de chave efémera do Rate Limiting (não fica gravado). O user-agent só se lê para ignorar bots.
// Aproximados: leitura-e-escrita sem atomicidade no KV (pedidos simultâneos podem perder uma contagem).
// Teto diário de escritas de contadores, para nunca gastarem as 1 000 escritas/dia do KV grátis de que os cofres precisam.
export const STATS_EVENTS = ['vault_saved', 'card_shown', 'card_printed', 'card_downloaded', 'opened'];
export const STATS_CLIENT_EVENTS = STATS_EVENTS;   // a página só pode pedir estes nomes em POST /api/count
export const STATS_DAILY_CAP = 300;
export const STATS_TZ = 'UTC';
export const statsKey = (now) => 'stats:' + new Date(now).toISOString().slice(0, 10);
export async function countEvents(env, events, now = Date.now()) {
  const ev = events.filter(e => STATS_EVENTS.includes(e));
  if (!env.ZIB_KV || !ev.length) return;
  try {
    const key = statsKey(now);
    let cur; try { cur = JSON.parse((await env.ZIB_KV.get(key)) || '{}'); } catch { cur = {}; }
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) cur = {};
    if ((cur._w || 0) >= STATS_DAILY_CAP) return;
    for (const e of ev) cur[e] = (cur[e] || 0) + 1;
    cur._w = (cur._w || 0) + 1;
    await env.ZIB_KV.put(key, JSON.stringify(cur));
  } catch { /* os contadores nunca afetam o pedido */ }
}
// Em produção corre depois da resposta (ctx.waitUntil); nos testes e no servidor local, sem ctx, corre já.
async function later(ctx, p) { if (ctx?.waitUntil) ctx.waitUntil(p); else await p; }
const BOT_UA_RE = /bot|crawler|spider|slurp|curl|wget|python|httpx|aiohttp|requests|urllib|go-http-client|node|undici|fetch|axios|java\/|ruby|php|perl|libwww|postman|insomnia|headless|playwright|puppeteer|selenium|phantomjs|lighthouse|pagespeed|gtmetrix|pingdom|monitor|uptime|statuscake|checkly|datadog|newrelic|preview|facebookexternalhit|facebot|twitterbot|slack|discord|telegram|whatsapp|linkedin|yandex|baidu|semrush|ahrefs|mj12|petal|bytespider|anthropic|perplexity|ia_archiver|archive\.org|embedly|quora|outbrain|pinterest|vkshare|w3c_validator|feedfetcher|scrapy|httpclient|okhttp|cfnetwork/i;
const PREFETCH_RE = /prefetch|prerender|preview/i;
// Pedido típico de browser: Accept e User-Agent de browser. Sem isto, ou com UA de bot, o incremento é ignorado.
export function isBrowserCountRequest(req) {
  const accept = (req.headers.get('accept') || '').trim();
  if (!accept) return false;
  const ua = (req.headers.get('user-agent') || '').trim();
  if (!ua || BOT_UA_RE.test(ua) || !/Mozilla\//i.test(ua)) return false;
  for (const h of ['purpose', 'sec-purpose', 'x-purpose', 'x-moz']) {
    if (PREFETCH_RE.test(req.headers.get(h) || '')) return false;
  }
  return true;
}
const emptyDay = (date) => ({ date, vault_saved: 0, card_shown: 0, card_printed: 0, card_downloaded: 0, opened: 0 });
function dayFromRecord(date, raw) {
  const row = emptyDay(date);
  let cur; try { cur = JSON.parse(raw || '{}'); } catch { cur = {}; }
  if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return row;
  for (const e of STATS_EVENTS) {
    const n = cur[e];
    row[e] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }
  return row;
}
export async function readStats(env) {
  const days = [];
  if (!env.ZIB_KV) return { timezone: STATS_TZ, events: [...STATS_EVENTS], days };
  try {
    if (typeof env.ZIB_KV.list === 'function') {
      let cursor;
      do {
        const page = await env.ZIB_KV.list({ prefix: 'stats:', cursor });
        for (const k of page?.keys || []) {
          const name = typeof k === 'string' ? k : k?.name;
          if (typeof name !== 'string' || !name.startsWith('stats:')) continue;
          const date = name.slice(6);
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
          days.push(dayFromRecord(date, await env.ZIB_KV.get(name)));
        }
        cursor = page && page.list_complete === false ? page.cursor : undefined;
      } while (cursor);
    } else {
      const date = statsKey(Date.now()).slice(6);
      days.push(dayFromRecord(date, await env.ZIB_KV.get('stats:' + date)));
    }
  } catch { /* sem KV ou falha: devolve o que houver, nunca erro ao leitor */ }
  days.sort((a, b) => a.date.localeCompare(b.date));
  return { timezone: STATS_TZ, events: [...STATS_EVENTS], days };
}

// Grava um cofre de formato 2 já autorizado (Turnstile no sítio, prova de trabalho na API v1). Mesmas validações nos dois.
async function storeVault(env, ids, record, maxBytes) {
  const now = Date.now();
  const minIter = isDev(env) && env.ZIB_KDF_MIN_ITER ? +env.ZIB_KDF_MIN_ITER : KDF_ITER_MIN;
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2 || !ids.every(i => ID_RE.test(i)) || new Set(ids).size !== ids.length
    || ids.length !== Object.keys(record?.wraps || {}).length || !validRecord(record, { now, minIter }))
    return err(400, 'invalid', 'Pedido inválido.');
  for (const id of ids) if (await env.ZIB_KV.get('v:' + id)) return err(409, 'exists', 'Já existe.');
  const data = JSON.stringify(record);
  if (data.length > maxBytes) return err(413, 'too_large', 'O cofre é demasiado grande.');
  const ttl = Math.ceil((Date.parse(record.expiresAt) - now) / 1000) + TTL_MARGIN_S;
  for (const id of ids) await env.ZIB_KV.put('v:' + id, data, { expirationTtl: ttl });
  return json({ ok: true, expiresAt: record.expiresAt });
}

async function handle(req, env, ctx) {
  const url = new URL(req.url);
  const redirected = canonicalRedirect(url);
  if (redirected) return redirected;
  const ip = req.headers.get('cf-connecting-ip') || '0.0.0.0';
  if (url.pathname === '/api/vault' && req.method === 'POST') {
    if (writeDefencesMissing(env)) return err(503, 'unavailable', 'Serviço temporariamente indisponível para guardar.');
    if (await rateLimited(env, ip, 'w')) return err(429, 'rate_limited', 'Demasiados pedidos. Tenta mais tarde.');
    const len = +req.headers.get('content-length') || 0;
    if (len > MAX_RECORD) return err(413, 'too_large', 'O cofre é demasiado grande.');
    let payload; try { payload = await req.json(); } catch { return err(400, 'invalid', 'Pedido inválido.'); }
    const { ids, record: raw, turnstile } = payload || {};
    const record = withoutContact(raw);
    if (!(await turnstileOk(env, turnstile, ip))) return err(403, 'turnstile_failed', 'Verificação falhou.');
    return storeVault(env, ids, record, MAX_RECORD);
  }
  // ---------- API v1 (clientes como o pacote zib-vault): sem Turnstile, com prova de trabalho ----------
  if (url.pathname === '/api/v1/challenge' && req.method === 'GET') {
    if (!env.ZIB_POW_SECRET || (!isDev(env) && !env.ZIB_RL_READ?.limit)) return err(503, 'unavailable', 'Serviço temporariamente indisponível.');
    if (await rateLimited(env, ip, 'r')) return err(429, 'rate_limited', 'Demasiados pedidos. Tenta mais tarde.');
    const c = await issueChallenge(env.ZIB_POW_SECRET, Date.now(), powBits(env));
    return json({ ok: true, ...c, maxBytes: API_MAX_RECORD,
      algorithm: 'sha256-leading-zero-bits', input: 'challenge + "." + hex(sha256(body)) + "." + nonce (decimal)',
      headers: { challenge: 'x-zib-pow-challenge', nonce: 'x-zib-pow-nonce' } });
  }
  if (url.pathname === '/api/v1/vault' && req.method === 'POST') {
    if (apiDefencesMissing(env)) return err(503, 'unavailable', 'Serviço temporariamente indisponível para guardar.');
    const len = +req.headers.get('content-length') || 0;
    if (len > API_MAX_RECORD) return err(413, 'too_large', 'O cofre é demasiado grande para a API.');
    const body = new Uint8Array(await req.arrayBuffer());
    if (body.length > API_MAX_RECORD) return err(413, 'too_large', 'O cofre é demasiado grande para a API.');
    const pow = await verifyPow(env.ZIB_POW_SECRET, req.headers.get('x-zib-pow-challenge'), req.headers.get('x-zib-pow-nonce'), body, Date.now(), powBits(env));
    if (pow) return err(403, pow, 'Prova de trabalho em falta ou inválida.');
    if (await rateLimited(env, ip, 'api')) return err(429, 'rate_limited', 'Demasiados pedidos. Tenta mais tarde.');
    let payload; try { payload = JSON.parse(new TextDecoder().decode(body)); } catch { return err(400, 'invalid', 'Pedido inválido.'); }
    if (!payload || typeof payload !== 'object' || Object.keys(payload).some(k => k !== 'ids' && k !== 'record')) return err(400, 'invalid', 'Pedido inválido.');
    return storeVault(env, payload.ids, payload.record, API_MAX_RECORD);
  }
  const m = url.pathname.match(/^\/api\/(?:v1\/)?vault\/([0-9a-f]{40})$/);
  if (m && req.method === 'GET') {
    if (await rateLimited(env, ip, 'r')) return err(429, 'rate_limited', 'Demasiados pedidos. Tenta mais tarde.');
    const data = await env.ZIB_KV.get('v:' + m[1]);
    if (!data) return err(404, 'not_found', 'Não encontrado.');
    let rec; try { rec = withoutContact(JSON.parse(data)); } catch { return err(500, 'unreadable', 'Registo ilegível.'); }
    return json({ ok: true, record: rec });     // formato 1 ou 2; quem decide e valida é o cliente
  }
  // Contadores da página: lista fechada. Só o nome do evento. Resposta sempre 204. Sem cookies.
  if (url.pathname === '/api/count' && req.method === 'POST') {
    const done = () => new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } });
    if (!isDev(env) && !env.ZIB_RL_READ?.limit) return done();
    if ((+req.headers.get('content-length') || 0) > 256) return done();
    if (!isBrowserCountRequest(req)) return done();
    if (await rateLimited(env, ip, 'r')) return done();
    let e = null;
    try {
      const t = await req.text();
      const payload = t.length <= 256 ? JSON.parse(t) : null;
      if (payload && typeof payload === 'object' && !Array.isArray(payload) && Object.keys(payload).every(k => k === 'e')) e = payload.e;
    } catch { e = null; }
    if (STATS_CLIENT_EVENTS.includes(e)) await later(ctx, countEvents(env, [e]));
    return done();
  }
  // Totais agregados por dia. Só leitura. Sem dados pessoais. Cache curta.
  if (url.pathname === '/stats.json') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return json({ ok: false, code: 'read_only', error: 'Só leitura.' }, 405);
    }
    const body = await readStats(env);
    const headers = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=60' };
    if (req.method === 'HEAD') return new Response(null, { status: 200, headers });
    return new Response(JSON.stringify(body), { status: 200, headers });
  }
  if (url.pathname.startsWith('/api/')) return err(404, 'no_route', 'Não existe.');
  return serveAsset(req, env, url);
}

export default {
  async fetch(req, env, ctx) { return secure(await handle(req, env, ctx)); },
};
