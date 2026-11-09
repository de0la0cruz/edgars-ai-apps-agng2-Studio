"""Look pin is a card, not an AGNG2 shard."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from look.pin import SCHEMA, build_pin, write_pin


class LookPin(unittest.TestCase):
    def test_missing_tree_is_still_a_pin(self) -> None:
        rec = build_pin(home=Path(tempfile.mkdtemp()))
        self.assertEqual(rec["schema"], SCHEMA)
        self.assertTrue(rec["look"])
        self.assertEqual(rec["acts"], "nothing acts")
        self.assertTrue(rec["notASecondWorktree"])
        self.assertIn("wf", rec)
        self.assertIsNone(rec["wf"]["cp"])

    def test_reads_wf_cp_and_writes_config(self) -> None:
        root = Path(tempfile.mkdtemp())
        wt = root / "agng2"
        (wt / ".wf").mkdir(parents=True)
        (wt / ".wf" / "CRITICAL_PATH").write_text("WO-S13-RLDLOMLAN\n", encoding="utf-8")
        (root / "config").mkdir()
        (root / "config" / "worktree.bind.json").write_text(
            json.dumps({"worktree": str(wt), "measure_ttl_seconds": 900}),
            encoding="utf-8",
        )
        rec = write_pin(home=root)
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["wf"]["cp"], "WO-S13-RLDLOMLAN")
        dest = root / "config" / "look.pin.json"
        self.assertTrue(dest.is_file())
        saved = json.loads(dest.read_text(encoding="utf-8"))
        self.assertEqual(saved["wf"]["cp"], "WO-S13-RLDLOMLAN")
        self.assertNotIn("REGEX SOURCE", json.dumps(saved))


if __name__ == "__main__":
    unittest.main()
