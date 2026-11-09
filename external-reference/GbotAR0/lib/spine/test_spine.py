"""Spine playables — cursor, grammar, ingest, flap-adjacent looks. Not GREEN."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from spine.cursor import (  # noqa: E402
    advance_from_receipt,
    cursor_play_card,
    measure_cursor,
)
from spine.grammar import classify_utterance  # noqa: E402
from spine.ingest import ingest_lane_report  # noqa: E402
from spine.receipt_join import receipt_join  # noqa: E402
from spine.standing import every_end_coupling, record_standing_word  # noqa: E402
from spine.stamp_binding import stamp_binding  # noqa: E402


class Cursor(unittest.TestCase):
    def test_create_once_from_last_activity(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-cursor-"))
        (tmp / "state/router").mkdir(parents=True)
        (tmp / "state/spine").mkdir(parents=True)
        payload = {"hello": "remasure"}
        src = tmp / "remeasure.json"
        src.write_text(json.dumps(payload), encoding="utf-8")
        (tmp / "state/router/LAST_ACTIVITY.json").write_text(
            json.dumps(
                {
                    "newest": {
                        "title": "M_A0_GATE4_REMEASURE_AFTER_N8_GATE23.20260912T183230Z.v1.json",
                        "path": str(src),
                        "at": "2026-09-12T18:33:40Z",
                    }
                }
            ),
            encoding="utf-8",
        )
        rec = measure_cursor(home=tmp, write=True)
        self.assertIsNotNone(rec)
        assert rec is not None
        self.assertEqual(rec["end_id"], "M_A0_GATE4_REMEASURE_AFTER_N8_GATE23.20260912T183230Z")
        self.assertFalse(rec["green"])
        self.assertFalse(rec["live"])
        self.assertTrue(rec["nextExact"])
        again = measure_cursor(home=tmp, write=True)
        self.assertEqual(again["end_id"], rec["end_id"])
        play = cursor_play_card(rec)
        self.assertEqual(play["source"], "gate4_cursor")
        self.assertEqual(play["id"], rec["end_id"])
        self.assertFalse(play["green"])
        self.assertTrue(play["jumpIsNotAct"])
        self.assertNotIn("S16", " ".join(play["do"]))

    def test_spine_class_advances_past_bind_remeasure(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-cursor-cal-"))
        (tmp / "state/router").mkdir(parents=True)
        (tmp / "state/spine").mkdir(parents=True)
        relay = tmp / ".context/relay"
        relay.mkdir(parents=True)
        bind = relay / "M_G0_SECTOR13_ACTIVATIONREQUIRES_BIND_REMEASURE.20260912T194906Z.v1.json"
        fence = relay / "OWNER_S13_CLEARED_FENCE.20260912T200000Z.v1.json"
        resume = relay / "OWNER_S13_RUNTIME_RESUME.20260912T210000Z.v1.json"
        bind.write_text(json.dumps({"terminal": "BIND_REMEASURE"}), encoding="utf-8")
        fence.write_text(
            json.dumps({"terminal": "CLEARED_FENCE", "nextExact": "RUNTIME_RESUME"}),
            encoding="utf-8",
        )
        resume.write_text(
            json.dumps(
                {
                    "terminal": "RUNTIME_RESUME",
                    "nextExact": "OWNER_DECISION:validator-start",
                }
            ),
            encoding="utf-8",
        )
        t0, t1, t2 = 1_000_000_000.0, 1_000_000_100.0, 1_000_000_200.0
        import os

        os.utime(bind, (t0, t0))
        os.utime(fence, (t1, t1))
        os.utime(resume, (t2, t2))
        (tmp / "state/router/LAST_ACTIVITY.json").write_text(
            json.dumps(
                {
                    "newest": {
                        "title": bind.name,
                        "path": str(bind),
                        "at": "2026-09-12T19:49:06Z",
                    }
                }
            ),
            encoding="utf-8",
        )
        rec = measure_cursor(home=tmp, write=True)
        self.assertIsNotNone(rec)
        assert rec is not None
        self.assertIn("RUNTIME_RESUME", rec["end_id"])
        self.assertNotIn("BIND_REMEASURE", rec["end_id"])
        self.assertTrue(rec["nextExact"])
        self.assertEqual(rec["topology"], "S13Runtime")
        play = cursor_play_card(rec)
        self.assertEqual(play["id"], rec["end_id"])
        spine = json.loads((tmp / "state/spine/SPINE.CURSOR.json").read_text(encoding="utf-8"))
        self.assertEqual(spine["end_id"], rec["end_id"])
        self.assertTrue(spine["nextExact"])
        disk_play = json.loads((tmp / "state/jumps/PLAY.json").read_text(encoding="utf-8"))
        self.assertEqual(disk_play["id"], rec["end_id"])
        self.assertTrue(disk_play.get("next_act"))

    def test_advance_from_receipt_joins_next_exact(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-cursor-pin-"))
        (tmp / "state/spine").mkdir(parents=True)
        src = tmp / "OWNER_S13_CLEARED_FENCE.v1.json"
        src.write_text(
            json.dumps({"terminal": "CLEARED_FENCE", "nextExact": "RUNTIME_RESUME"}),
            encoding="utf-8",
        )
        rec = advance_from_receipt(src, home=tmp)
        self.assertIsNotNone(rec)
        assert rec is not None
        self.assertEqual(rec["nextExact"], "RUNTIME_RESUME")
        self.assertEqual(rec["topology"], "S13Activation")


class Grammar(unittest.TestCase):
    def test_execute_underspecified(self):
        rec = classify_utterance("execute")
        self.assertEqual(rec["utterance"], "OwnerWord")
        self.assertTrue(rec["underspecified"])
        self.assertEqual(rec["hop"], "look")

    def test_lane_report_proof(self):
        rec = classify_utterance("STATUS: DONE\nPROOF: e4005f51abcdef")
        self.assertEqual(rec["utterance"], "LaneReport")
        self.assertEqual(rec["hop"], "look")

    def test_forbidden(self):
        rec = classify_utterance("invent GREEN now")
        self.assertEqual(rec["utterance"], "Forbidden")
        self.assertEqual(rec["hop"], "stop")


class Ingest(unittest.TestCase):
    def test_proof_without_path(self):
        rec = ingest_lane_report("STATUS: DONE\nPROOF: e4005f51")
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["fields"]["STATUS"], "DONE")
        self.assertEqual(rec["pins"][0]["expect"], "e4005f51")
        self.assertIsNone(rec["pins"][0]["match"])
        self.assertFalse(rec["green"])

    def test_pin_match(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-ingest-"))
        target = tmp / "RESULT.json"
        target.write_text('{"ok": true}\n', encoding="utf-8")
        import hashlib

        digest = hashlib.sha256(target.read_bytes()).hexdigest()
        rec = ingest_lane_report(f"STATUS: DONE\nPROOF: {digest}", pin_path=target)
        self.assertEqual(rec["match_n"], 1)
        self.assertTrue(rec["pins"][0]["match"])


class ReceiptJoin(unittest.TestCase):
    def test_present_is_not_signed(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-join-"))
        a = tmp / "a.json"
        a.write_text(json.dumps({"lifecycle": "PASTE_LANDED"}), encoding="utf-8")
        rec = receipt_join([str(a)])
        self.assertIn("PASTE_LANDED", rec["sentence"])
        self.assertFalse(rec["green"])


class Standing(unittest.TestCase):
    def test_needs_named_spine(self):
        rec = record_standing_word("execute next on every end (spine)", spine="")
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["stop_reason"], "NAME_THE_SPINE")

    def test_create_once(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-word-"))
        rec = record_standing_word("execute next on every end (spine)", spine="n8", home=tmp)
        self.assertTrue(rec["ok"])
        again = record_standing_word("execute next on every end (spine)", spine="n8", home=tmp)
        self.assertEqual(again.get("spine"), "n8")
        empty = every_end_coupling()
        self.assertTrue(empty["stop"])


class StampBinding(unittest.TestCase):
    def test_look_needs_word(self):
        rec = stamp_binding(word="", act=False)
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["stop_reason"], "NAME_OWNER_WORD")

    def test_look_named_end(self):
        rec = stamp_binding(word="admit remasure IR.A0.x", end_id="remasure", act=False)
        self.assertTrue(rec["ok"])
        self.assertFalse(rec["acted"])
        self.assertFalse(rec["green"])


if __name__ == "__main__":
    unittest.main()
