"""Bridge contracts. No click. No funnel. No bearer in the report."""
from __future__ import annotations

import json
import os
import tempfile
import unittest
from pathlib import Path

from bridge.http import TOOLS, health_payload, sessionless_payload
from bridge.mount import PREFIX, AppMount, bridge_rest
from bridge.ping_file import format_ping, read_cursor_ping, write_cursor_ping
from bridge.ping_grok import classify, composer_point, ping_grok


class PingFileTests(unittest.TestCase):
    def test_format_matches_bash_contract(self) -> None:
        self.assertEqual(
            format_ping("GbotAR0 · Agentastic Relay", "2026-09-23T18:28:40Z"),
            "hi\nfrom: GbotAR0 · Agentastic Relay\nat: 2026-09-23T18:28:40Z\n",
        )

    def test_write_and_read(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            card = write_cursor_ping("grok-bot", root=root, at="2026-09-23T18:28:40Z")
            self.assertEqual(card["code"], "PING_CURSOR")
            self.assertFalse(card["sent"])
            text = (root / "inbox-outbox" / "FROM_GROK_BOT.txt").read_text(encoding="utf-8")
            self.assertTrue(text.startswith("hi\n"))
            look = read_cursor_ping(root)
            self.assertEqual(look["code"], "PING_FILE_HI")

    def test_newline_in_name_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            card = write_cursor_ping("bad\nname", root=Path(tmp))
            self.assertEqual(card["code"], "BAD_FROM")


class WindowTests(unittest.TestCase):
    def test_composer_point_matches_proven_click(self) -> None:
        x, y = composer_point({"x": 16, "y": 282, "width": 760, "height": 692})
        self.assertAlmostEqual(x, 487.2)
        self.assertAlmostEqual(y, 926.0)

    def test_no_window(self) -> None:
        self.assertEqual(classify([])["code"], "NO_WINDOW")

    def test_two_windows_are_wrong_chat(self) -> None:
        row = {"owner": "Grok Bot", "name": "Grok Bot", "x": 0, "y": 0, "width": 800, "height": 600, "layer": 0}
        self.assertEqual(classify([row, dict(row)])["code"], "WRONG_CHAT")

    def test_one_window_would_paste_and_is_not_sent(self) -> None:
        card = classify([{
            "owner": "Grok Bot",
            "name": "Grok Bot",
            "x": 16,
            "y": 282,
            "width": 760,
            "height": 692,
            "layer": 0,
        }])
        self.assertEqual(card["code"], "WOULD_PASTE")
        self.assertFalse(card["sent"])
        self.assertEqual(card["chat_title"], "unreadable")
        self.assertAlmostEqual(card["point"]["x"], 487.2)

    def test_other_owner_ignored(self) -> None:
        card = classify([{
            "owner": "Safari",
            "name": "Grok Bot",
            "x": 0,
            "y": 0,
            "width": 800,
            "height": 600,
            "layer": 0,
        }])
        self.assertEqual(card["code"], "NO_WINDOW")


class RefuseTests(unittest.TestCase):
    def test_osascript_is_ae_hang(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("GBOTAR0_HOME")
            os.environ["GBOTAR0_HOME"] = tmp
            try:
                card = ping_grok(osascript=True)
            finally:
                if old is None:
                    os.environ.pop("GBOTAR0_HOME", None)
                else:
                    os.environ["GBOTAR0_HOME"] = old
            self.assertEqual(card["code"], "AE_HANG")
            self.assertFalse(card["sent"])

    def test_bearer_word_refused(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            old = os.environ.get("GBOTAR0_HOME")
            os.environ["GBOTAR0_HOME"] = tmp
            try:
                card = ping_grok(note="Authorization: Bearer secret-value")
            finally:
                if old is None:
                    os.environ.pop("GBOTAR0_HOME", None)
                else:
                    os.environ["GBOTAR0_HOME"] = old
            self.assertEqual(card["code"], "NOTE_HAS_BEARER")
            self.assertNotIn("secret-value", json.dumps(card))


class HttpTests(unittest.TestCase):
    def test_sessionless_is_finite_json(self) -> None:
        card = sessionless_payload()
        self.assertEqual(card["name"], "bridge")
        self.assertEqual(card["not"], "relay")
        self.assertEqual(card["session"], "required")
        self.assertEqual(tuple(card["tools"]), TOOLS)
        self.assertNotIn("event-stream", json.dumps(card))
        self.assertEqual(health_payload()["tools_n"], 4)

    def test_bridge_rest(self) -> None:
        self.assertEqual(bridge_rest("/bridge"), "/")
        self.assertEqual(bridge_rest("/bridge/mcp"), "/mcp")
        self.assertEqual(bridge_rest("/bridge/health"), "/health")
        self.assertIsNone(bridge_rest("/mcp"))
        self.assertTrue(PREFIX == "/bridge")


class MountTests(unittest.TestCase):
    def _run(self, app: AppMount, path: str) -> dict:
        import asyncio

        sent: list[dict] = []

        async def receive() -> dict:
            return {"type": "http.request", "body": b"", "more_body": False}

        async def send(message: dict) -> None:
            sent.append(message)

        asyncio.run(app({"type": "http", "method": "GET", "path": path, "headers": []}, receive, send))
        body = b"".join(m.get("body", b"") for m in sent if m["type"] == "http.response.body")
        return json.loads(body.decode())

    def test_prefix_does_not_hit_relay(self) -> None:
        async def relay(scope, receive, send):  # noqa: ARG001
            body = json.dumps({"app": "relay", "path": scope.get("path")}).encode()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": body})

        async def bridge(scope, receive, send):  # noqa: ARG001
            body = json.dumps({"app": "bridge", "path": scope.get("path")}).encode()
            await send({"type": "http.response.start", "status": 200, "headers": []})
            await send({"type": "http.response.body", "body": body})

        mount = AppMount(relay, bridge)
        self.assertEqual(self._run(mount, "/health")["app"], "relay")
        hit = self._run(mount, "/bridge/mcp")
        self.assertEqual(hit["app"], "bridge")
        self.assertEqual(hit["path"], "/mcp")


class ScrubTests(unittest.TestCase):
    def test_secret_not_in_report(self) -> None:
        from bridge.ctl import scrub

        secret = "super-secret-token-value"
        card = scrub({"ok": True, "echo": secret, "note": "fine"}, secret)
        self.assertNotIn(secret, json.dumps(card))
        self.assertIn("[bearer]", json.dumps(card))


if __name__ == "__main__":
    unittest.main()
