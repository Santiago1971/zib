# Modo «cofre do sistema» do `zib-vault` (opcional, experimental)

> **Estado:** experimental, só no código deste repositório; ainda não faz parte da versão publicada no PyPI.
> O formato 2, a API v1 e o Worker **não mudam**: um cofre feito neste modo abre no site, no abridor offline e
> com o `zib-vault` normal. A versão do pacote é `0.2.0`.
>
> **Python:** o `zib-vault` exige Python 3.10 ou mais recente. O macOS pode trazer o Python 3.9.6 de origem;
> nesse caso é preciso um Python 3.10+ (por exemplo o do Homebrew ou um ambiente virtual).
>
> **Validação:** o backend Porta-chaves do macOS foi verificado num Mac real (`status`, `new-phrase`, `list`,
> `create`, `open`, `snapshot` e `forget`). O backend 1Password (`op`) só foi testado com comandos simulados (mocks).
>
> **O Zib não substitui um testamento. Não guarde palavras-passe num cofre.**

Neste modo, a frase de 9 palavras e as 4 partes ficam no **cofre do sistema** do seu computador, com um nome
lógico (`key_name`, por exemplo `familia` ou `bot-x/2026-12-17`), em vez de ficarem em ficheiros.
O agente de IA só conhece o nome lógico. A ponte lê a frase do cofre do sistema, usa-a em memória e esquece-a.

Cofres do sistema suportados na v1:

| Cofre do sistema | Como a ponte o usa |
|---|---|
| Porta-chaves do macOS | comando `security` (serviço `zib-vault`); os valores vão por *stdin* (`security -i`), nunca como argumento |
| 1Password | CLI `op` (itens com a etiqueta `zib-vault`); o item é criado a partir de um modelo JSON enviado por *stdin*. `ZIB_KS_OP_VAULT` escolhe o cofre do 1Password |

Windows (Credential Manager) e Linux (Secret Service) ficam para uma fase seguinte.
`ZIB_KS_BACKEND=macos|1password` força um deles; por omissão usa o primeiro disponível.

## Instalação e ativação

Não há dependências novas (`pip install "zib-vault[keystore]"` instala o mesmo pacote). As ferramentas
`zib_ks_*` só aparecem se o humano as ligar:

```json
{
  "mcpServers": {
    "zib": {
      "command": "uvx",
      "args": ["zib-vault", "mcp", "--keystore"],
      "env": { "ZIB_KS_ALLOWED_DIRS": "/Users/eu/Zib" }
    }
  }
}
```

(ou `ZIB_KEYSTORE=1`). As pastas permitidas também podem ficar em `~/.config/zib-vault/keystore.json`:
`{"allowed_dirs": ["~/Zib"]}`. Sem pastas permitidas, as ferramentas que leem ou escrevem ficheiros recusam.

## Ferramentas MCP

| Ferramenta | O que faz | Confirmação fora do chat |
|---|---|---|
| `zib_ks_status` | cofre do sistema em uso, se há confirmação fora do chat, pastas permitidas | não |
| `zib_ks_list` | nomes lógicos e indicações (tem frase, n.º de partes, guardado) | não |
| `zib_ks_new_phrase` | gera a frase, guarda-a no cofre do sistema e mostra-a **só ao humano** numa janela, para o cartão | **sim** |
| `zib_ks_create_vault` | sela localmente a carta e os anexos; com `split` as 4 partes vão para o cofre do sistema | não (nada sai do computador) |
| `zib_ks_store_vault` | envia para o servidor Zib (permanente) | **sim** |
| `zib_ks_vault_info` | diz se o cofre existe e quando expira | não |
| `zib_ks_open_vault` | abre para uma pasta 0700 (do servidor ou de um ficheiro local); o conteúdo **nunca** volta para o chat | **sim** |
| `zib_ks_forget` | apaga a frase e/ou as partes do cofre do sistema | **sim** |
| `zib_ks_snapshot_bot` | cópia cifrada das regras e configurações de um bot, com segredos mascarados (ver abaixo) | **sim** |

## Linha de comandos

```bash
zib-vault keystore status
zib-vault keystore new-phrase familia            # mostra a frase no terminal, para o cartão
zib-vault keystore create familia ~/Zib/familia.json --letter-file ~/Zib/carta.txt --split
zib-vault keystore store familia ~/Zib/familia.json
zib-vault keystore info familia [--parts]
zib-vault keystore open familia ~/Zib/aberto [--parts] [--vault-file ~/Zib/familia.json]
zib-vault keystore show familia [--parts]        # volta a mostrar a frase ou as partes no terminal
zib-vault keystore list
zib-vault keystore forget familia [--what all|phrase|parts]
zib-vault keystore snapshot bot-x/2026-12-17 ~/Zib/bot-x.json ~/Zib/bot-x/AGENTS.md ~/Zib/bot-x/config [--store]
```

