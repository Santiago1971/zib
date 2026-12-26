# Zib — prova verificável offline

Esta pasta mostra que um cofre Zib se abre sem o site `zib.botvow.org`, com uma ferramenta independente.
Tudo corre localmente, sem rede. O Zib é gratuito e sem conta; não guarda palavras-passe e não substitui um testamento.

## Conteúdo

| Ficheiro | Para que serve |
|---|---|
| `SPEC.md` | Especificação do formato do cofre (formato 2 e formato 1 só leitura), com resumo em inglês. |
| `zib_decrypt.py` | Desencriptador independente em Python, escrito de raiz a partir da `SPEC.md`. Inclui `--reconstruir-partes` para Shamir 2-de-4. |
| `wordlist-pt.txt` | As 2048 palavras da lista BIP39 portuguesa, uma por linha. |
| `vectors/` | Vetores de teste gerados pelo código JavaScript real do site, com dados fictícios, e `manifest.json` com os SHA-256. |
| `gerar_vetores.mjs` | Gera de novo os vetores com `public/zib-crypto.js` (precisa de Node.js). |
| `test_offline_verify.py` | Testes: prova cruzada JavaScript → Python, vetores, 6 combinações das partes, `--reconstruir-partes` e casos negativos. |

## O que é preciso

- Python 3.9 ou mais recente.
- O pacote `cryptography` (AES-256-GCM): `python3 -m pip install cryptography`.
- Node.js só para os testes que geram cofres novos e para `gerar_vetores.mjs`.

## Abrir um cofre

Com a frase de 9 palavras (lida de um ficheiro, para não ficar no histórico da linha de comandos):

```bash
python3 zib_decrypt.py zib-copia.zip --frase-ficheiro frase.txt --saida aberto
python3 zib_decrypt.py zib-registo.json --frase-ficheiro frase.txt --saida aberto
```

Com 2 das 4 partes:

```bash
python3 zib_decrypt.py zib-copia.zip --parte-ficheiro parte-a.txt --parte-ficheiro parte-b.txt --saida aberto
```

A pasta `aberto` fica com `zib-carta.txt` e os anexos. Sem `--saida`, a carta aparece no ecrã.
Também se pode usar `--frase "..."` ou `--parte "..."`, ou omitir a frase para a escrever sem a mostrar.

Só verificar, sem abrir:

```bash
python3 zib_decrypt.py --verificar-frase "nove palavras ..."
python3 zib_decrypt.py --verificar-parte "treze palavras ..."
```

Reconstruir o segredo Shamir 2-de-4 a partir de 2 partes, sem ficheiro de cofre:

```bash
python3 zib_decrypt.py --reconstruir-partes --parte "treze palavras ..." --parte "treze palavras ..."
python3 zib_decrypt.py --reconstruir-partes --parte-ficheiro parte-a.txt --parte-ficheiro parte-b.txt
```

O comando valida cada parte (13 palavras da lista BIP39 portuguesa, índice `x` entre 1 e 4, 7 bits de
verificação SHA-256), recusa índices duplicados e formatos mistos, reconstrói o segredo de 16 bytes por
interpolação de Lagrange em GF(2^8) com o polinómio 0x11B, e imprime os índices das partes e o segredo
em hexadecimal minúsculo (32 caracteres), o mesmo valor que o Zib usa como segredo das partes.

Códigos de saída: 0 aberto; 2 uso inválido; 3 frase ou parte inválida (palavra desconhecida, número de palavras,
verificação, partes repetidas); 4 não abre (frase ou partes erradas, ou registo alterado); 5 ficheiro do cofre inválido.

## Experimentar com os vetores

```bash
python3 zib_decrypt.py vectors/v1-carta/zib-copia.zip --frase-ficheiro vectors/v1-carta/frase.txt --saida /tmp/zib-v1
python3 zib_decrypt.py vectors/v3-shamir-2de4/zib-registo.json --parte-ficheiro vectors/v3-shamir-2de4/parte-1.txt --parte-ficheiro vectors/v3-shamir-2de4/parte-4.txt --saida /tmp/zib-v3
python3 zib_decrypt.py --reconstruir-partes --parte-ficheiro vectors/v3-shamir-2de4/parte-1.txt --parte-ficheiro vectors/v3-shamir-2de4/parte-4.txt
```

No vetor `vectors/v3-shamir-2de4/`, as 4 partes são dados de teste descartáveis:

| Parte | Índice | 13 palavras |
|---|---|---|
| 1 | 1 | `anel sulfato congelar operador jazida eliminar babosa briga gaveta namoro infestar traseiro pescado` |
| 2 | 2 | `apanhado avisar ditador admirar terno sondar alecrim clero tarefa puxador acolhida lealdade samurai` |
| 3 | 3 | `apertada xeretar morcego laranja pudim turma adesivo argola lucro tabuada ironizar pintar vacina` |
| 4 | 4 | `aposta cebola cacau endeusar camada judeu bengala equipar sacudir setembro afrontar guincho nutrir` |

Os 6 pares (1+2, 1+3, 1+4, 2+3, 2+4, 3+4) reconstroem o mesmo segredo de 16 bytes:

```
802f4d925a6e8f44c8370170b401eeb9
```

Casos de rejeição: a mesma parte repetida; uma palavra alterada (a verificação SHA-256 falha); apenas 1 parte;
número de palavras diferente de 13.

## Correr os testes

```bash
cd offline-verify
python3 -m unittest -v test_offline_verify
```

## Relação com `zib-abrir-offline.html`

`zib-abrir-offline.html` já abre um registo sem o site, no browser, mas incorpora o **mesmo** código JavaScript do site.
Esta pasta acrescenta a especificação escrita, vetores com hashes e uma implementação **noutra linguagem**, que não partilha código
com o site. Se um erro existisse no JavaScript, a comparação entre as duas implementações mostrava-o.
