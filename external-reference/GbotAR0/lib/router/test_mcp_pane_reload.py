"""mcp-pane-reload unit coverage — roots only, pane discover, cmd recover, dry-run."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

from router.mcp_pane_reload import (  # noqa: E402
    _normalize_provider_cmd,
    _shell_quote_path_args,
    discover_pane,
    mcp_pane_reload,
    mcp_up,
    parse_root_lanes,
    wait_mcp_up,
)
from router.mini_green import pane_key  # noqa: E402


class ParseLanes(unittest.TestCase):
    def test_roots_ok(self):
        self.assertEqual(parse_root_lanes("A0,G0"), ["A0", "G0"])
        self.assertEqual(parse_root_lanes("M-C0"), ["C0"])

    def test_refuse_children(self):
        with self.assertRaises(ValueError):
            parse_root_lanes("A1")
        with self.assertRaises(ValueError):
            parse_root_lanes("M-A0,C1")


class DiscoverPane(unittest.TestCase):
    def test_endpoint_prefers_terminal_uuid(self):
        ws = "74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD"
        term = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        row = {"pane": ws, "endpoint_subject": f"agentastic://{ws}/{term}/A0"}
        with patch("router.mcp_pane_reload.load_lane_panes", return_value={"lanes": {"A0": row}}):
            self.assertEqual(discover_pane("A0", registry={}), term)

    def test_lane_panes_and_registry(self):
        pane = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        with patch("router.mcp_pane_reload.load_lane_panes", return_value={"lanes": {"A0": {"pane": pane}}}):
            self.assertEqual(discover_pane("A0", registry={}), pane)
        with patch("router.mcp_pane_reload.load_lane_panes", return_value={}):
            reg = {"lanes": {"G0": {"agentastic_pane": "456D2584-5720-45BD-950D-460C9CDF98C4"}}}
            self.assertEqual(discover_pane("G0", registry=reg), "456D2584-5720-45BD-950D-460C9CDF98C4")
        with patch("router.mcp_pane_reload.load_lane_panes", return_value={}):
            self.assertIsNone(discover_pane("A0", registry={"lanes": {}}))


class NormalizeCmd(unittest.TestCase):
    def test_claude_requires_settings(self):
        bad = _normalize_provider_cmd("claude · resume", "claude")
        self.assertFalse(bad["ok"])
        sess = "13b02d83-c0b8-45c1-9959-2de1ffa83446"
        # nonexistent settings → fail closed
        rec = _normalize_provider_cmd(
            f"claude --resume {sess} --settings /tmp/no-such-claude-hooks-gbotar0.json",
            "claude",
        )
        self.assertFalse(rec["ok"])


    def test_settings_path_is_shell_quoted(self):
        settings = "/Users/edgardelacruz/Library/Application Support/Agentastic.dev/x/claude-hooks.json"
        raw = f"claude --resume 13b02d83-c0b8-45c1-9959-2de1ffa83446 --settings {settings}"
        q = _shell_quote_path_args(raw)
        self.assertIn("Application Support", q)
        self.assertIn("'/", q)  # shlex.quote on posix
        # unquoted form must not be what we would type
        self.assertNotIn("--settings /Users/edgardelacruz/Library/Application Support/", q)

    def test_codex_and_grok(self):
        sid = "01a078f5-27f6-7871-9a90-6cda7905444b"
        rec = _normalize_provider_cmd(f"codex resume {sid}", "codex")
        self.assertTrue(rec["ok"])
        self.assertEqual(rec["command"], f"codex resume {sid}")
        g = _normalize_provider_cmd("grok --continue", "grok")
        self.assertTrue(g["ok"])
        self.assertEqual(g["command"], "grok --continue")
        g2 = _normalize_provider_cmd("grok", "grok")
        self.assertTrue(g2["ok"])
        self.assertEqual(g2["command"], "grok --continue")


class PaneKeyVsReload(unittest.TestCase):
    def test_endpoint_terminal_not_workspace(self):
        ws = "74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD"
        term = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        self.assertEqual(
            pane_key({"endpoint_subject": f"agentastic://{ws}/{term}/A0"}),
            term,
        )


class McpUpCache(unittest.TestCase):
    def tearDown(self) -> None:
        import router.mcp_pane_reload as m

        m._MCP_UP_CACHE = None

    def test_up_is_cached_down_is_not(self) -> None:
        pane = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        hit = {"AEN_ROOT_ID": "C0", "AGENTASTIC_TERMINAL_ID": pane}
        with patch(
            "router.mcp_pane_reload.list_mcp_on_pane",
            return_value=[hit],
        ) as walked:
            first = mcp_up(pane, "C0")
            second = mcp_up(pane, "C0")
        self.assertTrue(first["ok"])
        self.assertTrue(second["ok"])
        self.assertEqual(walked.call_count, 1)
        with patch(
            "router.mcp_pane_reload.list_mcp_on_pane",
            return_value=[],
        ) as down:
            miss = mcp_up(pane, "G0")
            miss2 = mcp_up(pane, "G0")
        self.assertFalse(miss["ok"])
        self.assertFalse(miss2["ok"])
        self.assertEqual(down.call_count, 2)

    def test_wait_does_not_trust_cached_up(self) -> None:
        pane = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        hit = {"AEN_ROOT_ID": "C0", "AGENTASTIC_TERMINAL_ID": pane}
        with patch(
            "router.mcp_pane_reload.list_mcp_on_pane",
            return_value=[hit],
        ):
            self.assertTrue(mcp_up(pane, "C0")["ok"])
        with patch(
            "router.mcp_pane_reload.list_mcp_on_pane",
            return_value=[],
        ) as walked:
            rec = wait_mcp_up(pane, "C0", timeout_s=0.0, sleep=lambda _s: None)
        self.assertFalse(rec["ok"])
        self.assertGreaterEqual(walked.call_count, 1)


class DryRunFace(unittest.TestCase):
    def test_dry_run_refuses_child_lane(self):
        rec = mcp_pane_reload(lanes="A1", act=False)
        self.assertFalse(rec["ok"])
        self.assertEqual(rec.get("stop_reason"), "BAD_LANES")

    def test_dry_run_plans_without_kill(self):
        # May hit live machine; must not require --act and must not kill.
        rec = mcp_pane_reload(lanes="A0,G0", act=False, attest=False)
        self.assertTrue(rec.get("dry_run"))
        self.assertFalse(rec.get("act"))
        for row in rec.get("lanes") or []:
            self.assertFalse(row.get("acted"))
            self.assertNotIn("kill", row)  # dry plan has will_kill_pid only

    def test_can_dry_probes_bad_lanes(self):
        from router.capability import can

        rec = can("mcp-pane-reload")
        self.assertEqual(rec["state"], "RUNNABLE", rec)


if __name__ == "__main__":
    unittest.main()
