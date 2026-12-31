// Junta a página e o Worker num só ficheiro: deploy/worker.js. Atualiza antes o SRI em public/index.html.
import fs from 'node:fs'; import { execFileSync } from 'node:child_process'; import { applySri } from './sri.mjs';
function writeAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
}
execFileSync(process.execPath, ['scripts/make-offline.mjs'], { stdio: 'inherit' });
writeAtomic('public/index.html', applySri(fs.readFileSync('public/index.html', 'utf8')));
writeAtomic('public/guia.html', applySri(fs.readFileSync('public/guia.html', 'utf8'), 'guia'));
writeAtomic('public/como-funciona.html', applySri(fs.readFileSync('public/como-funciona.html', 'utf8'), 'como'));
writeAtomic('public/checklist.html', applySri(fs.readFileSync('public/checklist.html', 'utf8'), 'checklist'));
writeAtomic('public/envelopes.html', applySri(fs.readFileSync('public/envelopes.html', 'utf8'), 'envelopes'));
writeAtomic('public/emergencia.html', applySri(fs.readFileSync('public/emergencia.html', 'utf8'), 'emergencia'));
writeAtomic('public/kit.html', applySri(fs.readFileSync('public/kit.html', 'utf8'), 'kit'));
writeAtomic('public/abrir.html', applySri(fs.readFileSync('public/abrir.html', 'utf8'), 'abrir'));
writeAtomic('public/privacidade.html', applySri(fs.readFileSync('public/privacidade.html', 'utf8'), 'privacidade'));
const files = { '/index.html':'text/html; charset=utf-8', '/guia.html':'text/html; charset=utf-8', '/como-funciona.html':'text/html; charset=utf-8', '/checklist.html':'text/html; charset=utf-8', '/envelopes.html':'text/html; charset=utf-8', '/emergencia.html':'text/html; charset=utf-8', '/kit.html':'text/html; charset=utf-8', '/abrir.html':'text/html; charset=utf-8', '/privacidade.html':'text/html; charset=utf-8', '/style.css':'text/css; charset=utf-8', '/guia.css':'text/css; charset=utf-8', '/como-funciona.css':'text/css; charset=utf-8', '/checklist.css':'text/css; charset=utf-8', '/envelopes.css':'text/css; charset=utf-8', '/emergencia.css':'text/css; charset=utf-8', '/kit.css':'text/css; charset=utf-8', '/abrir.css':'text/css; charset=utf-8', '/css/base.css':'text/css; charset=utf-8', '/css/tema-zib.css':'text/css; charset=utf-8', '/app.js':'text/javascript; charset=utf-8',
  '/zib-crypto.js':'text/javascript; charset=utf-8', '/i18n.js':'text/javascript; charset=utf-8', '/wordlist.js':'text/javascript; charset=utf-8', '/zib-card.js':'text/javascript; charset=utf-8', '/zib-verify.js':'text/javascript; charset=utf-8', '/zib-demo.js':'text/javascript; charset=utf-8', '/zib-fotos.js':'text/javascript; charset=utf-8',
  '/guia.js':'text/javascript; charset=utf-8', '/guia-i18n.js':'text/javascript; charset=utf-8',
  '/como-funciona.js':'text/javascript; charset=utf-8', '/como-funciona-i18n.js':'text/javascript; charset=utf-8',
  '/checklist.js':'text/javascript; charset=utf-8', '/checklist-i18n.js':'text/javascript; charset=utf-8',
  '/envelopes.js':'text/javascript; charset=utf-8', '/envelopes-i18n.js':'text/javascript; charset=utf-8',
  '/emergencia.js':'text/javascript; charset=utf-8', '/emergencia-i18n.js':'text/javascript; charset=utf-8',
  '/kit.js':'text/javascript; charset=utf-8', '/kit-i18n.js':'text/javascript; charset=utf-8',
  '/abrir.js':'text/javascript; charset=utf-8', '/abrir-i18n.js':'text/javascript; charset=utf-8',
  '/privacidade.js':'text/javascript; charset=utf-8', '/privacidade-i18n.js':'text/javascript; charset=utf-8', '/selo.svg':'image/svg+xml',
  '/fonts/OFL-LibreBaskerville.txt':'text/plain; charset=utf-8', '/fonts/OFL-Outfit.txt':'text/plain; charset=utf-8',
  '/llms.txt':'text/plain; charset=utf-8', '/sitemap.xml':'application/xml; charset=utf-8',
  '/robots.txt':'text/plain; charset=utf-8',
  '/.well-known/mcp.json':'application/json; charset=utf-8', '/zib-abrir-offline.html':'text/html; charset=utf-8' };
const bin = { '/favicon-32.png':'image/png', '/icon-180.png':'image/png', '/icon-512.png':'image/png', '/apple-touch-icon.png':'image/png',
  '/logo-128.png':'image/png', '/hmv-logo.png':'image/png', '/og-image.png':'image/png', '/og-image-pt.png':'image/png', '/og-image-en.png':'image/png', '/og-en-v2.png':'image/png', '/og-image-fr.png':'image/png', '/favicon.ico':'image/x-icon',
  '/cartao-exemplo-pt.webp':'image/webp', '/cartao-exemplo-en.webp':'image/webp', '/cartao-exemplo-fr.webp':'image/webp',
  '/fonts/librebaskerville-latin.woff2':'font/woff2', '/fonts/librebaskerville-latin-ext.woff2':'font/woff2',
  '/fonts/outfit-latin.woff2':'font/woff2', '/fonts/outfit-latin-ext.woff2':'font/woff2' };
const assets = Object.fromEntries([
  ...Object.entries(files).map(([k,t]) => [k, { t, b: fs.readFileSync('public'+k,'utf8') }]),
  ...Object.entries(bin).map(([k,t]) => [k, { t, b64: fs.readFileSync('public'+k).toString('base64') }])]);
const marker = 'const ASSETS_MAP = null; // substituído pelo scripts/build.mjs no pacote de deploy';
const w = fs.readFileSync('worker/worker.js','utf8');
if (!w.includes(marker)) throw new Error('marcador ASSETS_MAP não encontrado no worker');
fs.mkdirSync('deploy', { recursive: true });
// Escrita atómica: os testes (e o deploy) nunca lêem deploy/worker.js a meio de ser reescrito.
const bundled = w.replace(marker, 'const ASSETS_MAP = ' + JSON.stringify(assets) + ';');
const tmp = 'deploy/worker.js.tmp';
fs.writeFileSync(tmp, bundled);
fs.renameSync(tmp, 'deploy/worker.js');
console.log('bundle', fs.statSync('deploy/worker.js').size);
