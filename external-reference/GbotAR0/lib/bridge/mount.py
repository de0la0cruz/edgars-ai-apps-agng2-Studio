"""Serve the bridge under /bridge on the relay process.

Funnel already proxies https://edgars-mac-mini.tail9ff217.ts.net/ to 127.0.0.1:8787.
A new path there does not reset Funnel. The relay tool list stays on /mcp.
"""
from __future__ import annotations

import asyncio
from typing import Any, Awaitable, Callable

from bridge.mcp_http import bridge_app

Asgi = Callable[[dict[str, Any], Callable, Callable], Awaitable[None]]
PREFIX = "/bridge"


def bridge_rest(path: str) -> str | None:
    if path != PREFIX and not path.startswith(PREFIX + "/"):
        return None
    rest = path[len(PREFIX) :] or "/"
    if not rest.startswith("/"):
        rest = "/" + rest
    if len(rest) > 1:
        rest = rest.rstrip("/")
    return rest or "/"


class AppMount:
    """Route /bridge* to the ping bridge. Forward lifespan to both apps."""

    def __init__(self, relay: Asgi, bridge: Asgi) -> None:
        self.relay = relay
        self.bridge = bridge

    async def __call__(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        if scope.get("type") == "lifespan":
            await self._lifespan(scope, receive, send)
            return
        if scope.get("type") == "http":
            rest = bridge_rest(scope.get("path") or "/")
            if rest is not None:
                child = dict(scope)
                child["path"] = rest
                child["raw_path"] = rest.encode("ascii", "ignore")
                await self.bridge(child, receive, send)
                return
        await self.relay(scope, receive, send)

    async def _drive(self, app: Asgi, scope: dict[str, Any], first: dict) -> tuple[asyncio.Queue, asyncio.Queue, asyncio.Task]:
        incoming: asyncio.Queue = asyncio.Queue()
        outgoing: asyncio.Queue = asyncio.Queue()
        await incoming.put(first)

        async def child_receive() -> dict:
            return await incoming.get()

        async def child_send(message: dict) -> None:
            await outgoing.put(message)

        task = asyncio.create_task(app(dict(scope), child_receive, child_send))
        return incoming, outgoing, task

    async def _lifespan(self, scope: dict[str, Any], receive: Callable, send: Callable) -> None:
        first = await receive()
        if first.get("type") != "lifespan.startup":
            await send({"type": "lifespan.startup.failed", "message": "expected startup"})
            return
        pairs = []
        try:
            for app in (self.relay, self.bridge):
                pairs.append(await self._drive(app, scope, first))
            for _incoming, outgoing, _task in pairs:
                msg = await asyncio.wait_for(outgoing.get(), timeout=20)
                if msg.get("type") != "lifespan.startup.complete":
                    raise RuntimeError(msg.get("message") or msg.get("type") or "startup failed")
        except Exception as exc:
            await send({"type": "lifespan.startup.failed", "message": str(exc)[:300]})
            for incoming, _outgoing, task in pairs:
                await incoming.put({"type": "lifespan.shutdown"})
                task.cancel()
            return
        await send({"type": "lifespan.startup.complete"})
        shutdown = await receive()
        for incoming, outgoing, task in pairs:
            await incoming.put(shutdown)
            msg = await asyncio.wait_for(outgoing.get(), timeout=20)
            if msg.get("type") != "lifespan.shutdown.complete":
                await send({"type": "lifespan.shutdown.failed", "message": str(msg)[:300]})
                return
            await task
        await send({"type": "lifespan.shutdown.complete"})


def mount_bridge(relay: Asgi, token: str) -> AppMount:
    return AppMount(relay, bridge_app(token))
