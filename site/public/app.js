import * as Z from './zib-crypto.js';
import { openSavedPhrase, openSavedShares, verifyOneShare } from './zib-verify.js';
import { createDemoVault, openDemoWithShares, demoLetter } from './zib-demo.js';
import { makeCardUrl, parseCardHash, generateQr, qrToSvg, buildCardPdf } from './zib-card.js';
import { LANGS, HTML_LANG, OG_LOCALE, DATE_LOCALE, TURNSTILE_LANG, STORAGE_KEY, MODELOS, detectLang, normLang, t as tr } from './i18n.js';
import { MAX_PHOTOS, isFamilyTripLetter, reducePhoto, remainingPhotoBudget, vaultFits } from './zib-fotos.js';
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const MAX = 4 * 1024 * 1024;
const ORIGIN = 'https://zibvault.org';
const cardOrigin = () => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(location.origin) ? location.origin : ORIGIN;
const cardHost = () => (location.host && !/workers\.dev$/i.test(location.host)) ? location.host : 'zibvault.org';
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
const remindIso = (iso) => { const d = new Date(iso); d.setUTCMonth(d.getUTCMonth() - 6); return d.toISOString(); };
const OG_IMAGE = { pt: 'og-image-pt.png', en: 'og-en-v2.png', fr: 'og-image-fr.png' };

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
  setMeta('meta[property="og:title"]', t('meta.title'));
  setMeta('meta[property="og:description"]', t('meta.desc'));
  setMeta('meta[property="og:image"]', `${ORIGIN}/${OG_IMAGE[lang]}`);
  setMeta('meta[name="twitter:title"]', t('meta.title'));
  setMeta('meta[name="twitter:description"]', t('meta.shortDesc'));
  setMeta('meta[name="twitter:image"]', `${ORIGIN}/${OG_IMAGE[lang]}`);
  document.querySelectorAll('meta[property="og:locale:alternate"]').forEach((m, i) => m.setAttribute('content', LANGS.filter(l => l !== lang).map(l => OG_LOCALE[l])[i]));
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', `${ORIGIN}/?lang=${lang}`);
  document.querySelectorAll('.langs a[data-lang]').forEach(a => { if (a.dataset.lang === lang) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); });
  document.querySelectorAll('a[data-keep-lang]').forEach(a => {
    const href = a.getAttribute('href') || '/';
    const hash = href.includes('#') ? href.slice(href.indexOf('#')) : '';
    const path = href.split('#')[0].split('?')[0] || '/';
    a.setAttribute('href', path + '?lang=' + lang + hash);
  });
  renderModelos(); syncPhotoUi(); showFiles(); syncSplitHelp();
  const ta = $('carta');
  if (ta && (!ta.value.trim() || LANGS.some((l) => ta.value === tr(l, 'save.example') || ta.value === tr(l, 'save.guide')))) ta.value = t('save.example');
  syncExampleHint();
  const preview = $('cartaoExemplo');
  if (preview) {
    preview.src = `/cartao-exemplo-${lang}.webp`;
    preview.alt = t('preview.alt');
  }
  if (!busy) $('btnGuardar').textContent = t('save.btn');
  if (lastSaveError && !$('avisoGuardar').hidden) $('avisoGuardar').textContent = lastSaveError();
  if (lastSaved) renderSaved(false);
  if (lastDemo) renderDemo(false);
  if (!demoBusy) $('btnDemo').textContent = t('demo.btn');
  if (lastOpened) renderOpened(false);
  else if (qrHint) renderQrHint();
  else if (lastOpenError) { const out = $('aberto'); out.hidden = false; msg(out, lastOpenError(), 'aviso-erro'); }
  if (lastShareCheck) renderShareCheck(false);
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
    b.onclick = () => { const ta = $('carta'); ta.value = (ta.value ? ta.value + '\n\n' : '') + v; syncPhotoUi(); showFiles(); ta.focus(); };
    box.append(b);
  }
}
let docs = [], imgs = [], busy = false, lastSaved = null, lastOpened = null, qrHint = null, lastSaveError = null, lastOpenError = null;
let lastDemo = null, demoBusy = false, lastShareCheck = null;
const fileErr = (key, params) => Object.assign(new Error(key), { zibKey: key, zibParams: params });
const readFile = (f) => new Promise((ok, ko) => { if (f.size > MAX) return ko(fileErr('err.tooBig', { name: f.name }));
  const r = new FileReader(); r.onload = () => ok({ nome: f.name, tipo: f.type || 'application/octet-stream', dados: r.result.split(',')[1] }); r.onerror = ko; r.readAsDataURL(f); });
