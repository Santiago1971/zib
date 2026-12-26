# Especificação do formato de cofres Zib (formato 2, e formato 1 só leitura)

Esta especificação descreve, só a partir do código real, como está guardado um cofre Zib e como o abrir
sem o site `zib.botvow.org`. Foi escrita a partir de `public/zib-crypto.js`, `public/wordlist.js`,
`public/app.js` (botão «Descarregar uma cópia») e `worker/worker.js` (validação do registo).
O desencriptador independente `zib_decrypt.py` foi escrito de raiz a partir deste texto.

Versão verificada (26/12/2026):

| Ficheiro | SHA-256 |
|---|---|
| `public/zib-crypto.js` | `70833f9c6d2c3b0037ba4a7eefb05168e66e1e25754de7a91f674f8d59d4728b` |
| `public/wordlist.js` | `4c16b1d7528c873a999dc9b6a3bdd5d413fae60edb8702cf8b4cf588d639d2f8` |
| `public/zib-abrir-offline.html` | `bf63a70887fb70ac1ae43656dda5bd826a4d70e5976aed8d5099c3470654775b` |
| `wordlist-pt.txt` (2048 palavras, uma por linha, extraída de `wordlist.js`) | `2685e9c194c82ae67e10ba59d9ea5345a23dc093e92276fc5361f6667d79cd3f` |

Estes três ficheiros do site são iguais, byte a byte, aos servidos em `https://zib.botvow.org` e aos do
repositório `Santiago1971/zib` (`main`, commit `9500e8e`: `site/public/`, `site/offline/` e `web/`).

O Zib é gratuito, sem conta. O conteúdo é cifrado no browser; o servidor só guarda dados cifrados.
O Zib não guarda palavras-passe e não substitui um testamento.

## 1. Onde está o cofre

- No servidor, o registo cifrado é guardado sob um **id de procura** (secção 6). Para o ler é preciso o site ou a API.
- A **cópia descarregada** (`zib-copia.zip`, botão da página depois de abrir o cofre) é um ZIP sem compressão com:
  - `zib-carta.txt`: a carta **em claro** (UTF-8);
  - `zib-registo.json`: o registo cifrado, tal como está no servidor.
- O abridor `zib-abrir-offline.html` abre `zib-registo.json` (ou a resposta `{"ok":true,"record":{...}}` da API) no browser.
- `zib_decrypt.py` aceita `zib-registo.json`, `zib-copia.zip` ou a resposta da API. Com o ZIP, confirma também se a carta em claro coincide com a carta cifrada.

Para abrir daqui a 10–20 anos é preciso guardar: a cópia (`zib-copia.zip` ou `zib-registo.json`) **e** a frase de 9 palavras
(ou 2 das 4 partes). Sem a frase ou sem 2 partes, o registo não abre. A carta em claro dentro do ZIP só existe se a cópia
foi descarregada depois de o cofre ter sido aberto.

## 2. Registo (formato 2)

JSON UTF-8:

```json
{
  "v": 2,
  "fmt": 2,
  "expiresAt": "2031-12-26T12:00:00.000Z",
  "body":  { "iv": "<base64, 12 bytes>", "ct": "<base64, texto cifrado + etiqueta de 16 bytes>" },
  "wraps": {
    "frase":  { "iv": "...", "ct": "...", "kdf": { "alg": "PBKDF2-SHA256", "iter": 600000, "salt": "<base64, 16 bytes>" } },
    "partes": { "iv": "...", "ct": "...", "kdf": { "alg": "PBKDF2-SHA256", "iter": 600000, "salt": "<base64, 16 bytes>" } }
  }
}
```

- `wraps.partes` só existe se o dono escolheu a partilha 2 de 4.
- `expiresAt` é a data de validade (criação + 5 anos), em ISO 8601 UTC, como `Date.prototype.toISOString()`.
- Base64 é o padrão, com `=`.
- Todos os `iv` têm 12 bytes aleatórios.
- O servidor só aceita escritas com `v = 2`, `fmt = 2`, sem outros campos, `iter` entre 600 000 e 10 000 000 e sal de 16 a 64 bytes.
  O cliente, ao ler, aceita `1 <= iter <= 10 000 000`.
