import json
import os
import shutil
import socket
import subprocess
import time
import urllib.request
from pathlib import Path

import pytest

HERE = Path(__file__).parent
ROOT = HERE.parent


def _dir_with_crypto(candidates: list[Path]) -> Path | None:
    for c in candidates:
        if c and (c / "zib-crypto.js").exists():
            return c
    return None


def resolve_web() -> Path:
    env = os.environ.get("ZIB_WEB_DIR")
    cands: list[Path] = []
    if env:
        p = Path(env)
        cands += [p, p / "web", p / "public"]
    cands.append(ROOT / "web")
    return _dir_with_crypto(cands) or (ROOT / "web")


WEB = resolve_web()
SITE = Path(os.environ.get("ZIB_SITE_DIR") or os.environ.get("ZIB_WEB_DIR") or "/workspace/zib-v2")
HAVE_JS = shutil.which("node") is not None and (WEB / "zib-crypto.js").exists()
HAVE_WORKER = shutil.which("node") is not None and (SITE / "worker/worker.js").exists() and (SITE / "scripts/dev-server.mjs").exists()
needs_js = pytest.mark.skipif(not HAVE_JS, reason="needs node and web/zib-crypto.js")
needs_worker = pytest.mark.skipif(not HAVE_WORKER, reason="needs the Zib site Worker (ZIB_SITE_DIR)")


def vector(name: str) -> dict:
    return json.loads((HERE / "vectors" / name).read_text("utf-8"))


def run_node(script: str, payload: dict | None = None) -> dict:
    env = {**os.environ, "ZIB_WEB_DIR": str(WEB), "ZIB_SITE_DIR": str(SITE)}
    r = subprocess.run(["node", str(HERE / "js" / script)], input=json.dumps(payload or {}), capture_output=True,
                       text=True, env=env, timeout=120)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@pytest.fixture(scope="session")
def dev_server():
    """The real Worker code under Node (scripts/dev-server.mjs), with low PoW difficulty for speed."""
    if not HAVE_WORKER:
        pytest.skip("needs the Zib site Worker (ZIB_SITE_DIR)")
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    env = {**os.environ, "PORT": str(port), "ZIB_POW_BITS_DEV": "12", "ZIB_DEV_RL_API": "1000"}
    p = subprocess.Popen(["node", str(SITE / "scripts/dev-server.mjs")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            urllib.request.urlopen(url + "/api/v1/challenge", timeout=1).read(); break
        except Exception:
            time.sleep(0.1)
    yield url
    p.terminate(); p.wait(5)
