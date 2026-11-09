import json
import subprocess
import unittest
from unittest.mock import patch
from router import send_health, send

PANE = "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"
LIVE = {"instance": "4554", "roles": {"C0": {"terminal_id": PANE}}}


class SendHealth(unittest.TestCase):
    def test_current_cli_table(self):
        self.assertEqual(send_health.instance_ids("pid   version  bundle_path socket started_at\n4554  0.9.3  /Applications/App  /socket  now\n"), {"4554"})

    def test_unknown_format_not_live(self):
        self.assertEqual(send_health.instance_ids("connected to 4554"), set())

    def test_rebound_no_send(self):
        with patch.object(send_health, "load_route_live", return_value=LIVE), patch.object(send, "_dev_bin", return_value="/fixture/dev"), patch.object(send_health.subprocess, "run", return_value=subprocess.CompletedProcess([], 0, '[{"pid":9999}]', "")) as run:
            result = send.send_raw("C0", "must not send")
        self.assertFalse(result["ok"])
        self.assertEqual(result["error"], "E3_INSTANCE_REBOUND")
        self.assertEqual(run.call_count, 1)
        self.assertNotIn("send", run.call_args.args[0])

    def test_instance_then_terminal_same_pid(self):
        responses = [subprocess.CompletedProcess([], 0, '[{"pid":4554}]', ""),
                     subprocess.CompletedProcess([], 0, json.dumps([{"id": PANE, "title": "M-C0"}]), "")]
        with patch.object(send_health, "load_route_live", return_value=LIVE), patch.object(send_health, "resolve_vocal", return_value={"ok": True, "live_verified": True, "pane": PANE}), patch.object(send_health.subprocess, "run", side_effect=responses) as run:
            got = send_health.preflight("C0", "/fixture/dev")
        self.assertTrue(got["ok"])
        self.assertEqual(run.call_args_list[1].args[0], ["/fixture/dev", "--instance", "4554", "--json", "terminals"])

    def test_changed_route_rejected(self):
        responses = [subprocess.CompletedProcess([], 0, '[{"pid":4554}]', ""), subprocess.CompletedProcess([], 0, '[]', "")]
        with patch.object(send_health, "load_route_live", side_effect=[LIVE, {"instance": "new"}]), patch.object(send_health, "resolve_vocal", return_value={"ok": True, "live_verified": True, "pane": PANE}), patch.object(send_health.subprocess, "run", side_effect=responses):
            self.assertEqual(send_health.preflight("C0", "/fixture/dev")["block_reason"], "ROUTE_CHANGED_DURING_PREFLIGHT")

    def test_stale_terminal_fails_closed(self):
        responses = [subprocess.CompletedProcess([], 0, '[{"pid":4554}]', ""), subprocess.CompletedProcess([], 0, '[]', "")]
        with patch.object(send_health, "load_route_live", return_value=LIVE), patch.object(send_health, "resolve_vocal", return_value={"ok": False, "block_reason": "DRIFT"}), patch.object(send_health.subprocess, "run", side_effect=responses):
            self.assertFalse(send_health.preflight("C0", "/fixture/dev")["ok"])
