// Gera offline/abrir-zib.html: um único ficheiro autónomo que abre o registo cifrado de um cofre sem o site
// e verifica 1 parte sozinha. Incorpora, sem alterações, public/zib-crypto.js, public/wordlist.js e public/zib-verify.js.
// Só escreve esse ficheiro; sem rede.
// Uso: node scripts/make-offline.mjs
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const h = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const [tpl, app, css, words, cry, verify, i18n] = [rd('offline/template.html'), rd('offline/app.js'), rd('offline/style.css'), rd('public/wordlist.js'), rd('public/zib-crypto.js'), rd('public/zib-verify.js'), rd('offline/i18n.js')];
for (const [n, s] of [['wordlist.js', words], ['zib-crypto.js', cry], ['zib-verify.js', verify], ['i18n.js', i18n]])
  if (/<\/script|<!--/i.test(s)) throw new Error(n + ' contém uma sequência que não cabe num bloco <script>');
// blob: só para importar as cópias incorporadas; connect-src 'none' e form-action 'none' fecham a saída de dados.
const csp = ["default-src 'none'", `script-src ${h(app)} blob:`, `style-src ${h(css)}`, "connect-src 'none'", "img-src 'none'",
  "font-src 'none'", "frame-src 'none'", "object-src 'none'", "media-src 'none'", "form-action 'none'", "base-uri 'none'"].join('; ');
const fill = (t, k, v) => { if (!t.includes(`{{${k}}}`)) throw new Error('falta {{' + k + '}}'); return t.split(`{{${k}}}`).join(v); }; // split/join: sem $& do replace
let out = tpl;
for (const [k, v] of [['CSP', csp], ['CSS', css], ['APP', app], ['WORDLIST', words], ['CRYPTO', cry], ['VERIFY', verify], ['I18N', i18n]]) out = fill(out, k, v);
if (/\{\{[A-Z]+\}\}/.test(out)) throw new Error('marcador por preencher no HTML offline');
function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
writeAtomic(path.join(root, 'offline/abrir-zib.html'), out);
writeAtomic(path.join(root, 'public/zib-abrir-offline.html'), out);
console.log('offline/abrir-zib.html', Buffer.byteLength(out), 'bytes');
console.log('public/zib-abrir-offline.html', Buffer.byteLength(out), 'bytes');