function attachedFiles() { return [...docs, ...imgs]; }
function photoMode() { return isFamilyTripLetter($('carta')?.value) || imgs.length > 1; }
function syncPhotoUi() {
  const many = photoMode();
  const input = $('img');
  if (input) input.multiple = many;
  const label = input?.closest('label')?.querySelector('span');
  if (label) label.textContent = many ? t('save.imgMany') : t('save.img');
}
function showFiles() {
  const n = attachedFiles().map(f => f.nome);
  $('ficheiros').textContent = n.length ? n.join(', ') : (photoMode() ? t('save.filesHintMany') : t('save.filesHint'));
}
function splitOn() { return !!$('split')?.checked; }
function syncSplitHelp() { const box = $('distFolhas'); if (box) box.hidden = !splitOn(); }
$('split').onchange = syncSplitHelp;
$('acessoUm') && ($('acessoUm').onchange = syncSplitHelp);
function showSaveError(makeText) {
  lastSaveError = typeof makeText === 'function' ? makeText : () => makeText;
  const el = $('avisoGuardar');
  el.hidden = false;
  el.textContent = lastSaveError();
  el.focus({ preventScroll: false });
}
function clearSaveError() { lastSaveError = null; const el = $('avisoGuardar'); el.hidden = true; el.textContent = ''; }
function saveErrorText(x) {
  if (x?.zibKey === 'err.tooBig') return t('err.tooBig', x.zibParams);
  if (x?.zibKey === 'err.maxDocs') return t('err.maxDocs');
  if (x?.zibKey === 'err.maxPhotos') return t('err.maxPhotos');
  if (x?.zibKey === 'err.photoFit') return t('err.photoFit', x.zibParams);
  if (x?.zibKey === 'err.photoRead') return t('err.photoRead', x.zibParams);
  if (x?.zibKey === 'err.photoOrigBig') return t('err.photoOrigBig', x.zibParams);
  if (x?.zibKey === 'err.vaultFit') return t('err.vaultFit');
  return x?.message || t('err.notSaved');
}
function focusResult(el) { if (!el) return; el.hidden = false; el.focus({ preventScroll: true }); el.scrollIntoView({ behavior: 'smooth', block: 'start' }); }
$('docs').onchange = async (e) => { try { for (const f of e.target.files) { if (docs.length >= 3) throw fileErr('err.maxDocs'); docs.push(await readFile(f)); } clearSaveError(); } catch (x) { showSaveError(() => saveErrorText(x)); } e.target.value = ''; showFiles(); };
$('img').onchange = async (e) => {
  const picked = [...(e.target.files || [])];
  e.target.value = '';
  if (!picked.length) return;
  try {
    if (!photoMode()) {
      imgs = [await readFile(picked[0])];
    } else {
      $('ficheiros').textContent = t('save.photoBusy');
      for (const f of picked) {
        if (imgs.length >= MAX_PHOTOS) throw fileErr('err.maxPhotos');
        const budget = remainingPhotoBudget($('carta').value, attachedFiles());
        const reduced = await reducePhoto(f, { maxBytes: budget });
        const next = [...attachedFiles(), reduced];
        if (!vaultFits($('carta').value, next)) throw fileErr('err.photoFit', { name: f.name });
        imgs.push(reduced);
      }
    }
    clearSaveError();
  } catch (x) { showSaveError(() => saveErrorText(x)); }
  syncPhotoUi(); showFiles();
};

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
function qrBlock(kind, palavras) {
  const url = makeCardUrl(kind, palavras, cardOrigin());
  const svg = qrToSvg(generateQr(url), t('cardp.qrAlt', { host: cardHost() }));
  return `<div class="cartao-qr">${svg}<p class="qr-cap">${esc(t('cardp.qrCaption'))}</p></div>`;
}
function cartao(titulo, palavras, validade) {
  const words = t('cardp.words');
  return `<div class="cartao" id="cartao" lang="${HTML_LANG[lang]}"><div class="cartao-corpo"><div class="cartao-texto"><p class="caps brass">Zib — ${esc(titulo)}</p><p class="phrase" lang="pt-PT">${esc(palavras)}</p>
  <p class="small">${t('cardp.foundHtml', { host: esc(cardHost()), date: esc(fmt(validade)), remind: esc(fmt(remindIso(validade))) })}</p>${words ? `<p class="small">${esc(words)}</p>` : ''}</div>${qrBlock('phrase', palavras)}</div></div>`;
}
function downloadCardPdf(kind, palavras, validade, partIndex = 0) {
  const host = cardHost(), date = fmt(validade), remind = fmt(remindIso(validade));
  const isPart = kind === 'part';
  const title = isPart ? t('cardp.partTitle', { n: partIndex }) : t('cardp.title');
  const instructions = isPart ? t('cardp.partFound', { host, date, remind }) : t('cardp.foundPlain', { host, date, remind });
  const pdf = buildCardPdf({
    kind,
    title,
    words: palavras,
    instructions,
    wordsNote: t('cardp.words'),
    qrCaption: t('cardp.qrCaption'),
    pdfNote: isPart ? t('res.partPdfNote') : t('res.pdfNote'),
    url: makeCardUrl(kind, palavras, cardOrigin()),
    footerHost: host,
  });
  const name = isPart ? t('cardp.partPdfName', { n: partIndex }) : t('cardp.pdfName');
  baixar(new Blob([pdf], { type: 'application/pdf' }), name);
  if (lastSaved && !lastSaved.example) conta('card_downloaded');
}
function distHtml() {
  return `<div class="dist-folhas"><p class="caps brass">${esc(t('dist.h'))}</p><ol>
    <li>${esc(t('dist.1'))}</li><li>${esc(t('dist.2'))}</li><li>${esc(t('dist.3'))}</li><li>${esc(t('dist.4'))}</li>
    </ol><p>${esc(t('dist.note'))}</p></div>`;
}
function testHtml(shares) {
  const parts = shares ? `<p>${esc(t('test.partsFirst'))}</p>
    <p>${esc(t('test.partsLead'))}</p>
    <fieldset class="teste-folhas"><legend>${esc(t('test.pick'))}</legend>
      ${[1, 2, 3, 4].map(n => `<label><input type="checkbox" name="testeFolha" value="${n - 1}"${n <= 2 ? ' checked' : ''}> ${esc(t('test.sheet', { n }))}</label>`).join('')}
    </fieldset>
    <button class="btn" type="button" id="btnTesteFolhas">${esc(t('test.partsBtn'))}</button>
    <details class="teste-colar"><summary>${esc(t('test.pasteSummary'))}</summary>
      <label class="caps brass" for="testeParte1">${esc(t('test.part1Ph'))}</label>
      <textarea id="testeParte1" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>
      <label class="caps brass" for="testeParte2">${esc(t('test.part2Ph'))}</label>
      <textarea id="testeParte2" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>
      <button class="btn ghost" type="button" id="btnTesteColar">${esc(t('test.pasteBtn'))}</button>
    </details>` : '';
  return `<div class="teste-guardar" id="testeGuardar">
    <h3>${esc(t('test.h'))}</h3>
    <p>${esc(t('test.lead'))}</p>
    ${parts}
    <p>${esc(t('test.phraseLead'))}</p>
    <label class="caps brass" for="testeFrase">${esc(t('test.phrasePh'))}</label>
    <textarea id="testeFrase" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off"></textarea>
    <button class="btn ghost" type="button" id="btnTesteFrase">${esc(t('test.phraseBtn'))}</button>
    <p id="testeEstado" role="alert" aria-live="polite" tabindex="-1" hidden></p>
  </div>`;
}
function showTestStatus(text, cls) {
  const el = $('testeEstado'); if (!el) return;
  el.hidden = false; el.className = cls; el.textContent = text;
  el.focus({ preventScroll: true });
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}
function restoreTestStatus() {
  if (!lastSaved?.testStatus) return;
  const el = $('testeEstado'); if (!el) return;
  el.hidden = false; el.className = lastSaved.testStatus.cls; el.textContent = lastSaved.testStatus.text();
}
async function runSaveTest(kind) {
  if (!lastSaved?.record) return;
  const estado = $('testeEstado');
  if (estado) { estado.hidden = false; estado.className = 'mute'; estado.textContent = t('test.checking'); }
  try {
    let opened;
    if (kind === 'frase') {
      opened = await openSavedPhrase(lastSaved.record, $('testeFrase').value);
    } else if (kind === 'folhas') {
      const picked = [...document.querySelectorAll('#testeGuardar input[name="testeFolha"]:checked')].map(el => +el.value);
      if (picked.length !== 2) {
        lastSaved.testStatus = { cls: 'aviso-erro', text: () => t('test.needTwo') };
        showTestStatus(t('test.needTwo'), 'aviso-erro');
        return;
      }
      opened = await openSavedShares(lastSaved.record, lastSaved.shares[picked[0]], lastSaved.shares[picked[1]]);
    } else {
      opened = await openSavedShares(lastSaved.record, $('testeParte1').value, $('testeParte2').value);
    }
    if (typeof opened?.carta !== 'string') throw new Error('fail');
    if ($('testeFrase')) $('testeFrase').value = '';
    if ($('testeParte1')) { $('testeParte1').value = ''; $('testeParte2').value = ''; }
    lastSaved.testStatus = { cls: 'teste-ok', text: () => kind === 'frase' ? t('test.okPhrase') : t('test.okParts') };
    showTestStatus(lastSaved.testStatus.text(), 'teste-ok');
  } catch (e) {
    const text = () => e?.name === 'OperationError' ? t('open.wrongKey') : inputMessage(e, kind === 'frase' ? 'frase' : 'partes');
    lastSaved.testStatus = { cls: 'aviso-erro', text };
    showTestStatus(text(), 'aviso-erro');
  }
}
function bindSaveTest() {
  $('btnTesteFrase') && ($('btnTesteFrase').onclick = () => runSaveTest('frase'));
  $('btnTesteFolhas') && ($('btnTesteFolhas').onclick = () => runSaveTest('folhas'));
  $('btnTesteColar') && ($('btnTesteColar').onclick = () => runSaveTest('colar'));
}
function showCardScreen() {
  document.body.classList.add('ecra-cartao');
  const topo = $('topo'); if (topo) topo.hidden = true;
  const guardar = $('guardar'); if (guardar) guardar.hidden = true;
  const ecra = $('ecraCartao'); if (ecra) ecra.hidden = false;
}
function renderSaved(focus = true) {
  const { phrase, shares, expiresAt } = lastSaved, out = $('resultado');
  showCardScreen();
  out.hidden = false;
  const sharesHtml = shares ? `${distHtml()}<p>${esc(t('res.sharesIntro'))}</p><ol class="shares">${shares.map((s, i) => `<li class="share-card" lang="${HTML_LANG[lang]}"><div class="cartao-corpo"><div class="cartao-texto"><p class="caps brass">Zib — ${esc(t('cardp.partTitle', { n: i + 1 }))}</p><p class="share-words" lang="pt-PT">${esc(s)}</p><p class="small mute">${esc(t('cardp.partFound', { host: cardHost(), date: fmt(expiresAt), remind: fmt(remindIso(expiresAt)) }))}</p><p class="share-actions"><button class="btn ghost" type="button" data-part-pdf="${i}">${esc(t('res.partPdf', { n: i + 1 }))}</button></p></div>${qrBlock('part', s)}</div></li>`).join('')}</ol>` : '';
  const choice = shares ? t('save.choiceSplit') : t('save.choiceOne');
  out.innerHTML = `<p class="caps brass">${esc(t('res.saved', { date: fmt(expiresAt) }))}</p>
    <div class="card-actions"><button class="btn" type="button" id="imprimir">${esc(t('res.print'))}</button></div>
    ${cartao(t('cardp.title'), phrase, expiresAt)}
    <details class="quero-mais" id="queroMaisDepois">
      <summary>${esc(t('save.more'))}</summary>
      <div class="equal-card" id="copiaLocalMais"><p class="caps brass">${esc(t('res.copyLocal'))}</p>
        <p>${esc(t('res.copyLocalHelp'))}</p>
        <button class="btn" type="button" id="baixarCopiaLocal">${esc(t('res.copyLocal'))}</button>
        <p class="offline-help"><a href="/zib-abrir-offline.html" download="zib-abrir-offline.html">${esc(t('res.offline'))}</a></p>
        <p class="small mute">${esc(t('res.offlineHelp'))}</p></div>
      <p>${esc(t('res.phraseIntro'))}</p>
      <div class="card-actions"><button class="btn" type="button" id="baixarPdf">${esc(t('res.pdf'))}</button></div>
      <p class="small mute pdf-note">${esc(t('res.pdfNote'))}</p>
      <div class="result-choice"><p class="caps brass">${esc(t('res.choiceH'))}</p>
        <div class="choice-row">
          <p class="choice${!shares ? ' choice-on' : ''}">${esc(t('save.choiceOne'))}</p>
          <p class="choice${shares ? ' choice-on' : ''}">${esc(t('save.choiceSplit'))}</p>
        </div>
        <p class="choice-now"><b>${esc(choice)}</b></p>
        <p class="mute small">${esc(shares ? t('save.split') : t('card.p1'))}</p></div>
      <p class="mute small"><a href="/kit?lang=${lang}">${esc(t('footer.kit'))}</a></p>
      <p class="mute small"><a href="/checklist?lang=${lang}">${esc(t('footer.checklist'))}</a></p>
      <p class="mute small"><a href="/envelopes?lang=${lang}">${esc(t('footer.envelopes'))}</a></p>
      <p class="mute small"><a href="/emergencia?lang=${lang}">${esc(t('footer.emergencia'))}</a></p>
      ${sharesHtml}
      ${testHtml(shares)}
      <div class="confirm-leave" id="confirmLeave">
        <h3>${esc(t('confirm.h'))}</h3>
        <p>${esc(t('confirm.lead'))}</p>
        <label class="check"><input type="checkbox" id="chkPrint"> <span>${esc(t('confirm.print'))}</span></label>
        <label class="check"><input type="checkbox" id="chkNinth"> <span>${esc(t('confirm.ninth'))}</span></label>
        <label class="check"><input type="checkbox" id="chkTest"> <span>${esc(t('confirm.test'))}</span></label>
      </div>
    </details>`;
  $('baixarPdf').onclick = () => downloadCardPdf('phrase', phrase, expiresAt);
  $('imprimir').onclick = () => { if (!lastSaved?.example) conta('card_printed'); window.print(); };
  $('baixarCopiaLocal').onclick = () => {
    baixar(new Blob([JSON.stringify(lastSaved.record)], { type: 'application/json' }), 'zib-registo.json');
  };
  restoreConfirm();
  bindConfirm();
  out.querySelectorAll('button[data-part-pdf]').forEach(btn => {
    btn.onclick = () => { const i = +btn.dataset.partPdf; downloadCardPdf('part', shares[i], expiresAt, i + 1); };
  });
  bindSaveTest(); restoreTestStatus();
  if (lastSaved.moreOpen && $('queroMaisDepois')) $('queroMaisDepois').open = true;
  $('queroMaisDepois') && ($('queroMaisDepois').ontoggle = () => { if (lastSaved) lastSaved.moreOpen = $('queroMaisDepois').open; });
  if (focus) {
    const el = $('ecraCartao') || out;
    el.hidden = false;
    el.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }
}
function letterIsExample() {
  const v = ($('carta')?.value || '').trim();
  return LANGS.some((l) => v === tr(l, 'save.example').trim());
}
function syncExampleHint() {
  const hint = $('exemploAviso');
  if (hint) hint.hidden = !letterIsExample();
}
function hideExampleAsk() {
  const el = $('avisoExemplo');
  if (!el) return;
  el.hidden = true;
  el.textContent = '';
}
$('carta')?.addEventListener('input', () => { syncExampleHint(); hideExampleAsk(); syncPhotoUi(); showFiles(); });
$('btnGuia') && ($('btnGuia').onclick = () => {
  const ta = $('carta');
  if (!ta) return;
  ta.value = t('save.guide');
  syncExampleHint();
  hideExampleAsk();
  syncPhotoUi();
  showFiles();
  ta.focus();
});
$('btnGuardar').onclick = async () => {
  const carta = $('carta').value.trim();
  if (!carta && !docs.length && !imgs.length) { showSaveError(() => t('err.empty')); return; }
  if (letterIsExample() && $('avisoExemplo')?.hidden) {
    const el = $('avisoExemplo');
    el.hidden = false;
    el.textContent = t('save.exampleAsk');
    el.focus({ preventScroll: false });
    return;
  }
  hideExampleAsk();
  clearSaveError();
  busy = true; $('btnGuardar').disabled = true; $('btnGuardar').textContent = t('save.busy');
  const exemplo = letterIsExample();
  try {
    const ficheiros = attachedFiles();
    if (!vaultFits(carta, ficheiros)) { showSaveError(() => t('err.vaultFit')); return; }
    const phrase = await Z.newPhrase();
    const { record, ids, shares } = await Z.sealVault(phrase, { carta, ficheiros }, { split: splitOn() });
    const turnstile = window.turnstile?.getResponse?.() || '';
    const payload = JSON.stringify({ ids, record, turnstile, lang });
    if (payload.length > 20 * 1024 * 1024) { showSaveError(() => t('err.vaultFit')); return; }
    let r; try { r = await (await fetch('/api/vault', { method: 'POST', headers: { 'content-type': 'application/json' }, body: payload })).json(); }
    catch { r = { ok: false, code: 'generic' }; }
    if (!r.ok) { const fail = new Error('save'); fail.api = r; throw fail; }
    $('carta').value = ''; docs = []; imgs = []; syncPhotoUi(); showFiles();
    lastSaved = { phrase, shares, expiresAt: record.expiresAt, record, testStatus: null, moreOpen: false, example: exemplo }; lastOpenError = null;
    if (!exemplo) conta('vault_saved');
    renderSaved(true);
    if (!exemplo) conta('card_shown');
  } catch (e) { showSaveError(() => e.api ? apiError(e.api) : (e.message || t('err.notSaved'))); }
  finally { window.turnstile?.reset?.(); busy = false; $('btnGuardar').disabled = false; $('btnGuardar').textContent = t('save.btn'); }
};

