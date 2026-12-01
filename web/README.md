# Cifra do sítio Zib (browser)

Esta pasta é a cifra que corre no browser em [zib.botvow.org](https://zib.botvow.org): `zib-crypto.js` e a lista de palavras portuguesa (`wordlist.js`). Está aqui para uma revisão de segurança independente e para os testes de compatibilidade com o pacote Python `zib-vault` (formato 2: AES-256-GCM, PBKDF2-SHA-256 com 600 000 iterações, frase de 9 palavras, Shamir 2-de-4).

O código é o mesmo que o sítio serve a quem abre a página. Não contém segredos do servidor. A lógica da cifra não deve ser alterada só para conveniência dos testes: os vetores determinísticos usam um fluxo de aleatoriedade fixo por fora.

## Testes

Na raiz do repositório:

```bash
python -m pip install -e ".[test]"
python -m pytest -q
npm ci --prefix web
npm test --prefix web
```

Os vetores em `tests/vectors/` (incluindo `det-f2.json`, com sal e nonce fixos) são dados de teste descartáveis, não cofres reais.
