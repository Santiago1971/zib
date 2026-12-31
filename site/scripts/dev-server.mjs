// Servidor local: corre o Worker com um KV em memória + ficheiros de public/ (via env.ASSETS simulado),
// para que os cabeçalhos de segurança saiam iguais aos da produção.
// ZIB_DEV='1' só existe aqui e nos testes: sem segredo Turnstile, o Worker aceitaria escritas apenas por causa desta flag.
// Opcional: ZIB_DEV_SEED=/caminho/registos.json ({ "<id>": <registo> }) para pré-carregar cofres (ex.: formato 1).
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
import worker from '../worker/worker.js';
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../public');
const store = new Map();
if (process.env.ZIB_DEV_SEED) for (const [id, rec] of Object.entries(JSON.parse(fs.readFileSync(process.env.ZIB_DEV_SEED, 'utf8')))) store.set('v:' + id, JSON.stringify(rec));

// Simula o Rate Limiting binding (5 escritas / 30 leituras por IP a cada 60 s).
function memoryLimiter(limit, periodS) {
  const hits = new Map();
  return {
    async limit({ key, delta = 1 }) {
      const now = Date.now();
      const arr = (hits.get(key) || []).filter(t => now - t < periodS * 1000);
      if (arr.length + delta > limit) { hits.set(key, arr); return { success: false }; }
      for (let i = 0; i < delta; i++) arr.push(now);
      hits.set(key, arr);
      return { success: true };
    },
  };
}
const types = { '.html':'text/html; charset=utf-8', '.js':'text/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.svg':'image/svg+xml',
  '.png':'image/png', '.webp':'image/webp', '.ico':'image/x-icon', '.woff2':'font/woff2', '.txt':'text/plain; charset=utf-8', '.xml':'application/xml; charset=utf-8',
  '.json':'application/json; charset=utf-8' };
const typeOf = (pathname, ext) => types[ext] || 'application/octet-stream';
const ASSETS = { async fetch(req) {
  const u = new URL(req.url);
  let pathname = decodeURIComponent(u.pathname);
  if (pathname === '/guia') pathname = '/guia.html';
  if (pathname === '/como-funciona') pathname = '/como-funciona.html';
  if (pathname === '/checklist') pathname = '/checklist.html';
  if (pathname === '/envelopes') pathname = '/envelopes.html';
  if (pathname === '/emergencia') pathname = '/emergencia.html';
  if (pathname === '/kit') pathname = '/kit.html';
  if (pathname === '/abrir') pathname = '/abrir.html';
  if (pathname === '/privacidade') pathname = '/privacidade.html';
  let p = path.join(root, pathname); if (p.endsWith('/')) p += 'index.html';
  if (!p.startsWith(root) || !fs.existsSync(p) || !fs.statSync(p).isFile()) return new Response('404', { status: 404 });
  return new Response(fs.readFileSync(p), { headers: { 'content-type': typeOf(pathname, path.extname(p)), 'cache-control': 'no-cache' } });
} };
const env = {
  ZIB_DEV: '1',
  ZIB_POW_SECRET: 'dev-only-pow-secret',
  ZIB_POW_BITS_DEV: process.env.ZIB_POW_BITS_DEV,
  ZIB_KV: { get: async k => store.get(k) ?? null, put: async (k, v) => { store.set(k, v); },
    list: async ({ prefix } = {}) => ({ keys: [...store.keys()].filter(k => !prefix || k.startsWith(prefix)).map(name => ({ name })), list_complete: true }) },
  ZIB_RL_WRITE: memoryLimiter(5, 60),
  ZIB_RL_READ: memoryLimiter(30, 60),
  ZIB_RL_API: memoryLimiter(+(process.env.ZIB_DEV_RL_API || 2), 60),
  ASSETS,
};
http.createServer(async (req, res) => {
  const chunks = []; for await (const c of req) chunks.push(c);
  const body = chunks.length && req.method !== 'GET' && req.method !== 'HEAD' ? Buffer.concat(chunks) : undefined;
  const r = await worker.fetch(new Request('http://localhost' + req.url, { method: req.method, headers: req.headers, body }), env);
  res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(Buffer.from(await r.arrayBuffer()));
}).listen(process.env.PORT || 8787, () => console.log('Zib v2 em http://localhost:' + (process.env.PORT || 8787)));
