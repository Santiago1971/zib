// Confirma, só neste browser, que o cofre acabado de criar abre com a frase ou com 2 folhas.
// Usa a mesma reconstrução e a mesma abertura que o resto do sítio. Não faz pedidos à rede.
import * as Z from './zib-crypto.js';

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
