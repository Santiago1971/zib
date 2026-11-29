# Zib — MCP server (`zib-vault`)

<!-- mcp-name: io.github.Santiago1971/zib -->

> **Beta.** Zib is new and still being reviewed. Keep your own copies of anything important.
>
> **Zib is not a will** and has no legal value. **Do not store passwords**, PINs or access codes in a vault.

[Zib](https://zib-vault.hmv-pt.workers.dev) keeps an encrypted letter and a few small files for the people you
choose, for 5 years. This package lets an AI agent (through MCP) or you (through the command line) create,
store and open Zib vaults. It is free and needs no account.

## How it protects you

* **Encrypted on your computer.** AES-256-GCM, keys from PBKDF2-SHA256 (600,000 iterations, random salt).
  The Zib server only ever receives random-looking ids and ciphertext. It cannot read your vault.
* **The phrase stays out of the chat.** Tools read and write the 9-word recovery phrase and the 4 parts in
  local files created with mode `0600`. No tool returns the phrase, a part, or the decrypted letter
  (unless you explicitly ask to read the letter in the chat).
* **Opening needs you.** `zib_open_vault` asks you to confirm through your MCP client (elicitation). If your
  client cannot ask, opening is refused unless you start the server with `ZIB_ALLOW_OPEN=1`.
* **Same format as the website.** Vaults made here open on the website and vice versa
  (format 2; older format-1 vaults can still be opened).
* **No account, no tracking.** Instead of a captcha, storing a vault costs your computer a few seconds of
  proof of work. Vaults cannot be changed after they are stored and are deleted after 5 years.

## Install

Requires Python 3.10+.

```bash
uvx zib-vault          # runs the MCP server on stdio
# or
pip install zib-vault
```

MCP client configuration (Claude Desktop, Cursor, …):

```json
{
  "mcpServers": {
    "zib": { "command": "uvx", "args": ["zib-vault"] }
  }
}
```

## Tools

| Tool | What it does | Returns |
|---|---|---|
| `zib_new_phrase` | Generates a 9-word recovery phrase into a **new** file (0600). Copy it onto paper. | path |
| `zib_create_vault` | Encrypts a letter (file or text) and optional attachments locally; with `split` also writes 4 part files (any 2 open the vault). Nothing is uploaded. | paths, expiry |
| `zib_store_vault` | Uploads the encrypted vault (solves the proof of work, a few seconds). | id, expiry |
| `zib_vault_info` | Checks with the phrase (or 2 parts) whether a vault exists and when it expires. Does not decrypt. | exists, expiry |
| `zib_open_vault` | After your confirmation, decrypts into a folder (0700, files 0600). | paths |

Attachments are limited to 3 MB in total through this package.

## Command line

```bash
zib-vault new-phrase ~/zib/phrase.txt
zib-vault create ~/zib/phrase.txt ~/zib/vault.json --letter-file letter.txt --attach photo.jpg --split-into ~/zib/parts
zib-vault store ~/zib/vault.json
zib-vault info --phrase-file ~/zib/phrase.txt
zib-vault open --part-files ~/zib/parts/zib-part-1-of-4.txt ~/zib/parts/zib-part-3-of-4.txt ~/zib/opened
```

After writing the phrase on paper and giving the parts to people you trust, delete the files you no longer need.

## Development

```bash
pip install -e ".[test]"
pytest                         # unit, cross-vector and MCP stdio tests
ZIB_E2E=1 pytest -m e2e        # also talks to the production server (stores 2 small test vaults)
```

Cross-vector tests check that vaults made by the website's JavaScript open in Python and the other way round
(`tests/vectors/`, regenerated with `node tests/js/make_vectors.mjs`; the phrases in them are throwaway test data).
Set `ZIB_WEB_DIR` to a checkout of the website to run the live JavaScript checks and the local Worker.

`ZIB_BASE_URL` points the client at another server (https, or localhost for development).

## License

MIT. See [LICENSE](LICENSE).
