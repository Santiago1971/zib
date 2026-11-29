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
WEB = Path(os.environ.get("ZIB_WEB_DIR", "/workspace/zib-v2"))
HAVE_JS = shutil.which("node") is not None and (WEB / "public/zib-crypto.js").exists()
needs_js = pytest.mark.skipif(not HAVE_JS, reason="needs node and the Zib web code (ZIB_WEB_DIR)")


def vector(name: str) -> dict:
    return json.loads((HERE / "vectors" / name).read_text("utf-8"))


def run_node(script: str, payload: dict | None = None) -> dict:
    r = subprocess.run(["node", str(HERE / "js" / script)], input=json.dumps(payload or {}), capture_output=True,
                       text=True, env={**os.environ, "ZIB_WEB_DIR": str(WEB)}, timeout=120)
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout)


@pytest.fixture(scope="session")
def dev_server():
    """The real Worker code under Node (scripts/dev-server.mjs), with low PoW difficulty for speed."""
    if not HAVE_JS:
        pytest.skip("needs node and the Zib web code")
    s = socket.socket(); s.bind(("127.0.0.1", 0)); port = s.getsockname()[1]; s.close()
    env = {**os.environ, "PORT": str(port), "ZIB_POW_BITS_DEV": "12", "ZIB_DEV_RL_API": "1000"}
    p = subprocess.Popen(["node", str(WEB / "scripts/dev-server.mjs")], env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    for _ in range(100):
        try:
            urllib.request.urlopen(url + "/api/v1/challenge", timeout=1).read(); break
        except Exception:
            time.sleep(0.1)
    yield url
    p.terminate(); p.wait(5)
