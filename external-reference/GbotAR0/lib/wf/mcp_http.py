"""WRITE_FORWARD Remote MCP — look + approve + lane_send.

Bind 127.0.0.1. Tailscale Funnel publishes https://<magic>/mcp.
Do not expose kernel inject / write_forward / run_shell / file bodies.
lane_send is IR: name a card, Mac codes TTY, Bot reads the receipt.
"""
from __future__ import annotations

import hmac
import json
import os
import time
from pathlib import Path
from typing import Any, Awaitable, Callable

import uvicorn
from fastmcp import FastMCP
from fastmcp.server.auth import StaticTokenVerifier
from fastmcp.server.event_store import EventStore
from starlette.requests import Request
from starlette.responses import JSONResponse

HERE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("GBOTAR0_HOME", HERE.parents[1]))
os.environ.setdefault("GBOTAR0_HOME", str(HOME))

import sys

if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))
LIB = HOME / "lib"
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from kernel import status  # noqa: E402
from router.look import receipt_gap as _receipt_gap  # noqa: E402
from router.look import resume_check as _resume_check  # noqa: E402
from router.look import state_delta as _state_delta  # noqa: E402
from router.look import successor_preview as _successor_preview  # noqa: E402
from router.lane_send import lane_receipt as _lane_receipt  # noqa: E402
from router.lane_send import lane_send as _lane_send  # noqa: E402
from router.lane_wave import fire_wave as _fire_wave  # noqa: E402
from router.lane_wave import join_wave as _join_wave  # noqa: E402
from router.lane_wave import pulse_wave as _pulse_wave  # noqa: E402
from router.triad_fire import triad_fire as _triad_fire  # noqa: E402
from router.triad_fire import triad_status as _triad_status  # noqa: E402
from loop.engine import envelope, look_fires, mandated_follow  # noqa: E402

HOST = os.environ.get("WF_MCP_HOST", "127.0.0.1")
PORT = int(os.environ.get("WF_MCP_PORT", "8787"))
TOKEN_PATH = Path(os.environ.get("WF_MCP_TOKEN_FILE", str(HOME / "state" / "wf" / "mcp.bearer")))
PUBLIC_HOST = os.environ.get("WF_MCP_PUBLIC_HOST", "edgars-mac-mini.tail9ff217.ts.net")


def load_token() -> str:
    if not TOKEN_PATH.is_file():
        raise SystemExit(f"missing bearer file: {TOKEN_PATH} — run: wf mcp start")
    token = TOKEN_PATH.read_text(encoding="utf-8").strip()
    if not token:
        raise SystemExit(f"empty bearer file: {TOKEN_PATH}")
    return token


HEALTH_TOOLS = (
    "cp_status",
    "wf_status",
    "list_ready",
    "approve_gate",
    "measure_tree",
    "lane_send",
    "lane_receipt",
    "lane_wave",
    "lane_pulse",
    "lane_join",
    "triad_status",
    "triad_fire",
    "receipt_gap",
    "state_delta",
    "successor_preview",
    "resume_check",
    "follow_through",
    "grill_me",
    "execution_plan",
    "update_card",
)


def health_payload() -> dict:
    """Unauthenticated probe. Funnel GET / must not 404 or Bot treats Mini as down."""
    return {
        "ok": True,
        "name": "relay",
        "mcp": "/mcp",
        "tools_n": len(HEALTH_TOOLS),
        "user_relay": "user-relay",
    }


def sessionless_mcp_get_payload() -> dict:
    """Finite GET /mcp body. Infinite SSE here is Bot AddMcpServer DeadlineExceeded."""
    return {
        **health_payload(),
        "status": "up",
        "session": "required",
        "tools": list(HEALTH_TOOLS),
        "note": "POST initialize to /mcp with Bearer. GET /mcp without session is a finite probe, not SSE.",
    }


AsgiApp = Callable[[dict[str, Any], Callable, Callable], Awaitable[None]]


