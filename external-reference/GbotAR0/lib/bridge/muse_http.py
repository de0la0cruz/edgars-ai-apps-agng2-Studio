"""MCP tools for the Muse file bridge. Not relay tools. Not the Grok ping tools."""
from __future__ import annotations

import os
from pathlib import Path

from fastmcp import FastMCP
from fastmcp.server.auth import StaticTokenVerifier
from fastmcp.server.event_store import EventStore
from starlette.requests import Request
from starlette.responses import JSONResponse

from bridge.http import SessionlessGet
from bridge.ping_muse import read_muse, write_muse

PUBLIC_HOST = os.environ.get("WF_MCP_PUBLIC_HOST", "edgars-mac-mini.tail9ff217.ts.net")
TOOLS = ("ping_from_muse", "read_to_muse", "read_from_muse", "muse_status")
INSTRUCTIONS = (
    "File channel between Muse and GbotAR0 on this Mini. "
    "Not the relay. Not the Grok Bot paste bridge. "
    "ping_from_muse writes muse/state/channel/FROM_MUSE.txt. "
    "read_to_muse reads muse/state/channel/TO_MUSE.txt. "
    "FILE_WRITTEN is not a chat send. Do not paste the bearer. Do not use osascript."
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


def sessionless_payload() -> dict:
    return {
        **health_payload(),
        "status": "up",
        "session": "required",
        "note": "POST initialize to /mcp with Bearer. GET /mcp without a session is finite JSON, not SSE.",
    }


def health_payload() -> dict:
    return {
        "ok": True,
        "name": "muse",
        "mcp": "/mcp",
        "tools": list(TOOLS),
        "tools_n": len(TOOLS),
        "not": "relay",
        "not_also": "grok-bridge",
    }


def build_server(*, token: str | None = None, auth: bool = True) -> FastMCP:
    kwargs = {}
    if auth:
        secret = token if token is not None else load_token()
        kwargs["auth"] = StaticTokenVerifier(
            tokens={secret: {"client_id": "gbotar0-muse", "scopes": ["muse"]}},
            required_scopes=["muse"],
        )
    mcp = FastMCP("muse", instructions=INSTRUCTIONS, **kwargs)

    @mcp.tool
    def ping_from_muse(from_name: str = "muse", message: str = "") -> dict:
        """Muse → GbotAR0. Writes FROM_MUSE.txt. message= required. Not a chat send."""
        return write_muse(direction="from_muse", message=message, from_name=from_name)

    @mcp.tool(name="read_to_muse")
    def read_to_muse_tool() -> dict:
        """Read TO_MUSE.txt only. Not an arbitrary file read."""
        return read_muse(direction="to_muse")

    @mcp.tool(name="read_from_muse")
    def read_from_muse_tool() -> dict:
        """Read FROM_MUSE.txt only. Not an arbitrary file read."""
        return read_muse(direction="from_muse")

    @mcp.tool
    def muse_status() -> dict:
        """Name the file channel. No bearer. No click. No window paste."""
        return {
            "ok": True,
            "name": "muse",
            "sent": False,
            "channel": "muse/state/channel",
            "from_muse": "FROM_MUSE.txt",
            "to_muse": "TO_MUSE.txt",
            "paste": False,
            "osascript": False,
        }

    @mcp.custom_route("/", methods=["GET"], name="muse-root")
    async def root(_request: Request) -> JSONResponse:
        return JSONResponse(health_payload())

    @mcp.custom_route("/health", methods=["GET"], name="muse-health")
    async def health(_request: Request) -> JSONResponse:
        return JSONResponse(health_payload())

    return mcp


def muse_app(token: str):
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
            "localhost",
            "localhost:8787",
        ],
        event_store=EventStore(ttl=3600),
        retry_interval=3000,
    )
    return SessionlessGet(inner, token=token, payload=sessionless_payload)
