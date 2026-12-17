# Política de segurança do Zib

O Zib é um cofre cifrado gratuito (sem conta). Esta política descreve como reportar um problema de segurança. **Não há recompensas pagas** nem versões pagas.

## Como reportar

Usa a [comunicação privada de vulnerabilidades](https://github.com/Santiago1971/zib/security/advisories/new) deste repositório no GitHub (Private vulnerability reporting). Não abras uma issue pública nem publicações sobre um problema ainda não corrigido.

Tenta incluir:

- o que acontece e como o reproduzir;
- o impacto (por exemplo: ler um cofre sem a frase, forjar um registo, recuperar a frase);
- a versão ou o commit, e se é no sítio, no pacote `zib-vault`, ou nos dois.

Procuramos acusar a receção em cerca de 7 dias e indicar um prazo de correção quando o achado se confirmar. Pedimos divulgação coordenada: só tornar o detalhe público depois de haver correção, ou quando combinarmos uma data.

## Âmbito

Está no âmbito, entre outros:

- a cifra do formato 2 e a abertura dos cofres de formato 1: AES-256-GCM, PBKDF2-SHA-256, frase de 9 palavras (8 de entropia + 1 de verificação), Shamir 2-de-4, AAD, id de procura;
- o código em `web/zib-crypto.js` (browser) e em `src/zib_vault/crypto.py` (pacote);
- o código do sítio em `site/` (Worker, página, cabeçalhos de segurança, contadores agregados);
- o modo «cofre do sistema» do pacote (`src/zib_vault/keystore.py`, `bridge.py`, `confirm.py`, `snapshot.py`, `ks_tools.py`): fuga da frase ou das partes para o agente, contornar a confirmação fora do chat ou as pastas permitidas, segredos que escapem à máscara das cópias de bots;
- o servidor na medida em que trate identificadores, registos cifrados, validade ou a prova de trabalho da API.

Fora do âmbito (não é vulnerabilidade do Zib):

- perder a frase ou as partes, ou alguém com a frase abrir o cofre;
- um computador já comprometido (malware no browser ou no sistema);
- força bruta teórica sobre os 88 bits da frase, sem um atalho prático;
- questões só de políticas, conforto ou documentação, sem impacto de segurança.

O modelo de ameaça e o desenho atual estão descritos no sítio e no código. O Zib permanece em beta enquanto a cifra não tiver uma revisão independente.

## English (short)

Zib is a free encrypted vault (no accounts and **no paid bug bounties**). Please report security issues privately via [GitHub Private vulnerability reporting](https://github.com/Santiago1971/zib/security/advisories/new). Do not file a public issue for an unfixed vulnerability.

In scope: format 2 cryptography (AES-256-GCM, PBKDF2-SHA-256 at 600 000 iterations, 9-word phrase, 2-of-4 Shamir, AAD, lookup id), `web/zib-crypto.js`, `src/zib_vault/crypto.py`, and server handling of ciphertext and identifiers. Out of scope: lost phrases, an already-compromised device, and purely theoretical brute force against 88 bits with no practical shortcut.

We aim to acknowledge reports within about 7 days and to coordinate disclosure until a fix is available.
