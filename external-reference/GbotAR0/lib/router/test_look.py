"""LOOK tools — receipt_gap first, then state_delta. No live Agentastic."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router.look import (  # noqa: E402
    iter_close_archives,
    receipt_gap,
    resume_check,
    state_delta,
    successor_preview,
)


def _delivery(**extra):
    rec = {
        "ok": True,
        "found": True,
        "lane": "C0",
        "message_id": "IR.C0.20260905T120000Z.card",
        "delivery": "OK",
        "lifecycle": "INJECTED",
        "instruction": "BUILD",
        "wave_id": "STANDING",
    }
    rec.update(extra)
    return rec


def _assign(**extra):
    rec = {
        "lane": "C0",
        "card": "BUILD",
        "wave_id": "STANDING",
        "depends": [],
        "unlocks": ["C1", "C2", "A1", "A3"],
    }
    rec.update(extra)
    return rec


def _join(*, c0="green-claim", c1="unsent", met=True):
    return {
        "edges": [
            {
                "lane": "C0",
                "depends": [],
                "unlocks": ["C1", "C2"],
                "depends_met": True,
                "state": c0,
            },
            {
                "lane": "C1",
                "depends": ["C0"],
                "unlocks": ["C0"],
                "depends_met": met,
                "state": c1,
            },
        ],
        "ready_successors": ["C1"] if met else [],
        "blocked_successors": [] if met else ["C1"],
    }


class ReceiptGapTests(unittest.TestCase):
    def test_delivery_missing(self) -> None:
        gap = receipt_gap(
            delivery={"ok": False, "found": False},
            assignment=_assign(),
            execution=None,
            triad={"green": True, "mini": {}},
            join=_join(),
            cp={"cp": "WO-NEXT", "row": {"id": "WO-NEXT"}},
        )
        self.assertEqual(gap["earliest_gap"], "delivery")
        self.assertEqual(gap["next"], "lane_send")
        self.assertEqual(gap["identity"]["card"], "BUILD")
        self.assertEqual(gap["identity"]["wo_id"], "WO-NEXT")

    def test_delivery_failed_requires_reconciliation(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(lifecycle="TERMINAL_FAIL", delivery="FAILED"),
            assignment=_assign(),
            execution=None,
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["earliest_gap"], "delivery")
        self.assertEqual(gap["next"], "stop")

    def test_delivered_without_execution_does_not_resend(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(),
            assignment=_assign(),
            execution=None,
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["earliest_gap"], "delivery")
        self.assertEqual(gap["next"], "stop")

    def test_execution_in_flight_stops(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(),
            assignment=_assign(),
            execution={"lifecycle": "EXECUTING"},
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["next"], "stop")
        self.assertEqual(gap["earliest_gap"], "execution")
        self.assertTrue(gap["proofs"]["execution"]["in_flight"])

    def test_received_default_is_not_in_flight(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(),
            assignment=_assign(),
            execution={"lifecycle": "RECEIVED", "note": "INJECTED ≠ DONE — execution in flight"},
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["next"], "stop")
        self.assertEqual(gap["earliest_gap"], "execution")
        self.assertFalse(gap["proofs"]["execution"]["in_flight"])
        self.assertIn("not CLI", gap["reason"])

    def test_typed_delivery_without_execution_write_injects(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(spool=False, cli_confirmed=True, tty_typed=True, rc=0),
            assignment=_assign(),
            execution=None,
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["next"], "write_inject")
        self.assertEqual(gap["earliest_gap"], "execution")
        self.assertTrue(gap["proofs"]["delivery"]["cli_confirmed"])
        self.assertFalse(gap["proofs"]["delivery"]["spool"])
        self.assertIn("write-inject", gap["reason"])
        self.assertNotIn("lane_send", gap["next"])
        self.assertNotEqual(gap["next"], "tty_inject")

    def test_land_pane_stop_overlays_write(self) -> None:
        with patch(
            "router.land.land",
            return_value={
                "stop_reason": "PANE_UNKNOWN",
                "repair": "gbotar0 mcp-pane-reload",
            },
        ):
            gap = receipt_gap(
                delivery=_delivery(spool=False, cli_confirmed=True, tty_typed=True, rc=0),
                assignment=_assign(),
                execution=None,
                triad={"green": True},
                join=_join(),
                cp={"cp": "WO-NEXT"},
            )
        self.assertEqual(gap["next"], "stop")
        self.assertEqual(gap["earliest_gap"], "pane")
        self.assertEqual(gap["repair"], "gbotar0 mcp-pane-reload")
        self.assertEqual(gap["reason"], "PANE_UNKNOWN")

    def test_spool_delivery_without_execution_does_not_resend(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(spool=True, stdout='{"ok": true, "inbox_path": "/tmp/in.md"}'),
            assignment=_assign(),
            execution=None,
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["next"], "stop")
        self.assertTrue(gap["proofs"]["delivery"]["spool"])
        self.assertIn("router backlog", gap["reason"])
        self.assertNotEqual(gap["next"], "lane_send")

    def test_landed_instruction_beats_standing_card(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(
                instruction="ATTEST",
                argv=["dev", "send", "P", "WAVE TRIAD\nINSTRUCTION ATTEST\nlane=C0\n"],
            ),
            assignment=_assign(),
            execution={"lifecycle": "RECEIVED", "note": "INJECTED ≠ DONE — execution in flight"},
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["identity"]["card"], "ATTEST")
        self.assertEqual(gap["identity"]["standing_card"], "BUILD")

    def test_addressed_attest_is_not_build_or_in_flight(self) -> None:
        incoming = {
            "present": True,
            "n_fresh": 4,
            "issued_by": ["A0"],
            "kinds": ["lane-mail"],
            "cards": ["ATTEST"],
            "card": "ATTEST",
            "message_id": "IR.A0.20260905T203620Z.card",
            "newest": {"name": "M_A0_IR_A0_ATTESTED_ONE_OF_THREE.v1.json", "card": "ATTEST"},
        }
        gap = receipt_gap(
            delivery=_delivery(spool=True, stdout='{"ok": true, "inbox_path": "/tmp/in.md"}'),
            assignment=_assign(),
            execution={"lifecycle": "RECEIVED", "note": "INJECTED ≠ DONE — execution in flight"},
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT"},
            incoming=incoming,
        )
        self.assertEqual(gap["identity"]["addressed"]["cards"], ["ATTEST"])
        self.assertNotIn("BUILD", gap["identity"]["addressed"]["cards"])
        self.assertEqual(gap["identity"]["card"], "BUILD")
        self.assertFalse(gap["proofs"]["execution"]["in_flight"])
        self.assertEqual(gap["next"], "stop")
        self.assertIn("addressed 4 from A0", gap["reason"])

    def test_gate_names_approve(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(),
            assignment=_assign(),
            execution={"lifecycle": "BLOCKED", "note": "gate: Owner yes required"},
            triad={"green": True},
            join=_join(),
            cp={"cp": "WO-NEXT", "row": {"id": "WO-NEXT"}},
        )
        self.assertEqual(gap["next"], "approve_gate")

    def test_pass_then_join_pending(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(),
            assignment=_assign(),
            execution={"lifecycle": "TERMINAL_PASS"},
            triad={"green": True, "mini": {"M-C0": {"current": True}}},
            join=_join(met=False, c0="green-claim"),
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["earliest_gap"], "join")
        self.assertEqual(gap["next"], "lane_join")

    def test_all_proofs_no_action(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(),
            assignment=_assign(),
            execution={"lifecycle": "TERMINAL_PASS"},
            triad={"green": True, "mini": {"M-C0": {"current": True}}},
            join=_join(met=True, c1="moving"),
            cp={"cp": "WO-NEXT"},
        )
        self.assertIsNone(gap["earliest_gap"])
        self.assertEqual(gap["next"], "NO_OWNER_ACTION")

    def test_mini_root_holdout(self) -> None:
        gap = receipt_gap(
            delivery=_delivery(lane="A0", message_id="IR.A0.20260905T120000Z.card"),
            assignment={"lane": "A0", "card": "HANDOFF", "wave_id": "STANDING", "unlocks": ["G0"]},
            execution={"lifecycle": "TERMINAL_PASS"},
            triad={
                "green": False,
                "state": "NOT_GREEN",
                "holdout": ["M-A0"],
                "mini": {"M-A0": {"current": False}},
            },
            join={"edges": [], "ready_successors": []},
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["earliest_gap"], "attestation")
        self.assertEqual(gap["next"], "triad_status")
        self.assertEqual(gap["identity"]["lane"], "A0")
        self.assertEqual(gap["identity"]["attempt"], "20260905T120000Z")


class StateDeltaTests(unittest.TestCase):
    def test_no_change_is_no_owner_action(self) -> None:
        snap = {
            "at": "t1",
            "cp": "WO-NEXT",
            "cp_state": "ready",
            "pulse_classes": {"stall": [], "gate": [], "green-claim": [], "auth": []},
            "join_ready": [],
            "triad_green": True,
            "close_date": "2026-09-04",
            "measure_age_s": 10,
            "measure_stale": False,
        }
        delta = state_delta(prior=snap, live=dict(snap, at="t2"))
        self.assertEqual(delta["changed"], [])
        self.assertEqual(delta["next"], "NO_OWNER_ACTION")

    def test_new_stall_points_at_receipt_gap(self) -> None:
        prior = {
            "at": "t0",
            "cp": "WO-NEXT",
            "pulse_classes": {"stall": [], "gate": [], "green-claim": [], "auth": []},
            "join_ready": [],
            "triad_green": True,
        }
        live = {
            "at": "t1",
            "cp": "WO-NEXT",
            "pulse_classes": {"stall": ["C2"], "gate": [], "green-claim": [], "auth": []},
            "join_ready": [],
            "triad_green": True,
            "measure_age_s": 5,
            "measure_stale": False,
        }
        delta = state_delta(prior=prior, live=live)
        self.assertEqual(delta["next"], "receipt_gap")
        self.assertTrue(any(c["field"] == "pulse.stall" for c in delta["changed"]))


class SuccessorPreviewTests(unittest.TestCase):
    def test_c0_unlocks_and_marks_return_edges(self) -> None:
        pulse = {
            "lanes": [
                {"lane": "C0", "state": "green-claim"},
                {"lane": "C1", "state": "unsent"},
                {"lane": "C2", "state": "unsent"},
                {"lane": "A1", "state": "unsent"},
                {"lane": "A3", "state": "unsent"},
            ]
        }
        prev = successor_preview(
            "C0",
            pulse=pulse,
            assignment=_assign(),
        )
        self.assertTrue(prev["does_not_select"])
        lanes = {s["lane"]: s for s in prev["successors"]}
        self.assertIn("C1", lanes)
        self.assertEqual(lanes["C1"]["edge"], "return")
        self.assertIn("C1", prev["return_edges"])
        self.assertEqual(prev["next"], "NO_OWNER_ACTION")


class ResumeCheckTests(unittest.TestCase):
    def test_running_after_close_is_no_action(self) -> None:
        rec = resume_check(
            close={"date": "2026-09-04", "closed_et": "2026-09-04 23:59 EDT", "open_asks": []},
            live={
                "cp": "WO-NEXT",
                "close_date": "2026-09-04",
                "pulse_classes": {"moving": ["C0"], "stall": [], "green-claim": []},
                "join_ready": [],
                "triad_green": True,
                "measure_stale": False,
            },
            gap={"earliest_gap": "execution", "next": "stop", "identity": {"lane": "C0"}},
        )
        self.assertIn("already_running", rec["flags"])
        self.assertEqual(rec["next"], "NO_OWNER_ACTION")

    def test_stale_measure_asks_refresh(self) -> None:
        rec = resume_check(
            close={"date": "2026-09-04", "open_asks": []},
            live={"cp": "WO-NEXT", "measure_stale": True, "pulse_classes": {}, "join_ready": []},
            gap={"next": "stop", "identity": {}},
        )
        self.assertEqual(rec["next"], "measure_tree")

    def test_close_ledger_fields_pass_through(self) -> None:
        rec = resume_check(
            close={
                "date": "2026-09-09",
                "first_verb": "look summon",
                "cp": "WO-S13-RLDLOMLAN",
                "pulse_classes": {"moving": ["G0"]},
                "holds_effective": ["purchase"],
                "open_asks": [],
            },
            live={
                "cp": "WO-S13-RLDLOMLAN",
                "close_date": "2026-09-09",
                "pulse_classes": {"moving": ["G0"]},
                "join_ready": [],
                "triad_green": True,
                "measure_stale": False,
            },
            gap={"next": "stop", "identity": {}},
        )
        self.assertEqual(rec["close"]["cp"], "WO-S13-RLDLOMLAN")
        self.assertEqual(rec["close"]["holds_effective"], ["purchase"])
        self.assertEqual(rec["next"], "NO_OWNER_ACTION")


class ArchiveWalkTests(unittest.TestCase):
    def test_iter_close_archives_skips_staging(self) -> None:
        import tempfile

        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "_staging").mkdir()
            (root / "2026-09-08").mkdir()
            (root / "2026-09-09").mkdir()
            names = [p.name for p in iter_close_archives(root)]
            self.assertEqual(names, ["2026-09-09", "2026-09-08"])
            self.assertNotIn("_staging", names)


if __name__ == "__main__":
    unittest.main()
