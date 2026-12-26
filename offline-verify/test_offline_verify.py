#!/usr/bin/env python3
"""Testes da prova verificável offline do Zib.

- Prova cruzada: gera cofres NOVOS com o código JavaScript real do Zib (public/zib-crypto.js, via Node)
  e abre-os com o zib_decrypt.py independente.
- Valida os vetores estáticos em vectors/ (incluindo as 6 combinações C(4,2) das partes Shamir).
- Reconstrução Shamir 2-de-4 independente (`--reconstruir-partes`) sem ficheiro de cofre.
- Casos negativos: frase errada, verificação inválida, texto cifrado alterado, AAD/cabeçalho alterado,
  parte Shamir corrompida, apenas 1 parte.

Correr:  python3 -m unittest -v test_offline_verify
"""
import base64
import hashlib
import itertools
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
import zipfile

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
DEC = os.path.join(HERE, "zib_decrypt.py")
VECTORS = os.path.join(HERE, "vectors")
NODE = shutil.which("node")


def _fonte(local, repo):
    """Caminho relativo à raiz: `local` em /workspace/zib-v2 (public/, tests/), `repo` em Santiago1971/zib (site/...)."""
    return local if os.path.exists(os.path.join(ROOT, "public/zib-crypto.js")) else repo


# O código JavaScript real está em public/ na árvore de trabalho local e em site/public/ no repositório Santiago1971/zib.
JS_CRYPTO = _fonte("public/zib-crypto.js", "site/public/zib-crypto.js")
# A cópia congelada do formato 1 está em tests/fixtures/ localmente e em site/tests/fixtures/ no repositório
# (no repositório, tests/fixtures/ é outra cópia, que importa de web/).
JS_V1 = _fonte("tests/fixtures/zib-crypto-v1.js", "site/tests/fixtures/zib-crypto-v1.js")

JS_SEAL = r"""
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [,, root, outDir, specJson] = process.argv;
const Z = await import(pathToFileURL(root + '/' + process.env.ZIB_JS_CRYPTO).href);
const spec = JSON.parse(specJson);
const phrase = await Z.newPhrase();
const { record, ids, shares } = await Z.sealVault(phrase, spec.content, { split: !!spec.split });
const back = await Z.openRecord(record, await Z.lookupFromPhrase(phrase), 'frase');
if (JSON.stringify(back) !== JSON.stringify(spec.content)) throw new Error('o JS não reabriu o cofre');
fs.writeFileSync(outDir + '/zib-registo.json', JSON.stringify(record));
fs.writeFileSync(outDir + '/frase.txt', phrase + '\n');
(shares || []).forEach((s, i) => fs.writeFileSync(outDir + '/parte-' + (i + 1) + '.txt', s + '\n'));
fs.writeFileSync(outDir + '/ids.json', JSON.stringify(ids));
"""

JS_SEAL_V1 = r"""
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
const [,, root, outDir, specJson] = process.argv;
const V1 = await import(pathToFileURL(root + '/' + process.env.ZIB_JS_V1).href);
const spec = JSON.parse(specJson);
const phrase = V1.newPhrase();
const { record, shares } = await V1.sealVault(phrase, spec.content, { split: !!spec.split });
fs.writeFileSync(outDir + '/zib-registo.json', JSON.stringify(record));
fs.writeFileSync(outDir + '/frase.txt', phrase + '\n');
(shares || []).forEach((s, i) => fs.writeFileSync(outDir + '/parte-' + (i + 1) + '.txt', s + '\n'));
"""


def sha(path):
    with open(path, "rb") as f:
        return hashlib.sha256(f.read()).hexdigest()


def run(*args):
    p = subprocess.run([sys.executable, DEC, *args, "--json"], capture_output=True, text=True, timeout=300)
    try:
        data = json.loads(p.stdout.strip().splitlines()[-1]) if p.stdout.strip() else {}
    except json.JSONDecodeError:
        data = {"stdout": p.stdout, "stderr": p.stderr}
    return p.returncode, data


def run_plain(*args):
    return subprocess.run([sys.executable, DEC, *args], capture_output=True, text=True, timeout=300)


