"""Grill-Me + plan capsule. Awareness, not a gate."""
from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest import mock

from grill.plan import capsule, header
from grill.questions import QUESTIONS
from grill.taxonomy import classify_hop


class Taxonomy(unittest.TestCase):
    def test_wave_is_permanent_cp(self):
        rec = classify_hop("lane-wave")
        self.assertTrue(rec["permanent"])
        self.assertEqual(rec["path"], "critical-path")

    def test_measure_is_reversible_slack(self):
        rec = classify_hop("measure")
        self.assertEqual(rec["permanence"], "reversible")
        self.assertEqual(rec["path"], "slack")

    def test_send_is_historically_marked(self):
        rec = classify_hop("lane_send")
        self.assertEqual(rec["permanence"], "historically-marked")

    def test_ready_is_slack(self):
        rec = classify_hop("list_ready")
        self.assertEqual(rec["path"], "slack")


class Capsule(unittest.TestCase):
    def test_not_a_gate(self):
        card = capsule("morning")
        self.assertFalse(card["gate"])
        self.assertFalse(card["owner_okay_required"])
        self.assertIn("triad_fire", card["permanent"])
        self.assertIn("lane_wave", card["permanent"])
        self.assertIn("measure", card["reversible"])

    def test_repair_is_cp_not_wave(self):
        card = capsule("repair")
        self.assertIn("lane_receipt", card["critical_path"])
        self.assertNotIn("lane_wave", [h["hop"] for h in card["hops"]])

    def test_slack_sequence(self):
        card = capsule("slack")
        self.assertIn("list_ready", card["slack"])
        self.assertEqual(card["permanent"], [])

    def test_header_says_not_a_gate(self):
        line = header("attest")
        self.assertIn("NOT A GATE", line)
        self.assertIn("permanent=", line)


class Questions(unittest.TestCase):
    def test_bank_covers_desktop_and_permanence(self):
        ids = {q["id"] for q in QUESTIONS}
        self.assertTrue({"goal", "desktop_delta", "path", "permanence", "implicit"} <= ids)


class Save(unittest.TestCase):
    def test_save_writes_copies(self):
        from grill import session as sess

        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            with mock.patch.object(sess, "SESSIONS", root / "sessions"), mock.patch.object(
                sess, "STATE", root
            ), mock.patch.object(sess, "DOCS", root / "docs"), mock.patch.object(
                sess, "SKILLS", root / "skills"
            ):
                card = sess.save(
                    "test automation",
                    {q["id"]: "answered" for q in QUESTIONS},
                    session_id="TEST1",
                )
                self.assertTrue(card["ok"])
                self.assertEqual(card["status"], "saved")
                self.assertTrue((root / "sessions" / "TEST1.json").is_file())
                self.assertTrue((root / "docs" / "TEST1.md").is_file())
                self.assertTrue((root / "skills" / "grill-TEST1.md").is_file())


if __name__ == "__main__":
    unittest.main()
