// SRI (sha384) para os ficheiros locais referidos em public/index.html, public/guia.html, public/como-funciona.html, public/checklist.html, public/envelopes.html, public/emergencia.html e public/kit.html.
// `node scripts/sri.mjs` atualiza os atributos integrity; o build e o make-deploy chamam isto sozinhos.
// O script do Turnstile (challenges.cloudflare.com) não leva SRI: a Cloudflare muda-o sem versão fixa.
import fs from 'node:fs'; import crypto from 'node:crypto'; import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/style.css', '/app.js', '/zib-crypto.js', '/i18n.js', '/wordlist.js', '/zib-card.js', '/zib-verify.js', '/zib-demo.js', '/zib-fotos.js'];
export const GUIA_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/guia.css', '/guia.js', '/guia-i18n.js'];
export const HOW_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/como-funciona.css', '/como-funciona.js', '/como-funciona-i18n.js'];
export const CHECKLIST_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/checklist.css', '/checklist.js', '/checklist-i18n.js'];
export const ENVELOPES_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/envelopes.css', '/envelopes.js', '/envelopes-i18n.js'];
export const EMERGENCIA_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/emergencia.css', '/emergencia.js', '/emergencia-i18n.js'];
export const KIT_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/kit.css', '/kit.js', '/kit-i18n.js'];
export const ABRIR_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/abrir.css', '/abrir.js', '/abrir-i18n.js', '/zib-crypto.js', '/wordlist.js', '/zib-card.js', '/zib-verify.js'];
export const PRIVACY_SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/como-funciona.css', '/privacidade.js', '/privacidade-i18n.js'];
export const sriOf = (rel) => 'sha384-' + crypto.createHash('sha384').update(fs.readFileSync(path.join(root, 'public', rel))).digest('base64');
export function applySri(html, page = 'index') {
  const files = page === 'guia' ? GUIA_SRI_FILES : page === 'como' ? HOW_SRI_FILES : page === 'checklist' ? CHECKLIST_SRI_FILES : page === 'envelopes' ? ENVELOPES_SRI_FILES : page === 'emergencia' ? EMERGENCIA_SRI_FILES : page === 'kit' ? KIT_SRI_FILES : page === 'abrir' ? ABRIR_SRI_FILES : page === 'privacidade' ? PRIVACY_SRI_FILES : SRI_FILES;
  const label = page === 'guia' ? 'guia.html' : page === 'como' ? 'como-funciona.html' : page === 'checklist' ? 'checklist.html' : page === 'envelopes' ? 'envelopes.html' : page === 'emergencia' ? 'emergencia.html' : page === 'kit' ? 'kit.html' : page === 'abrir' ? 'abrir.html' : page === 'privacidade' ? 'privacidade.html' : 'index.html';
  for (const f of files) {
    const re = new RegExp(`((?:href|src)="${f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"[^>]*?integrity=")[^"]*(")`);
    if (!re.test(html)) throw new Error(label + ' sem integrity para ' + f);
    html = html.replace(re, `$1${sriOf(f)}$2`);
  }
  return html;
}
function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const home = path.join(root, 'public/index.html');
  writeAtomic(home, applySri(fs.readFileSync(home, 'utf8')));
  const g = path.join(root, 'public/guia.html');
  writeAtomic(g, applySri(fs.readFileSync(g, 'utf8'), 'guia'));
  const h = path.join(root, 'public/como-funciona.html');
  writeAtomic(h, applySri(fs.readFileSync(h, 'utf8'), 'como'));
  const c = path.join(root, 'public/checklist.html');
  writeAtomic(c, applySri(fs.readFileSync(c, 'utf8'), 'checklist'));
  const e = path.join(root, 'public/envelopes.html');
  writeAtomic(e, applySri(fs.readFileSync(e, 'utf8'), 'envelopes'));
  const em = path.join(root, 'public/emergencia.html');
  writeAtomic(em, applySri(fs.readFileSync(em, 'utf8'), 'emergencia'));
  const k = path.join(root, 'public/kit.html');
  writeAtomic(k, applySri(fs.readFileSync(k, 'utf8'), 'kit'));
  const a = path.join(root, 'public/abrir.html');
  writeAtomic(a, applySri(fs.readFileSync(a, 'utf8'), 'abrir'));
  const p = path.join(root, 'public/privacidade.html');
  writeAtomic(p, applySri(fs.readFileSync(p, 'utf8'), 'privacidade'));
  console.log('sri ok');
}