def rd(path):
    with open(path, encoding="utf-8") as f:
        return f.read().strip()


def seal_fresh(tmp, content, split=False, v1=False):
    js = os.path.join(tmp, "seal.mjs")
    with open(js, "w", encoding="utf-8") as f:
        f.write(JS_SEAL_V1 if v1 else JS_SEAL)
    env = dict(os.environ, ZIB_JS_CRYPTO=JS_CRYPTO, ZIB_JS_V1=JS_V1)
    subprocess.run([NODE, js, ROOT, tmp, json.dumps({"content": content, "split": split})], check=True, capture_output=True, text=True, timeout=300, env=env)


def flip_b64(s):
    b = bytearray(base64.b64decode(s))
    b[0] ^= 0x01
    return base64.b64encode(bytes(b)).decode()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="zib-offline-")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def check_output(self, out, carta_sha, anexos):
        with open(os.path.join(out, "zib-carta.txt"), "rb") as f:
            self.assertEqual(hashlib.sha256(f.read()).hexdigest(), carta_sha)
        for a in anexos:
            self.assertEqual(sha(os.path.join(out, a["nome"])), a["sha256"], a["nome"])


class TestVetoresEstaticos(Base):
    @classmethod
    def setUpClass(cls):
        with open(os.path.join(VECTORS, "manifest.json"), encoding="utf-8") as f:
            cls.m = json.load(f)

    def test_manifest_hashes_e_fonte_js_inalterada(self):
        for rel, h in self.m["fonte_js"].items():
            caminho = rel if os.path.exists(os.path.join(ROOT, rel)) else "site/" + rel
            self.assertEqual(sha(os.path.join(ROOT, caminho)), h, rel + " mudou desde a geração dos vetores")
        self.assertEqual([v["id"] for v in self.m["vetores"]], ["v1-carta", "v2-carta-anexos", "v3-shamir-2de4"])
        for v in self.m["vetores"]:
            self.assertEqual(v["kdf_iter"], 600000)
            self.assertEqual(v["formato"], 2)
            for name, h in v["ficheiros"].items():
                self.assertEqual(sha(os.path.join(HERE, v["pasta"], name)), h, v["id"] + "/" + name)

    def test_vetores_abrem_com_a_frase_json_e_zip(self):
        for v in self.m["vetores"]:
            d = os.path.join(HERE, v["pasta"])
            for entrada in ("zib-registo.json", "zib-copia.zip"):
                out = os.path.join(self.tmp, v["id"] + "-" + entrada)
                rc, r = run(os.path.join(d, entrada), "--frase-ficheiro", os.path.join(d, "frase.txt"), "--saida", out)
                self.assertEqual(rc, 0, (v["id"], entrada, r))
                self.assertEqual(r["carta_sha256"], v["esperado"]["carta_sha256"])
                self.assertEqual(r["id"], v["ids"][0])
                self.assertEqual(r["expiresAt"], v["expiresAt"])
                if entrada.endswith(".zip"):
                    self.assertTrue(r["copia_carta_igual"])
                self.check_output(out, v["esperado"]["carta_sha256"], v["esperado"]["anexos"])

    def test_vetor2_anexos_extraidos_iguais(self):
        v = next(x for x in self.m["vetores"] if x["id"] == "v2-carta-anexos")
        self.assertEqual(len(v["esperado"]["anexos"]), 2)
        d = os.path.join(HERE, v["pasta"])
        out = os.path.join(self.tmp, "v2")
        rc, r = run(os.path.join(d, "zib-registo.json"), "--frase-ficheiro", os.path.join(d, "frase.txt"), "--saida", out)
        self.assertEqual(rc, 0, r)
        self.assertEqual(sorted(os.listdir(out)), ["exemplo-ficticio.pdf", "lista-ficticia.txt", "zib-carta.txt"])
        with open(os.path.join(out, "exemplo-ficticio.pdf"), "rb") as a, open(os.path.join(d, "esperado-exemplo-ficticio.pdf"), "rb") as b:
            self.assertEqual(a.read(), b.read())

    def test_vetor3_seis_combinacoes_shamir(self):
        v = next(x for x in self.m["vetores"] if x["id"] == "v3-shamir-2de4")
        d = os.path.join(HERE, v["pasta"])
        self.assertEqual(len(v["partes"]), 4)
        combos = list(itertools.combinations(range(1, 5), 2))
        self.assertEqual(len(combos), 6)
        self.assertEqual([list(c) for c in combos], v["combinacoes_2_de_4"])
        for i, j in combos:
            for ordem in ((i, j), (j, i)):
                out = os.path.join(self.tmp, f"c{ordem[0]}{ordem[1]}")
                rc, r = run(os.path.join(d, "zib-copia.zip"), "--parte-ficheiro", os.path.join(d, f"parte-{ordem[0]}.txt"),
                            "--parte-ficheiro", os.path.join(d, f"parte-{ordem[1]}.txt"), "--saida", out)
                self.assertEqual(rc, 0, (ordem, r))
                self.assertEqual(r["acesso"], "partes")
                self.assertEqual(r["id"], v["ids"][1])
                self.check_output(out, v["esperado"]["carta_sha256"], v["esperado"]["anexos"])
        # a frase continua a abrir o mesmo cofre
        rc, r = run(os.path.join(d, "zib-registo.json"), "--frase-ficheiro", os.path.join(d, "frase.txt"))
        self.assertEqual(rc, 0, r)

    def test_cada_parte_sozinha_e_valida_mas_nao_abre(self):
        d = os.path.join(VECTORS, "v3-shamir-2de4")
        for i in range(1, 5):
            rc, r = run("--verificar-parte", rd(os.path.join(d, f"parte-{i}.txt")))
            self.assertEqual(rc, 0, r)
            self.assertEqual(r["index"], i)
            self.assertEqual(r["format"], 2)