- O registo **não** contém a frase, as partes, o id nem a carta em claro.

## 3. Conteúdo

`body` é o JSON UTF-8 de:

```json
{ "carta": "texto da carta", "ficheiros": [ { "nome": "ficheiro.pdf", "tipo": "application/pdf", "dados": "<base64>" } ] }
```

cifrado com **AES-256-GCM** com uma chave aleatória de 32 bytes, a **DEK**.
Dados associados (AAD), em UTF-8:

```
zib/f2/conteudo|[2,2,"<expiresAt>"]
```

O array é `JSON.stringify([2, 2, expiresAt])`: sem espaços. `ficheiros` pode ser uma lista vazia.

## 4. Embrulho da DEK

A DEK é cifrada (embrulhada) com **AES-256-GCM** por uma chave de embrulho (**KEK**) de 32 bytes:

- `wraps.frase`: KEK = PBKDF2-HMAC-SHA-256(segredo da frase, sal do embrulho, `iter`, 32 bytes).
- `wraps.partes`: KEK = PBKDF2-HMAC-SHA-256(segredo das partes, sal do embrulho, `iter`, 32 bytes).

AAD do embrulho, em UTF-8:

```
zib/f2/dek|[2,2,"<expiresAt>","<frase|partes>","PBKDF2-SHA256",<iter>,"<salt base64>"]
```

O `salt` entra no AAD **como a string base64 guardada**, não como bytes. O AAD liga a versão, o formato, a validade,
o tipo de acesso e os parâmetros do KDF: alterar qualquer um deles faz falhar a verificação da etiqueta GCM.

O texto cifrado do embrulho tem 32 + 16 = 48 bytes.

## 5. Frase de 9 palavras

- Lista: BIP39 **portuguesa**, 2048 palavras, só letras `a-z`, por ordem alfabética (`wordlist-pt.txt`). É a mesma em todas as línguas da interface.
- Normalização do texto escrito: minúsculas, Unicode NFKD, remoção dos acentos combinantes (U+0300–U+036F),
  separação por qualquer sequência de caracteres fora de `a-z`.
- As palavras 1 a 8 são 8 × 11 = 88 bits aleatórios (11 bytes).
- A palavra 9 é de **verificação**: os 11 bits mais altos de `SHA-256("zib/f2/frase" || 11 bytes)`,
  isto é `(h[0] << 3) | (h[1] >> 5)`, usados como índice na lista. Não acrescenta nem retira entropia;
  deteta um erro de cópia com probabilidade 2047/2048.
- Uma frase de 8 palavras é tratada como formato 1 (secção 9). Outro número de palavras é recusado.
- **Segredo da frase**: as 9 palavras normalizadas, unidas por um espaço simples, em UTF-8 (inclui a palavra 9).

## 6. Id de procura

Não é preciso para abrir uma cópia, mas faz parte do formato:

- frase: `hex(SHA-256(PBKDF2-SHA256(segredo da frase, "zib/f2/id/frase", 600000, 32 bytes)))`, primeiros 40 caracteres hexadecimais;
- partes: igual, com o segredo das partes e o sal `"zib/f2/id/partes"`.

## 7. Partilha 2 de 4 (Shamir)

- Segredo `S`: 16 bytes aleatórios. **Segredo das partes**: `S` em hexadecimal minúsculo (32 caracteres ASCII).
- Shamir com limiar 2 e 4 partes, **byte a byte**, em GF(2^8) com o polinómio 0x11B (o do AES), gerador 2.
  Para cada byte, `f(x) = S[i] XOR c[i]·x`, com `c[i]` aleatório. Pontos `x = 1, 2, 3, 4`.
