// Página /abrir: abertura rápida, letra grande, 3 ações. Sem marketing.
import * as Z from './zib-crypto.js';
import { parseCardHash } from './zib-card.js';
import { verifyOneShare, shareTextFromInput } from './zib-verify.js';
import { LANGS, HTML_LANG, OG_LOCALE, DATE_LOCALE, STORAGE_KEY, detectLang, normLang, t as tr } from './abrir-i18n.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const ORIGIN = 'https://zibvault.org';
// Contadores agregados e anónimos: só o nome do evento, sem id do cofre, sem cookies. Nunca bloqueia nem mostra erros.
const conta = (e) => { try { fetch('/api/count', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ e }), keepalive: true, credentials: 'omit' }).catch(() => {}); } catch { /* sem contagem */ } };
const store = {
  get: () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(STORAGE_KEY, v); } catch { /* modo privado */ } },
};
const fromUrl = normLang(new URLSearchParams(location.search).get('lang'));
let lang = fromUrl || normLang(store.get()) || detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]);
if (fromUrl) store.set(fromUrl);
const t = (k, p) => tr(lang, k, p);
const fmt = (iso) => new Date(iso).toLocaleDateString(DATE_LOCALE[lang], { day: '2-digit', month: '2-digit', year: 'numeric' });

let lastOpened = null, lastOpenError = null, qrHint = null;

