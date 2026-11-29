"""Drives the real stdio MCP server with the official SDK client, against the Worker code running locally."""
import json
import os
import stat
import sys

import anyio
import pytest
from mcp import ClientSession, types
from mcp.client.stdio import StdioServerParameters, stdio_client

from zib_vault import crypto as Z

TOOLS = {"zib_new_phrase", "zib_create_vault", "zib_store_vault", "zib_vault_info", "zib_open_vault"}


def mode(p):
    return stat.S_IMODE(os.stat(p).st_mode)


def call(url, steps, elicit=None, extra_env=None):
    """Run `steps(session)` inside a fresh stdio session."""
    async def main():
        params = StdioServerParameters(command=sys.executable, args=["-m", "zib_vault"],
                                       env={**os.environ, "ZIB_BASE_URL": url, **(extra_env or {})})
        async with stdio_client(params) as (r, w):
            async with ClientSession(r, w, elicitation_callback=elicit) as s:
                await s.initialize()
                return await steps(s)
    return anyio.run(main)


def payload(res: types.CallToolResult) -> dict:
    assert not res.is_error, res.content
    text = "".join(c.text for c in res.content if c.type == "text")
    return res.structured_content or json.loads(text)


def test_full_flow_through_mcp(dev_server, tmp_path):
    seen_prompts = []

    async def accept(ctx, params):
        seen_prompts.append(params.message)
        return types.ElicitResult(action="accept", content={"confirm": True})

    letter = tmp_path / "letter-in.txt"; letter.write_text("Para a minha família: as fotos estão no álbum azul.")
    att = tmp_path / "receita.txt"; att.write_bytes(b"bacalhau com natas\n")
    phrase_file, vault_file, parts = tmp_path / "phrase.txt", tmp_path / "vault.json", tmp_path / "parts"
    transcript = []

    async def steps(s):
        names = {t.name for t in (await s.list_tools()).tools}
        assert names == TOOLS
        async def tool(name, args):
            res = await s.call_tool(name, args); transcript.append(json.dumps([c.model_dump() for c in res.content]))
            return payload(res)
        r = await tool("zib_new_phrase", {"phrase_file": str(phrase_file)})
        assert r["words"] == 9
        r = await tool("zib_create_vault", {"phrase_file": str(phrase_file), "out_file": str(vault_file),
                                           "letter_file": str(letter), "attachments": [str(att)], "split": True, "parts_dir": str(parts)})
        assert len(r["part_files"]) == 4 and r["stored"] is False
        r = await tool("zib_store_vault", {"vault_file": str(vault_file)})
        assert r["stored"] and r["accesses"] == ["frase", "partes"]
        info = await tool("zib_vault_info", {"phrase_file": str(phrase_file)})
        assert info["exists"] and info["format"] == 2 and info["vault_id"] == r["vault_id"]
        o = await tool("zib_open_vault", {"out_dir": str(tmp_path / "opened"), "part_files": r2parts()})
        assert o["opened"] and "letter" not in o
        return o

    def r2parts():
        return [str(parts / "zib-part-2-of-4.txt"), str(parts / "zib-part-4-of-4.txt")]

    o = call(dev_server, steps, elicit=accept)
    assert seen_prompts and "decrypt" in seen_prompts[0]
    assert (tmp_path / "opened" / "letter.txt").read_text() == letter.read_text()
    assert (tmp_path / "opened" / "receita.txt").read_bytes() == att.read_bytes()
    for p in [phrase_file, vault_file, *parts.iterdir(), *(tmp_path / "opened").iterdir()]:
        assert mode(p) == 0o600, p
    assert mode(tmp_path / "opened") == 0o700 and mode(parts) == 0o700
    # Nothing secret ever reached the chat: no phrase word sequence, no part, no letter text.
    phrase = phrase_file.read_text().strip()
    assert len(transcript) == 5
    for secret in [phrase, *[p.read_text().strip() for p in parts.iterdir()], letter.read_text()]:
        assert all(secret not in t for t in transcript)