class SessionlessGetMcp:
    """GET /mcp without mcp-session-id returns finished JSON. Sessionful GET stays SSE.

    Grok Bot AddMcpServer GETs the plugin URL and waits for a closed HTTP body.
    FastMCP GET-without-session as SSE never finishes → DeadlineExceeded, and
    uvicorn writes 0 access-log lines until the request ends.
    """

    def __init__(self, app: AsgiApp, token: str) -> None:
        self.app = app
        self.token = token

    def _headers(self, scope: dict[str, Any]) -> dict[str, str]:
        return {
            key.decode("latin-1").lower(): value.decode("latin-1")
            for key, value in (scope.get("headers") or ())
        }

    def _authorized(self, headers: dict[str, str]) -> bool:
        offered = headers.get("authorization", "")
        expected = f"Bearer {self.token}"
        if len(offered) != len(expected):
            return False
        return hmac.compare_digest(offered, expected)

    async def _send_json(self, send: Callable, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [
                    (b"content-type", b"application/json"),
                    (b"content-length", str(len(body)).encode("ascii")),
                    (b"cache-control", b"no-store"),
                ],
            }
        )
        await send({"type": "http.response.body", "body": body})

    async def __call__(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        if scope.get("type") == "http" and scope.get("method") in {"GET", "HEAD"}:
            path = (scope.get("path") or "").rstrip("/") or "/"
            if path == "/mcp":
                headers = self._headers(scope)
                if not headers.get("mcp-session-id"):
                    if not self._authorized(headers):
                        await self._send_json(send, 401, {"ok": False, "error": "unauthorized"})
                        return
                    if scope.get("method") == "HEAD":
                        body = json.dumps(sessionless_mcp_get_payload()).encode("utf-8")
                        await send(
                            {
                                "type": "http.response.start",
                                "status": 200,
                                "headers": [
                                    (b"content-type", b"application/json"),
                                    (b"content-length", str(len(body)).encode("ascii")),
                                    (b"cache-control", b"no-store"),
                                ],
                            }
                        )
                        await send({"type": "http.response.body", "body": b""})
                        return
                    await self._send_json(send, 200, sessionless_mcp_get_payload())
                    return
        await self.app(scope, receive, send)


def _measure_card() -> dict:
    latest = HOME / "state" / "measure" / "LATEST.json"
    summon = HOME / "state" / "summon" / "LATEST.md"
    age_s = None
    if latest.is_file():
        age_s = int(time.time() - latest.stat().st_mtime)
    card: dict = {
        "ok": True,
        "note": "LOOK only — this is last measure, not a fresh sample. Run gbotar0 measure on the Mac to resample.",
        "latest": str(latest) if latest.is_file() else None,
        "age_s": age_s,
        "stale": (age_s is not None and age_s > 900),
    }
    if latest.is_file():
        try:
            data = json.loads(latest.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            data = {}
        card["generated"] = data.get("generated") or data.get("at")
        card["keys"] = sorted(list(data))[:24]
    if summon.is_file():
        card["summon_head"] = summon.read_text(encoding="utf-8").splitlines()[:40]
    return card


def _after(name: str, rec: dict, *, key: str = "") -> dict:
    """Bot never receives a bare result. Inspect, then name the next hop."""
    try:
        out = mandated_follow(name, rec, fires=look_fires(), key=key, surface="mcp")
    except Exception:
        out = envelope(name, rec, surface="mcp")
    return out


def build_server() -> FastMCP:
    token = load_token()
    auth = StaticTokenVerifier(
        tokens={token: {"client_id": "gbotar0-relay", "scopes": ["relay"]}},
        required_scopes=["relay"],
    )
    mcp = FastMCP(
        "relay",
        instructions=(
            "Grok Bot face. LOOK + approve_gate + lane_send + lane_wave + "
            "lane_pulse + triad_fire + receipt_gap + state_delta + "
            "successor_preview + resume_check. Connect tools conditionally. "
            "→ means inspect, then stop or act narrowly. Never a whole wave "
            "because you checked. Speak only stall|gate|green-claim|auth|"
            "holdout|land-fail. INJECTED ≠ DONE. Relay does not attest. "
            "Mini-only GREEN. Every tool returns `after`: inspect, then "
            "continue or stop. follow_through names the interstitial hop. "
            "Do not run A, B, and C because they appear in a chain. "
            "grill_me before writing a new routine. execution_plan is "
            "awareness, not a gate. Do not wait for okay."
        ),
        auth=auth,
    )

    @mcp.tool
    def cp_status() -> dict:
        """One critical-path spine row. Silence unless escalate."""
        st = status()
        return _after("cp_status", {"ok": True, "cp": st.get("cp"), "row": st.get("cp_row")})

    @mcp.tool
    def wf_status() -> dict:
        """Kernel counts + spine. Ready ≠ critical path."""
        return _after("wf_status", status())

    @mcp.tool
    def list_ready() -> dict:
        """Slack inventory. LOOK only. Never a work queue."""
        return _after("list_ready", {"ok": True, "ready": status().get("ready") or [], "note": "slack, not spine"})

    @mcp.tool
    def approve_gate(wo_id: str) -> dict:
        """LOOK the gate. Owner yes is Mac `gbotar0 wf approve`. Bot does not approve."""
        st = status()
        row = None
        for key in ("cp_row", "ready", "gated"):
            cand = st.get(key)
            if isinstance(cand, dict) and str(cand.get("id") or "") == wo_id:
                row = cand
                break
        return _after(
            "approve_gate",
            {
                "ok": False,
                "action": "refuse",
                "code": "owner_on_mac",
                "wo": wo_id,
                "row": row,
                "note": "Bot MCP must not wf approve. Owner: gbotar0 wf approve " + wo_id,
            },
        )

    @mcp.tool
    def measure_tree() -> dict:
        """Last compound sample. Measure ≠ packet. Dirty blocks --unpark."""
        return _after("measure", _measure_card())

    @mcp.tool
    def lane_send(instruction: str, commit: bool = True, lane: str = "") -> dict:
        """Name a catalog card or predicate. Mac codes TTY and lands it. INJECTED ≠ DONE."""
        rec = _lane_send(instruction, commit=commit, lane=lane or None)
        return _after("lane_send", rec, key=lane)

    @mcp.tool
    def lane_receipt(key: str = "") -> dict:
        """LOOK last land, or by lane / message_id. No terminal read."""
        return _after("lane_receipt", _lane_receipt(key), key=key)

    @mcp.tool
    def lane_wave(commit: bool = True) -> dict:
        """Fire STANDING automation to all nine vocal lanes. Not a DM. INJECTED ≠ DONE."""
        return _after("lane_wave", _fire_wave(commit=commit))

    @mcp.tool
    def lane_pulse(repair: bool = False) -> dict:
        """Classify nine receipts. LOOK only on MCP. repair is Mac Owner."""
        return _after("lane_pulse", _pulse_wave(repair=False))

    @mcp.tool
    def lane_join() -> dict:
        """Fan-in dependents/successors. LOOK. Mark one CP child is Owner."""
        return _after("lane_join", _join_wave())

    @mcp.tool
    def triad_status() -> dict:
        """Mini AEN triad GREEN look. Relay does not attest."""
        return _after("triad_status", _triad_status())

    @mcp.tool
    def triad_fire(
        commit: bool = True,
        hourly: bool = False,
        lanes: str = "",
        force: bool = False,
    ) -> dict:
        """Rouse Mini roots to aen_attest. Default skips already-current.

        lanes: A0 | A0,C0 | A0,C0,G0 (or M-A0|…). Empty = all three in scope.
        force: re-attest a current root. Mini-only GREEN. INJECTED ≠ DONE.
        """
        parsed = [x.strip() for x in lanes.split(",") if x.strip()] if lanes else None
        return _after(
            "triad_fire",
            _triad_fire(commit=commit, hourly=hourly, lanes=parsed, force=force),
        )

    @mcp.tool
    def receipt_gap(key: str = "") -> dict:
        """Earliest missing delivery, execution, attestation, or join proof. Lane is not identity."""
        return _after("receipt_gap", _receipt_gap(key), key=key)

    @mcp.tool
    def state_delta() -> dict:
        """Compare last verified checkpoint to live. Changed facts, freshness, decision impact."""
        return _after("state_delta", _state_delta())

    @mcp.tool
    def successor_preview(key: str = "") -> dict:
        """Successor predicates, blockers, capacity, unlocks. Does not select a child."""
        return _after("successor_preview", _successor_preview(key or None), key=key)

    @mcp.tool
    def resume_check() -> dict:
        """Reconcile last close-day with current work, receipts, bindings. Prevents duplicate work."""
        return _after("resume_check", _resume_check())

    @mcp.tool
    def follow_through(command: str, key: str = "") -> dict:
        """Interstitial hop: inspect the last deliverable and name continue or STOP."""
        from loop.after import after as after_card

        return after_card(command, {}, surface="mcp")

    @mcp.tool
    def grill_me(action: str = "start", goal: str = "", answers_json: str = "") -> dict:
        """Interview for explicit context. save writes the session into the app. Not a gate."""
        from grill.session import list_sessions, load, save, start

        act = (action or "start").strip().lower()
        if act in {"start", "ask", "new"}:
            return start(goal)
        if act == "list":
            return {"ok": True, "sessions": list_sessions()}
        if act == "show":
            return load(goal or None)
        if act == "save":
            answers = {}
            if answers_json:
                try:
                    parsed = json.loads(answers_json)
                    if isinstance(parsed, dict):
                        answers = parsed
                except json.JSONDecodeError:
                    answers = {"raw": answers_json}
            if not goal:
                return {"ok": False, "block_reason": "save needs goal"}
            return save(goal, answers)
        return {"ok": False, "block_reason": f"unknown grill action: {action}"}

    @mcp.tool
    def execution_plan(intent: str = "", hops: str = "") -> dict:
        """Awareness capsule for the intended fire. Highlights permanent hops. Not a gate. Do not wait for okay."""
        from grill.plan import capsule

        extra = [x.strip() for x in hops.split(",") if x.strip()] if hops else None
        return capsule(intent, extra)

    @mcp.tool
    def update_card() -> dict:
        """LOOK: Mini version + needs_ship. Name ship/apply onto the box. Do not paste the app."""
        from update.card import card, write_card

        rec = card(refresh=False)
        write_card(rec)
        return rec

    @mcp.custom_route("/", methods=["GET"], name="relay-root")
    async def root(_request: Request) -> JSONResponse:
        return JSONResponse(health_payload())

    @mcp.custom_route("/health", methods=["GET"], name="relay-health")
    async def health(_request: Request) -> JSONResponse:
        return JSONResponse(health_payload())

    return mcp


def main() -> None:
    mcp = build_server()
    # Sessionful Streamable HTTP. Mini `grok mcp doctor` POSTs only and can look
    # healthy while Bot is blind. Origin guard on loopback+Funnel 403s Grok
    # cloud Origin. Bearer is the lock. uvicorn default timeout_keep_alive=5
    # closes idle SSE → Bot reconnect loop.
    # Sessionless GET /mcp must be finite JSON. Infinite SSE = DeadlineExceeded.
    inner = mcp.http_app(
        path="/mcp",
        stateless_http=False,
        json_response=False,
        host_origin_protection=False,
        allowed_hosts=[PUBLIC_HOST, f"{PUBLIC_HOST}:443", "127.0.0.1", "localhost"],
        event_store=EventStore(ttl=3600),
        retry_interval=3000,
    )
    relay = SessionlessGetMcp(inner, token=load_token())
    # Ping bridge on /bridge. Relay tools stay on /mcp. Funnel `/` is not reset.
    lib = str(LIB)
    if lib not in sys.path:
        sys.path.insert(0, lib)
    from bridge.mount import mount_bridge

    app = mount_bridge(relay, token=load_token())
    uvicorn.run(
        app,
        host=HOST,
        port=PORT,
        timeout_keep_alive=75,
        timeout_graceful_shutdown=5,
        access_log=True,
        lifespan="on",
        log_level="info",
    )


if __name__ == "__main__":
    main()
