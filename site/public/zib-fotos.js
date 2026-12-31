// Redução local de fotos no browser (canvas). Sem rede, sem serviços de terceiros.
// Usado no caderno «Idas da família»: até 6 fotos, lado maior ~1600 px, JPEG ou WebP.
export const MAX_PHOTOS = 6;
export const PHOTO_MAX_SIDE = 1600;
export const FILE_MAX = 4 * 1024 * 1024;
export const PHOTO_MAX_ORIGINAL = 25 * 1024 * 1024;
export const RECORD_MAX = 20 * 1024 * 1024;
export const POST_MARGIN = 8 * 1024;
export const QUALITY_START = 0.82;
export const QUALITY_MIN = 0.5;
export const QUALITY_STEP = 0.08;
export const FAMILY_TRIP_MARKERS = ['IDAS DA FAMÍLIA', 'FAMILY TRIPS', 'SORTIES EN FAMILLE'];

const te = new TextEncoder();

export function isFamilyTripLetter(text) {
  const s = String(text || '');
  return FAMILY_TRIP_MARKERS.some((m) => s.includes(m));
}

export function fitSize(width, height, maxSide = PHOTO_MAX_SIDE) {
  const w = Math.max(1, width | 0), h = Math.max(1, height | 0);
  const side = Math.max(w, h);
  if (side <= maxSide) return { width: w, height: h, scaled: false };
  const scale = maxSide / side;
  return {
    width: Math.max(1, Math.round(w * scale)),
    height: Math.max(1, Math.round(h * scale)),
    scaled: true,
  };
}

export function photoFileName(originalName, mime) {
  const raw = String(originalName || 'foto').replace(/\\/g, '/').split('/').pop() || 'foto';
  const base = raw.replace(/\.[^.]+$/, '').slice(0, 80) || 'foto';
  return base + (mime === 'image/webp' ? '.webp' : '.jpg');
}

// Estimativa conservadora do JSON do registo cifrado (conteúdo em Base64 + corpo outra vez em Base64).
export function estimateRecordBytes(carta, ficheiros) {
  const contentJson = JSON.stringify({ carta: carta || '', ficheiros: ficheiros || [] });
  const plain = te.encode(contentJson).length;
  const cipher = plain + 16;
  const ctB64Len = Math.ceil(cipher / 3) * 4;
  return ctB64Len + 800;
}

export function vaultFits(carta, ficheiros, maxBytes = RECORD_MAX) {
  return estimateRecordBytes(carta, ficheiros) + POST_MARGIN <= maxBytes;
}

export function remainingPhotoBudget(carta, ficheiros, maxBytes = RECORD_MAX) {
  const used = estimateRecordBytes(carta, ficheiros) + POST_MARGIN;
  const left = maxBytes - used;
  if (left <= 0) return 0;
  // Cada byte do ficheiro cresce cerca de 16/9 no pedido (Base64 do conteúdo e do texto cifrado).
  return Math.max(0, Math.min(FILE_MAX, Math.floor(left * 9 / 16)));
}

const fileErr = (key, params) => Object.assign(new Error(key), { zibKey: key, zibParams: params });

function defaultMakeCanvas(w, h) {
  if (typeof OffscreenCanvas === 'function') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function canvasToBlob(canvas, type, quality) {
  if (typeof canvas.convertToBlob === 'function') return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('blob'))), type, quality);
  });
}

async function blobToB64(blob) {
  const buf = new Uint8Array(await blob.arrayBuffer());
  let s = '';
  for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode(...buf.subarray(i, i + 8192));
  return btoa(s);
}

function outMime(blob, requested) {
  const t = blob?.type || requested;
  if (t === 'image/webp') return 'image/webp';
  return 'image/jpeg';
}

async function packPhoto(file, blob, mime) {
  return { nome: photoFileName(file.name, mime), tipo: mime, dados: await blobToB64(blob) };
}

// Reduz a foto: lado maior ~1600 px, qualidade a descer, WebP e depois JPEG.
// `maxBytes` é o tecto depois de reduzir (nunca acima de 4 MB).
export async function reducePhoto(file, opts = {}) {
  const maxSide = opts.maxSide ?? PHOTO_MAX_SIDE;
  const maxBytes = Math.min(FILE_MAX, opts.maxBytes ?? FILE_MAX);
  const maxOriginal = opts.maxOriginal ?? PHOTO_MAX_ORIGINAL;
  const createBitmap = opts.createImageBitmap || globalThis.createImageBitmap;
  const makeCanvas = opts.makeCanvas || defaultMakeCanvas;
  const name = file?.name || 'foto';
  if (!file) throw fileErr('err.photoRead', { name });
  if (file.size > maxOriginal) throw fileErr('err.photoOrigBig', { name });
  if (maxBytes < 8 * 1024) throw fileErr('err.photoFit', { name });

  let bitmap;
  try {
    bitmap = await createBitmap(file);
  } catch {
    throw fileErr('err.photoRead', { name });
  }

  try {
    let { width, height } = fitSize(bitmap.width, bitmap.height, maxSide);
    let best = null;
    const types = ['image/webp', 'image/jpeg'];
    for (let shrink = 0; shrink < 7; shrink++) {
      const canvas = makeCanvas(width, height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw fileErr('err.photoRead', { name });
      ctx.drawImage(bitmap, 0, 0, width, height);
      for (const type of types) {
        for (let q = QUALITY_START; q >= QUALITY_MIN - 1e-9; q = Math.round((q - QUALITY_STEP) * 100) / 100) {
          let blob;
          try { blob = await canvasToBlob(canvas, type, q); } catch { continue; }
          if (!blob || !blob.size) continue;
          const mime = outMime(blob, type);
          if (!best || blob.size < best.blob.size) best = { blob, mime };
          if (blob.size <= maxBytes) return packPhoto(file, blob, mime);
        }
      }
      width = Math.max(1, Math.round(width * 0.85));
      height = Math.max(1, Math.round(height * 0.85));
    }
    if (best && best.blob.size <= maxBytes) return packPhoto(file, best.blob, best.mime);
    throw fileErr('err.photoFit', { name });
  } finally {
    try { bitmap.close?.(); } catch { /* já fechado */ }
  }
}