# Segredo S do vetor v3-shamir-2de4, em hex minúsculo (32 caracteres), igual ao código do Zib.
SEGREDO_V3 = "802f4d925a6e8f44c8370170b401eeb9"


class TestReconstruirPartes(Base):
    def setUp(self):
        super().setUp()
        self.d3 = os.path.join(VECTORS, "v3-shamir-2de4")
        self.partes = {i: rd(os.path.join(self.d3, f"parte-{i}.txt")) for i in range(1, 5)}

    def test_seis_pares_reconstroem_o_mesmo_segredo(self):
        self.assertEqual(len(SEGREDO_V3), 32)
        self.assertEqual(SEGREDO_V3, SEGREDO_V3.lower())
        self.assertRegex(SEGREDO_V3, r"^[0-9a-f]{32}$")
        for i, j in itertools.combinations(range(1, 5), 2):
            for ordem in ((i, j), (j, i)):
                rc, r = run("--reconstruir-partes", "--parte", self.partes[ordem[0]], "--parte", self.partes[ordem[1]])
                self.assertEqual(rc, 0, (ordem, r))
                self.assertEqual(r["indices"], [ordem[0], ordem[1]])
                self.assertEqual(r["segredo"], SEGREDO_V3)
                self.assertEqual(len(r["segredo"]), 32)
            rc, r = run("--reconstruir-partes",
                        "--parte-ficheiro", os.path.join(self.d3, f"parte-{i}.txt"),
                        "--parte-ficheiro", os.path.join(self.d3, f"parte-{j}.txt"))
            self.assertEqual(rc, 0, ((i, j), r))
            self.assertEqual(r["segredo"], SEGREDO_V3)

    def test_saida_limpa_indices_e_hex(self):
        p = run_plain("--reconstruir-partes", "--parte", self.partes[1], "--parte", self.partes[4])
        self.assertEqual(p.returncode, 0, p.stderr)
        self.assertEqual(p.stdout, "Índices das partes: 1 e 4\nSegredo: " + SEGREDO_V3 + "\n")
        self.assertEqual(p.stderr, "")

    def test_mesma_parte_repetida(self):
        rc, r = run("--reconstruir-partes", "--parte", self.partes[2], "--parte", self.partes[2])
        self.assertEqual((rc, r["code"]), (3, "repetida"))

    def test_palavra_alterada_checksum_invalido(self):
        words = [l.strip() for l in rd(os.path.join(HERE, "wordlist-pt.txt")).splitlines()]
        p1 = self.partes[1].split()
        p1[5] = words[(words.index(p1[5]) + 1) % 2048]
        rc, r = run("--reconstruir-partes", "--parte", " ".join(p1), "--parte", self.partes[2])
        self.assertEqual(rc, 3, r)
        self.assertIn(r["code"], ("verificacao", "parte"))

    def test_apenas_uma_parte(self):
        rc, r = run("--reconstruir-partes", "--parte", self.partes[1])
        self.assertEqual((rc, r["code"]), (3, "uma_parte"))

    def test_numero_errado_de_palavras(self):
        curta = " ".join(self.partes[1].split()[:12])
        rc, r = run("--reconstruir-partes", "--parte", curta, "--parte", self.partes[2])
        self.assertEqual((rc, r["code"]), (3, "contagem"))
        longa = self.partes[1] + " " + self.partes[1].split()[0]
        rc, r = run("--reconstruir-partes", "--parte", longa, "--parte", self.partes[2])
        self.assertEqual((rc, r["code"]), (3, "contagem"))


