// SRI (sha384) para os ficheiros locais referidos em public/index.html.
// `node scripts/sri.mjs` atualiza os atributos integrity; o build e o make-deploy chamam isto sozinhos.
// O script do Turnstile (challenges.cloudflare.com) não leva SRI: a Cloudflare muda-o sem versão fixa.
import fs from 'node:fs'; import crypto from 'node:crypto'; import path from 'node:path';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
export const SRI_FILES = ['/css/base.css', '/css/tema-zib.css', '/style.css', '/app.js', '/zib-crypto.js', '/i18n.js', '/wordlist.js', '/zib-card.js', '/zib-verify.js', '/zib-demo.js'];
export const sriOf = (rel) => 'sha384-' + crypto.createHash('sha384').update(fs.readFileSync(path.join(root, 'public', rel))).digest('base64');
export function applySri(html) {
  for (const f of SRI_FILES) {
    const re = new RegExp(`((?:href|src)="${f.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}"[^>]*?integrity=")[^"]*(")`);
    if (!re.test(html)) throw new Error('index.html sem integrity para ' + f);
    html = html.replace(re, `$1${sriOf(f)}$2`);
  }
  return html;
}
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const p = path.join(root, 'public/index.html');
  fs.writeFileSync(p, applySri(fs.readFileSync(p, 'utf8'))); console.log('sri ok');
}
