// Resolve the directory that contains zib-crypto.js (bundled web/ or a ZIB_WEB_DIR tree).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

export function resolveWeb() {
  const env = process.env.ZIB_WEB_DIR;
  const candidates = [];
  if (env) candidates.push(env, path.join(env, 'web'), path.join(env, 'public'));
  candidates.push(path.join(here, '..', '..', 'web'));
  for (const c of candidates) {
    if (fs.existsSync(path.join(c, 'zib-crypto.js'))) return path.resolve(c);
  }
  throw new Error('zib-crypto.js not found (set ZIB_WEB_DIR or keep web/ in this repository).');
}

export function resolveSite() {
  const env = process.env.ZIB_SITE_DIR || process.env.ZIB_WEB_DIR || '/workspace/zib-v2';
  return path.resolve(env);
}
