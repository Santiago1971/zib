const $ = (id) => document.getElementById(id);
const IMPORT_WORDS = "import { WORDS } from './wordlist.js';";
const IMPORT_CRYPTO = "import * as Z from './zib-crypto.js';";
const sha256hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const toUrl = (src) => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));

// O código de cifra e o verificador vêm incorporados, tal e qual (public/zib-crypto.js, wordlist.js, zib-verify.js).
const srcWords = $('src-wordlist').textContent, srcCrypto = $('src-crypto').textContent;
const srcVerify = $('src-verify').textContent, srcI18n = $('src-i18n').textContent;
if (!srcCrypto.includes(IMPORT_WORDS)) throw new Error('zib-crypto.js inesperado');
if (!srcVerify.includes(IMPORT_CRYPTO)) throw new Error('zib-verify.js inesperado');
const wordsUrl = toUrl(srcWords);
const cryptoUrl = toUrl(srcCrypto.replace(IMPORT_WORDS, `import { WORDS } from '${wordsUrl}';`));
const Z = await import(cryptoUrl);
const V = await import(toUrl(srcVerify.replace(IMPORT_CRYPTO, `import * as Z from '${cryptoUrl}';`)));
const I18N = await import(toUrl(srcI18n));
$('hCrypto').textContent = await sha256hex(srcCrypto);
$('hWords').textContent = await sha256hex(srcWords);
$('hVerify').textContent = await sha256hex(srcVerify);

let lang = 'pt';
const t = (key, params) => I18N.t(lang, key, params);
let lastEstado = { key: '', cls: '', params: {} };
let lastOpenError = null;
let lastShareCheck = null;
let lastOpen = null;

const estado = (key, cls = '', params = {}) => {
  lastEstado = { key, cls, params };
  lastOpenError = null;
  const e = $('estado'); e.textContent = key ? t(key, params) : ''; e.className = cls;
};
const modo = () => document.querySelector('input[name="modo"]:checked').value;
document.querySelectorAll('input[name="modo"]').forEach(r => r.onchange = () => {
  $('boxFrase').hidden = modo() !== 'frase'; $('boxPartes').hidden = modo() !== 'partes';
});

function applyLang() {
  document.documentElement.lang = I18N.HTML_LANG[lang];
  document.title = t('title');
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.getAttribute('data-i18n')); });
  document.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    for (const part of el.getAttribute('data-i18n-attr').split(';')) {
      const [attr, key] = part.split(':');
      if (attr && key) el.setAttribute(attr, t(key));
    }
  });
  document.querySelectorAll('.langs button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.lang === lang ? 'true' : 'false'));
  if (lastOpenError) {
    $('estado').textContent = inputMessage(lastOpenError.e, lastOpenError.part);
    $('estado').className = 'erro';
  } else if (lastEstado.key) estado(lastEstado.key, lastEstado.cls, lastEstado.params);
  else { $('estado').textContent = ''; $('estado').className = lastEstado.cls || ''; }
  if (lastShareCheck) renderShareCheck(false);
  if (lastOpen) mostrar(lastOpen.content, lastOpen.expiresAt);
}
document.querySelectorAll('.langs button').forEach((b) => {
  b.onclick = () => { if (I18N.LANGS.includes(b.dataset.lang)) { lang = b.dataset.lang; applyLang(); } };
});

function codedError(key, params) { const e = new Error(key); e.zibKey = key; e.zibParams = params || {}; return e; }
function inputMessage(e, part) {
  if (e?.name === 'ZibInputError') {
    if (e.code === 'palavra') return t(part ? 'err.partBadWord' : 'err.badWord', { word: e.bad?.[0] ?? '' });
    if (e.code === 'verificacao') return t(part ? 'err.partCheck' : 'err.check');
    if (e.code === 'contagem') return t(part ? 'err.partCount' : 'err.count', { n: e.n ?? '?' });
    if (e.code === 'parte') return t('err.partInvalid');
    if (e.code === 'mistura') return t('err.mixed');
  }
  if (/pessoas diferentes/.test(e?.message || '')) return t('err.samepart');
  if (e?.zibKey) return t(e.zibKey, e.zibParams);
  if (e?.name === 'OperationError') return t('err.wrong');
  return t('err.failed');
}

