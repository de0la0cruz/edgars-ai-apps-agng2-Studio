"""Relay health probe — GET / must 200 so Bot does not treat Mini as down."""
from __future__ import annotations

import asyncio
import json
import unittest

from mcp_http import (
    HEALTH_TOOLS,
    SessionlessGetMcp,
    health_payload,
    sessionless_mcp_get_payload,
)


class HealthPayloadTests(unittest.TestCase):
    def test_unauthenticated_probe_shape(self) -> None:
        card = health_payload()
        self.assertTrue(card["ok"])
        self.assertEqual(card["name"], "relay")
        self.assertEqual(card["mcp"], "/mcp")
        self.assertEqual(card["tools_n"], 20)
        self.assertEqual(card["user_relay"], "user-relay")
        self.assertIn("triad_fire", HEALTH_TOOLS)
        self.assertIn("lane_wave", HEALTH_TOOLS)
        self.assertIn("receipt_gap", HEALTH_TOOLS)
        self.assertIn("state_delta", HEALTH_TOOLS)
        self.assertIn("follow_through", HEALTH_TOOLS)
        self.assertIn("grill_me", HEALTH_TOOLS)
        self.assertIn("execution_plan", HEALTH_TOOLS)
        self.assertIn("update_card", HEALTH_TOOLS)

    def test_sessionless_get_is_finite_json(self) -> None:
        card = sessionless_mcp_get_payload()
        self.assertEqual(card["status"], "up")
        self.assertEqual(card["session"], "required")
        self.assertEqual(card["tools"], list(HEALTH_TOOLS))
        self.assertNotIn("event-stream", json.dumps(card))


class SessionlessGetMcpTests(unittest.TestCase):
    def _run(self, wrapper: SessionlessGetMcp, scope: dict) -> tuple[int, bytes]:
        sent: list[dict] = []

        async def receive() -> dict:
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message: dict) -> None:
            sent.append(message)

        async def inner(scope: dict, receive, send) -> None:  # noqa: ARG001
            await send({"type": "http.response.start", "status": 299, "headers": []})
            await send({"type": "http.response.body", "body": b"inner"})

        wrapper.app = inner  # type: ignore[method-assign]
        asyncio.run(wrapper(scope, receive, send))
        start = next(m for m in sent if m["type"] == "http.response.start")
        body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
        return start["status"], body

    def test_sessionless_get_returns_json_not_inner(self) -> None:
        wrapper = SessionlessGetMcp(lambda *_: None, token="secret")  # type: ignore[arg-type]
        status, body = self._run(
            wrapper,
            {
                "type": "http",
                "method": "GET",
                "path": "/mcp",
                "headers": [(b"authorization", b"Bearer secret")],
            },
        )
        self.assertEqual(status, 200)
        payload = json.loads(body.decode())
        self.assertEqual(payload["session"], "required")
        self.assertEqual(payload["status"], "up")

    def test_sessionless_get_without_bearer_is_401(self) -> None:
        wrapper = SessionlessGetMcp(lambda *_: None, token="secret")  # type: ignore[arg-type]
        status, body = self._run(
            wrapper,
            {"type": "http", "method": "GET", "path": "/mcp", "headers": []},
        )
        self.assertEqual(status, 401)
        self.assertEqual(json.loads(body.decode())["error"], "unauthorized")

    def test_sessionful_get_passes_through(self) -> None:
        wrapper = SessionlessGetMcp(lambda *_: None, token="secret")  # type: ignore[arg-type]
        status, body = self._run(
            wrapper,
            {
                "type": "http",
                "method": "GET",
                "path": "/mcp",
                "headers": [
                    (b"authorization", b"Bearer secret"),
                    (b"mcp-session-id", b"abc"),
                ],
            },
        )
        self.assertEqual(status, 299)
        self.assertEqual(body, b"inner")


if __name__ == "__main__":
    unittest.main()
