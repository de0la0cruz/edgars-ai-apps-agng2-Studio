"""lane_send — Bot names a card; Mac codes TTY; no live Agentastic send."""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router import instructions, lane_send, panes  # noqa: E402
from router.instructions import lookup, render_tty  # noqa: E402
from router.lane_send import lane_send as fire  # noqa: E402
from router.panes import resolve_vocal  # noqa: E402


class CatalogTests(unittest.TestCase):
    def test_nine_vocal_cards(self) -> None:
        cat = instructions.load_catalog()
        self.assertEqual(cat["vocal"], ["A0", "C0", "G0", "A1", "A3", "C1", "C2", "G1", "G4"])
        for lid in cat["vocal"]:
            card = lookup(lid)
            self.assertIsNotNone(card, lid)
            self.assertEqual(card["lane"], lid)

    def test_aliases(self) -> None:
        self.assertEqual(lookup("M-A1")["id"], "A1")
        self.assertEqual(lookup("APORIA")["id"], "A1")
        self.assertEqual(lookup("BUILD")["id"], "C0")
        self.assertEqual(lookup("MOVE")["lane"], None)

    def test_refuse_paragraph(self) -> None:
        self.assertIsNone(lookup("please go write a novel route for C0 now"))


class TtyTests(unittest.TestCase):
    def test_tty_is_coded_not_composed(self) -> None:
        card = lookup("A1")
        body = render_tty(
            card,
            lane="A1",
            pane="5A86AB5E-7E54-4F2B-AAA2-1D5E124ADE2B",
            session="M-A1",
            message_id="IR.A1.TEST.card",
            sha="abc",
        )
        self.assertIn("INSTRUCTION A1", body)
        self.assertIn("INJECTED ≠ DONE", body)
        self.assertIn("config/instructions/CATALOG.json#A1", body)
        self.assertIn("gbotar0 route execution write IR.A1.TEST.card A1 RECEIVED", body)
        self.assertIn("WAVE STANDING", body)