function applyLang() {
  document.documentElement.lang = HTML_LANG[lang];
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    for (const pair of el.dataset.i18nAttr.split(';')) {
      const [attr, key] = pair.split(':');
      el.setAttribute(attr, t(key));
    }
  });
  document.title = t('meta.title');
  const setMeta = (sel, v) => { const m = document.querySelector(sel); if (m) m.setAttribute('content', v); };
  setMeta('meta[name="description"]', t('meta.desc'));
  setMeta('meta[property="og:title"]', t('meta.title'));
  setMeta('meta[property="og:description"]', t('meta.desc'));
  setMeta('meta[property="og:locale"]', OG_LOCALE[lang]);
  setMeta('meta[property="og:url"]', `${ORIGIN}/abrir?lang=${lang}`);
  setMeta('meta[name="twitter:title"]', t('meta.title'));
  setMeta('meta[name="twitter:description"]', t('meta.desc'));
  document.querySelectorAll('meta[property="og:locale:alternate"]').forEach((m, i) => {
    m.setAttribute('content', LANGS.filter((l) => l !== lang).map((l) => OG_LOCALE[l])[i]);
  });
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', `${ORIGIN}/abrir?lang=${lang}`);
  document.querySelectorAll('.langs a[data-lang]').forEach((a) => {
    if (a.dataset.lang === lang) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
  document.querySelectorAll('a[data-keep-lang]').forEach((a) => {
    const href = a.getAttribute('href') || '/';
    const hash = href.includes('#') ? href.slice(href.indexOf('#')) : '';
    const path = href.split('#')[0].split('?')[0] || '/';
    a.setAttribute('href', path + '?lang=' + lang + hash);
  });
  if (lastOpened) renderOpened(false);
  else if (qrHint) renderQrHint();
  else if (lastOpenError) showOpenError(lastOpenError, false);
}

function setLang(l) {
  if (!normLang(l) || l === lang) return;
  lang = l; store.set(l);
  const u = new URL(location.href); u.searchParams.set('lang', l); history.replaceState(null, '', u);
  applyLang();
}
document.querySelectorAll('.langs a[data-lang]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); setLang(a.dataset.lang); }));

function showPanel(which) {
  $('painelPalavras').hidden = which !== 'words';
  $('painelQr').hidden = which !== 'qr';
  $('painelFolha').hidden = which !== 'sheet';
  const focusId = which === 'words' ? 'frase' : which === 'qr' ? 'qrTexto' : 'parte1';
  $(focusId)?.focus({ preventScroll: true });
  $(which === 'words' ? 'painelPalavras' : which === 'qr' ? 'painelQr' : 'painelFolha')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
$('btnAcaoPalavras').onclick = () => showPanel('words');
$('btnAcaoQr').onclick = () => showPanel('qr');
$('btnAcaoFolha').onclick = () => showPanel('sheet');

const apiError = (r) => { const k = 'api.' + (r?.code || 'generic'), s = t(k); return s === k ? t('api.generic') : s; };
function inputMessage(e, context) {
  if (e?.name === 'ZibInputError') {
    const part = context === 'partes';
    if (e.code === 'palavra') return t(part ? 'in.partBadWord' : 'in.badWord', { word: e.bad?.[0] ?? '' });
    if (e.code === 'verificacao') return t(part ? 'in.partCheck' : 'in.check');
    if (e.code === 'contagem') return t(part ? 'in.partCount' : 'in.count', { n: e.n ?? '?' });
    if (e.code === 'parte') return t('in.partInvalid');
    if (e.code === 'mistura') return t('in.partsMixed');
  }
  if (/pessoas diferentes/.test(e?.message || '')) return t('in.samePart');
  return t('failed');
}
function focusResult(el) { if (!el) return; el.hidden = false; el.focus({ preventScroll: true }); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
const msg = (out, text, cls = '') => { out.innerHTML = `<p class="${cls}">${esc(text)}</p>`; };
function showOpenError(makeText, focus = true) {
  lastOpenError = makeText;
  const out = $('aberto');
  out.hidden = false;
  msg(out, makeText(), 'aviso-erro');
  if (focus) focusResult(out);
}

function baixar(blob, nome) { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); }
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

function renderOpened(focus = true) {
  const { c, expiresAt, record } = lastOpened, out = $('aberto');
  out.innerHTML = `<p class="caps brass">${esc(t('opened', { date: fmt(expiresAt) }))}</p>
    <pre class="carta-aberta">${esc(c.carta || '')}</pre>
    <ul>${c.ficheiros.map((f, i) => `<li><a href="#" data-i="${i}">${esc(f.nome)}</a></li>`).join('')}</ul>
    <button class="btn" id="copia">${esc(t('copy'))}</button>`;
  out.hidden = false;
  out.querySelectorAll('a[data-i]').forEach((a) => a.onclick = (e) => { e.preventDefault(); const f = c.ficheiros[+a.dataset.i]; baixar(new Blob([Z.b64.dec(f.dados)], { type: f.tipo }), f.nome); });
  $('copia').onclick = () => {
    const enc = new TextEncoder();
    baixar(new Blob([zipStore([
      { nome: 'zib-carta.txt', dados: enc.encode(c.carta || '') },
      { nome: 'zib-registo.json', dados: enc.encode(JSON.stringify(record)) },
    ])], { type: 'application/zip' }), 'zib-copia.zip');
  };
  if (focus) focusResult(out);
}

async function abrir(getKey, which) {
  const out = $('aberto'); out.hidden = false; lastOpened = null; qrHint = null; lastOpenError = null; msg(out, t('checking'), 'mute');
  let key;
  try { key = await getKey(); }
  catch (e) { showOpenError(() => inputMessage(e, which)); return; }
  msg(out, t('opening'), 'mute');
  try {
    let r; try { r = await (await fetch('/api/vault/' + key.id + '?via=' + (which === 'partes' ? 'p' : 'f'))).json(); } catch { r = { ok: false, code: 'generic' }; }
    if (!r.ok) { showOpenError(() => r.code === 'not_found' ? t('notFound') : apiError(r)); return; }
    const c = await Z.openRecord(r.record, key, which);
    lastOpened = { c, expiresAt: r.record.expiresAt, record: r.record }; lastOpenError = null; conta('opened'); renderOpened();
  } catch (e) { showOpenError(() => e.name === 'OperationError' ? t('wrongKey') : t('failed')); }
}

$('btnFrase').onclick = () => abrir(() => Z.lookupFromPhrase($('frase').value), 'frase');
$('btnPartes').onclick = () => abrir(() => {
  const a = Z.normalize($('parte1').value).join(' '), b = Z.normalize($('parte2').value).join(' ');
  if (a && a === b) { const e = new Error('As duas partes têm de ser de pessoas diferentes.'); return Promise.reject(e); }
  return Z.lookupFromShares([$('parte1').value, $('parte2').value]);
}, 'partes');

function applyParsed(parsed) {
  if (!parsed) return false;
  lastOpened = null; lastOpenError = null;
  if (parsed.kind === 'phrase') {
    showPanel('words');
    $('frase').value = parsed.words;
    qrHint = 'phrase';
    renderQrHint();
    $('btnFrase')?.focus({ preventScroll: true });
    return true;
  }
  showPanel('sheet');
  const p1 = $('parte1').value.trim(), p2 = $('parte2').value.trim();
  if (!p1) {
    $('parte1').value = parsed.words;
    qrHint = 'part1';
    renderQrHint();
    $('parte2')?.focus({ preventScroll: true });
  } else if (!p2) {
    const same = Z.normalize(p1).join(' ') === Z.normalize(parsed.words).join(' ');
    if (same) {
      qrHint = 'same';
      renderQrHint();
      $('parte2')?.focus({ preventScroll: true });
    } else {
      $('parte2').value = parsed.words;
      qrHint = 'part2';
      renderQrHint();
      $('btnPartes')?.focus({ preventScroll: true });
    }
  } else {
    $('parte1').value = parsed.words;
    $('parte2').value = '';
    qrHint = 'part1';
    renderQrHint();
    $('parte2')?.focus({ preventScroll: true });
  }
  return true;
}

function parseQrInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return null;
  try {
    const u = new URL(s, location.origin);
    const fromHash = parseCardHash(u.hash);
    if (fromHash) return fromHash;
  } catch { /* não é URL */ }
  const fromHash = parseCardHash(s.startsWith('#') ? s : '#' + s);
  if (fromHash) return fromHash;
  const share = shareTextFromInput(s);
  if (share.kind === 'phrase' || share.kind === 'part') return { kind: share.kind, words: share.words };
  const words = Z.normalize(s);
  if (words.length === 9 || words.length === 8) return { kind: 'phrase', words: words.join(' ') };
  if (words.length === 13) return { kind: 'part', words: words.join(' ') };
  return null;
}

$('btnQr').onclick = () => {
  const raw = $('qrTexto').value;
  if (!String(raw || '').trim()) { showOpenError(() => t('qr.empty')); return; }
  const parsed = parseQrInput(raw);
  if (!parsed) { showOpenError(() => t('qr.bad')); return; }
  applyParsed(parsed);
};

function renderQrHint() {
  if (!qrHint) return;
  const out = $('aberto');
  out.hidden = false;
  if (qrHint === 'phrase') msg(out, t('fromQrPhrase'), 'mute');
  else if (qrHint === 'part1') msg(out, t('fromQrPart1'), 'mute');
  else if (qrHint === 'part2') msg(out, t('fromQrPart2'), 'mute');
  else if (qrHint === 'same') msg(out, t('in.samePart'), 'aviso-erro');
}

function handleCardHash() {
  const parsed = parseCardHash(location.hash);
  if (!parsed) return;
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sem histórico */ }
  applyParsed(parsed);
}
window.addEventListener('hashchange', handleCardHash);

$('btnVerificarParte').onclick = async () => {
  const out = $('parteSozinhaResultado');
  out.hidden = false;
  out.innerHTML = `<p class="mute">${esc(t('shareCheck.checking'))}</p>`;
  const result = await verifyOneShare($('parte1').value || '');
  let text;
  if (result?.ok) text = t('shareCheck.ok', { n: result.index });
  else if (result?.code === 'empty') text = t('shareCheck.empty');
  else if (result?.code === 'phrase') text = t('shareCheck.phrase');
  else if (result?.code === 'palavra') text = t('shareCheck.badWord', { word: result.word || '' });
  else text = t('shareCheck.incomplete');
  out.innerHTML = `<p class="${result?.ok ? 'share-check-ok' : 'aviso-erro'}">${esc(text)}</p>`;
  out.focus({ preventScroll: true });
};

applyLang();
handleCardHash();