def test_transcript_never_contains_secrets(dev_server, tmp_path):
    out = []

    async def accept(ctx, params):
        return types.ElicitResult(action="accept", content={"confirm": True})

    async def steps(s):
        for name, args in [
            ("zib_new_phrase", {"phrase_file": str(tmp_path / "p.txt")}),
            ("zib_create_vault", {"phrase_file": str(tmp_path / "p.txt"), "out_file": str(tmp_path / "v.json"),
                                  "letter_text": "SEGREDO-DA-CARTA", "split": True, "parts_dir": str(tmp_path / "parts")}),
            ("zib_store_vault", {"vault_file": str(tmp_path / "v.json")}),
            ("zib_vault_info", {"phrase_file": str(tmp_path / "p.txt")}),
            ("zib_open_vault", {"out_dir": str(tmp_path / "o"), "phrase_file": str(tmp_path / "p.txt")}),
        ]:
            res = await s.call_tool(name, args)
            assert not res.is_error, res.content
            out.append(json.dumps(res.model_dump()))
    call(dev_server, steps, elicit=accept)
    secrets = [(tmp_path / "p.txt").read_text().strip(), "SEGREDO-DA-CARTA",
               *[p.read_text().strip() for p in (tmp_path / "parts").iterdir()]]
    for s in secrets:
        assert all(s not in o for o in out)
    words = (tmp_path / "p.txt").read_text().split()
    assert all(" ".join(words[i:i + 3]) not in "".join(out) for i in range(7))


def _prepare(dev_server, tmp_path):
    os.environ["ZIB_BASE_URL"] = dev_server
    from zib_vault import vault
    vault.new_phrase(str(tmp_path / "p.txt"))
    vault.create_vault(str(tmp_path / "p.txt"), str(tmp_path / "v.json"), letter_text="olá")
    vault.store_vault(str(tmp_path / "v.json"))


def test_open_needs_human_confirmation(dev_server, tmp_path):
    _prepare(dev_server, tmp_path)

    async def decline(ctx, params):
        return types.ElicitResult(action="decline")

    async def open_(s):
        return payload(await s.call_tool("zib_open_vault", {"out_dir": str(tmp_path / "o"), "phrase_file": str(tmp_path / "p.txt")}))
    assert call(dev_server, open_, elicit=decline)["opened"] is False
    assert not (tmp_path / "o").exists()
    # Client without elicitation support: refused unless the human enabled it in the server config.
    r = call(dev_server, open_)
    assert r["opened"] is False and "ZIB_ALLOW_OPEN" in r["reason"]
    assert not (tmp_path / "o").exists()
    r = call(dev_server, open_, extra_env={"ZIB_ALLOW_OPEN": "1"})
    assert r["opened"] and (tmp_path / "o" / "letter.txt").read_text() == "olá"


def test_include_letter_only_when_asked(dev_server, tmp_path):
    _prepare(dev_server, tmp_path)

    async def accept(ctx, params):
        return types.ElicitResult(action="accept", content={"confirm": True})

    async def open_(s):
        return payload(await s.call_tool("zib_open_vault", {"out_dir": str(tmp_path / "o"), "phrase_file": str(tmp_path / "p.txt"), "include_letter": True}))
    assert call(dev_server, open_, elicit=accept)["letter"] == "olá"


def test_errors_are_clear_and_do_not_echo_the_phrase(dev_server, tmp_path):
    p = tmp_path / "bad.txt"; words = Z.new_phrase().split(); words[8] = next(w for w in Z.WORDS if w != words[8])
    p.write_text(" ".join(words))

    async def steps(s):
        return await s.call_tool("zib_vault_info", {"phrase_file": str(p)})
    res = call(dev_server, steps)
    text = "".join(c.text for c in res.content if c.type == "text")
    assert res.is_error and "[verificacao]" in text and " ".join(words[:3]) not in text
    # Refuses to overwrite an existing phrase file.
    async def again(s):
        await s.call_tool("zib_new_phrase", {"phrase_file": str(tmp_path / "x.txt")})
        return await s.call_tool("zib_new_phrase", {"phrase_file": str(tmp_path / "x.txt")})
    assert call(dev_server, again).is_error


def test_unknown_vault_and_hostile_names(dev_server, tmp_path):
    os.environ["ZIB_BASE_URL"] = dev_server
    from zib_vault import vault, files
    vault.new_phrase(str(tmp_path / "p.txt"))
    assert vault.vault_info(str(tmp_path / "p.txt"))["exists"] is False
    taken = set()
    names = [files.safe_name(n, taken) for n in ["../../etc/passwd", "..", ".bashrc", "a\x00b", "C:\\x\\y.txt", "letter.txt", "y.txt"]]
    assert names[0] == "passwd" and all("/" not in n and not n.startswith(".") for n in names)
    assert names[5] != "letter.txt" and names[6] == "y-2.txt"
