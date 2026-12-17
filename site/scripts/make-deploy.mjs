// uso: node scripts/make-deploy.mjs <sitekey> <ficheiro-segredo|test>
// Gera deploy/deploy-call.js (chmod 600, contém o segredo — não partilhar nem fazer commit).
// Não corre o deploy. Só usar depois do OK do responsável.
import fs from 'node:fs'; import { execSync } from 'node:child_process'; import crypto from 'node:crypto';
const [sitekey, sec] = process.argv.slice(2);
const secret = sec === 'test' ? '1x0000000000000000000000000000000AA' : fs.readFileSync(sec, 'utf8').trim();
// Segredo da prova de trabalho (API v1): gerado uma vez, fica em deploy/pow-secret.txt (chmod 600, fora do git).
const POW_FILE = 'deploy/pow-secret.txt';
if (!fs.existsSync(POW_FILE)) fs.writeFileSync(POW_FILE, crypto.randomBytes(32).toString('base64url'), { mode: 0o600 });
const powSecret = fs.readFileSync(POW_FILE, 'utf8').trim();
const html = fs.readFileSync('public/index.html', 'utf8').replace(/data-sitekey="[^"]*"/, `data-sitekey="${sitekey}"`);
fs.writeFileSync('public/index.html', html); execSync('node scripts/build.mjs');
const code = fs.readFileSync('deploy/worker.js', 'utf8');
const meta = { main_module: 'worker.js', compatibility_date: '2026-11-01', bindings: [
  { type: 'kv_namespace', name: 'ZIB_KV', namespace_id: '<ZIB_KV_NAMESPACE_ID>' },
  { type: 'secret_text', name: 'TURNSTILE_SECRET', text: secret },
  { type: 'ratelimit', name: 'ZIB_RL_WRITE', namespace_id: '942001', simple: { limit: 5, period: 60 } },
  { type: 'ratelimit', name: 'ZIB_RL_READ', namespace_id: '942002', simple: { limit: 30, period: 60 } },
  { type: 'secret_text', name: 'ZIB_POW_SECRET', text: powSecret },
  { type: 'ratelimit', name: 'ZIB_RL_API', namespace_id: '942003', simple: { limit: 2, period: 60 } },
] };
fs.writeFileSync('deploy/deploy-call.js', `async () => { const form = new FormData();
form.append("metadata", new Blob([${JSON.stringify(JSON.stringify(meta))}], {type:"application/json"}));
form.append("worker.js", new Blob([${JSON.stringify(code)}], {type:"application/javascript+module"}), "worker.js");
const r = await cloudflare.request({method:"PUT", path:\`/accounts/\${accountId}/workers/scripts/zib-vault\`, body: form});
return {ok:r.success}; }`, { mode: 0o600 });
console.log('pronto', sitekey);