@unittest.skipUnless(NODE, "Node.js não encontrado")
class TestProvaCruzadaJsPython(Base):
    def test_cofre_novo_so_carta(self):
        content = {"carta": "Carta fictícia gerada agora, prova cruzada JS -> Python.", "ficheiros": []}
        seal_fresh(self.tmp, content)
        out = os.path.join(self.tmp, "out")
        rc, r = run(os.path.join(self.tmp, "zib-registo.json"), "--frase-ficheiro", os.path.join(self.tmp, "frase.txt"), "--saida", out)
        self.assertEqual(rc, 0, r)
        self.assertEqual(r["carta_sha256"], hashlib.sha256(content["carta"].encode()).hexdigest())
        with open(os.path.join(self.tmp, "ids.json")) as f:
            self.assertEqual(r["id"], json.load(f)[0])
        with open(os.path.join(self.tmp, "zib-registo.json")) as f:
            rec = json.load(f)
        self.assertEqual(rec["wraps"]["frase"]["kdf"]["iter"], 600000)

    def test_cofre_novo_com_anexos_binarios(self):
        blob = bytes(range(256)) * 3
        content = {"carta": "Carta fictícia com anexo binário.", "ficheiros": [
            {"nome": "binario-ficticio.bin", "tipo": "application/octet-stream", "dados": base64.b64encode(blob).decode()},
            {"nome": "texto-ficticio.txt", "tipo": "text/plain", "dados": base64.b64encode("olá, çãé\n".encode()).decode()}]}
        seal_fresh(self.tmp, content)
        out = os.path.join(self.tmp, "out")
        rc, r = run(os.path.join(self.tmp, "zib-registo.json"), "--frase-ficheiro", os.path.join(self.tmp, "frase.txt"), "--saida", out)
        self.assertEqual(rc, 0, r)
        with open(os.path.join(out, "binario-ficticio.bin"), "rb") as f:
            self.assertEqual(f.read(), blob)
        with open(os.path.join(out, "texto-ficticio.txt"), encoding="utf-8") as f:
            self.assertEqual(f.read(), "olá, çãé\n")

    def test_cofre_novo_shamir_seis_combinacoes(self):
        content = {"carta": "Carta fictícia com partilha, gerada agora.", "ficheiros": []}
        seal_fresh(self.tmp, content, split=True)
        for i, j in itertools.combinations(range(1, 5), 2):
            rc, r = run(os.path.join(self.tmp, "zib-registo.json"), "--parte-ficheiro", os.path.join(self.tmp, f"parte-{i}.txt"),
                        "--parte-ficheiro", os.path.join(self.tmp, f"parte-{j}.txt"))
            self.assertEqual(rc, 0, ((i, j), r))
            self.assertEqual(r["carta_sha256"], hashlib.sha256(content["carta"].encode()).hexdigest())

    def test_formato_1_antigo_continua_a_abrir(self):
        content = {"carta": "Carta fictícia de formato 1 (8 palavras).", "ficheiros": []}
        seal_fresh(self.tmp, content, split=True, v1=True)
        reg = os.path.join(self.tmp, "zib-registo.json")
        with open(reg) as f:
            self.assertNotIn("fmt", json.load(f))
        rc, r = run(reg, "--frase-ficheiro", os.path.join(self.tmp, "frase.txt"))
        self.assertEqual(rc, 0, r)
        self.assertEqual(r["formato"], 1)
        rc, r = run(reg, "--parte-ficheiro", os.path.join(self.tmp, "parte-1.txt"), "--parte-ficheiro", os.path.join(self.tmp, "parte-3.txt"))
        self.assertEqual(rc, 0, r)


