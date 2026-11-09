"""Start / stop / status for the look-only Remote MCP + Tailscale Funnel."""
from __future__ import annotations

import json
import os
import secrets
import subprocess
import time
import urllib.error
import urllib.request
from pathlib import Path

HOME = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
STATE = HOME / "state" / "wf"
TOKEN_PATH = Path(os.environ.get("WF_MCP_TOKEN_FILE", str(STATE / "mcp.bearer")))
PID_PATH = STATE / "mcp.pid"
LOG_PATH = STATE / "MCP.log"
PORT = int(os.environ.get("WF_MCP_PORT", "8787"))
TS = os.environ.get(
    "TAILSCALE",
    "/Applications/Tailscale.app/Contents/MacOS/Tailscale",
)
PUBLIC_HOST = os.environ.get("WF_MCP_PUBLIC_HOST", "edgars-mac-mini.tail9ff217.ts.net")
VENV_PY = HOME / "lib" / "wf" / ".venv" / "bin" / "python"
SERVE_PY = HOME / "lib" / "wf" / "mcp_http.py"
PLIST = HOME / "config" / "launchd" / "com.gbotar0.wf-mcp.plist"
LABEL = "com.gbotar0.wf-mcp"


def public_url() -> str:
    return f"https://{PUBLIC_HOST}/mcp"


def ensure_token() -> str:
    STATE.mkdir(parents=True, exist_ok=True)
    if TOKEN_PATH.is_file() and TOKEN_PATH.read_text(encoding="utf-8").strip():
        TOKEN_PATH.chmod(0o600)
        return TOKEN_PATH.read_text(encoding="utf-8").strip()
    token = secrets.token_urlsafe(32)
    TOKEN_PATH.write_text(token + "\n", encoding="utf-8")
    TOKEN_PATH.chmod(0o600)
    return token


