// Demonstração local de um cofre fictício 2-de-4. Cria e abre só neste browser: sem pedidos à rede.
import * as Z from './zib-crypto.js';

export const DEMO_LETTERS = {
  pt: `DEMONSTRAÇÃO FICTÍCIA — isto não é um cofre real e não contém dados verdadeiros.

Contactos de emergência (exemplo):
- Quem avisar primeiro: a vizinha do 2.º esquerdo (nome e telefone no caderno da cozinha).
- Médico de família: o nome está no cartão de utente, na gaveta da entrada.

Seguro (exemplo fictício):
- Seguro de vida Fidelidade, apólice FV-20418.
- Dossier: pasta azul, segunda prateleira do escritório.
- Mediador: Ana Ribeiro; o contacto está no caderno da cozinha.

Onde estão os documentos da casa (exemplo):
- Escritura: pasta verde, segunda prateleira do escritório.
- Seguro da casa: pasta azul, junto da escritura.
- Chaves suplentes: no armário da cozinha, lata azul.

Não há palavras-passe, PIN nem códigos neste exemplo.`,
  en: `FICTIONAL DEMO — this is not a real vault and it holds no real data.

Emergency contacts (example):
- Who to tell first: the neighbour in flat 2L (name and phone in the kitchen notebook).
- Family doctor: the name is on the health card, in the hall drawer.

Insurance (fictional example):
- Fictional life insurance with Fidelidade, policy FV-20418.
- Folder: blue folder, second shelf of the study.
- Broker: Ana Ribeiro; the details are in the kitchen notebook.

Where the house papers are (example):
- Deed: green folder, second shelf of the study.
- Home insurance: blue folder, next to the deed.
- Spare keys: kitchen cupboard, blue tin.

There are no passwords, PINs or codes in this example.`,
  fr: `DÉMONSTRATION FICTIVE — ceci n’est pas un vrai coffre et ne contient aucune donnée réelle.

Contacts d’urgence (exemple) :
- Qui prévenir en premier : la voisine du 2e gauche (nom et téléphone dans le carnet de la cuisine).
- Médecin traitant : le nom est sur la carte Vitale, dans le tiroir de l’entrée.

Assurance (exemple fictif) :
- Assurance vie fictive Fidelidade, police FV-20418.
- Dossier : chemise bleue, deuxième étagère du bureau.
- Courtier : Ana Ribeiro ; les coordonnées sont dans le carnet de la cuisine.

Où sont les documents de la maison (exemple) :
- Acte de propriété : chemise verte, deuxième étagère du bureau.
- Assurance habitation : chemise bleue, à côté de l’acte.
- Doubles des clés : placard de la cuisine, boîte bleue.

Il n’y a ni mot de passe, ni code PIN, ni code d’accès dans cet exemple.`,
};

export function demoLetter(lang) {
  return DEMO_LETTERS[lang] || DEMO_LETTERS.pt;
}

export async function createDemoVault(letter, opts = {}) {
  const phrase = await Z.newPhrase();
  const sealed = await Z.sealVault(phrase, { carta: letter, ficheiros: [] }, { split: true, ...opts });
  if (!sealed.shares || sealed.shares.length !== 4) throw new Error('A demonstração precisa de 4 partes.');
  return { phrase, letter, ...sealed };
}

export async function openDemoWithShares(record, shareStrs, iterations) {
  const parts = (shareStrs || []).map((s) => String(s || ''));
  if (parts.length === 1) {
    const err = new Error('one-share');
    err.code = 'one';
    throw err;
  }
  if (parts.length !== 2) {
    const err = new Error('need-pick');
    err.code = 'pick';
    throw err;
  }
  const a = Z.normalize(parts[0]).join(' ');
  const b = Z.normalize(parts[1]).join(' ');
  if (a && a === b) throw new Error('As duas partes têm de ser de pessoas diferentes.');
  const key = iterations == null
    ? await Z.lookupFromShares(parts)
    : await Z.lookupFromShares(parts, iterations);
  return Z.openRecord(record, key, 'partes');
}