// ---------- abrir ----------
function renderOpened(focus = true) {
  const { c, expiresAt, record } = lastOpened, out = $('aberto');
  out.innerHTML = `<p class="caps brass">${esc(t('open.opened', { date: fmt(expiresAt) }))}</p>
    <pre class="carta-aberta">${esc(c.carta || '')}</pre>
    <ul>${c.ficheiros.map((f, i) => `<li><a href="#" data-i="${i}">${esc(f.nome)}</a></li>`).join('')}</ul>
    <button class="btn ghost" id="copia">${esc(t('open.copy'))}</button>`;
  out.hidden = false;
  out.querySelectorAll('a[data-i]').forEach(a => a.onclick = (e) => { e.preventDefault(); const f = c.ficheiros[+a.dataset.i]; baixar(new Blob([Z.b64.dec(f.dados)], { type: f.tipo }), f.nome); });
  // Cópia: carta em claro + registo cifrado da API (nunca a frase). Um zip, para o browser não bloquear o segundo ficheiro.
  $('copia').onclick = () => {
    const enc = new TextEncoder();
    baixar(new Blob([zipStore([
      { nome: 'zib-carta.txt', dados: enc.encode(c.carta || '') },
      { nome: 'zib-registo.json', dados: enc.encode(JSON.stringify(record)) },
    ])], { type: 'application/zip' }), 'zib-copia.zip');
  };
  if (focus) focusResult(out);
}
const msg = (out, text, cls = '') => { out.innerHTML = `<p class="${cls}">${esc(text)}</p>`; };
function showOpenError(makeText) {
  lastOpenError = makeText;
  const out = $('aberto');
  out.hidden = false;
  msg(out, makeText(), 'aviso-erro');
  focusResult(out);
}
async function abrir(getKey, which) {
  const out = $('aberto'); out.hidden = false; lastOpened = null; qrHint = null; lastOpenError = null; msg(out, t('open.checking'), 'mute');
  let key;
  try { key = await getKey(); }               // valida vocabulário e verificação antes de qualquer pedido
  catch (e) { showOpenError(() => inputMessage(e, which)); return; }
  msg(out, t('open.opening'), 'mute');
  try {
    let r; try { r = await (await fetch('/api/vault/' + key.id + '?via=' + (which === 'partes' ? 'p' : 'f'))).json(); } catch { r = { ok: false, code: 'generic' }; }
    if (!r.ok) { showOpenError(() => r.code === 'not_found' ? t('open.notFound') : apiError(r)); return; }
    const c = await Z.openRecord(r.record, key, which);
    lastOpened = { c, expiresAt: r.record.expiresAt, record: r.record }; lastOpenError = null; renderOpened();
  } catch (e) { showOpenError(() => e.name === 'OperationError' ? t('open.wrongKey') : t('open.failed')); }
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


// ---------- abertura por código QR (fragmento #, nunca query string) ----------
function renderQrHint() {
  if (!qrHint) return;
  const out = $('aberto');
  out.hidden = false;
  if (qrHint === 'phrase') msg(out, t('open.fromQrPhrase'), 'mute');
  else if (qrHint === 'part1') msg(out, t('open.fromQrPart1'), 'mute');
  else if (qrHint === 'part2') msg(out, t('open.fromQrPart2'), 'mute');
  else if (qrHint === 'same') msg(out, t('in.samePart'), 'aviso-erro');
}
function handleCardHash() {
  const parsed = parseCardHash(location.hash);
  if (!parsed) return;
  if (!location.pathname.startsWith('/abrir')) {
    location.replace('/abrir' + location.search + location.hash);
    return;
  }
  try { history.replaceState(null, '', location.pathname + location.search); } catch { /* sem histórico */ }
  lastOpened = null; lastOpenError = null;
  if (parsed.kind === 'phrase') {
    $('frase').value = parsed.words;
    qrHint = 'phrase';
    renderQrHint();
    $('abrir')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('btnFrase')?.focus({ preventScroll: true });
    return;
  }
  const p1 = $('parte1').value.trim(), p2 = $('parte2').value.trim();
  if (!p1) {
    $('parte1').value = parsed.words;
    qrHint = 'part1';
    renderQrHint();
    $('abrir')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('parte2')?.focus({ preventScroll: true });
  } else if (!p2) {
    const same = Z.normalize(p1).join(' ') === Z.normalize(parsed.words).join(' ');
    if (same) {
      qrHint = 'same';
      renderQrHint();
      $('abrir')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('parte2')?.focus({ preventScroll: true });
    } else {
      $('parte2').value = parsed.words;
      qrHint = 'part2';
      renderQrHint();
      $('abrir')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      $('btnPartes')?.focus({ preventScroll: true });
    }
  } else {
    $('parte1').value = parsed.words;
    $('parte2').value = '';
    qrHint = 'part1';
    renderQrHint();
    $('abrir')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('parte2')?.focus({ preventScroll: true });
  }
}
function handleDemoHash() {
  if (location.hash === '#demo') startDemo();
}
window.addEventListener('hashchange', handleCardHash);
window.addEventListener('hashchange', handleDemoHash);

// ---------- demonstração local (cofre fictício 2-de-4; zero pedidos à API) ----------
function renderDemo(focus = true) {
  const sec = $('demo'), out = $('demoPainel');
  if (!sec || !out) return;
  sec.hidden = !lastDemo;
  if (!lastDemo) { out.replaceChildren(); return; }
  if (lastDemo.busy) {
    out.innerHTML = `<p class="mute">${esc(t('demo.busy'))}</p>`;
  } else if (lastDemo.error) {
    out.innerHTML = `<p class="aviso-erro">${esc(t('demo.failed'))}</p>`;
  } else {
    const shares = lastDemo.shares || [];
    const opened = lastDemo.opened;
    const status = lastDemo.status;
    out.innerHTML = `<p>${esc(t('demo.partsIntro'))}</p>
      <ol class="demo-parts">${shares.map((s, i) => `<li class="demo-part"><p class="caps brass">${esc(t('demo.partN', { n: i + 1 }))}</p><p class="demo-words" lang="pt-PT">${esc(s)}</p></li>`).join('')}</ol>
      <fieldset class="demo-pick"><legend>${esc(t('demo.pick'))}</legend>
        ${[1, 2, 3, 4].map(n => `<label><input type="checkbox" name="demoParte" value="${n - 1}"> ${esc(t('demo.partN', { n }))}</label>`).join('')}
      </fieldset>
      <button class="btn" type="button" id="btnDemoAbrir">${esc(t('demo.try'))}</button>
      <p id="demoEstado" role="alert" aria-live="polite" tabindex="-1"${status ? '' : ' hidden'} class="${status ? esc(status.cls) : ''}">${status ? esc(status.text()) : ''}</p>
      ${opened ? `<pre class="carta-aberta" id="demoCarta">${esc(opened.carta || '')}</pre>` : ''}`;
    if (lastDemo.picked) {
      out.querySelectorAll('input[name="demoParte"]').forEach(el => { el.checked = lastDemo.picked.includes(+el.value); });
    }
    $('btnDemoAbrir').onclick = () => runDemoOpen();
  }
  if (focus) focusResult(out);
}
async function startDemo() {
  if (demoBusy) return;
  demoBusy = true; $('btnDemo').disabled = true; $('btnDemo').textContent = t('demo.busy');
  lastDemo = { busy: true }; renderDemo(true);
  try {
    const created = await createDemoVault(demoLetter(lang));
    lastDemo = { ...created, opened: null, status: null, busy: false, picked: [] };
    renderDemo(true);
  } catch {
    lastDemo = { busy: false, error: true };
    renderDemo(true);
  } finally {
    demoBusy = false; $('btnDemo').disabled = false; $('btnDemo').textContent = t('demo.btn');
  }
}
async function runDemoOpen() {
  if (!lastDemo?.record || !lastDemo.shares) return;
  const picked = [...document.querySelectorAll('#demoPainel input[name="demoParte"]:checked')].map(el => +el.value);
  lastDemo.picked = picked;
  const estado = $('demoEstado');
  if (picked.length === 1) {
    lastDemo.opened = null;
    lastDemo.status = { cls: 'aviso-erro', text: () => t('demo.oneFails') };
    renderDemo(false);
    const el = $('demoEstado'); if (el) { el.hidden = false; el.focus({ preventScroll: true }); }
    return;
  }
  if (picked.length !== 2) {
    lastDemo.opened = null;
    lastDemo.status = { cls: 'aviso-erro', text: () => t('demo.needPick') };
    renderDemo(false);
    return;
  }
  if (estado) { estado.hidden = false; estado.className = 'mute'; estado.textContent = t('demo.checking'); }
  try {
    const opened = await openDemoWithShares(lastDemo.record, [lastDemo.shares[picked[0]], lastDemo.shares[picked[1]]]);
    lastDemo.opened = opened;
    lastDemo.status = { cls: 'teste-ok', text: () => t('demo.opened') };
    renderDemo(false);
  } catch (e) {
    lastDemo.opened = null;
    lastDemo.status = { cls: 'aviso-erro', text: () => e?.code === 'one' ? t('demo.oneFails') : t('demo.failed') };
    renderDemo(false);
  }
}
function exitDemo() {
  lastDemo = null; demoBusy = false;
  const sec = $('demo'); if (sec) sec.hidden = true;
  $('demoPainel')?.replaceChildren();
  $('btnDemo').disabled = false; $('btnDemo').textContent = t('demo.btn');
  $('guardar')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  $('carta')?.focus({ preventScroll: true });
}
$('btnDemo').onclick = () => { if (location.hash !== '#demo') location.hash = 'demo'; else startDemo(); };
$('btnDemoSair').onclick = () => exitDemo();

// ---------- verificar 1 parte sozinha (local, sem abrir o cofre, sem rede) ----------
function shareCheckMessage(result) {
  if (result?.ok) return t('shareCheck.ok', { n: result.index });
  if (result?.code === 'checking') return t('shareCheck.checking');
  if (result?.code === 'empty') return t('shareCheck.empty');
  if (result?.code === 'phrase') return t('shareCheck.phrase');
  if (result?.code === 'palavra') return t('shareCheck.badWord', { word: result.word || '' });
  return t('shareCheck.incomplete');
}
function renderShareCheck(focus = true) {
  const out = $('parteSozinhaResultado');
  if (!out || !lastShareCheck) return;
  out.hidden = false;
  out.innerHTML = `<p class="${lastShareCheck.ok ? 'share-check-ok' : 'aviso-erro'}">${esc(shareCheckMessage(lastShareCheck))}</p>`;
  if (focus) { out.focus({ preventScroll: true }); out.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
}
async function runShareCheck() {
  const details = $('verificarParte');
  if (details) details.open = true;
  lastShareCheck = { ok: false, code: 'checking' };
  const out = $('parteSozinhaResultado');
  if (out) { out.hidden = false; out.innerHTML = `<p class="mute">${esc(t('shareCheck.checking'))}</p>`; }
  const result = await verifyOneShare($('parteSozinha')?.value || '');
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
$('btnVerificarParte') && ($('btnVerificarParte').onclick = () => runShareCheck());
$('btnLimparParte') && ($('btnLimparParte').onclick = () => clearShareCheck());

function fillGuide() {
  const ta = $('carta');
  if (ta && !ta.value.trim()) ta.value = t('save.example');
  syncExampleHint();
}
function confirmDone() {
  return !!($('chkPrint')?.checked && $('chkNinth')?.checked && $('chkTest')?.checked);
}
function bindConfirm() {
  for (const id of ['chkPrint', 'chkNinth', 'chkTest']) {
    const el = $(id); if (!el) continue;
    el.checked = !!lastSaved?.confirm?.[id];
    el.onchange = () => { if (lastSaved) { lastSaved.confirm = lastSaved.confirm || {}; lastSaved.confirm[id] = el.checked; } };
  }
}
function restoreConfirm() {
  if (!lastSaved?.confirm) return;
  for (const id of ['chkPrint', 'chkNinth', 'chkTest']) if ($(id)) $(id).checked = !!lastSaved.confirm[id];
}
window.addEventListener('beforeunload', (e) => {
  if (!lastSaved || confirmDone()) return;
  e.preventDefault();
  e.returnValue = t('confirm.leave');
  return t('confirm.leave');
});

fillGuide();
applyLang();
handleCardHash();
handleDemoHash();
