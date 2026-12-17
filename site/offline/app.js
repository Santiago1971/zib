const $ = (id) => document.getElementById(id);
const IMPORT_LINE = "import { WORDS } from './wordlist.js';";
const sha256hex = async (s) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map(b => b.toString(16).padStart(2, '0')).join('');
const toUrl = (src) => URL.createObjectURL(new Blob([src], { type: 'text/javascript' }));

// O código de cifra vem incorporado, tal e qual (public/zib-crypto.js e public/wordlist.js).
// Só o pedido de importação de './wordlist.js' aponta para a cópia incorporada.
const srcWords = $('src-wordlist').textContent, srcCrypto = $('src-crypto').textContent;
if (!srcCrypto.includes(IMPORT_LINE)) throw new Error('zib-crypto.js inesperado');
const Z = await import(toUrl(srcCrypto.replace(IMPORT_LINE, `import { WORDS } from '${toUrl(srcWords)}';`)));
$('hCrypto').textContent = await sha256hex(srcCrypto);
$('hWords').textContent = await sha256hex(srcWords);

const estado = (txt, cls = '') => { const e = $('estado'); e.textContent = txt; e.className = cls; };
const modo = () => document.querySelector('input[name="modo"]:checked').value;
document.querySelectorAll('input[name="modo"]').forEach(r => r.onchange = () => {
  $('boxFrase').hidden = modo() !== 'frase'; $('boxPartes').hidden = modo() !== 'partes';
});

async function lerRegisto() {
  const f = $('ficheiro').files[0];
  if (!f) throw new Error('Escolhe primeiro o ficheiro do registo cifrado.');
  if (f.size > 40 * 1024 * 1024) throw new Error('Este ficheiro é grande demais para ser um registo Zib.');
  let j; try { j = JSON.parse(await f.text()); } catch { throw new Error('Este ficheiro não é um registo cifrado do Zib (não é JSON).'); }
  const rec = j && j.record ? j.record : j;   // aceita o registo em si ou a resposta {ok, record} da API
  if (!rec || typeof rec !== 'object' || !rec.body || !rec.wraps) throw new Error('Este ficheiro não é um registo cifrado do Zib.');
  return rec;
}
const baixar = (blob, nome) => { const u = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = u; a.download = nome; a.click(); setTimeout(() => URL.revokeObjectURL(u), 6e4); };
const el = (tag, txt, cls) => { const e = document.createElement(tag); if (txt != null) e.textContent = txt; if (cls) e.className = cls; return e; };

function mostrar(c, expiresAt) {
  const out = $('resultado'); out.replaceChildren(); out.hidden = false;
  const d = new Date(expiresAt);
  out.append(el('p', `Cofre aberto. Válido até ${isNaN(d) ? expiresAt : d.toLocaleDateString('pt-PT')}.`, 'ok'));
  out.append(el('pre', c.carta || '', 'carta'));
  const lista = el('ul'); const fs = Array.isArray(c.ficheiros) ? c.ficheiros : [];
  fs.forEach((f) => {
    const li = el('li'), b = el('button', f.nome, 'link'); b.type = 'button';
    b.onclick = () => baixar(new Blob([Z.b64.dec(f.dados)], { type: f.tipo || 'application/octet-stream' }), f.nome);
    li.append(b); lista.append(li);
  });
  if (fs.length) out.append(el('p', 'Ficheiros anexados (carrega para guardar):'), lista);
  const bt = el('button', 'Guardar a carta num ficheiro de texto', 'sec'); bt.type = 'button';
  bt.onclick = () => baixar(new Blob([c.carta || ''], { type: 'text/plain;charset=utf-8' }), 'zib-carta.txt');
  out.append(bt);
}

$('f').onsubmit = async (ev) => {
  ev.preventDefault();
  const btn = $('abrir'); $('resultado').hidden = true; $('resultado').replaceChildren();
  btn.disabled = true; estado('A verificar…');
  try {
    const rec = await lerRegisto();
    const which = modo() === 'frase' ? 'frase' : 'partes';
    if (!rec.wraps[which]) throw new Error(which === 'frase' ? 'Este registo não tem acesso por frase.' : 'Este cofre não foi repartido em partes: usa a frase.');
    const key = which === 'frase' ? await Z.lookupFromPhrase($('frase').value)
      : await Z.lookupFromShares([$('parte1').value, $('parte2').value]);
    const fmtReg = rec.fmt === 2 ? 2 : 1;
    if (key.format !== fmtReg) throw new Error(`Este registo é de formato ${fmtReg}, mas as palavras escritas são de formato ${key.format}. Confirma o número de palavras (formato 2: frase de 9 e partes de 13; formato 1: frase de 8 e partes de 13).`);
    estado('A abrir (pode demorar alguns segundos)…');
    const c = await Z.openRecord(rec, key, which);
    estado(''); mostrar(c, rec.expiresAt);
  } catch (e) {
    estado(e.name === 'OperationError' ? 'Não abriu: a frase ou as partes não correspondem a este registo, ou o ficheiro foi alterado.' : e.message || 'Não foi possível abrir.', 'erro');
  } finally { btn.disabled = false; }
};
