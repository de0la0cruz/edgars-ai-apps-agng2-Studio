"""Finite GET /mcp. An open SSE body is Grok Bot DeadlineExceeded."""
from __future__ import annotations

import hmac
import json
from typing import Any, Awaitable, Callable

Asgi = Callable[[dict[str, Any], Callable, Callable], Awaitable[None]]

TOOLS = ("ping_cursor", "ping_grok", "bridge_status", "read_cursor_ping")


def health_payload() -> dict:
    return {
        "ok": True,
        "name": "bridge",
        "mcp": "/mcp",
        "tools": list(TOOLS),
        "tools_n": len(TOOLS),
        "not": "relay",
    }


def sessionless_payload() -> dict:
    return {
        **health_payload(),
        "status": "up",
        "session": "required",
        "note": "POST initialize to /mcp with Bearer. GET /mcp without a session is finite JSON, not SSE.",
    }


class SessionlessGet:
    def __init__(self, app: Asgi, token: str) -> None:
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
                        body = json.dumps(sessionless_payload()).encode("utf-8")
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
                    await self._send_json(send, 200, sessionless_payload())
                    return
        await self.app(scope, receive, send)
