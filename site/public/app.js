import * as Z from './zib-crypto.js';
import { LANGS, HTML_LANG, OG_LOCALE, DATE_LOCALE, TURNSTILE_LANG, STORAGE_KEY, MODELOS, detectLang, normLang, t as tr } from './i18n.js';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const MAX = 4 * 1024 * 1024;
const ORIGIN = 'https://zib.botvow.org';
// Contadores agregados e anónimos: só o nome do evento, sem id do cofre, sem cookies. Nunca bloqueia nem mostra erros.
const conta = (e) => { try { fetch('/api/count', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ e }), keepalive: true, credentials: 'omit' }).catch(() => {}); } catch { /* sem contagem */ } };

// ---------- língua ----------
// Ordem: ?lang= no endereço > escolha guardada > língua do browser (pt-* → PT, fr-* → FR, resto → EN).
const store = { get: () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(STORAGE_KEY, v); } catch { /* modo privado */ } } };
const fromUrl = normLang(new URLSearchParams(location.search).get('lang'));
let lang = fromUrl || normLang(store.get()) || detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]);
if (fromUrl) store.set(fromUrl);
const t = (k, p) => tr(lang, k, p);
const fmt = (iso) => new Date(iso).toLocaleDateString(DATE_LOCALE[lang], { day: '2-digit', month: '2-digit', year: 'numeric' });

function applyLang() {
  document.documentElement.lang = HTML_LANG[lang];
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-html]').forEach(el => { el.innerHTML = t(el.dataset.i18nHtml); }); // textos nossos (i18n.js)
  document.querySelectorAll('[data-i18n-attr]').forEach(el => {
    for (const pair of el.dataset.i18nAttr.split(';')) { const [attr, key] = pair.split(':'); el.setAttribute(attr, t(key)); }
  });
  document.querySelectorAll('.wordlist-note').forEach(el => { el.hidden = !t('card.wordlist'); });
  const setMeta = (sel, v) => { const m = document.querySelector(sel); if (m) m.setAttribute('content', v); };
  setMeta('meta[property="og:locale"]', OG_LOCALE[lang]);
  setMeta('meta[property="og:url"]', `${ORIGIN}/?lang=${lang}`);
  document.querySelectorAll('meta[property="og:locale:alternate"]').forEach((m, i) => m.setAttribute('content', LANGS.filter(l => l !== lang).map(l => OG_LOCALE[l])[i]));
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', `${ORIGIN}/?lang=${lang}`);
  document.querySelectorAll('.langs a[data-lang]').forEach(a => { if (a.dataset.lang === lang) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  renderModelos(); showFiles();
  if (!busy) $('btnGuardar').textContent = t('save.btn');
  if (lastSaved) renderSaved(); if (lastOpened) renderOpened();
  renderTurnstile();
}
function setLang(l) {
  if (!normLang(l) || l === lang) return;
  lang = l; store.set(l);
  const u = new URL(location.href); u.searchParams.set('lang', l); history.replaceState(null, '', u);
  applyLang();
}
document.querySelectorAll('.langs a[data-lang]').forEach(a => a.addEventListener('click', (e) => { e.preventDefault(); setLang(a.dataset.lang); }));

// O widget do Turnstile é desenhado na língua da página; ao mudar de língua volta a ser desenhado.
function renderTurnstile() {
  const el = $('turnstile'); if (!el) return;
  el.dataset.language = TURNSTILE_LANG[lang];          // se o widget ainda não foi desenhado, sai já nesta língua
  const ts = window.turnstile;
  if (!ts?.render || !el.childElementCount) { el.dataset.renderedLang = lang; return; }
  const rendered = el.dataset.renderedLang || 'pt';    // desenhado antes desta script: na língua do HTML (PT)
  if (rendered === lang) return;
  try { ts.remove(el); } catch { /* nada a remover */ }
  el.replaceChildren();
  try { ts.render(el, { sitekey: el.dataset.sitekey, language: TURNSTILE_LANG[lang] }); el.dataset.renderedLang = lang; } catch { /* fica sem widget até recarregar */ }
}

// ---------- modelos e ficheiros ----------
function renderModelos() {
  const box = $('modelos'); box.replaceChildren();
  for (const [k, v] of MODELOS[lang]) {
    const b = document.createElement('button'); b.type = 'button'; b.textContent = k;
    b.onclick = () => { const ta = $('carta'); ta.value = (ta.value ? ta.value + '\n\n' : '') + v; ta.focus(); };
    box.append(b);
  }
}
let docs = [], img = null, busy = false, lastSaved = null, lastOpened = null;
const readFile = (f) => new Promise((ok, ko) => { if (f.size > MAX) return ko(new Error(t('err.tooBig', { name: f.name })));
  const r = new FileReader(); r.onload = () => ok({ nome: f.name, tipo: f.type || 'application/octet-stream', dados: r.result.split(',')[1] }); r.onerror = ko; r.readAsDataURL(f); });
function showFiles() { const n = [...docs, ...(img ? [img] : [])].map(f => f.nome); $('ficheiros').textContent = n.length ? n.join(', ') : t('save.filesHint'); }
$('docs').onchange = async (e) => { try { for (const f of e.target.files) { if (docs.length >= 3) throw new Error(t('err.maxDocs')); docs.push(await readFile(f)); } } catch (x) { alert(x.message); } e.target.value = ''; showFiles(); };
$('img').onchange = async (e) => { try { if (e.target.files[0]) img = await readFile(e.target.files[0]); } catch (x) { alert(x.message); } e.target.value = ''; showFiles(); };

// ---------- mensagens ----------
// Erros do Worker chegam com `code`; erros de entrada da cifra com ZibInputError.code. Tudo é traduzido aqui.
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
  return t('open.failed');
}