class PaneTests(unittest.TestCase):
    def test_triad_from_route_live_fixture(self) -> None:
        live = {
            "roles": {
                "A0": {"terminal_id": "70970C8D-0CF6-4379-A6EC-33035550C6DA", "session_name": "M-A0"},
                "C0": {"terminal_id": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD", "session_name": "M-C0"},
                "G0": {"terminal_id": "456D2584-5720-45BD-950D-460C9CDF98C4", "session_name": "M-G0"},
            }
        }
        a0 = resolve_vocal("M-A0", probe=False, terminals=[{"terminal_id": "70970C8D-0CF6-4379-A6EC-33035550C6DA", "title": "M-A0"}], live=live)
        self.assertTrue(a0["ok"])
        self.assertEqual(a0["pane"], "70970C8D-0CF6-4379-A6EC-33035550C6DA")
        self.assertEqual(a0["source"], "route-live+dev-terminals")

    def test_single_uuid_uri_fail_closed(self):
        live = {
            "roles": {
                "A0": {
                    "terminal_id": "agentastic://74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD/A0",
                    "session_name": "M-A0",
                }
            }
        }
        rec = resolve_vocal("A0", probe=False, terminals=[], live=live)
        self.assertFalse(rec["ok"])
        self.assertIsNone(rec["pane"])
        self.assertTrue(str(rec.get("block_reason") or "").startswith("PANE_UNKNOWN"))

    def test_child_from_terminals(self) -> None:
        terminals = [{"terminal_id": "5A86AB5E-7E54-4F2B-AAA2-1D5E124ADE2B", "title": "M-A1"}]
        with patch.object(panes, "_load_cache", return_value={}):
            a1 = resolve_vocal("A1", probe=False, terminals=terminals, registry={"lanes": {}}, live={"roles": {}})
        self.assertTrue(a1["ok"])
        self.assertEqual(a1["source"], "dev-terminals")

    def test_unknown_lane(self) -> None:
        bad = resolve_vocal("Z9", probe=False, terminals=[], live={"roles": {}})
        self.assertFalse(bad["ok"])


class FireTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory()
        self._idem = Path(self._tmp.name) / "IDEMPOTENCY.json"
        self._idem_patch = patch.object(lane_send, "IDEM_PATH", self._idem)
        self._idem_patch.start()

    def tearDown(self) -> None:
        self._idem_patch.stop()
        self._tmp.cleanup()

    def test_unknown_refused(self) -> None:
        rec = fire("write me a custom essay")
        self.assertFalse(rec["ok"])
        self.assertIn("UNKNOWN_INSTRUCTION", rec["block_reason"])
        self.assertTrue(rec["escalate"])

    def test_move_needs_lane(self) -> None:
        rec = fire("MOVE")
        self.assertFalse(rec["ok"])
        self.assertIn("LANE_REQUIRED", rec["block_reason"])

    def test_dry_run_packages_without_send(self) -> None:
        live = {"roles": {"C0": {"terminal_id": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD", "session_name": "M-C0"}}}
        sent = []

        def fake_send(pane: str, text: str, **kwargs: object) -> dict:
            sent.append((pane, text))
            return {"ok": True, "message_id": "NOPE"}

        with patch.object(lane_send, "resolve_vocal", return_value={
            "ok": True, "lane": "C0", "pane": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD",
            "session": "M-C0", "source": "route-live",
        }):
            rec = fire("C0", commit=False, send=fake_send)
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["delivery"], "PACKAGED")
        self.assertEqual(rec["lifecycle"], "READY_TO_INJECT")
        self.assertFalse(rec["escalate"])
        self.assertEqual(sent, [])
        self.assertTrue(Path(rec["tty_path"]).is_file())
        _ = live

    def test_commit_lands_and_silences(self) -> None:
        def fake_send(pane: str, text: str, **kwargs: object) -> dict:
            self.assertIn("INSTRUCTION C0", text)
            self.assertIn("INJECTED ≠ DONE", text)
            mid = str(kwargs.get("message_id") or "")
            self.assertTrue(mid.endswith(".card"), mid)
            self.assertEqual(kwargs.get("to_lane"), "C0")
            return {
                "ok": True,
                "message_id": mid,
                "last_send": {
                    "message_id": mid,
                    "delivery": "OK",
                    "lifecycle": "INJECTED",
                    "pane": pane,
                    "to_lane": "C0",
                },
            }

        with patch.object(lane_send, "resolve_vocal", return_value={
            "ok": True, "lane": "C0", "pane": "PANE-C0", "session": "M-C0", "source": "fixture",
        }), patch("router.incoming.fan_ir_pointer", return_value={"ok": True, "wrote": False}):
            rec = fire("BUILD", commit=True, send=fake_send)
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["instruction"], "C0")
        self.assertEqual(rec["lifecycle"], "INJECTED")
        self.assertFalse(rec["escalate"])
        self.assertEqual(rec["note"], "INJECTED ≠ DONE")

    def test_commit_fans_one_pointer(self) -> None:
        def fake_send(pane: str, text: str, **kwargs: object) -> dict:
            return {
                "ok": True,
                "message_id": kwargs.get("message_id"),
                "last_send": {
                    "message_id": kwargs.get("message_id"),
                    "delivery": "OK",
                    "lifecycle": "INJECTED",
                    "to_lane": "C0",
                },
            }

        with tempfile.TemporaryDirectory() as tmp:
            wt = Path(tmp)
            (wt / ".agng" / "inbox" / "c0" / "incoming").mkdir(parents=True)
            with patch.object(lane_send, "resolve_vocal", return_value={
                "ok": True, "lane": "C0", "pane": "PANE-C0", "session": "M-C0", "source": "fixture",
            }), patch("router.incoming.bound_worktree", return_value=wt):
                rec = fire("BUILD", commit=True, send=fake_send)
            self.assertTrue(rec["ok"])
            files = list((wt / ".agng" / "inbox" / "c0" / "incoming").glob("GBOTAR0_IR_C0_*_POINTER.v1.json"))
            self.assertEqual(len(files), 1)
            body = files[0].read_text(encoding="utf-8")
            self.assertIn("IR_LAND_POINTER", body)
            self.assertIn('"pointer": true', body)
            self.assertIn('"cli_confirmed": false', body)
            self.assertNotIn("INSTRUCTION C0", body)

    def test_commit_types_same_card_after_spool(self) -> None:
        typed: list[tuple[str, str | None]] = []

        def fake_send(pane: str, text: str, **kwargs: object) -> dict:
            return {
                "ok": True,
                "message_id": kwargs.get("message_id"),
                "last_send": {
                    "message_id": kwargs.get("message_id"),
                    "delivery": "OK",
                    "lifecycle": "INJECTED",
                    "to_lane": "C0",
                },
            }

        def fake_type(lane: str, **kwargs: object) -> dict:
            typed.append((lane, str(kwargs.get("message_id") or "")))
            return {
                "ok": True,
                "lane": lane,
                "cli_confirmed": True,
                "spool": False,
                "lifecycle": "INJECTED",
                "message_id": kwargs.get("message_id"),
            }

        with patch.object(lane_send, "resolve_vocal", return_value={
            "ok": True, "lane": "C0", "pane": "PANE-C0", "session": "M-C0", "source": "fixture",
        }), patch("router.incoming.fan_ir_pointer", return_value={"ok": True, "wrote": False}):
            rec = fire("BUILD", commit=True, send=fake_send, type_after=True, type_fn=fake_type)
        self.assertTrue(rec["ok"])
        self.assertTrue(rec["cli_confirmed"])
        self.assertFalse(rec["spool"])
        self.assertEqual(typed[0][0], "C0")
        self.assertEqual(typed[0][1], rec["message_id"])

    def test_c1_s15b_refused_against_s13b_pin(self) -> None:
        sent = []

        def fake_send(pane: str, text: str, **kwargs: object) -> dict:
            sent.append(text)
            return {"ok": True}

        with patch.object(lane_send, "resolve_vocal", return_value={
            "ok": True, "lane": "C1", "pane": "PANE-C1", "session": "M-C1", "source": "fixture",
        }), patch.object(lane_send, "check_sector_pin", side_effect=lane_send.SectorPinMismatch("S15B", {"S13B"})):
            rec = fire("C1", commit=False, send=fake_send, sector="S15B")
        self.assertFalse(rec["ok"])
        self.assertIn("SECTOR_PIN_MISMATCH", rec["block_reason"])
        self.assertEqual(sent, [])

    def test_c1_s13b_packs_when_pin_matches(self) -> None:
        with patch.object(lane_send, "resolve_vocal", return_value={
            "ok": True, "lane": "C1", "pane": "PANE-C1", "session": "M-C1", "source": "fixture",
        }), patch.object(lane_send, "check_sector_pin", return_value=None):
            rec = fire("C1", commit=False, sector="S13B")
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["delivery"], "PACKAGED")
        self.assertTrue(Path(rec["tty_path"]).is_file())


class McpDispatchTests(unittest.TestCase):
    def test_kernel_inject_still_forbidden(self) -> None:
        wf = HERE.parent / "wf"
        if str(wf) not in sys.path:
            sys.path.insert(0, str(wf))
        from mcp_server import ALLOWED, FORBIDDEN, dispatch

        self.assertIn("lane_send", ALLOWED)
        self.assertIn("lane_receipt", ALLOWED)
        self.assertIn("lane_wave", ALLOWED)
        self.assertIn("lane_pulse", ALLOWED)
        self.assertIn("lane_join", ALLOWED)
        self.assertIn("triad_fire", ALLOWED)
        self.assertIn("triad_status", ALLOWED)
        self.assertIn("inject", FORBIDDEN)
        self.assertIn("run_shell", FORBIDDEN)
        refused = dispatch("inject", wo_id="WO-NEXT")
        self.assertEqual(refused["code"], "bot_on_hot_path")
        owner = dispatch("approve_gate", wo_id="WO-NEXT")
        self.assertEqual(owner["code"], "owner_on_mac")
        self.assertFalse(owner["ok"])


if __name__ == "__main__":
    unittest.main()
