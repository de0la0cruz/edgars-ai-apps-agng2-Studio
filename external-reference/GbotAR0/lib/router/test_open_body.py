from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from router.capability import can  # noqa: E402
from router.open_body import FAILURE, open_body  # noqa: E402


class OpenBodyLook(unittest.TestCase):
    def test_can_open_body_runnable(self):
        rec = can("open-body")
        self.assertTrue(rec["runnable"], rec)
        self.assertEqual(rec["state"], "RUNNABLE")

    def test_s13b_opens_commission_body_not_cite_only(self):
        rec = open_body("S13B")
        self.assertTrue(rec["ok"], rec.get("sentence"))
        self.assertEqual(rec["lifecycle"], "BODY_OPEN")
        self.assertEqual(rec["failure_mode"], FAILURE)
        self.assertTrue(rec["gap_next_is_not_the_program"])
        program = rec["program"]
        self.assertGreaterEqual(len(program), 2)
        first = program[0]["opened"]
        self.assertIn("Owner / installer", first["commission.authorOffice"])
        self.assertIn("isolated RASe evidence source", first["commission.what"])
        self.assertTrue(first["commission.producerMust"])
        self.assertIn("Another scan", first["exhausted.sentence"])
        gap = rec["gap_not_program"][0]["opened"]
        self.assertIn("bind a closed Sector 13", gap["next.Owner"])
        self.assertTrue(str(gap["cites.sourceCommission.sha256"]).startswith("fe05c673"))

    def test_unknown_set_is_stop(self):
        rec = open_body("NOT_A_SET")
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["next_verb"], "STOP")


class MayActCiteHash(unittest.TestCase):
    def test_bind_hunt_blocks(self):
        sys.path.insert(0, str(LIB / "measure"))
        from may_act import may_act  # noqa: E402

        rec = may_act("bind-hunt")
        self.assertEqual(rec["verdict"], "BLOCK")
        self.assertIn("CITE_HASH_NOT_OPEN_BODY", rec["reason"])
        self.assertEqual(rec["do"], "gbotar0 open-body S13B")

    def test_export_rase_blocks(self):
        sys.path.insert(0, str(LIB / "measure"))
        from may_act import may_act  # noqa: E402

        rec = may_act("export-rase")
        self.assertEqual(rec["verdict"], "BLOCK")

    def test_open_body_intent_allows(self):
        sys.path.insert(0, str(LIB / "measure"))
        from may_act import may_act  # noqa: E402

        rec = may_act("open-body")
        self.assertEqual(rec["verdict"], "ALLOW")


if __name__ == "__main__":
    unittest.main()
