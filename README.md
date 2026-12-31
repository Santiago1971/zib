# Zib — servidor MCP (`zib-vault`)

<!-- mcp-name: io.github.Santiago1971/zib -->

[![Zib MCP server on Glama](https://glama.ai/mcp/servers/Santiago1971/zib/badge)](https://glama.ai/mcp/servers/Santiago1971/zib)

> O Zib é recente e ainda está em revisão. Guarde as suas próprias cópias de tudo o que for importante.
>
> **O Zib não substitui um testamento** e não tem valor legal. **Não guarde palavras-passe**, PINs nem códigos de acesso num cofre.

O [Zib](https://zibvault.org) guarda, durante 5 anos, uma carta cifrada e alguns ficheiros pequenos
para as pessoas que escolher. Este pacote permite a um agente de IA (por MCP) ou a si (pela linha de comandos)
criar, guardar e abrir cofres Zib. É gratuito e não precisa de conta.

## Formato aberto e verificação offline

O formato cifrado do Zib tem especificação aberta em [`offline-verify/SPEC.md`](offline-verify/SPEC.md).
A pasta [`offline-verify/`](offline-verify/) inclui um desencriptador independente em Python,
[`offline-verify/zib_decrypt.py`](offline-verify/zib_decrypt.py): corre 100% offline e não usa o código
JavaScript do Zib. Os vetores de teste em [`offline-verify/vectors/`](offline-verify/vectors/) permitem
confirmar o resultado, incluindo a partilha Shamir 2-de-4.

## Demonstração

Criar um cofre no browser e descarregar o cartão PDF de recuperação com QR.

![Demo do Zib: criar um cofre cifrado no browser e descarregar o cartão PDF de recuperação com QR](docs/demo-zib-web-pdf-qr.gif)

![Zib 2-of-4 family PDF demo](docs/demo-zib-2de4.gif)

## Como o protege

* **Cifrado no seu computador.** AES-256-GCM, com chaves derivadas por PBKDF2-SHA256 (600 000 iterações, sal aleatório).
  O servidor do Zib só recebe identificadores aleatórios e texto cifrado. Não consegue ler o seu cofre.
* **A frase fica fora da conversa.** As ferramentas leem e escrevem a frase de recuperação de 9 palavras e as 4 partes
  em ficheiros locais criados com permissões `0600`. Nenhuma ferramenta devolve a frase, uma parte ou a carta decifrada
  (a não ser que peça expressamente para ler a carta na conversa).
* **Abrir um cofre precisa de si.** A ferramenta `zib_open_vault` pede-lhe confirmação através do cliente MCP (*elicitation*).
  Se o cliente não souber pedir, a abertura é recusada, a menos que arranque o servidor com `ZIB_ALLOW_OPEN=1`.
* **O mesmo formato do site.** Os cofres criados aqui abrem no site e vice-versa (formato 2; os cofres antigos,
  de formato 1, continuam a abrir).
* **Sem conta.** Em vez de um captcha, guardar um cofre custa ao seu computador alguns segundos de
  prova de trabalho. Depois de guardados, os cofres não podem ser alterados e são apagados ao fim de 5 anos.
  O sítio conta só totais diários de cofres e cartões, sem saber quem os cria nem o que escrevem.

## Revisão da cifra e relatórios de segurança

A cifra do browser está neste repositório, em [`web/`](web/), para revisão independente, juntamente com o pacote Python. O código completo do sítio (Worker, página, abridor offline e testes) está em [`site/`](site/). Os problemas de segurança devem ser reportados em privado, segundo o [`SECURITY.md`](SECURITY.md). Não há recompensas pagas.

## Instalação

Requer Python 3.10 ou mais recente.

```bash
uvx zib-vault          # arranca o servidor MCP em stdio
# ou
pip install zib-vault
```

## Configuração MCP

Para clientes como o Claude Desktop ou o Cursor:

```json
{
  "mcpServers": {
    "zib": { "command": "uvx", "args": ["zib-vault"] }
  }
}
```

## Ferramentas

| Ferramenta | O que faz | Devolve |
|---|---|---|
| `zib_new_phrase` | Gera uma frase de recuperação de 9 palavras num ficheiro **novo** (0600). Copie-a para papel. | caminho |
| `zib_create_vault` | Cifra localmente uma carta (ficheiro ou texto) e anexos opcionais; com `split` escreve também 4 ficheiros de partes (quaisquer 2 abrem o cofre). Nada é enviado. | caminhos, validade |
| `zib_store_vault` | Envia o cofre cifrado (resolve a prova de trabalho em poucos segundos). | id, validade |
| `zib_vault_info` | Com a frase (ou 2 partes), verifica se o cofre existe e quando expira. Não decifra. | existe, validade |
| `zib_open_vault` | Depois da sua confirmação, decifra para uma pasta (0700, ficheiros 0600). | caminhos |

Através deste pacote, os anexos estão limitados a 3 MB no total.

## Linha de comandos

```bash
zib-vault new-phrase ~/zib/frase.txt
zib-vault create ~/zib/frase.txt ~/zib/cofre.json --letter-file carta.txt --attach foto.jpg --split-into ~/zib/partes
zib-vault store ~/zib/cofre.json
zib-vault info --phrase-file ~/zib/frase.txt
zib-vault open --part-files ~/zib/partes/zib-part-1-of-4.txt ~/zib/partes/zib-part-3-of-4.txt ~/zib/aberto
```

Depois de passar a frase para papel e de entregar as partes a pessoas de confiança, apague os ficheiros de que já não precisa.

## Modo «cofre do sistema» (opcional, experimental)

Um extra opcional guarda a frase e as partes no Porta-chaves do macOS ou no 1Password, com um nome lógico, em vez de
ficheiros. As ferramentas `zib_ks_*` só aparecem com `zib-vault mcp --keystore` (ou `ZIB_KEYSTORE=1`), nunca recebem
nem devolvem a frase e pedem confirmação humana numa janela fora do chat para criar a frase, guardar, abrir, esquecer e
fazer cópias de bots (com segredos mascarados). Sem essa janela, recusam e indicam o comando `zib-vault keystore …`.
`ZIB_ALLOW_OPEN=1` não se aplica a este modo. O formato 2, a API e o servidor não mudam.
Ainda não está na versão publicada no PyPI. Detalhes, comandos e limites em [`docs/KEYSTORE.md`](docs/KEYSTORE.md).

## Desenvolvimento

```bash
pip install -e ".[test]"
pytest                         # testes unitários, vetores cruzados e testes MCP em stdio
ZIB_E2E=1 pytest -m e2e        # fala também com o servidor de produção (guarda 2 cofres de teste pequenos)
```

Os testes com vetores cruzados confirmam que os cofres feitos pelo JavaScript do site abrem em Python e vice-versa
(`tests/vectors/`, gerados de novo com `node tests/js/make_vectors.mjs`; as frases que lá estão são dados de teste descartáveis).
Defina `ZIB_WEB_DIR` com uma cópia do código do site para correr as verificações em JavaScript e o Worker local.

`ZIB_BASE_URL` aponta o cliente para outro servidor (https, ou localhost para desenvolvimento).
O endereço antigo, https://zib-vault.hmv-pt.workers.dev, continua a funcionar e serve os mesmos cofres.
O endereço https://zib.botvow.org redireciona para https://zibvault.org.

## Licença

MIT. Ver [LICENSE](https://github.com/Santiago1971/zib/blob/main/LICENSE).

## English summary

**Zib** keeps an encrypted letter and a few small files for the people you choose, for 5 years.
`zib-vault` is its MCP server (stdio) and command-line tool. Everything is encrypted locally (AES-256-GCM,
PBKDF2-SHA256); the server only sees random ids and ciphertext. The recovery phrase and the Shamir parts stay
out of the chat: tools read and write them as `0600` files and never return them. Opening a vault requires the
human's confirmation (MCP elicitation, or `ZIB_ALLOW_OPEN=1` set by the human). Storing uses a few seconds of
proof of work instead of a captcha. **Zib is not a will and must not be used to store passwords.**

Install: `uvx zib-vault` (Python 3.10+). Tools: `zib_new_phrase`, `zib_create_vault`, `zib_store_vault`,
`zib_vault_info`, `zib_open_vault`. Website: https://zibvault.org · Source:
https://github.com/Santiago1971/zib · License: MIT.

---

Um projeto HMV · A HMV project

<img src="assets/hmv-logo.png" alt="HMV" height="24">
