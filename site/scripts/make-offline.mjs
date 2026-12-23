// Gera offline/abrir-zib.html: um único ficheiro autónomo que abre o registo cifrado de um cofre sem o site.
// Incorpora, sem alterações, public/zib-crypto.js e public/wordlist.js. Só escreve esse ficheiro; sem rede.
// Uso: node scripts/make-offline.mjs
import fs from 'node:fs'; import path from 'node:path'; import crypto from 'node:crypto';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const rd = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const h = (s) => `'sha256-${crypto.createHash('sha256').update(s, 'utf8').digest('base64')}'`;
const [tpl, app, css, words, cry] = [rd('offline/template.html'), rd('offline/app.js'), rd('offline/style.css'), rd('public/wordlist.js'), rd('public/zib-crypto.js')];
for (const [n, s] of [['wordlist.js', words], ['zib-crypto.js', cry]])
  if (/<\/script|<!--/i.test(s)) throw new Error(n + ' contém uma sequência que não cabe num bloco <script>');
// blob: só para importar as duas cópias incorporadas; connect-src 'none' e form-action 'none' fecham a saída de dados.
const csp = ["default-src 'none'", `script-src ${h(app)} blob:`, `style-src ${h(css)}`, "connect-src 'none'", "img-src 'none'",
  "font-src 'none'", "frame-src 'none'", "object-src 'none'", "media-src 'none'", "form-action 'none'", "base-uri 'none'"].join('; ');
const fill = (t, k, v) => { if (!t.includes(`{{${k}}}`)) throw new Error('falta {{' + k + '}}'); return t.split(`{{${k}}}`).join(v); }; // split/join: sem $& do replace
let out = tpl;
for (const [k, v] of [['CSP', csp], ['CSS', css], ['APP', app], ['WORDLIST', words], ['CRYPTO', cry]]) out = fill(out, k, v);
fs.writeFileSync(path.join(root, 'offline/abrir-zib.html'), out);
fs.writeFileSync(path.join(root, 'public/zib-abrir-offline.html'), out);
console.log('offline/abrir-zib.html', Buffer.byteLength(out), 'bytes');
console.log('public/zib-abrir-offline.html', Buffer.byteLength(out), 'bytes');