- Reconstrução: interpolação de Lagrange em `x = 0` com as 2 partes. Duas partes com o mesmo `x` são recusadas.
- Cada parte é escrita em **13 palavras**:
  - 17 bytes = `[0x10 | x]` + os 16 bytes `y`;
  - seguidos de 7 bits de verificação: os 7 bits mais altos de `SHA-256("zib/f2/parte" || 17 bytes)`, isto é `h[0] >> 1`;
  - 17 × 8 + 7 = 143 bits = 13 × 11 bits = 13 palavras.
- Leitura: 13 palavras → 143 bits; os primeiros 136 bits são os 17 bytes; os últimos 7 são a verificação.
  `x = b[0] & 0x0F` tem de estar entre 1 e 4; `hi = b[0] >> 4` tem de ser 0 ou 1. `hi = 1` é formato 2 e exige a verificação;
  `hi = 0` é uma parte antiga de formato 1 (sem verificação).
- Duas partes de formatos diferentes são recusadas.
- Uma parte sozinha pode ser verificada (palavras, índice, verificação), mas não revela nada sobre `S` nem abre o cofre.

Reconstrução independente, sem ficheiro de cofre:

```bash
python3 zib_decrypt.py --reconstruir-partes --parte "13 palavras ..." --parte "13 palavras ..."
```

`--reconstruir-partes` valida as duas partes (13 palavras BIP39 portuguesas, índice `x` = 1..4, 7 bits de
verificação SHA-256 nas partes de formato 2), recusa índices duplicados e formatos mistos, reconstrói `S`
por interpolação de Lagrange em GF(2^8) com o polinómio 0x11B, e imprime os índices e `S` em hexadecimal
minúsculo (32 caracteres). Também aceita `--parte-ficheiro` duas vezes. Não é preciso o registo cifrado.

### Vetor Shamir 2-de-4 (`vectors/v3-shamir-2de4/`)

Dados de teste descartáveis, gerados pelo código JavaScript do site. As 4 partes:

| Parte | x | 13 palavras |
|---|---|---|
| 1 | 1 | `anel sulfato congelar operador jazida eliminar babosa briga gaveta namoro infestar traseiro pescado` |
| 2 | 2 | `apanhado avisar ditador admirar terno sondar alecrim clero tarefa puxador acolhida lealdade samurai` |
| 3 | 3 | `apertada xeretar morcego laranja pudim turma adesivo argola lucro tabuada ironizar pintar vacina` |
| 4 | 4 | `aposta cebola cacau endeusar camada judeu bengala equipar sacudir setembro afrontar guincho nutrir` |

Os 6 pares reconstroem o mesmo `S` de 16 bytes, em hexadecimal minúsculo:

| Par | Segredo `S` |
|---|---|
| 1 e 2 | `802f4d925a6e8f44c8370170b401eeb9` |
| 1 e 3 | `802f4d925a6e8f44c8370170b401eeb9` |
| 1 e 4 | `802f4d925a6e8f44c8370170b401eeb9` |
| 2 e 3 | `802f4d925a6e8f44c8370170b401eeb9` |
| 2 e 4 | `802f4d925a6e8f44c8370170b401eeb9` |
| 3 e 4 | `802f4d925a6e8f44c8370170b401eeb9` |

Casos de rejeição neste modo: a mesma parte duas vezes (índice duplicado); uma palavra alterada, de modo
que os 7 bits de verificação SHA-256 deixam de bater; apenas 1 parte; uma parte com um número de palavras
diferente de 13.

## 8. Passos para abrir

1. Ler o registo (JSON, ou `zib-registo.json` dentro do ZIP).
2. Com a frase: normalizar, confirmar 9 palavras e a palavra de verificação. Segredo = as 9 palavras unidas por espaços. Acesso = `frase`.
   Com partes: ler as 2 partes, confirmar formato igual e `x` diferente, reconstruir `S`, segredo = hex(`S`). Acesso = `partes`.
