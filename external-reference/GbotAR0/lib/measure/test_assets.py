"""S13B ladder + reconcile + sector gate. No live Mini."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT))


class LadderTests(unittest.TestCase):
    def test_empty_is_absent(self):
        from assets import derive_ladder

        ladder = derive_ladder({}, {"by_step": {}, "items": []})
        self.assertEqual(ladder["prefix"], "ABSENT_ARCHIVE")

    def test_capsule_ignored_in_scan(self):
        from assets import scan_receipts

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp) / "home"
            wt = Path(tmp) / "wt"
            cap = home / "receipts"
            cap.mkdir(parents=True)
            (cap / "WF_CAPSULE.S13B.json").write_text(
                json.dumps({"documentClass": "S13B_WF_CAPSULE", "step": 8, "terminal": "ok"}),
                encoding="utf-8",
            )
            obs = scan_receipts(home, wt, "S13B")
            self.assertEqual(obs["items"], [])

    def test_step_uses_node_id_not_parent_citation(self):
        from assets import _step_of

        data = {
            "documentClass": "SCHEMA_AND_STAGING",
            "nodeId": "S13B-05",
            "inboxCitation": {"capsuleParentDependencyAsReceived": {"path": "PARENT_BINDING.S13B-02.json"}},
        }
        path = Path("M_C0_S13B-05_SCHEMA_AND_STAGING.json")
        self.assertEqual(_step_of(data, path), 5)

    def test_holdout_wins_over_shadow_08(self):
        from assets import derive_ladder

        observed = {
            "by_step": {
                "1": [{"step": 1, "sha256": "a", "terminal": "ok"}],
                "2": [{"step": 2, "sha256": "b", "terminal": "ok"}],
                "3": [{"step": 3, "sha256": "c", "terminal": "ok"}],
                "4": [{"step": 4, "sha256": "d", "terminal": "ok"}],
                "5": [{"step": 5, "sha256": "e", "terminal": "ok"}],
                "6": [{"step": 6, "sha256": "f", "terminal": "ok"}],
                "7": [{"step": 7, "sha256": "g", "terminal": "BLOCKED_S13B_HUMAN_REVIEWED_HOLDOUT_REQUIRED", "path": ""}],
                "8": [{"step": 8, "sha256": "h", "terminal": "shadow"}],
            },
            "items": [],
        }
        ladder = derive_ladder({}, observed)
        self.assertEqual(ladder["prefix"], "BLOCKED_07_HUMAN_HOLDOUT")

    def test_persist_unchanged_increments_counter(self):
        from reconcile import persist_reconcile_digest

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            first = persist_reconcile_digest(home, "S13B", "abc", "BLOCKED_07_HUMAN_HOLDOUT", "holdout")
            self.assertFalse(first["unchanged"])
            second = persist_reconcile_digest(home, "S13B", "abc", "BLOCKED_07_HUMAN_HOLDOUT", "holdout")
            self.assertTrue(second["unchanged"])
            metrics = json.loads((home / "state/reconcile/METRICS.json").read_text(encoding="utf-8"))
            self.assertGreaterEqual(int(metrics["relook_unchanged_count"]), 1)


class SectorGateTests(unittest.TestCase):
    def test_s15b_refused_when_cp_is_s13b(self):
        from router.sector_gate import SectorPinMismatch, check_sector_pin

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            with self.assertRaises(SectorPinMismatch) as ctx:
                check_sector_pin(home, "S15B", lane="C1", play_sector="S13B")
            self.assertEqual(ctx.exception.code, "SECTOR_PIN_MISMATCH")

    def test_matching_pin_ok(self):
        from router.sector_gate import check_sector_pin

        with tempfile.TemporaryDirectory() as tmp:
            check_sector_pin(Path(tmp), "S13B", lane="C1", play_sector="S13B")


class AndonTests(unittest.TestCase):
    def test_attest_not_frozen(self):
        from andon import freeze_auto_move

        with tempfile.TemporaryDirectory() as tmp:
            self.assertIsNone(freeze_auto_move("attest", Path(tmp)))
            self.assertIsNone(freeze_auto_move("triad-fire", Path(tmp)))

    def test_measure_lie_freezes_lane_send(self):
        from andon import freeze_auto_move, measure_lie

        with tempfile.TemporaryDirectory() as tmp:
            home = Path(tmp)
            (home / "state/measure").mkdir(parents=True)
            (home / "state/assets").mkdir(parents=True)
            (home / "state/measure/LATEST.json").write_text(
                json.dumps({
                    "rows": [{
                        "id": "S13B",
                        "state": "ARCHIVE_PRESENT; CERG_DECOUPLED",
                        "next_act": "prep/verify",
                        "ladder_digest": "aaa",
                    }]
                }),
                encoding="utf-8",
            )
            (home / "state/assets/S13B.json").write_text(
                json.dumps({"prefix": "BLOCKED_07_HUMAN_HOLDOUT", "digest": "bbb"}),
                encoding="utf-8",
            )
            self.assertTrue(measure_lie(home))
            block = freeze_auto_move("lane-send", home)
            self.assertIsNotNone(block)
            self.assertIn("ANDON", block["code"])


if __name__ == "__main__":
    unittest.main()
