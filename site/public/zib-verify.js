// Confirma, só neste browser, que o cofre acabado de criar abre com a frase ou com 2 folhas.
// Também verifica se 1 parte individual está legível e íntegra, sem abrir o cofre e sem rede.
// Usa a mesma reconstrução, a mesma abertura e o mesmo leitor de partes que o resto do sítio.
import * as Z from './zib-crypto.js';

export const SHARE_TOTAL = 4;
export const SHARE_THRESHOLD = 2;

export async function openSavedPhrase(record, phrase, iterations) {
  const checked = await Z.checkPhrase(phrase);
  if (record?.fmt === 2 && checked.format !== 2) {
    throw new Z.ZibInputError('contagem', 'A frase tem de ter 9 palavras.', { n: checked.words.length });
  }
  const key = iterations == null ? await Z.lookupFromPhrase(phrase) : await Z.lookupFromPhrase(phrase, iterations);
  return Z.openRecord(record, key, 'frase');
}

export async function openSavedShares(record, partA, partB, iterations) {
  const a = Z.normalize(partA || '').join(' ');
  const b = Z.normalize(partB || '').join(' ');
  if (a && a === b) throw new Error('As duas partes têm de ser de pessoas diferentes.');
  const key = iterations == null
    ? await Z.lookupFromShares([partA, partB])
    : await Z.lookupFromShares([partA, partB], iterations);
  return Z.openRecord(record, key, 'partes');
}

// Aceita o texto da folha, espaços/quebras extra, ou o endereço lido de um código QR (#p=…).
export function shareTextFromInput(raw) {
  const s = String(raw || '').trim();
  if (!s) return { kind: 'empty', words: '' };
  const hashAt = s.lastIndexOf('#');
  const candidate = (hashAt >= 0 ? s.slice(hashAt) : s).trim();
  const m = /^#?([fp])=(.+)$/i.exec(candidate);
  if (m) {
    let decoded;
    try { decoded = decodeURIComponent(m[2]); } catch { decoded = m[2]; }
    const words = decoded.replace(/[-+\s]+/g, ' ').trim();
    if (!words) return { kind: 'empty', words: '' };
    return { kind: m[1].toLowerCase() === 'f' ? 'phrase' : 'part', words };
  }
  return { kind: 'text', words: s };
}

// Valida 1 parte sozinha. Devolve só informação não sensível (índice, limiar, formato).
// Nunca devolve os bytes da parte nem faz pedidos à rede.
export async function verifyOneShare(text) {
  const extracted = shareTextFromInput(text);
  if (extracted.kind === 'empty') return { ok: false, code: 'empty' };
  if (extracted.kind === 'phrase') return { ok: false, code: 'phrase' };
  const words = Z.normalize(extracted.words);
  if (!words.length) return { ok: false, code: 'empty' };
  if (words.length !== Z.SHARE_WORDS) {
    if (words.length === Z.PHRASE_WORDS || words.length === Z.PHRASE_WORDS_V2) {
      try { await Z.checkPhrase(words.join(' ')); return { ok: false, code: 'phrase', n: words.length }; }
      catch { /* 8 ou 9 palavras que não são uma frase válida: trata como parte incompleta */ }
    }
    return { ok: false, code: 'count', n: words.length };
  }
  try {
    const share = await Z.wordsToShare(words.join(' '));
    return {
      ok: true,
      index: share.x,
      total: SHARE_TOTAL,
      threshold: SHARE_THRESHOLD,
      format: share.format,
    };
  } catch (e) {
    if (e?.name === 'ZibInputError') {
      return { ok: false, code: e.code || 'parte', n: e.n, word: e.bad?.[0] };
    }
    return { ok: false, code: 'parte' };
  }
}
