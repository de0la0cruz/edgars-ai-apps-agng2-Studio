"""Play, fix, debug. gbotar0 bridge doctor|start|reload|status|log|self.

reload restarts the local relay process so /bridge is mounted.
It does not call tailscale funnel. Mini must not hairpin the public URL.
"""
from __future__ import annotations

import json
import os
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

from bridge.ping_file import read_cursor_ping, write_cursor_ping
from bridge.ping_grok import ping_grok as post_ping

PORT = 8787
PUBLIC = "https://edgars-mac-mini.tail9ff217.ts.net/bridge/mcp"


def home() -> Path:
    return Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))


def token_path() -> Path:
    return Path(os.environ.get("WF_MCP_TOKEN_FILE", str(home() / "state" / "wf" / "mcp.bearer")))


def _read_token() -> str:
    path = token_path()
    if not path.is_file():
        return ""
    return path.read_text(encoding="utf-8").strip()


def scrub(payload: dict, secret: str) -> dict:
    if not secret:
        return payload
    raw = json.dumps(payload)
    if secret not in raw:
        return payload
    return json.loads(raw.replace(secret, "[bearer]"))


def _get(url: str, headers: dict | None = None, timeout: float = 3) -> tuple[int, bytes]:
    req = urllib.request.Request(url, headers=headers or {}, method="GET")
    try:
        with urllib.request.urlopen(req, timeout=timeout) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as exc:
        return exc.code, exc.read() or b""
    except Exception as exc:
        return 0, type(exc).__name__.encode()


def _json(raw: bytes) -> dict:
    try:
        data = json.loads(raw.decode())
    except (UnicodeDecodeError, json.JSONDecodeError):
        return {}
    return data if isinstance(data, dict) else {}


def _listening(port: int = PORT) -> bool:
    proc = subprocess.run(
        ["lsof", "-nP", f"-iTCP:{port}", "-sTCP:LISTEN"],
        capture_output=True,
        text=True,
        check=False,
    )
    return bool((proc.stdout or "").strip())


