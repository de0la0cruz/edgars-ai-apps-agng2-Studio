"""WRITE inject types RUN. Mini does not write the ExecutionReceipt."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router.instructions import WRITE_TOKEN, render_write_tty  # noqa: E402
from router.write_inject import (  # noqa: E402
    source_refuses_er_write,
    write_inject,
)


MID = "IR.C0.20260905T221430Z.card"
PANE = "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"


class RenderTests(unittest.TestCase):
    def test_write_tty_has_distinct_needle_and_run(self) -> None:
        body = render_write_tty(lane="C1", message_id=MID)
        self.assertIn(WRITE_TOKEN, body)
        self.assertIn("INSTRUCTION WRITE", body)
        self.assertIn(f"gbotar0 route execution write {MID} C1 RECEIVED", body)
        self.assertNotIn("WAVE STANDING", body)


class WriteInjectTests(unittest.TestCase):
    def test_source_does_not_write_er(self) -> None:
        self.assertTrue(source_refuses_er_write())

    def test_dry_run_no_rpc_no_er(self) -> None:
        calls: list[tuple[str, dict]] = []

        def rpc(method: str, params: dict) -> dict:
            calls.append((method, params))
            return {"ok": True, "result": {"lines": []}}

        with (
            patch("router.write_inject.resolve_vocal", return_value={"ok": True, "lane": "C0", "pane": PANE}),
            patch(
                "router.write_inject._latest",
                return_value={"message_id": MID, "cli_confirmed": True, "pane": PANE},
            ),
            patch(
                "router.write_inject.load_delivery",
                return_value={"message_id": MID, "cli_confirmed": True},
            ),
            patch("router.write_inject.load_execution_receipt", return_value=None),
            patch("router.write_inject.delivery_typed", return_value=True),
        ):
            rec = write_inject("C0", commit=False, rpc_fn=rpc)
        self.assertEqual(calls, [])
        self.assertTrue(rec["ok"])
        self.assertTrue(rec["dry_run"])
        self.assertFalse(rec["er_present"])
        self.assertEqual(rec["needles"][0], WRITE_TOKEN)

    def test_blocks_on_untyped_spool(self) -> None:
        with (
            patch("router.write_inject.resolve_vocal", return_value={"ok": True, "lane": "C1", "pane": PANE}),
            patch("router.write_inject._latest", return_value={"message_id": MID, "cli_confirmed": False}),
            patch("router.write_inject.load_delivery", return_value={"message_id": MID, "cli_confirmed": False}),
            patch("router.write_inject.load_execution_receipt", return_value=None),
            patch("router.write_inject.delivery_typed", return_value=False),
        ):
            rec = write_inject("C1", commit=True)
        self.assertEqual(rec["lifecycle"], "BLOCKED")
        self.assertIn("tty-inject first", rec["reason"])

    def test_skips_when_er_present(self) -> None:
        with (
            patch("router.write_inject.resolve_vocal", return_value={"ok": True, "lane": "A1", "pane": PANE}),
            patch("router.write_inject._latest", return_value={"message_id": MID}),
            patch("router.write_inject.load_delivery", return_value={"message_id": MID, "cli_confirmed": True}),
            patch(
                "router.write_inject.load_execution_receipt",
                return_value={"lifecycle": "RECEIVED", "message_id": MID},
            ),
        ):
            rec = write_inject("A1", commit=True)
        self.assertTrue(rec["ok"])
        self.assertTrue(rec["er_present"])
        self.assertEqual(rec["lifecycle"], "RECEIVED")
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertNotEqual(rec["lifecycle"], "DONE")

    def test_commit_refuses_dead_mcp(self) -> None:
        with (
            patch("router.write_inject.resolve_vocal", return_value={"ok": True, "lane": "C0", "pane": PANE}),
            patch("router.write_inject._latest", return_value={"message_id": MID, "cli_confirmed": True, "pane": PANE}),
            patch("router.write_inject.load_delivery", return_value={"message_id": MID, "cli_confirmed": True}),
            patch("router.write_inject.load_execution_receipt", return_value=None),
            patch("router.write_inject.delivery_typed", return_value=True),
            patch("router.mcp_pane_reload.mcp_up", return_value={"ok": False, "n": 0}),
        ):
            rec = write_inject("C0", commit=True, rpc_fn=lambda m, p: {"ok": True})
        self.assertEqual(rec["lifecycle"], "BLOCKED")
        self.assertEqual(rec.get("stop_reason"), "MCP_NOT_UP")
        self.assertIn("MCP_NOT_UP", rec["reason"])
        self.assertEqual(rec.get("repair"), "gbotar0 mcp-pane-reload")
        self.assertEqual(rec.get("next_verb"), "STOP")


if __name__ == "__main__":
    unittest.main()
