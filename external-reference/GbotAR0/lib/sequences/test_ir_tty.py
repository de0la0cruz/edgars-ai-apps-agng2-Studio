"""ir-tty sequence. Named IR only. Standing spool forbidden."""
from __future__ import annotations

import unittest

from sequences.cli import _ir_identity, run_ir_tty
from sequences.catalog import COMPACT, SEQUENCES
from loop.kinds import COMPACT as ENGINE_COMPACT


class CompactWired(unittest.TestCase):
    def test_engine_matches_catalog(self):
        self.assertEqual(ENGINE_COMPACT, ("gap", "complete", "attest"))
        self.assertEqual(COMPACT, ("gap", "complete", "attest"))


class IrTty(unittest.TestCase):
    def test_blank_is_name_an_id(self):
        rec = run_ir_tty(act=False, key="")
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["reason"], "NAME_AN_ID")
        self.assertFalse(rec["standingSpoolUsed"])
        self.assertFalse(rec["green"])

    def test_named_id_look_does_not_type(self):
        rec = run_ir_tty(act=False, key="IR.A0.GATE4_LOOK.v1")
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["message_id"], "IR.A0.GATE4_LOOK.v1")
        self.assertFalse(rec["acted"])
        self.assertFalse(rec["standingSpoolUsed"])
        self.assertFalse(rec["sent_to_lane"])
        self.assertEqual(rec["lifecycle"], "SPOOL_ONLY")
        self.assertIn("sent-to-inbox ≠ on-TTY", rec["sentence"])
        self.assertIn("tty_inject", SEQUENCES["ir-tty"]["chain"])

    def test_identity_from_name(self):
        ident = _ir_identity("IR.C0.x.card")
        self.assertTrue(ident["ok"])
        self.assertEqual(ident["lane"], "C0")


if __name__ == "__main__":
    unittest.main()
