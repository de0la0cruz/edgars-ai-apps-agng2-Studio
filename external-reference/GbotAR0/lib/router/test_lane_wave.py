"""Concurrent wave is automation, not a DM broadcast."""
from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router.instructions import assignment_for, load_standing, render_tty  # noqa: E402
from router.lane_wave import classify_lane, fire_wave, load_automation  # noqa: E402
from router.instructions import lookup  # noqa: E402


class StandingGraphTests(unittest.TestCase):
    def test_nine_assignments_with_edges(self) -> None:
        wave = load_standing()
        lanes = [a["lane"] for a in wave["assignments"]]
        self.assertEqual(lanes, ["C0", "C1", "C2", "A1", "A3", "A0", "G0", "G1", "G4"])
        c0 = assignment_for("C0", wave)
        self.assertEqual(c0["unlocks"], ["C1", "C2", "A1", "A3"])
        a0 = assignment_for("A0", wave)
        self.assertEqual(a0["depends"], ["A1", "A3"])
        self.assertEqual(a0["unlocks"], ["G0"])


class UniqueTtyTests(unittest.TestCase):
    def test_fire_dry_run_nine_unique_bodies(self) -> None:
        sent: list[tuple[str, str]] = []

        def fake_send(pane: str, text: str, **kwargs: object) -> dict:
            sent.append((pane, text))
            return {"ok": True, "message_id": "NO", "last_send": {"lifecycle": "INJECTED", "delivery": "OK"}}

        with tempfile.TemporaryDirectory() as tmp:
            def prepare(card, **kw):
                lid = kw["lane"]
                body = render_tty(lookup(card), lane=lid, pane="fixture", session=f"M-{lid}",
                                  message_id=f"IR.{lid}.fixture", sha="fixture", depends=kw["depends"], unlocks=kw["unlocks"])
                path = Path(tmp)/f"{lid}.tty.txt"
                path.write_text(body)
                return {"ok": True, "lifecycle": "READY_TO_INJECT", "tty_path": str(path)}
            with patch("router.lane_wave.lane_send", side_effect=prepare), patch("router.lane_wave.ROLLUP", Path(tmp)/"rollup.json"):
                rollup = fire_wave(commit=False, send=fake_send)
            self.assertEqual(rollup["n"], 9)
            self.assertTrue(rollup["unique_tty"])
            self.assertEqual(sent, [])
            bodies = []
            for rec in rollup["lanes"]:
                body = Path(rec["tty_path"]).read_text(encoding="utf-8")
                bodies.append(body)
                self.assertIn("WAVE STANDING", body)
                self.assertIn("DEPENDS:", body)
                self.assertIn("UNLOCKS:", body)
                self.assertIn("INJECTED ≠ DONE", body)
                self.assertIn("RECEIVED", body)
        self.assertEqual(len(set(bodies)), 9)
        self.assertTrue(any("UNLOCKS: C1,C2,A1,A3" in b for b in bodies))
        self.assertTrue(any("DEPENDS: A1,A3" in b for b in bodies))

    def test_not_a_broadcast(self) -> None:
        card = lookup("C0")
        a = render_tty(card, lane="C0", pane="P0", session="M-C0", message_id="M0", sha="x", depends=[], unlocks=["C1"])
        b = render_tty(card, lane="C1", pane="P1", session="M-C1", message_id="M1", sha="x", depends=["C0"], unlocks=["C0"])
        self.assertNotEqual(a, b)


class ClassifyHonestyTests(unittest.TestCase):
    def test_injected_alone_is_spooled_not_moving(self) -> None:
        raw = {"message_id": "IR.C0.fixture", "lifecycle": "INJECTED", "spool": True}
        with patch("router.lane_wave._latest_for", return_value=raw), \
             patch("router.lane_wave.load_delivery", return_value=raw), \
             patch("router.lane_wave.load_execution_receipt", return_value=None), \
             patch("router.lane_wave._addressed_facet", return_value={}):
            rec = classify_lane("C0", {"lane": "C0", "card": "BUILD", "depends": [], "unlocks": ["C1"]})
        self.assertEqual(rec["state"], "reconcile")


class AutomationMergeTests(unittest.TestCase):
    def test_load_keeps_standing_edges(self) -> None:
        auto = load_automation()
        self.assertEqual(len(auto["assignments"]), 9)
        self.assertTrue(all(a.get("depends") is not None for a in auto["assignments"]))


if __name__ == "__main__":
    unittest.main()
