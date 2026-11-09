"""Throughput predicate: look ≠ fire. G1 never. HOLD machine check."""
from __future__ import annotations

import unittest
from unittest.mock import patch

from throughput.holds import hold_blocks
from throughput.predicate import evaluate, identity_ok, may_auto_fire


def _gap(*, nxt="lane_send", lane="C1", card="MOVE", mid="IR.C1.20260905T000000Z.card", failed=True):
    return {
        "next": nxt,
        "earliest_gap": "delivery",
        "identity": {
            "lane": lane,
            "card": card,
            "message_id": mid,
            "wave_id": "STANDING",
            "attempt": mid,
            "revision": "abc",
            "wo_id": "WO-NEXT",
        },
        "proofs": {
            "delivery": {"present": True, "failed": failed, "ok": not failed},
            "execution": {"present": False, "ok": False},
        },
    }


class Holds(unittest.TestCase):
    def test_g1_never(self):
        rec = hold_blocks(lane="G1", card="MOVE", sector="S13")
        self.assertTrue(rec["blocked"])
        self.assertTrue(any("G1" in r for r in rec["reasons"]))

    def test_s13_binding_hold(self):
        rec = hold_blocks(lane="C2", card="MOVE", sector="S13")
        self.assertTrue(rec["blocked"])

    def test_c1_s15b_clear(self):
        rec = hold_blocks(lane="C1", card="MOVE", sector="S15B")
        self.assertFalse(rec["blocked"])

    def test_name_smell_remint(self):
        rec = hold_blocks(lane="A3", card="remint", sector="S12")
        self.assertTrue(rec["blocked"])


class Identity(unittest.TestCase):
    def test_resend_needs_message_id(self):
        ok, why = identity_ok({"lane": "C0", "card": "BUILD", "wave_id": "STANDING"}, resend=True)
        self.assertFalse(ok)
        self.assertIn("message_id", why)

    def test_first_send_ok_without_mid(self):
        ok, _ = identity_ok({"lane": "C1", "card": "MOVE", "wave_id": "STANDING"}, resend=False)
        self.assertTrue(ok)


class Predicate(unittest.TestCase):
    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_lane_send_may_fire(self, _d, _p):
        rec = evaluate(_gap(), dirty=False, resend=True)
        self.assertTrue(rec["ok"])
        self.assertTrue(may_auto_fire(_gap(), dirty=False))

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_triad_status_is_look_not_fire(self, _d, _p):
        rec = evaluate(_gap(nxt="triad_status"), dirty=False)
        self.assertFalse(rec["ok"])
        self.assertTrue(rec["follow"])

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_lane_receipt_is_look(self, _d, _p):
        rec = evaluate(_gap(nxt="lane_receipt"), dirty=False)
        self.assertFalse(rec["ok"])
        self.assertTrue(rec["follow"])

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_g1_never_auto(self, _d, _p):
        rec = evaluate(_gap(lane="G1", card="MIRROR"), dirty=False, resend=True)
        self.assertFalse(rec["ok"])

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=True)
    def test_dirty_blocks_move(self, _d, _p):
        rec = evaluate(_gap(), dirty=True, resend=True)
        self.assertFalse(rec["ok"])
        self.assertTrue(any("dirty" in r for r in rec["reasons"]))

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_unknown_instruction(self, _d, _p):
        rec = evaluate(_gap(card="please write a sector essay"), dirty=False, resend=True)
        self.assertFalse(rec["ok"])
        self.assertTrue(any("UNKNOWN_INSTRUCTION" in r for r in rec["reasons"]))

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_typed_blocks_auto_fire(self, _d, _p):
        gap = _gap(failed=False)
        gap["proofs"]["delivery"]["cli_confirmed"] = True
        rec = evaluate(gap, dirty=False, resend=False)
        self.assertFalse(rec["ok"])
        self.assertTrue(any("typed" in r for r in rec["reasons"]))

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_spool_blocks_auto_fire(self, _d, _p):
        gap = _gap(failed=False)
        gap["proofs"]["delivery"]["spool"] = True
        rec = evaluate(gap, dirty=False, resend=False)
        self.assertFalse(rec["ok"])
        self.assertTrue(any("spool" in r for r in rec["reasons"]))

    @patch("throughput.predicate._pane_live", return_value=True)
    @patch("throughput.predicate.dirty_unrelated", return_value=False)
    def test_addressed_does_not_fire(self, _d, _p):
        gap = _gap(nxt="stop", failed=False)
        gap["identity"]["addressed"] = {
            "present": True,
            "n_fresh": 4,
            "issued_by": ["A0"],
            "cards": ["ATTEST"],
        }
        rec = evaluate(gap, dirty=False, resend=False)
        self.assertFalse(rec["ok"])
        self.assertTrue(any("addressed" in r for r in rec["reasons"]))


if __name__ == "__main__":
    unittest.main()
