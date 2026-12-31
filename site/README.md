# Sítio Zib (Worker + página)

Esta pasta é o código completo do sítio [zibvault.org](https://zibvault.org): o Cloudflare Worker (`worker/worker.js`), a página estática (`public/`), o abridor offline (`offline/`) e os testes (`tests/`). Está publicada para a revisão de segurança independente e para quem quiser confirmar que o sítio faz o que diz.

Não contém segredos: o segredo do Turnstile e o da prova de trabalho da API ficam fora do repositório, e o id do namespace KV aparece como `<ZIB_KV_NAMESPACE_ID>`. A chave pública (site key) do Turnstile no `index.html` é pública por natureza.

## Testes

Só precisam de Node.js 22 (sem dependências):

```bash
npm test --prefix site
```

O comando gera primeiro o pacote (`scripts/build.mjs`) e corre os ficheiros de teste em série, para nenhum teste ler `deploy/worker.js` enquanto outro o reescreve.

Cobrem a cifra (AES-GCM, Shamir 2-de-4, formato 2, abertura do formato 1), as validações do Worker, a falha fechada sem segredos nem limites, os cabeçalhos de segurança (CSP, nosniff, X-Frame-Options, Referrer-Policy), o SRI, as três línguas, a API v1 com prova de trabalho, o abridor offline (incluindo a verificação de 1 parte sozinha, sem rede), a demonstração local, o guia imprimível `/guia`, a página de transparência `/como-funciona`, a lista A4 `/checklist`, as etiquetas A4 `/envelopes`, a folha de emergência `/emergencia`, o hub `/kit`, a página de abertura rápida `/abrir`, a verificação local de 1 parte sozinha, `llms.txt`, o manifesto MCP e os contadores agregados.

## Confirmar que a produção serve este código

```bash
for f in zib-crypto.js wordlist.js app.js i18n.js; do
  curl -s https://zibvault.org/$f | cmp - site/public/$f && echo "$f igual"
done
```

O `index.html` servido tem `integrity` (SRI, sha384) para os ficheiros próprios; `node site/scripts/sri.mjs` recalcula-os.

## Contadores agregados

O Worker guarda só totais por dia (**UTC**) numa chave `stats:AAAA-MM-DD` do KV já existente (`ZIB_KV`). Não é preciso criar recurso nem binding novo. Lista fechada de eventos: `vault_saved` (cofre guardado ao carregar em Guardar, excepto a carta de exemplo inalterada), `card_shown`, `card_printed`, `card_downloaded`, `opened` (abertura bem-sucedida em `/abrir`). A página envia só o nome do evento em `POST /api/count`, sem cookies (`credentials: 'omit'`). Bots e pedidos sem cabeçalhos típicos de browser são ignorados; o user-agent não é gravado. `GET /stats.json` devolve `{ timezone, events, days }` só de leitura. Sem IP, cookies, texto, referrer, fragmentos, identificadores ou hora exacta. Se o KV falhar ou faltar, o sítio continua a funcionar. Ver `countEvents` e `readStats` em `worker/worker.js` e `tests/stats.test.mjs`. A página `/privacidade` explica isto em PT, EN e FR.

## Correr localmente

O abridor offline descarregável (`/zib-abrir-offline.html`) é gerado por `node scripts/make-offline.mjs` e também pelo `build.mjs`. Abre o registo cifrado e verifica 1 parte sozinha, nas três línguas, sem rede. O guia imprimível está em `/guia` (e `/guia.html`). A página de transparência está em `/como-funciona` (e `/como-funciona.html`). A lista A4 para preparar a carta está em `/checklist` (e `/checklist.html`). As etiquetas A4 para os 4 envelopes das partes estão em `/envelopes` (e `/envelopes.html`). A folha de emergência, para quem recebeu um envelope, está em `/emergencia` (e `/emergencia.html`). O kit familiar em 4 passos está em `/kit` (e `/kit.html`). A abertura rápida, pensada para um familiar, está em `/abrir` (e `/abrir.html`). A privacidade está em `/privacidade` (e `/privacidade.html`). Os totais diários estão em `/stats.json`. `llms.txt` e `/.well-known/mcp.json` descrevem o sítio e o servidor MCP para agentes.

```bash
cd site && npm run dev   # http://localhost:8787, KV e limites em memória (ZIB_DEV=1 só aqui)
```