def doctor() -> dict:
    secret = _read_token()
    path = token_path()
    blocks: list[str] = []
    looks: list[str] = []
    card: dict = {
        "name": "bridge",
        "bind": f"http://127.0.0.1:{PORT}/bridge/mcp",
        "public": PUBLIC,
        "hairpin": False,
        "funnel_touch": False,
        "token_file": str(path),
        "token_present": bool(secret),
        "sent": False,
    }
    if not secret:
        blocks.append("BEARER_MISSING")
    else:
        mode = path.stat().st_mode & 0o777
        card["token_mode"] = oct(mode)
        if mode != 0o600:
            blocks.append("BEARER_MODE")
    if not _listening():
        blocks.append("NOT_LISTENING")
        card["blocks"] = blocks
        card["looks"] = looks
        card["ok"] = False
        return scrub(card, secret)

    status, raw = _get(f"http://127.0.0.1:{PORT}/bridge/health")
    body = _json(raw)
    card["health"] = status
    card["health_name"] = body.get("name")
    if status == 0:
        blocks.append("NOT_LISTENING")
    elif status == 404:
        blocks.append("DAEMON_STALE")
    elif status != 200 or body.get("name") != "bridge":
        blocks.append("MOUNT_MISSING")

    auth = {"Authorization": f"Bearer {secret}"} if secret else {}
    if secret:
        relay_status, relay_raw = _get(
            f"http://127.0.0.1:{PORT}/mcp",
            headers={**auth, "Accept": "application/json, text/event-stream"},
        )
        relay = _json(relay_raw)
        relay_tools = relay.get("tools") if isinstance(relay.get("tools"), list) else []
        card["relay_get"] = relay_status
        card["relay_finite"] = relay.get("session") == "required" and relay_status == 200
        if "ping_cursor" in relay_tools or "ping_grok" in relay_tools:
            blocks.append("RELAY_WIDENED")
        bridge_status, bridge_raw = _get(
            f"http://127.0.0.1:{PORT}/bridge/mcp",
            headers={**auth, "Accept": "application/json, text/event-stream"},
        )
        bridge = _json(bridge_raw)
        tools = bridge.get("tools") if isinstance(bridge.get("tools"), list) else []
        card["get_mcp"] = bridge_status
        card["get_finite"] = bridge.get("session") == "required" and bridge_status == 200
        card["tools"] = tools
        if bridge_status != 200 or bridge.get("session") != "required":
            blocks.append("GET_MCP_NOT_FINITE")
        if not {"ping_cursor", "ping_grok"}.issubset(set(tools)):
            blocks.append("TOOLS_MISSING")

    ping = read_cursor_ping()
    card["ping_file"] = ping.get("code")
    if ping.get("code") == "PING_FILE_ABSENT":
        looks.append("PING_FILE_ABSENT")
    elif ping.get("code") == "PING_FILE_NOT_HI":
        looks.append("PING_FILE_NOT_HI")

    from bridge.ping_grok import list_windows

    window = list_windows()
    card["window"] = window.get("code")
    card["windows"] = window.get("windows")
    card["chat_title"] = window.get("chat_title")
    if window.get("code") in {"NO_WINDOW", "WRONG_CHAT", "SWIFT_FAILED"}:
        looks.append(str(window["code"]))

    card["blocks"] = blocks
    card["looks"] = looks
    card["ok"] = not blocks
    card["fix"] = {
        "DAEMON_STALE": "gbotar0 bridge reload",
        "MOUNT_MISSING": "gbotar0 bridge reload",
        "NOT_LISTENING": "gbotar0 bridge reload",
        "GET_MCP_NOT_FINITE": "lib/bridge/http.py — GET without a session must finish JSON",
        "TOOLS_MISSING": "lib/bridge/mcp_http.py tool list",
        "RELAY_WIDENED": "remove ping tools from lib/wf/mcp_http.py",
        "BEARER_MISSING": "state/wf/mcp.bearer mode 0600 — do not paste it",
        "BEARER_MODE": "chmod 600 state/wf/mcp.bearer",
        "NO_WINDOW": "open Grok Bot",
        "WRONG_CHAT": "leave one on-screen Grok Bot window",
        "AE_HANG": "do not osascript",
        "PING_COOLDOWN": "wait 30s",
    }
    return scrub(card, secret)


def _port_free(port: int = PORT) -> bool:
    return not _listening(port)


def reload_daemon() -> dict:
    """Restart mcp_http.py. Does not call tailscale."""
    secret = _read_token()
    wf = home() / "lib" / "wf"
    if str(wf) not in sys.path:
        sys.path.insert(0, str(wf))
    from mcp_ctl import SERVE_PY, ensure_token, start_foreground_daemon, wait_ready

    ensure_token()
    subprocess.run(["pkill", "-f", str(SERVE_PY)], capture_output=True)
    for _ in range(30):
        if _port_free():
            break
        time.sleep(0.25)
    else:
        return scrub({"ok": False, "code": "PORT_HELD", "funnel_touch": False}, secret)
    daemon = start_foreground_daemon()
    ready = wait_ready(timeout_s=20)
    deadline = time.time() + 20
    health = {"ok": False}
    while time.time() < deadline:
        status, raw = _get(f"http://127.0.0.1:{PORT}/bridge/health", timeout=1.5)
        body = _json(raw)
        health = {"ok": status == 200 and body.get("name") == "bridge", "status": status, "name": body.get("name")}
        if health["ok"]:
            break
        time.sleep(0.3)
    card = {
        "ok": bool(daemon.get("ok") and ready.get("ok") and health.get("ok")),
        "code": "RELOADED" if health.get("ok") else "RELOAD_FAILED",
        "daemon_pid": daemon.get("pid"),
        "relay_ready": bool(ready.get("ok")),
        "bridge_health": health,
        "funnel_touch": False,
        "log": str(home() / "state" / "wf" / "MCP.log"),
    }
    if not card["ok"]:
        log = home() / "state" / "wf" / "MCP.log"
        if log.is_file():
            tail = log.read_text(encoding="utf-8", errors="replace").splitlines()[-20:]
            card["log_tail"] = tail
    return scrub(card, _read_token())