Na linha de comandos, a confirmação e a frase usam o terminal (`/dev/tty`): o humano escreve o nome lógico para
confirmar. A saída normal (JSON) nunca tem a frase, as partes nem o conteúdo.

## Regras de segurança

* **Confirmação humana fora do chat, obrigatória.** Criar frase, guardar no servidor, abrir, esquecer e cópias de bots
  pedem confirmação numa janela nativa do macOS (`osascript`), nunca numa mensagem do chat. Se o servidor MCP não tiver
  forma de a pedir (por exemplo em Linux ou por SSH), estas ferramentas **recusam** e indicam o comando da linha de
  comandos equivalente. A *elicitation* do cliente MCP é só uma camada extra e não chega sozinha.
* **`ZIB_ALLOW_OPEN=1` não se aplica** a este modo, e não há nenhuma variável de ambiente que desligue a confirmação.
* **O texto da confirmação é gerado pela ponte** a partir de frases fixas; nomes de ficheiros e caminhos aparecem entre
  aspas, com quebras de linha, caracteres de controlo e de direção (bidi) substituídos, para que um nome de ficheiro não
  consiga fingir outra mensagem.
* **Pastas permitidas.** Caminhos fora das pastas definidas pelo humano, ligações simbólicas abaixo delas e pastas como
  `~/.ssh`, `~/.gnupg`, `~/.aws`, `~/Library/Keychains` e as do 1Password são recusados.
* **Nada de segredos em ficheiros nem em registos.** A frase e as partes não são escritas no disco por este modo, não são
  passadas como argumento de comandos e não aparecem nos registos (só a ação e o nome lógico).
* **Um cofre por frase.** Um cofre guardado não muda; para uma versão nova use um nome lógico novo.

### Limite honesto

Se o agente tiver uma *shell* na mesma conta e o cofre do sistema estiver desbloqueado sem pedir confirmação por leitura,
um agente enganado ou malicioso pode tentar ler o cofre do sistema por fora da ponte, ou alterar a configuração das pastas
permitidas. A proteção real contra isso é a confirmação imposta pelo próprio sistema (Porta-chaves com controlo de acesso,
desbloqueio do 1Password com biometria). A ponte protege do uso distraído e da injeção de instruções pelo canal MCP, não de um
agente com *shell* e más intenções. Na v1 os itens do Porta-chaves usam o controlo de acesso por omissão do macOS.

## Cópias de bots (`zib_ks_snapshot_bot`)

Guarda uma cópia cifrada das instruções, regras e configurações de um bot, para o recuperar ou levar para outro sítio.

* Recebe ficheiros ou pastas (sem seguir ligações simbólicas, sem `.git` nem `node_modules`), dentro das pastas permitidas.
* **Mascara os segredos** (opção a): tokens conhecidos (GitHub, AWS, Slack, Google, Stripe, npm, PyPI, Telegram, chaves
  `sk-`/`xai-`, JWT), chaves privadas PEM, palavras-passe em URLs, cabeçalhos `Authorization`, valores de nomes como
  `password`, `token`, `api_key`, `client_secret`, todos os valores de ficheiros `.env` e cadeias com ar aleatório.
  Cada segredo é trocado por `[ZIB-MASKED #n: tipo; value not stored, see zib-manifest.json]`. Os valores **não**
  ficam no cofre; referências como `${VAR}` ou `op://…` mantêm-se.
* Deixa de fora ficheiros que parecem chaves ou códigos (`id_rsa`, `*.pem`, `*.key`, `*2fa*`, ficheiros de frase e partes do
  Zib) e ficheiros binários.
* Junta `zib-manifest.json` **dentro do conteúdo cifrado**: nome do bot, data, versão anterior, lista de ficheiros
  (com SHA-256 do texto mascarado), ficheiros deixados de fora e, para cada segredo, onde estava (ficheiro, linha, nome).
* Cria sempre uma **frase nova** e um **cofre novo** por versão (`bot-x/AAAA-MM-DD`), sela no formato 2 e grava um ficheiro
  local; com `store` também envia para o servidor Zib.

## English (short)

Optional, experimental keystore mode: the recovery phrase and parts live in the macOS Keychain or 1Password under a
`key_name`; `zib_ks_*` tools (enabled with `zib-vault mcp --keystore` or `ZIB_KEYSTORE=1`) never receive or return them.
Creating a phrase, storing, opening, forgetting and bot snapshots need an out-of-band confirmation (native macOS dialog);
without one they refuse and point to `zib-vault keystore …`. `ZIB_ALLOW_OPEN=1` does not apply. Paths are limited to folders
the human allows. Bot snapshots mask secrets and add an encrypted manifest. Format 2, the API and the server are unchanged.
`zib-vault` requires Python 3.10 or newer (macOS may ship Python 3.9.6). The macOS Keychain backend was verified on a
real Mac (`status`, `new-phrase`, `list`, `create`, `open`, `snapshot` and `forget`). The 1Password (`op`) backend was
only tested with simulated commands (mocks). The package version is `0.2.0`.
