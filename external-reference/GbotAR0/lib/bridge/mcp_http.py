"""MCP tools for the ping bridge. Not relay tools.

ping_cursor writes the file. ping_grok posts one paste. Neither is 'sent'.
"""
from __future__ import annotations

import os
from pathlib import Path

from fastmcp import FastMCP
from fastmcp.server.auth import StaticTokenVerifier
from fastmcp.server.event_store import EventStore
from starlette.requests import Request
from starlette.responses import JSONResponse

from bridge.http import TOOLS, SessionlessGet, health_payload
from bridge.ping_file import read_cursor_ping, read_from_cursor, write_cursor_ping, write_from_cursor
from bridge.ping_grok import ping_grok as post_ping

PUBLIC_HOST = os.environ.get("WF_MCP_PUBLIC_HOST", "edgars-mac-mini.tail9ff217.ts.net")
INSTRUCTIONS = (
    "Two-way open-message channel between Cursor and Grok Bot on this Mini. "
    "Not the relay look socket. Do not inject, write_forward, run_shell, or read arbitrary files. "
    "ping_cursor writes inbox-outbox/FROM_GROK_BOT.txt with required message= body (not hi). "
    "ping_from_cursor writes inbox-outbox/FROM_CURSOR.txt with required message= body. "
    "ping_grok posts one CoreGraphics paste (note= open body) into the one on-screen Grok Bot window. "
    "PASTE_POSTED is not sent. COMPOSER_STAGED is not sent. File channel ≠ chat line. "
    "Do not paste the bearer. Do not use osascript."
)


def token_path() -> Path:
    home = Path(os.environ.get("GBOTAR0_HOME", Path(__file__).resolve().parents[2]))
    return Path(os.environ.get("WF_MCP_TOKEN_FILE", str(home / "state" / "wf" / "mcp.bearer")))


def load_token() -> str:
    path = token_path()
    if not path.is_file():
        raise SystemExit(f"missing bearer file: {path}")
    token = path.read_text(encoding="utf-8").strip()
    if not token:
        raise SystemExit(f"empty bearer file: {path}")
    return token


def build_server(*, token: str | None = None, auth: bool = True) -> FastMCP:
    kwargs = {}
    if auth:
        secret = token if token is not None else load_token()
        kwargs["auth"] = StaticTokenVerifier(
            tokens={secret: {"client_id": "gbotar0-bridge", "scopes": ["bridge"]}},
            required_scopes=["bridge"],
        )
    mcp = FastMCP("bridge", instructions=INSTRUCTIONS, **kwargs)

    @mcp.tool
    def ping_cursor(from_name: str = "grok-bot", message: str = "") -> dict:
        """Grok Bot → Cursor. Writes FROM_GROK_BOT.txt. message= required (not hi)."""
        return write_cursor_ping(from_name=from_name, message=message)

    @mcp.tool(name="ping_from_cursor")
    def ping_from_cursor_tool(from_name: str = "cursor", message: str = "") -> dict:
        """Cursor → Grok Bot file channel. Writes FROM_CURSOR.txt. message= required."""
        return write_from_cursor(from_name=from_name, message=message)

    @mcp.tool(name="ping_grok")
    def ping_grok_tool(note: str = "", dry: bool = False, force: bool = False) -> dict:
        """Cursor → Grok Bot paste hop. note= open body. PASTE_POSTED is not sent. dry looks only."""
        return post_ping(dry=dry, note=note, force=force)

    @mcp.tool
    def bridge_status() -> dict:
        """Socket and window look. No bearer in the result. No click."""
        from bridge.ctl import doctor

        return doctor()

    @mcp.tool(name="read_cursor_ping")
    def read_cursor_ping_tool() -> dict:
        """Read FROM_GROK_BOT.txt only. Not an arbitrary file read."""
        return read_cursor_ping()

    @mcp.tool(name="read_from_cursor")
    def read_from_cursor_tool() -> dict:
        """Read FROM_CURSOR.txt only. Not an arbitrary file read."""
        return read_from_cursor()

    @mcp.custom_route("/", methods=["GET"], name="bridge-root")
    async def root(_request: Request) -> JSONResponse:
        return JSONResponse(health_payload())

    @mcp.custom_route("/health", methods=["GET"], name="bridge-health")
    async def health(_request: Request) -> JSONResponse:
        return JSONResponse(health_payload())

    return mcp


def bridge_app(token: str):
    mcp = build_server(token=token, auth=True)
    inner = mcp.http_app(
        path="/mcp",
        stateless_http=False,
        json_response=False,
        host_origin_protection=False,
        allowed_hosts=[
            PUBLIC_HOST,
            f"{PUBLIC_HOST}:443",
            "127.0.0.1",
            "127.0.0.1:8787",
            "127.0.0.1:8791",
            "127.0.0.1:8798",
            "localhost",
            "localhost:8787",
        ],
        event_store=EventStore(ttl=3600),
        retry_interval=3000,
    )
    return SessionlessGet(inner, token=token)


def root_routes_note() -> dict:
    return {"tools": list(TOOLS), "health": health_payload()}