def start() -> dict:
    status, raw = _get(f"http://127.0.0.1:{PORT}/bridge/health")
    body = _json(raw)
    if status == 200 and body.get("name") == "bridge":
        card = doctor()
        card["code"] = "ALREADY"
        return card
    reloaded = reload_daemon()
    card = doctor()
    card["reload"] = {k: v for k, v in reloaded.items() if k != "log_tail"}
    card["code"] = "STARTED" if card.get("ok") else reloaded.get("code")
    return card


def status() -> dict:
    return doctor()


def log_tail(n: int = 40) -> dict:
    path = home() / "state" / "bridge" / "bridge.log"
    secret = _read_token()
    if not path.is_file():
        return {"ok": False, "code": "NO_LOG", "path": str(path)}
    lines = path.read_text(encoding="utf-8", errors="replace").splitlines()[-n:]
    return scrub({"ok": True, "path": str(path), "lines": lines}, secret)


def _print(payload: dict) -> int:
    sys.stdout.write(json.dumps(payload, indent=2) + "\n")
    return 0 if payload.get("ok") else 1


def main(argv: list[str] | None = None) -> int:
    args = list(sys.argv[1:] if argv is None else argv)
    sub = args[0] if args else "doctor"
    if sub in {"-h", "--help", "help"}:
        sys.stdout.write(
            "\n".join(
                [
                    "gbotar0 bridge — two-way Cursor ↔ Grok Bot ping",
                    "  doctor          named failures. no click. no funnel.",
                    "  status          same look",
                    "  start           reload the local daemon only if /bridge is down",
                    "  reload          restart mcp_http.py. does not reset Funnel",
                    "  log             last bridge.log lines",
                    "  self            unit tests",
                    "  ping-cursor     write FROM_GROK_BOT.txt",
                    "  ping-grok       one paste. --dry looks. PASTE_POSTED ≠ sent",
                    "  stop            refuses. the bridge is mounted on the relay process",
                    "",
                ]
            )
        )
        return 0
    if sub == "doctor":
        return _print(doctor())
    if sub == "status":
        return _print(status())
    if sub == "start":
        return _print(start())
    if sub == "reload":
        return _print(reload_daemon())
    if sub == "log":
        return _print(log_tail())
    if sub == "stop":
        return _print({
            "ok": False,
            "code": "BRIDGE_IS_MOUNT",
            "note": "Stop would kill the relay. Leave 8787 up. Funnel stays.",
        })
    if sub == "self":
        import unittest

        suite = unittest.defaultTestLoader.loadTestsFromName("bridge.test_bridge")
        result = unittest.TextTestRunner(verbosity=1).run(suite)
        return 0 if result.wasSuccessful() else 1
    if sub == "ping-cursor":
        from_name = "grok-bot"
        if "--from" in args:
            idx = args.index("--from")
            if idx + 1 >= len(args):
                return _print({"ok": False, "code": "BAD_FROM"})
            from_name = args[idx + 1]
        card = write_cursor_ping(from_name)
        if card.get("ok"):
            sys.stdout.write(f"PING_CURSOR {card['path']}\n")
        return _print(card)
    if sub == "ping-grok":
        return _print(post_ping(dry="--dry" in args, force="--force" in args, osascript="--osascript" in args))
    return _print({"ok": False, "code": "UNKNOWN", "note": "gbotar0 bridge help"})


if __name__ == "__main__":
    raise SystemExit(main())