def _ts(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run([TS, *args], capture_output=True, text=True, timeout=20)


def funnel_up() -> dict:
    r = _ts("funnel", "--bg", "--yes", "--https=443", f"http://127.0.0.1:{PORT}")
    return {
        "ok": r.returncode == 0,
        "stdout": (r.stdout or "").strip(),
        "stderr": (r.stderr or "").strip(),
    }


def funnel_status() -> dict:
    r = _ts("funnel", "status", "--json")
    if r.returncode != 0:
        return {"ok": False, "error": (r.stderr or r.stdout or "").strip()}
    try:
        return {"ok": True, "raw": json.loads(r.stdout) if r.stdout.strip() else {}}
    except json.JSONDecodeError:
        return {"ok": True, "text": r.stdout.strip()}


def load_launchd() -> dict:
    uid = os.getuid()
    dest = Path.home() / "Library" / "LaunchAgents" / f"{LABEL}.plist"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(PLIST.read_bytes())
    subprocess.run(["launchctl", "bootout", f"gui/{uid}/{LABEL}"], capture_output=True)
    r = subprocess.run(
        ["launchctl", "bootstrap", f"gui/{uid}", str(dest)],
        capture_output=True,
        text=True,
    )
    subprocess.run(["launchctl", "kickstart", "-k", f"gui/{uid}/{LABEL}"], capture_output=True)
    return {
        "ok": r.returncode == 0 or "already" in (r.stderr or "").lower(),
        "plist": str(dest),
        "stderr": (r.stderr or "").strip(),
    }


def unload_launchd() -> None:
    uid = os.getuid()
    subprocess.run(["launchctl", "bootout", f"gui/{uid}/{LABEL}"], capture_output=True)


def start_foreground_daemon() -> dict:
    """User-session daemon. launchd can hang on keyring; this is the reliable path."""
    STATE.mkdir(parents=True, exist_ok=True)
    env = os.environ.copy()
    env.update(
        {
            "GBOTAR0_HOME": str(HOME),
            "WF_MCP_HOST": "127.0.0.1",
            "WF_MCP_PORT": str(PORT),
            "WF_MCP_PUBLIC_HOST": PUBLIC_HOST,
            "WF_MCP_TOKEN_FILE": str(TOKEN_PATH),
            "PYTHONUNBUFFERED": "1",
            "PYTHON_KEYRING_BACKEND": "keyring.backends.null.Keyring",
            "FASTMCP_STATELESS_HTTP": "false",
        }
    )
    log = LOG_PATH.open("ab")
    proc = subprocess.Popen(
        [str(VENV_PY), str(SERVE_PY)],
        cwd=str(HOME),
        env=env,
        stdout=log,
        stderr=log,
        start_new_session=True,
    )
    PID_PATH.write_text(str(proc.pid) + "\n", encoding="utf-8")
    return {"ok": True, "pid": proc.pid, "log": str(LOG_PATH)}


def _http_json(url: str, headers: dict | None = None, timeout: float = 4) -> tuple[int, dict, dict]:
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            raw = r.read()
            try:
                body = json.loads(raw.decode())
            except json.JSONDecodeError:
                body = {"raw": raw[:200].decode("utf-8", "replace")}
            return r.status, dict(r.headers), body
    except urllib.error.HTTPError as exc:
        return exc.code, dict(exc.headers or {}), {"error": str(exc)}
    except Exception as exc:
        return 0, {}, {"error": type(exc).__name__}


def wait_ready(timeout_s: float = 8.0) -> dict:
    deadline = time.time() + timeout_s
    last: dict = {"ok": False}
    while time.time() < deadline:
        status, _, body = _http_json(f"http://127.0.0.1:{PORT}/", timeout=1.5)
        last = {"ok": status == 200 and bool(body.get("ok")), "status": status, "body": body}
        if last["ok"]:
            return last
        time.sleep(0.25)
    return last


def prove() -> dict:
    """Bot-shaped load: GET / 200, GET /mcp without session finite JSON, Funnel initialize."""
    token = ensure_token()
    auth = {"Authorization": f"Bearer {token}"}
    root_status, _, root = _http_json(f"http://127.0.0.1:{PORT}/")
    get_status = 0
    get_body: dict = {}
    get_finite = False
    try:
        greq = urllib.request.Request(
            f"http://127.0.0.1:{PORT}/mcp",
            headers={**auth, "Accept": "application/json, text/event-stream"},
            method="GET",
        )
        with urllib.request.urlopen(greq, timeout=3) as gr:
            get_status = gr.status
            raw = gr.read()
            get_finite = True
            get_body = json.loads(raw.decode()) if raw else {}
    except urllib.error.HTTPError as exc:
        get_status = exc.code
    except Exception:
        get_status = 0
    funnel_status = 0
    funnel_tools = 0
    try:
        payload = json.dumps(
            {
                "jsonrpc": "2.0",
                "id": 1,
                "method": "initialize",
                "params": {
                    "protocolVersion": "2025-11-25",
                    "capabilities": {},
                    "clientInfo": {"name": "user-relay-prove", "version": "1"},
                },
            }
        ).encode()
        req = urllib.request.Request(
            public_url(),
            data=payload,
            headers={
                **auth,
                "Content-Type": "application/json",
                "Accept": "application/json, text/event-stream",
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=12) as r:
            funnel_status = r.status
            fsid = r.headers.get("mcp-session-id") or r.headers.get("Mcp-Session-Id")
            listed = urllib.request.Request(
                public_url(),
                data=json.dumps({"jsonrpc": "2.0", "id": 2, "method": "tools/list", "params": {}}).encode(),
                headers={
                    **auth,
                    "Content-Type": "application/json",
                    "Accept": "application/json, text/event-stream",
                    **({"Mcp-Session-Id": fsid} if fsid else {}),
                },
                method="POST",
            )
            with urllib.request.urlopen(listed, timeout=12) as lr:
                text = lr.read().decode()
                if '"name"' in text:
                    funnel_tools = text.count('"name":')
    except Exception as exc:
        return {
            "ok": False,
            "error": type(exc).__name__,
            "root": root_status,
            "get_mcp": get_status,
            "funnel_init": funnel_status,
        }
    ok = (
        root_status == 200
        and get_status == 200
        and get_finite
        and get_body.get("session") == "required"
        and get_body.get("status") == "up"
        and funnel_status == 200
    )
    return {
        "ok": ok,
        "mini": f"http://127.0.0.1:{PORT}/mcp",
        "user_relay": public_url(),
        "root": root_status,
        "get_mcp_no_session": get_status,
        "get_mcp_finite": get_finite,
        "get_mcp_session": get_body.get("session"),
        "funnel_init": funnel_status,
        "funnel_tools_n": funnel_tools,
        "note": "GET /mcp without session must finish as JSON 200. Infinite SSE is Bot DeadlineExceeded. Mini doctor POST-only ≠ Bot loaded.",
    }


def start() -> dict:
    token = ensure_token()
    if not VENV_PY.is_file():
        return {"ok": False, "error": f"missing venv python: {VENV_PY}"}
    unload_launchd()
    # Drop a hung leftover on this port.
    subprocess.run(["pkill", "-f", str(SERVE_PY)], capture_output=True)
    daemon = start_foreground_daemon()
    fun = funnel_up()
    ready = wait_ready()
    launched = load_launchd() if False else {"ok": False, "skipped": "user-session daemon; launchd hung on first bind"}
    return {
        "ok": bool(daemon.get("ok") and fun.get("ok") and ready.get("ok")),
        "url": public_url(),
        "bind": f"127.0.0.1:{PORT}/mcp",
        "user_relay": public_url(),
        "ready": ready,
        "token_file": str(TOKEN_PATH),
        "token_preview": token[:6] + "…" + token[-4:],
        "daemon": daemon,
        "launchd": launched,
        "funnel": fun,
        "add_in_grok_bot": {
            "name": "user-relay",
            "url": public_url(),
            "header": "Authorization: Bearer <contents of mcp.bearer>",
        },
        "note": "Look + lane_* + triad_*. Kernel inject forbidden. Mini=loopback. user-relay=Funnel.",
    }


def stop() -> dict:
    unload_launchd()
    if PID_PATH.is_file():
        try:
            pid = int(PID_PATH.read_text().strip())
            os.kill(pid, 15)
        except (OSError, ValueError):
            pass
        PID_PATH.unlink(missing_ok=True)
    subprocess.run(["pkill", "-f", str(SERVE_PY)], capture_output=True)
    return {"ok": True, "stopped": "daemon", "funnel": "left in place (tailscale funnel reset to drop)"}


def status() -> dict:
    pid = None
    if PID_PATH.is_file():
        try:
            pid = int(PID_PATH.read_text().strip())
        except ValueError:
            pid = None
    alive = False
    if pid:
        try:
            os.kill(pid, 0)
            alive = True
        except OSError:
            alive = False
    listen = subprocess.run(
        ["lsof", "-nP", f"-iTCP:{PORT}", "-sTCP:LISTEN"],
        capture_output=True,
        text=True,
    )
    health = {"ok": False}
    try:
        import urllib.request

        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/", timeout=2) as r:
            health = {"ok": r.status == 200, "status": r.status}
    except Exception as exc:
        health = {"ok": False, "error": type(exc).__name__}
    return {
        "ok": True,
        "running": alive or bool(listen.stdout.strip()),
        "pid": pid if alive else None,
        "url": public_url(),
        "bind": f"127.0.0.1:{PORT}/mcp",
        "health": health,
        "token_file": str(TOKEN_PATH),
        "token_present": TOKEN_PATH.is_file(),
        "transport": {
            "kind": "streamable-http",
            "stateless_http": False,
            "timeout_keep_alive_s": 75,
            "methods": ["GET", "POST", "DELETE"],
            "mini": "http://127.0.0.1:8787/mcp",
            "user_relay": public_url(),
            "note": "Mini doctor on loopback ≠ Bot user-relay. GET /mcp without session must finish as JSON 200.",
        },
        "funnel": funnel_status(),
        "listen": (listen.stdout or "").strip().splitlines()[-1:] ,
    }
