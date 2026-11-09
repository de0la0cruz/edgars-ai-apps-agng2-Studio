"""Card identity must survive send. IR.X is a bind fail."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router import send  # noqa: E402
from router.delivery import parse_card_identity, rebind_split_deliveries  # noqa: E402
from router.look import receipt_gap  # noqa: E402
from router.panes import lane_for_pane  # noqa: E402


TTY = (
    "WAVE STANDING\n"
    "INSTRUCTION A1\n"
    "from=GbotAR0 to=M-A1 lane=A1 pane=PANE-A1 session=M-A1\n"
    "message_id=IR.A1.20260905T213843Z.card\n"
    "lane=A1\n"
    "INJECTED ≠ DONE\n"
)


class ParseTests(unittest.TestCase):
    def test_card_identity_from_tty(self) -> None:
        ident = parse_card_identity(TTY)
        self.assertEqual(ident["message_id"], "IR.A1.20260905T213843Z.card")
        self.assertEqual(ident["lane"], "A1")


class PaneReverseTests(unittest.TestCase):
    def test_lane_for_pane_from_live(self) -> None:
        live = {"roles": {"C0": {"terminal_id": "CCC-111", "session_name": "M-C0"}}}
        self.assertEqual(lane_for_pane("CCC-111", live=live), "C0")
        self.assertIsNone(lane_for_pane("no-such", live=live))

    def test_workspace_uri_is_not_a_send_pane(self) -> None:
        uri = "agentastic://74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD/C0"
        rec = send.resolve_pane(uri)
        self.assertIsNone(rec.get("pane"))
        self.assertIsNone(send._send_pane(uri))
        self.assertEqual(send._send_pane("PANE-A1"), "PANE-A1")


class RebindTests(unittest.TestCase):
    def test_x_raw_becomes_card_and_lane_latest(self) -> None:
        tmp = Path(tempfile.mkdtemp())
        raw = tmp / "IR.X.20260905T213843Z.raw.delivery.json"
        raw.write_text(
            json.dumps(
                {
                    "schema": "gbotar0.delivery_receipt/1.0",
                    "message_id": "IR.X.20260905T213843Z.raw",
                    "to_lane": "X",
                    "pane": "PANE-A1",
                    "at": "2026-09-05T21:38:43Z",
                    "lifecycle": "INJECTED",
                    "argv": ["dev", "send", "PANE-A1", TTY],
                }
            )
            + "\n",
            encoding="utf-8",
        )
        out = rebind_split_deliveries(receipts=tmp)
        self.assertTrue(out["ok"])
        self.assertEqual(out["n"], 1)
        card = tmp / "IR.A1.20260905T213843Z.card.delivery.json"
        self.assertTrue(card.is_file())
        rec = json.loads(card.read_text(encoding="utf-8"))
        self.assertEqual(rec["to_lane"], "A1")
        self.assertEqual(rec["message_id"], "IR.A1.20260905T213843Z.card")
        latest = json.loads((tmp / "by_target" / "A1.latest.json").read_text(encoding="utf-8"))
        self.assertEqual(latest["message_id"], "IR.A1.20260905T213843Z.card")
        self.assertEqual(latest["to_lane"], "A1")

    def test_rebind_does_not_clobber_cli_confirmed(self) -> None:
        tmp = Path(tempfile.mkdtemp())
        mid = "IR.A1.20260905T213843Z.card"
        raw = tmp / "IR.X.20260905T213843Z.raw.delivery.json"
        raw.write_text(
            json.dumps(
                {
                    "schema": "gbotar0.delivery_receipt/1.0",
                    "message_id": "IR.X.20260905T213843Z.raw",
                    "to_lane": "X",
                    "pane": "PANE-A1",
                    "at": "2026-09-05T21:38:43Z",
                    "lifecycle": "INJECTED",
                    "argv": ["dev", "send", "PANE-A1", TTY],
                }
            )
            + "\n",
            encoding="utf-8",
        )
        card = tmp / f"{mid}.delivery.json"
        card.write_text(
            json.dumps(
                {
                    "schema": "gbotar0.delivery_receipt/1.0",
                    "message_id": mid,
                    "to_lane": "A1",
                    "cli_confirmed": True,
                    "already_typed": True,
                    "source": "gbotar0.tty_inject",
                    "at": "2026-09-06T20:36:37Z",
                    "lifecycle": "INJECTED",
                }
            )
            + "\n",
            encoding="utf-8",
        )
        out = rebind_split_deliveries(receipts=tmp)
        self.assertTrue(out["ok"])
        rec = json.loads(card.read_text(encoding="utf-8"))
        self.assertTrue(rec["cli_confirmed"])
        self.assertEqual(rec["source"], "gbotar0.tty_inject")
        self.assertNotIn("rebound_from", rec)


class SendRawBindTests(unittest.TestCase):
    def test_send_raw_keeps_card_id_and_lane(self) -> None:
        class Proc:
            returncode = 0
            stdout = '{"ok": true, "inbox_path": "/tmp/in.md", "terminal_id": "PANE-A1"}'
            stderr = ""

        recorded = {}

        def fake_record(delivery, **kwargs):
            recorded.update(delivery)
            return {
                "message_id": delivery["message_id"],
                "to_lane": delivery["to_lane"],
                "delivery": "OK",
                "lifecycle": "SPOOL_ONLY",
            }

        with patch.object(send, "_send_argv", return_value=["dev", "send", "PANE-A1", TTY]), patch(
            "router.send.subprocess.run", return_value=Proc()
        ), patch.object(send, "record_delivery", side_effect=fake_record):
            out = send.send_raw(
                "PANE-A1",
                TTY,
                message_id="IR.A1.20260905T213843Z.card",
                to_lane="A1",
            )
        self.assertTrue(out["ok"])
        self.assertEqual(out["message_id"], "IR.A1.20260905T213843Z.card")
        self.assertEqual(recorded["to_lane"], "A1")
        self.assertEqual(recorded["lifecycle"], "SPOOL_ONLY")
        self.assertFalse(recorded["sent_to_lane"])
        self.assertFalse(out["sent_to_lane"])
        self.assertEqual(out["lifecycle"], "SPOOL_ONLY")
        self.assertIn("sent-to-inbox ≠ on-TTY", out["sentence"])
        self.assertNotIn(".raw", recorded["message_id"])

    def test_send_raw_writes_outbox_tty(self) -> None:
        class Proc:
            returncode = 0
            stdout = '{"ok": true, "inbox_path": "/tmp/in.md"}'
            stderr = ""

        recorded: dict = {}
        tmp = Path(tempfile.mkdtemp()) / "IR.A1.20260905T213843Z.card.tty.txt"

        def fake_write(mid: str, text: str, **_k: object):
            tmp.write_text(text, encoding="utf-8")
            return tmp

        def fake_record(delivery, **kwargs):
            recorded.update(delivery)
            return {"message_id": delivery["message_id"], "tty_path": delivery.get("tty_path")}

        with (
            patch.object(send, "_send_argv", return_value=["dev", "send", "PANE-A1", TTY]),
            patch("router.send.subprocess.run", return_value=Proc()),
            patch.object(send, "write_outbox_tty", side_effect=fake_write),
            patch.object(send, "record_delivery", side_effect=fake_record),
        ):
            out = send.send_raw(
                "PANE-A1",
                TTY,
                message_id="IR.A1.20260905T213843Z.card",
                to_lane="A1",
            )
        self.assertTrue(out["ok"])
        self.assertEqual(recorded.get("tty_path"), str(tmp))
        self.assertEqual(tmp.read_text(encoding="utf-8"), TTY)


class ReceiptGapCardTests(unittest.TestCase):
    def test_gap_on_card_id_loads_waiting_execution(self) -> None:
        gap = receipt_gap(
            "IR.A1.TEST.card",
            delivery={
                "ok": True,
                "found": True,
                "lane": "A1",
                "message_id": "IR.A1.TEST.card",
                "delivery": "OK",
                "lifecycle": "INJECTED",
                "instruction": "APORIA",
            },
            execution={"lifecycle": "WAITING", "note": "STALL/GATE"},
            assignment={"lane": "A1", "card": "APORIA", "wave_id": "STANDING", "depends": ["C0"], "unlocks": ["A0"]},
            triad={"green": True},
            join={"edges": [], "ready_successors": [], "blocked_successors": []},
            cp={"cp": "WO-NEXT"},
        )
        self.assertEqual(gap["earliest_gap"], "execution")
        self.assertEqual(gap["next"], "stop")
        self.assertEqual(gap["identity"]["message_id"], "IR.A1.TEST.card")


if __name__ == "__main__":
    unittest.main()