async function lerRegisto() {
  const f = $('ficheiro').files[0];
  if (!f) throw codedError('err.nofile');
  if (f.size > 40 * 1024 * 1024) throw codedError('err.toobig');
  let j; try { j = JSON.parse(await f.text()); } catch { throw codedError('err.notjson'); }
  const rec = j && j.record ? j.record : j;   // aceita o registo em si ou a resposta {ok, record} da API
  if (!rec || typeof rec !== 'object' || !rec.body || !rec.wraps) throw codedError('err.notrecord');
  return rec;
}
const baixar = (blob, nome) => { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); };
const el = (tag, txt, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };

function mostrar(c, expiresAt) {
  lastOpen = { content: c, expiresAt };
  const out = $('resultado'); out.replaceChildren(); out.hidden = false;
  const d = new Date(expiresAt);
  const date = isNaN(d) ? expiresAt : d.toLocaleDateString(I18N.DATE_LOCALE[lang]);
  out.append(el('p', t('opened', { date }), 'ok'));
  out.append(el('pre', c.carta || '', 'carta'));
  const lista = el('ul'); const fs = Array.isArray(c.ficheiros) ? c.ficheiros : [];
  fs.forEach((f) => {
    const li = el('li'), b = el('button', f.nome, 'link'); b.type = 'button';
    b.onclick = () => baixar(new Blob([Z.b64.dec(f.dados)], { type: f.tipo || 'application/octet-stream' }), f.nome);
    li.append(b); lista.append(li);
  });
  if (fs.length) out.append(el('p', t('files')), lista);
  const bt = el('button', t('saveLetter'), 'sec'); bt.type = 'button';
  bt.onclick = () => baixar(new Blob([c.carta || ''], { type: 'text/plain;charset=utf-8' }), 'zib-carta.txt');
  out.append(bt);
}

$('f').onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = $('abrir'); $('resultado').hidden = true; $('resultado').replaceChildren(); lastOpen = null;
  btn.disabled = true; estado('checking');
  try {
    const rec = await lerRegisto();
    const which = modo() === 'frase' ? 'frase' : 'partes';
    if (!rec.wraps[which]) throw codedError(which === 'frase' ? 'err.nowraphrase' : 'err.nowraparts');
    const key = which === 'frase' ? await Z.lookupFromPhrase($('frase').value)
      : await Z.lookupFromShares([$('parte1').value, $('parte2').value]);
    const fmtReg = rec.fmt === 2 ? 2 : 1;
    if (key.format !== fmtReg) throw codedError('err.format', { reg: fmtReg, typed: key.format });
    estado('opening');
    const c = await Z.openRecord(rec, key, which);
    estado(''); mostrar(c, rec.expiresAt);
  } catch (e) {
    lastOpenError = { e, part: modo() === 'partes' };
    lastEstado = { key: '', cls: 'erro', params: {} };
    $('estado').textContent = inputMessage(e, lastOpenError.part);
    $('estado').className = 'erro';
  } finally { btn.disabled = false; }
};

function shareCheckMessage(result) {
  if (result?.ok) return t('share.ok', { n: result.index, total: result.total, k: result.threshold, fmt: result.format });
  if (result?.code === 'checking') return t('share.checking');
  if (result?.code === 'empty') return t('share.empty');
  if (result?.code === 'phrase') return t('share.phrase');
  if (result?.code === 'palavra') return t('share.badWord', { word: result.word || '' });
  return t('share.incomplete');
}
function renderShareCheck(focus = true) {
  const out = $('parteSozinhaResultado');
  if (!out || !lastShareCheck) return;
  out.hidden = false;
  out.replaceChildren(el('p', shareCheckMessage(lastShareCheck), lastShareCheck.ok ? 'share-check-ok' : 'erro'));
  if (focus) { out.focus({ preventScroll: true }); out.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}
async function runShareCheck() {
  const details = $('verificarParte');
  if (details) details.open = true;
  lastShareCheck = { ok: false, code: 'checking' };
  renderShareCheck(false);
  const result = await V.verifyOneShare($('parteSozinha')?.value || '');
  lastShareCheck = result;
  if (result.ok && $('limparAposOk')?.checked && $('parteSozinha')) $('parteSozinha').value = '';
  renderShareCheck(true);
}
function clearShareCheck() {
  lastShareCheck = null;
  if ($('parteSozinha')) $('parteSozinha').value = '';
  const out = $('parteSozinhaResultado');
  if (out) { out.hidden = true; out.replaceChildren(); }
  $('parteSozinha')?.focus({ preventScroll: true });
}
$('btnVerificarParte').onclick = () => runShareCheck();
$('btnLimparParte').onclick = () => clearShareCheck();
$('parteSozinha').addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter' && !ev.shiftKey) { ev.preventDefault(); runShareCheck(); }
});

applyLang();
