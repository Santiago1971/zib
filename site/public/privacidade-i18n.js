// Zib — textos da página de privacidade /privacidade (PT-PT, EN, FR).
export const LANGS = ['pt', 'en', 'fr'];
export const HTML_LANG = { pt: 'pt-PT', en: 'en-GB', fr: 'fr-FR' };
export const OG_LOCALE = { pt: 'pt_PT', en: 'en_GB', fr: 'fr_FR' };
export const STORAGE_KEY = 'zib-lang';

export function detectLang(languages = []) {
  for (const l of languages || []) {
    const p = String(l).toLowerCase().split('-')[0];
    if (LANGS.includes(p)) return p;
  }
  return 'en';
}
export const normLang = (x) => (LANGS.includes(String(x || '').toLowerCase()) ? String(x).toLowerCase() : null);

const NB = '\u00a0';

export const STRINGS = {
  pt: {
    'meta.title': 'Privacidade no Zib',
    'meta.desc': 'Contamos só quantos cofres e cartões são criados por dia, sem saber quem os cria nem o que escrevem. Cofre gratuito, sem conta.',
    'meta.ogAlt': 'Página Zib: o que é contado, e o que nunca é guardado.',
    'banner': 'Cofre gratuito, sem conta.',
    'skip': 'Saltar para o conteúdo',
    'nav.home': 'Zib — início', 'nav.logoAlt': 'Logótipo Zib', 'nav.free': 'Gratuito', 'nav.langs': 'Língua',
    'nav.save': 'Guardar', 'nav.open': 'Abrir', 'nav.kit': 'Kit',
    'h1': 'Privacidade no Zib',
    'lead': 'Contamos só quantos cofres e cartões são criados por dia, sem saber quem os cria nem o que escrevem.',
    'count.h2': 'O que é contado',
    'count.p1': 'Cada dia, o Zib soma quantos cofres foram guardados, quantos cartões foram mostrados, impressos ou descarregados, e quantos cofres foram abertos com sucesso na página Abrir.',
    'count.p2': 'Os dias seguem a hora universal. Os números são aproximados. Servem só para saber se o Zib está a ser usado.',
    'count.p3': 'A carta de exemplo, se ficar igual, não entra nesta conta. Pedidos que não vêm de um navegador também não entram.',
    'never.h2': 'O que nunca é guardado',
    'never.p1': 'Não guardamos o texto da carta, nem o endereço de internet, nem o tipo de navegador, nem cookies, nem a página de onde vieste, nem o nome, nem qualquer código que identifique uma pessoa ou um cofre.',
    'never.p2': 'Não há conta, não há início de sessão e não há serviços de outras empresas a contar visitas.',
    'never.p3': 'O Zib nunca vê a frase, a carta nem os ficheiros. A carta fica fechada neste computador.',
    'offline.h2': 'Abrir sem internet',
    'offline.p': 'O abridor sem internet não faz nenhum pedido. A frase, a carta e os ficheiros ficam nesse computador.',
    'free.p': 'O Zib é gratuito, sem conta.',
    'footer.back': 'Voltar ao início',
    'footer.how': 'Como funciona',
    'footer.contact': 'Contacto:',
    'footer.hmv': 'Um projeto HMV',
    'footer': 'Versão 1.0. Guarda sempre outra cópia do que for importante.',
  },
  en: {
    'meta.title': 'Privacy at Zib',
    'meta.desc': 'We only count how many vaults and cards are created each day, without knowing who creates them or what they write. Free vault, no account.',
    'meta.ogAlt': 'Zib page: what is counted, and what is never kept.',
    'banner': 'Free vault, no account.',
    'skip': 'Skip to content',
    'nav.home': 'Zib — home', 'nav.logoAlt': 'Zib logo', 'nav.free': 'Free', 'nav.langs': 'Language',
    'nav.save': 'Save', 'nav.open': 'Open', 'nav.kit': 'Kit',
    'h1': 'Privacy at Zib',
    'lead': 'We only count how many vaults and cards are created each day, without knowing who creates them or what they write.',
    'count.h2': 'What is counted',
    'count.p1': 'Each day, Zib adds up how many vaults were saved, how many cards were shown, printed or downloaded, and how many vaults were opened successfully on the Open page.',
    'count.p2': 'Days follow universal time. The numbers are approximate. They only show whether Zib is being used.',
    'count.p3': 'The example letter, if it stays unchanged, is not included. Requests that do not come from a browser are not included either.',
    'never.h2': 'What is never kept',
    'never.p1': 'We do not keep the letter text, the internet address, the browser type, cookies, the page you came from, a name, or any code that identifies a person or a vault.',
    'never.p2': 'There is no account, no sign-in, and no other company’s service counting visits.',
    'never.p3': 'Zib never sees the phrase, the letter or the files. The letter stays closed on this computer.',
    'offline.h2': 'Opening without internet',
    'offline.p': 'The offline opener makes no requests. The phrase, the letter and the files stay on that computer.',
    'free.p': 'Zib is free, with no account.',
    'footer.back': 'Back to the home page',
    'footer.how': 'How it works',
    'footer.contact': 'Contact:',
    'footer.hmv': 'A HMV project',
    'footer': 'Version 1.0. Always keep another copy of anything important.',
  },
  fr: {
    'meta.title': 'Confidentialité sur Zib',
    'meta.desc': 'Nous comptons seulement combien de coffres et de cartes sont créés chaque jour, sans savoir qui les crée ni ce qu’ils écrivent. Coffre gratuit, sans compte.',
    'meta.ogAlt': `Page Zib${NB}: ce qui est compté, et ce qui n’est jamais gardé.`,
    'banner': 'Coffre gratuit, sans compte.',
    'skip': 'Aller au contenu',
    'nav.home': 'Zib — accueil', 'nav.logoAlt': 'Logo Zib', 'nav.free': 'Gratuit', 'nav.langs': 'Langue',
    'nav.save': 'Enregistrer', 'nav.open': 'Ouvrir', 'nav.kit': 'Kit',
    'h1': 'Confidentialité sur Zib',
    'lead': 'Nous comptons seulement combien de coffres et de cartes sont créés chaque jour, sans savoir qui les crée ni ce qu’ils écrivent.',
    'count.h2': 'Ce qui est compté',
    'count.p1': 'Chaque jour, Zib additionne combien de coffres ont été enregistrés, combien de cartes ont été montrées, imprimées ou téléchargées, et combien de coffres ont été ouverts avec succès sur la page Ouvrir.',
    'count.p2': 'Les jours suivent l’heure universelle. Les nombres sont approximatifs. Ils servent seulement à savoir si Zib est utilisé.',
    'count.p3': 'La lettre d’exemple, si elle reste inchangée, n’entre pas dans ce compte. Les demandes qui ne viennent pas d’un navigateur n’entrent pas non plus.',
    'never.h2': 'Ce qui n’est jamais gardé',
    'never.p1': 'Nous ne gardons pas le texte de la lettre, ni l’adresse internet, ni le type de navigateur, ni les cookies, ni la page d’où vous venez, ni le nom, ni aucun code qui identifie une personne ou un coffre.',
    'never.p2': 'Il n’y a pas de compte, pas de connexion, et aucun service d’une autre entreprise pour compter les visites.',
    'never.p3': 'Zib ne voit jamais la phrase, la lettre ni les fichiers. La lettre reste fermée sur cet ordinateur.',
    'offline.h2': 'Ouvrir sans internet',
    'offline.p': 'L’outil d’ouverture sans internet ne fait aucune demande. La phrase, la lettre et les fichiers restent sur cet ordinateur.',
    'free.p': 'Zib est gratuit, sans compte.',
    'footer.back': 'Retour à l’accueil',
    'footer.how': 'Comment ça marche',
    'footer.contact': 'Contact\u00a0:',
    'footer.hmv': 'Un projet HMV',
    'footer': 'Version 1.0. Gardez toujours une autre copie de ce qui est important.',
  },
};

export function t(lang, key) {
  return (STRINGS[lang] && STRINGS[lang][key]) || STRINGS.pt[key] || key;
}