class TestNegativos(Base):
    def setUp(self):
        super().setUp()
        self.d1 = os.path.join(VECTORS, "v1-carta")
        self.d3 = os.path.join(VECTORS, "v3-shamir-2de4")
        self.reg1 = os.path.join(self.d1, "zib-registo.json")
        self.frase1 = rd(os.path.join(self.d1, "frase.txt"))
        self.reg3 = os.path.join(self.d3, "zib-registo.json")

    def alterado(self, mutate, src=None):
        with open(src or self.reg1) as f:
            rec = json.load(f)
        mutate(rec)
        p = os.path.join(self.tmp, "alterado-%d.json" % len(os.listdir(self.tmp)))
        with open(p, "w") as f:
            json.dump(rec, f)
        return p

    def test_frase_errada_mas_valida(self):
        outra = rd(os.path.join(VECTORS, "v2-carta-anexos", "frase.txt"))
        rc, r = run(self.reg1, "--frase", outra)
        self.assertEqual(rc, 4, r)
        self.assertEqual(r["code"], "autenticacao")

    def test_verificacao_da_frase_invalida(self):
        w = self.frase1.split()
        words = [l.strip() for l in rd(os.path.join(HERE, "wordlist-pt.txt")).splitlines()]
        w[8] = words[(words.index(w[8]) + 1) % 2048]
        rc, r = run(self.reg1, "--frase", " ".join(w))
        self.assertEqual(rc, 3, r)
        self.assertEqual(r["code"], "verificacao")
        # troca numa das 8 primeiras também é detetada pela palavra de verificação
        w = self.frase1.split()
        w[3] = words[(words.index(w[3]) + 1) % 2048]
        rc, r = run(self.reg1, "--frase", " ".join(w))
        self.assertEqual(rc, 3, r)

    def test_palavra_desconhecida_e_contagem(self):
        rc, r = run(self.reg1, "--frase", self.frase1.replace(self.frase1.split()[0], "xyzzy", 1))
        self.assertEqual((rc, r["code"]), (3, "palavra"))
        rc, r = run(self.reg1, "--frase", " ".join(self.frase1.split()[:7]))
        self.assertEqual((rc, r["code"]), (3, "contagem"))

    def test_texto_cifrado_do_conteudo_alterado(self):
        p = self.alterado(lambda rec: rec["body"].__setitem__("ct", flip_b64(rec["body"]["ct"])))
        rc, r = run(p, "--frase", self.frase1)
        self.assertEqual((rc, r["code"]), (4, "autenticacao"))

    def test_texto_cifrado_do_embrulho_alterado(self):
        p = self.alterado(lambda rec: rec["wraps"]["frase"].__setitem__("ct", flip_b64(rec["wraps"]["frase"]["ct"])))
        rc, r = run(p, "--frase", self.frase1)
        self.assertEqual((rc, r["code"]), (4, "autenticacao"))

    def test_iv_alterado(self):
        p = self.alterado(lambda rec: rec["body"].__setitem__("iv", flip_b64(rec["body"]["iv"])))
        rc, r = run(p, "--frase", self.frase1)
        self.assertEqual((rc, r["code"]), (4, "autenticacao"))

    def test_cabecalho_expiresAt_alterado_aad(self):
        p = self.alterado(lambda rec: rec.__setitem__("expiresAt", "2032-12-26T12:00:00.000Z"))
        rc, r = run(p, "--frase", self.frase1)
        self.assertEqual((rc, r["code"]), (4, "autenticacao"))

    def test_sal_kdf_alterado_aad(self):
        def m(rec):
            rec["wraps"]["frase"]["kdf"]["salt"] = flip_b64(rec["wraps"]["frase"]["kdf"]["salt"])
        rc, r = run(self.alterado(m), "--frase", self.frase1)
        self.assertEqual(rc, 4, r)

    def test_iteracoes_kdf_alteradas_aad(self):
        def m(rec):
            rec["wraps"]["frase"]["kdf"]["iter"] = 600001
        rc, r = run(self.alterado(m), "--frase", self.frase1)
        self.assertEqual(rc, 4, r)

    def test_parte_shamir_corrompida(self):
        words = [l.strip() for l in rd(os.path.join(HERE, "wordlist-pt.txt")).splitlines()]
        p1 = rd(os.path.join(self.d3, "parte-1.txt")).split()
        p2 = rd(os.path.join(self.d3, "parte-2.txt"))
        p1[5] = words[(words.index(p1[5]) + 1) % 2048]
        rc, r = run(self.reg3, "--parte", " ".join(p1), "--parte", p2)
        self.assertEqual(rc, 3, r)
        self.assertIn(r["code"], ("verificacao", "parte"))

    def test_apenas_uma_parte_shamir(self):
        rc, r = run(self.reg3, "--parte-ficheiro", os.path.join(self.d3, "parte-1.txt"))
        self.assertEqual((rc, r["code"]), (3, "uma_parte"))

    def test_mesma_parte_duas_vezes(self):
        p = os.path.join(self.d3, "parte-2.txt")
        rc, r = run(self.reg3, "--parte-ficheiro", p, "--parte-ficheiro", p)
        self.assertEqual((rc, r["code"]), (3, "repetida"))

    def test_partes_de_cofres_diferentes(self):
        if not NODE:
            self.skipTest("Node.js não encontrado")
        seal_fresh(self.tmp, {"carta": "Outro cofre fictício.", "ficheiros": []}, split=True)
        rc, r = run(self.reg3, "--parte-ficheiro", os.path.join(self.d3, "parte-1.txt"), "--parte-ficheiro", os.path.join(self.tmp, "parte-2.txt"))
        self.assertEqual(rc, 4, r)

    def test_cofre_sem_partilha_nao_abre_por_partes(self):
        rc, r = run(self.reg1, "--parte-ficheiro", os.path.join(self.d3, "parte-1.txt"), "--parte-ficheiro", os.path.join(self.d3, "parte-2.txt"))
        self.assertNotEqual(rc, 0)
        self.assertEqual(r["code"], "embrulho")

    def test_ficheiro_que_nao_e_cofre(self):
        p = os.path.join(self.tmp, "nada.json")
        with open(p, "w") as f:
            f.write("isto não é json")
        rc, r = run(p, "--frase", self.frase1)
        self.assertEqual((rc, r["code"]), (5, "json"))

    def test_zip_sem_registo(self):
        p = os.path.join(self.tmp, "vazio.zip")
        with zipfile.ZipFile(p, "w") as z:
            z.writestr("outro.txt", "x")
        rc, r = run(p, "--frase", self.frase1)
        self.assertEqual((rc, r["code"]), (5, "zip"))

    def test_nome_de_anexo_malicioso_fica_na_pasta(self):
        if not NODE:
            self.skipTest("Node.js não encontrado")
        content = {"carta": "x", "ficheiros": [{"nome": "../../fora-ficticio.txt", "tipo": "text/plain", "dados": base64.b64encode(b"a").decode()}]}
        seal_fresh(self.tmp, content)
        out = os.path.join(self.tmp, "out")
        rc, r = run(os.path.join(self.tmp, "zib-registo.json"), "--frase-ficheiro", os.path.join(self.tmp, "frase.txt"), "--saida", out)
        self.assertEqual(rc, 0, r)
        self.assertEqual(sorted(os.listdir(out)), ["fora-ficticio.txt", "zib-carta.txt"])
        self.assertFalse(os.path.exists(os.path.join(HERE, "fora-ficticio.txt")))


if __name__ == "__main__":
    unittest.main(verbosity=2)