// ---------- guardar ----------
function cartao(titulo, palavras, validade) {
  const words = t('cardp.words');
  return `<div class="cartao" id="cartao" lang="${HTML_LANG[lang]}"><p class="caps brass">Zib — ${esc(titulo)}</p><p class="phrase" lang="pt-PT">${esc(palavras)}</p>
  <p class="small">${t('cardp.foundHtml', { host: esc(location.host || 'zib'), date: esc(fmt(validade)) })}</p>${words ? `<p class="small">${esc(words)}</p>` : ''}</div>`;
}
function renderSaved() {
  const { phrase, shares, expiresAt } = lastSaved, out = $('resultado');
  out.hidden = false;
  out.innerHTML = `<p class="caps brass">${esc(t('res.saved', { date: fmt(expiresAt) }))}</p>
    <p>${esc(t('res.phraseIntro'))}</p>${cartao(t('cardp.title'), phrase, expiresAt)}
    <p><button class="btn" id="imprimir">${esc(t('res.print'))}</button></p>
    ${shares ? `<p>${esc(t('res.sharesIntro'))}</p><ol class="shares" lang="pt-PT">${shares.map(s => `<li>${esc(s)}</li>`).join('')}</ol>` : ''}`;
  $('imprimir').onclick = () => { conta('print'); window.print(); };
}
$('btnGuardar').onclick = async () => {
  const carta = $('carta').value.trim();
  if (!carta && !docs.length && !img) { alert(t('err.empty')); return; }
  busy = true; $('btnGuardar').disabled = true; $('btnGuardar').textContent = t('save.busy');
  try {
    const phrase = await Z.newPhrase();
    const { record, ids, shares } = await Z.sealVault(phrase, { carta, ficheiros: [...docs, ...(img ? [img] : [])] }, { split: $('split').checked });
    const turnstile = window.turnstile?.getResponse?.() || '';
    let r; try { r = await (await fetch('/api/vault', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids, record, turnstile, lang }) })).json(); }
    catch { r = { ok: false, code: 'generic' }; }
    if (!r.ok) throw new Error(apiError(r));
    $('carta').value = ''; docs = []; img = null; showFiles();
    lastSaved = { phrase, shares, expiresAt: record.expiresAt }; renderSaved();
  } catch (e) { alert(e.message || t('err.notSaved')); }
  finally { window.turnstile?.reset?.(); busy = false; $('btnGuardar').disabled = false; $('btnGuardar').textContent = t('save.btn'); }
};

// ---------- abrir ----------
function renderOpened() {
  const { c, expiresAt, record } = lastOpened, out = $('aberto');
  out.innerHTML = `<p class="caps brass">${esc(t('open.opened', { date: fmt(expiresAt) }))}</p>
    <pre class="carta-aberta">${esc(c.carta || '')}</pre>
    <ul>${c.ficheiros.map((f, i) => `<li><a href="#" data-i="${i}">${esc(f.nome)}</a></li>`).join('')}</ul>
    <button class="btn ghost" id="copia">${esc(t('open.copy'))}</button>`;
  out.querySelectorAll('a[data-i]').forEach(a => a.onclick = (e) => { e.preventDefault(); const f = c.ficheiros[+a.dataset.i]; baixar(new Blob([Z.b64.dec(f.dados)], { type: f.tipo }), f.nome); });
  // Cópia: carta em claro + registo cifrado da API (nunca a frase). Um zip, para o browser não bloquear o segundo ficheiro.
  $('copia').onclick = () => {
    conta('copy');
    const enc = new TextEncoder();
    baixar(new Blob([zipStore([
      { nome: 'zib-carta.txt', dados: enc.encode(c.carta || '') },
      { nome: 'zib-registo.json', dados: enc.encode(JSON.stringify(record)) },
    ])], { type: 'application/zip' }), 'zib-copia.zip');
  };
}
const msg = (out, text, cls = '') => { out.innerHTML = `<p class="${cls}">${esc(text)}</p>`; };
async function abrir(getKey, which) {
  const out = $('aberto'); out.hidden = false; lastOpened = null; msg(out, t('open.checking'), 'mute');
  let key;
  try { key = await getKey(); }               // valida vocabulário e verificação antes de qualquer pedido
  catch (e) { msg(out, inputMessage(e, which), 'aviso-erro'); return; }
  msg(out, t('open.opening'), 'mute');
  try {
    let r; try { r = await (await fetch('/api/vault/' + key.id + '?via=' + (which === 'partes' ? 'p' : 'f'))).json(); } catch { r = { ok: false, code: 'generic' }; }
    if (!r.ok) { msg(out, r.code === 'not_found' ? t('open.notFound') : apiError(r)); return; }
    const c = await Z.openRecord(r.record, key, which);
    lastOpened = { c, expiresAt: r.record.expiresAt, record: r.record }; renderOpened();
  } catch (e) { msg(out, e.name === 'OperationError' ? t('open.wrongKey') : t('open.failed')); }
}
function baixar(blob, nome) { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); }
// ZIP sem compressão (só para juntar ficheiros na cópia). CRC-32 e cabeçalhos locais.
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
$('btnFrase').onclick = () => abrir(() => Z.lookupFromPhrase($('frase').value), 'frase');
$('btnPartes').onclick = () => abrir(() => {
  const a = Z.normalize($('parte1').value).join(' '), b = Z.normalize($('parte2').value).join(' ');
  if (a && a === b) { const e = new Error('As duas partes têm de ser de pessoas diferentes.'); return Promise.reject(e); }
  return Z.lookupFromShares([$('parte1').value, $('parte2').value]);
}, 'partes');

applyLang();