3. KEK = PBKDF2 a partir do segredo e de `wraps.<acesso>.kdf`.
4. Abrir `wraps.<acesso>` com a KEK e o AAD do embrulho → DEK (32 bytes).
5. Abrir `body` com a DEK e o AAD do conteúdo → JSON com a carta e os ficheiros.
6. Se a etiqueta GCM falhar: a frase ou as partes não são deste cofre, ou o registo foi alterado.

## 9. Formato 1 (só leitura)

Registos antigos, sem o campo `fmt`, criados até 29/11/2026:

- frase de 8 palavras, sem palavra de verificação;
- KEK = primeiros 32 bytes de PBKDF2-SHA256(segredo, `"zib-v2/frase"` ou `"zib-v2/partes"`, 600 000, 64 bytes);
- AAD fixo: `zib-v2/dek` no embrulho e `zib-v2/conteudo` no conteúdo;
- partes de formato 1: primeiro byte = `x` (1..4), sem o nibble `0x10`, e 7 bits finais a zero;
- o segredo da frase são as 8 palavras normalizadas unidas por espaços; o das partes é hex(`S`).

`zib_decrypt.py` também abre este formato. O servidor já não aceita escritas novas em formato 1.

## 10. Abrir daqui a 10–20 anos sem o site

- Só se usam algoritmos públicos e normalizados: PBKDF2-HMAC-SHA-256, AES-256-GCM, SHA-256, Shamir em GF(2^8), JSON, Base64 e ZIP.
  Existem em bibliotecas de muitas linguagens e devem continuar disponíveis.
- Não é preciso rede, conta, servidor nem o código JavaScript do site.
- Esta pasta junta a especificação, a lista de palavras, vetores gerados pelo código real do site e uma segunda implementação
  independente, em Python, que abre esses vetores. Qualquer pessoa pode reescrever o desencriptador noutra linguagem a partir da especificação
  e confirmar o resultado com os vetores.
- Limite honesto: se a frase se perder e não houver 2 partes, ninguém consegue abrir o registo cifrado. Nesse caso, só a carta em claro
  de uma cópia ZIP descarregada depois de abrir o cofre continua legível.

## English summary

A Zib format 2 record is JSON: `{v:2, fmt:2, expiresAt, body:{iv,ct}, wraps:{frase:{iv,ct,kdf:{alg,iter,salt}}, partes?}}`.
`body` is AES-256-GCM of the UTF-8 JSON `{carta, ficheiros:[{nome,tipo,dados(base64)}]}` under a random 32-byte DEK,
with AAD `zib/f2/conteudo|[2,2,"<expiresAt>"]`. Each wrap encrypts the DEK with AES-256-GCM under a KEK =
PBKDF2-HMAC-SHA-256(secret, salt, iter, 32 bytes), AAD
`zib/f2/dek|[2,2,"<expiresAt>","<frase|partes>","PBKDF2-SHA256",<iter>,"<salt base64>"]`.
The phrase secret is the 9 normalized Portuguese BIP39 words joined by single spaces; word 9 is the top 11 bits of
`SHA-256("zib/f2/frase" || 11 entropy bytes)`. With the optional split, a random 16-byte `S` is shared 2-of-4 byte-wise
over GF(2^8) (polynomial 0x11B), x = 1..4; each share is 13 words encoding `[0x10|x] || y` (17 bytes) plus 7 check bits
(`SHA-256("zib/f2/parte" || 17 bytes)[0] >> 1`); the shares secret is lowercase hex of `S`.
The downloadable copy `zib-copia.zip` holds plaintext `zib-carta.txt` and encrypted `zib-registo.json`.
`zib_decrypt.py` is an independent Python implementation of this specification.
`--reconstruir-partes --parte ... --parte ...` reconstructs the 16-byte Shamir secret from any two shares
without a vault file, and prints the share indices and the secret as 32 lowercase hex characters.
In `vectors/v3-shamir-2de4/`, all six pairs reconstruct `802f4d925a6e8f44c8370170b401eeb9`.
