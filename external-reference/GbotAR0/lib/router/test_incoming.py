"""incoming: normalize, misfile, fan, refuse-actuator. Slice 0 + 2."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from .incoming import (
    addressed_to,
    classify_kind,
    dest_seats,
    fan_ir_pointer,
    fan_lane_mail,
    fan_repair_to_dest,
    fan_wf_cite,
    load_newest_addressed,
    look_incoming_archive,
    normalize_addressee,
    owner_sentence,
    scan_lane,
    source_refuses_actuator,
)


class Normalize(unittest.TestCase):
    def test_aliases(self) -> None:
        self.assertEqual(normalize_addressee("C0"), "C0")
        self.assertEqual(normalize_addressee("c0"), "C0")
        self.assertEqual(normalize_addressee("M-C0"), "C0")
        self.assertEqual(normalize_addressee("MINI/M-C0"), "C0")
        self.assertEqual(normalize_addressee("  MINI/M-C0  "), "C0")
        self.assertEqual(normalize_addressee("Owner"), None)
        self.assertEqual(normalize_addressee("GbotAR0"), None)
        self.assertEqual(normalize_addressee("relay"), None)
        self.assertEqual(normalize_addressee("Capp0"), None)

    def test_addressed_to_requires_match(self) -> None:
        body = {"to": ["Owner", "MINI/M-C0", "MINI/M-G0"]}
        self.assertTrue(addressed_to(body, "C0"))
        self.assertTrue(addressed_to(body, "G0"))
        self.assertFalse(addressed_to(body, "A0"))


class DestSeats(unittest.TestCase):
    def test_to_only_not_office(self) -> None:
        self.assertEqual(dest_seats({"to": ["Owner", "MINI/M-A0"], "office": "MINI/C0", "lane_id": "C0"}), ["A0"])
        self.assertEqual(dest_seats({"office": "MINI/C0", "lane_id": "C0"}), [])


class Misfile(unittest.TestCase):
    def test_c0_dir_a0_to_is_a0_addressed_cross_sink(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            incoming = Path(tmp) / ".agng" / "inbox" / "c0" / "incoming"
            incoming.mkdir(parents=True)
            (Path(tmp) / ".agng" / "inbox" / "a0" / "incoming").mkdir(parents=True)
            (incoming / "for_a0.v1.json").write_text(
                json.dumps({"to": ["M-A0"], "issuedBy": "C0", "kind": "lane-mail"}),
                encoding="utf-8",
            )
            a0 = scan_lane("A0", worktree=tmp)
            self.assertEqual(a0["n_fresh"], 1)
            self.assertEqual(a0["newest"]["name"], "for_a0.v1.json")

    def test_c0_dir_a0_to_is_not_c0_addressed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            incoming = Path(tmp) / ".agng" / "inbox" / "c0" / "incoming"
            incoming.mkdir(parents=True)
            (incoming / "misfile.v1.json").write_text(
                json.dumps({"to": ["M-A0"], "issuedBy": "C0", "kind": "lane-mail"}),
                encoding="utf-8",
            )
            rec = scan_lane("C0", worktree=tmp)
            self.assertEqual(rec["n_fresh"], 0)
            self.assertEqual(rec["newest"], None)


class FanIr(unittest.TestCase):
    def test_writes_pointer_and_sha_for_one_lane(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = fan_ir_pointer(
                lane="C0",
                message_id="IR.C0.20260905T221430Z.card",
                card="C0",
                standing_card="BUILD",
                worktree=tmp,
            )
            self.assertTrue(out["ok"])
            dest = Path(out["path"])
            self.assertTrue(dest.is_file())
            self.assertTrue(dest.with_suffix(dest.suffix + ".sha256").is_file())
            body = json.loads(dest.read_text(encoding="utf-8"))
            self.assertEqual(body["schema"], "gbotar0.incoming.pointer/1.0")
            self.assertEqual(body["documentClass"], "IR_LAND_POINTER")
            self.assertEqual(body["to"], ["M-C0"])
            self.assertEqual(body["issuedBy"], "GbotAR0")
            self.assertEqual(body["cli_confirmed"], False)
            self.assertNotIn("body", body)
            rec = scan_lane("C0", worktree=tmp)
            self.assertEqual(rec["n_fresh"], 1)
            self.assertEqual(rec["kinds"], ["ir-pointer"])
            self.assertIn("BUILD", rec["cards"])

    def test_dry_run_writes_nothing(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            (Path(tmp) / ".agng" / "inbox" / "c0" / "incoming").mkdir(parents=True)
            out = fan_ir_pointer(
                lane="C0",
                message_id="IR.C0.x.card",
                worktree=tmp,
                dry_run=True,
            )
            self.assertTrue(out["ok"])
            self.assertTrue(out["dry_run"])
            self.assertFalse(out["wrote"])
            self.assertEqual(list((Path(tmp) / ".agng" / "inbox" / "c0" / "incoming").iterdir()), [])

    def test_refuses_nine_lane_fan(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            out = fan_ir_pointer(lane="Z9", message_id="IR.Z9.x.card", worktree=tmp)
            self.assertFalse(out["ok"])
            self.assertFalse(out["wrote"])
            inbox = Path(tmp) / ".agng" / "inbox"
            self.assertFalse(inbox.exists())


class FanLaneMail(unittest.TestCase):
    def test_requires_to_and_writes_dest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            miss = fan_lane_mail(to=["Owner"], issued_by="C0", name="x.v1.json", worktree=tmp)
            self.assertFalse(miss["ok"])
            out = fan_lane_mail(
                to=["M-A0"],
                issued_by="C0",
                name="M_C0_TO_A0.v1.json",
                payload={"documentClass": "LANE_MAIL"},
                worktree=tmp,
            )
            self.assertTrue(out["ok"])
            dest = Path(tmp) / ".agng" / "inbox" / "a0" / "incoming" / "M_C0_TO_A0.v1.json"
            self.assertTrue(dest.is_file())
            body = json.loads(dest.read_text(encoding="utf-8"))
            self.assertEqual(body["to"], ["M-A0"])
            self.assertFalse((Path(tmp) / ".agng" / "inbox" / "c0" / "incoming" / "M_C0_TO_A0.v1.json").is_file())

    def test_repair_copies_to_dest_does_not_invent(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            c0 = Path(tmp) / ".agng" / "inbox" / "c0" / "incoming"
            a0 = Path(tmp) / ".agng" / "inbox" / "a0" / "incoming"
            c0.mkdir(parents=True)
            a0.mkdir(parents=True)
            (c0 / "for_a0.v1.json").write_text(
                json.dumps({"to": ["M-A0"], "issuedBy": "C0"}), encoding="utf-8"
            )
            (c0 / "pile.v1.json").write_text(
                json.dumps({"office": "MINI/C0", "lane_id": "C0"}), encoding="utf-8"
            )
            rec = fan_repair_to_dest(worktree=tmp)
            self.assertTrue(rec["ok"])
            self.assertEqual(rec["copied"], 1)
            self.assertTrue((a0 / "for_a0.v1.json").is_file())
            self.assertFalse((a0 / "pile.v1.json").is_file())
            self.assertTrue((c0 / "for_a0.v1.json").is_file())


class FanNeverSends(unittest.TestCase):
    def test_source_refuses_actuator_imports(self) -> None:
        self.assertTrue(source_refuses_actuator())

    def test_fan_does_not_call_send(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            with patch("router.send.send_raw") as send, patch("router.lane_send.lane_send") as ls:
                fan_ir_pointer(lane="C0", message_id="IR.C0.x.card", worktree=tmp)
                fan_wf_cite(lane="C0", wo_id="WO-NEXT", receipt="stored", worktree=tmp)
                send.assert_not_called()
                ls.assert_not_called()


class OwnerSentence(unittest.TestCase):
    def test_none_build(self) -> None:
        rec = {
            "lane": "C0",
            "n_fresh": 4,
            "issued_by": ["A0"],
            "kinds": ["lane-mail"],
            "cards": ["ATTEST"],
            "newest": {"name": "M_A0_IR_A0_x.v1.json", "kind": "lane-mail", "issuedAt": "20:37Z"},
        }
        s = owner_sentence(rec)
        self.assertIn("4 fresh addressed", s)
        self.assertIn("issuedBy A0", s)
        self.assertIn("none BUILD", s)


class LoadNewest(unittest.TestCase):
    def test_newest_is_addressed(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            incoming = Path(tmp) / ".agng" / "inbox" / "c0" / "incoming"
            incoming.mkdir(parents=True)
            (incoming / "old.v1.json").write_text(
                json.dumps({"to": ["C0"], "issuedBy": "A0", "kind": "lane-mail"}),
                encoding="utf-8",
            )
            (incoming / "new.v1.json").write_text(
                json.dumps(
                    {
                        "to": ["MINI/M-C0"],
                        "issuedBy": "A0",
                        "kind": "lane-mail",
                        "card": "ATTEST",
                    }
                ),
                encoding="utf-8",
            )
            n = load_newest_addressed("C0", worktree=tmp)
            self.assertTrue(n["present"])
            self.assertEqual(n["card"], "ATTEST")
            self.assertEqual(n["issued_by"], ["A0"])


class ArchiveLook(unittest.TestCase):
    def test_counts_total_and_aged_ir(self) -> None:
        import os
        import time

        with tempfile.TemporaryDirectory() as tmp:
            incoming = Path(tmp) / ".agng" / "inbox" / "c0" / "incoming"
            incoming.mkdir(parents=True)
            fresh = incoming / "IR.C0.fresh.v1.json"
            aged = incoming / "IR.C0.aged.v1.json"
            body = json.dumps(
                {
                    "to": ["M-C0"],
                    "documentClass": "IR_LAND_POINTER",
                    "schema": "gbotar0.incoming.pointer/1.0",
                    "issuedBy": "GbotAR0",
                }
            )
            fresh.write_text(body, encoding="utf-8")
            aged.write_text(body, encoding="utf-8")
            old = time.time() - (26 * 3600)
            os.utime(aged, (old, old))
            rec = look_incoming_archive(worktree=tmp)
            self.assertTrue(rec["look"])
            self.assertEqual(rec["schema"], "gbotar0.incoming.archive/1.0")
            self.assertEqual(rec["incoming_total"], 2)
            self.assertEqual(rec["aged_n"], 1)
            self.assertEqual(rec["aged"][0]["name"], "IR.C0.aged.v1.json")
            self.assertIn("not bury", rec["note"])


if __name__ == "__main__":
    unittest.main()
