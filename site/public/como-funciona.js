// Página de transparência: língua, impressão e ligações com ?lang=. Sem pedidos à API.
import { LANGS, HTML_LANG, OG_LOCALE, STORAGE_KEY, detectLang, normLang, t as tr } from './como-funciona-i18n.js';

const ORIGIN = 'https://zib.botvow.org';
const store = {
  get: () => { try { return localStorage.getItem(STORAGE_KEY); } catch { return null; } },
  set: (v) => { try { localStorage.setItem(STORAGE_KEY, v); } catch { /* modo privado */ } },
};
const fromUrl = normLang(new URLSearchParams(location.search).get('lang'));
let lang = fromUrl || normLang(store.get()) || detectLang(navigator.languages?.length ? navigator.languages : [navigator.language]);
if (fromUrl) store.set(fromUrl);
const t = (k) => tr(lang, k);

function withLang(path) {
  const u = new URL(path, ORIGIN);
  u.searchParams.set('lang', lang);
  return u.pathname + u.search + u.hash;
}

function applyLang() {
  document.documentElement.lang = HTML_LANG[lang];
  document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-attr]').forEach((el) => {
    for (const pair of el.dataset.i18nAttr.split(';')) {
      const [attr, key] = pair.split(':');
      el.setAttribute(attr, t(key));
    }
  });
  const setMeta = (sel, v) => { const m = document.querySelector(sel); if (m) m.setAttribute('content', v); };
  document.title = t('meta.title');
  setMeta('meta[name="description"]', t('meta.desc'));
  setMeta('meta[property="og:title"]', t('meta.title'));
  setMeta('meta[property="og:description"]', t('meta.desc'));
  setMeta('meta[property="og:locale"]', OG_LOCALE[lang]);
  setMeta('meta[property="og:url"]', `${ORIGIN}/como-funciona?lang=${lang}`);
  setMeta('meta[name="twitter:title"]', t('meta.title'));
  setMeta('meta[name="twitter:description"]', t('meta.desc'));
  document.querySelectorAll('meta[property="og:locale:alternate"]').forEach((m, i) => {
    m.setAttribute('content', LANGS.filter((l) => l !== lang).map((l) => OG_LOCALE[l])[i]);
  });
  document.querySelector('link[rel="canonical"]')?.setAttribute('href', `${ORIGIN}/como-funciona?lang=${lang}`);
  document.querySelectorAll('.langs a[data-lang]').forEach((a) => {
    if (a.dataset.lang === lang) a.setAttribute('aria-current', 'true');
    else a.removeAttribute('aria-current');
  });
  document.querySelectorAll('a[data-keep-lang]').forEach((a) => {
    const href = a.getAttribute('href') || '/';
    const hash = href.includes('#') ? href.slice(href.indexOf('#')) : '';
    const path = href.split('#')[0].split('?')[0] || '/';
    a.setAttribute('href', withLang(path) + hash);
  });
}

function setLang(l) {
  if (!normLang(l) || l === lang) return;
  lang = l; store.set(l);
  const u = new URL(location.href);
  u.searchParams.set('lang', l);
  history.replaceState(null, '', u);
  applyLang();
}

document.querySelectorAll('.langs a[data-lang]').forEach((a) => {
  a.addEventListener('click', (e) => { e.preventDefault(); setLang(a.dataset.lang); });
});
document.getElementById('btnPrint')?.addEventListener('click', () => { window.print(); });

applyLang();
