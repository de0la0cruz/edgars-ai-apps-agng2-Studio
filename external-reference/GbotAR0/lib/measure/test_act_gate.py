#!/usr/bin/env python3
"""ACT GATE: slim projection, pulse, may-act, inbox first-line, route debt."""
from __future__ import annotations

import io
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "router"))

from flap import project_pulse  # noqa: E402
from may_act import may_act  # noqa: E402
from surface import (  # noqa: E402
    _as_alert,
    _triad_clock_alerts,
    inbox_now_line,
    project_slim,
    render_summon_slim_md,
)


def _card(**overrides):
    base = {
        "generated_at": "2026-09-06T22:40:00Z",
        "alerts": ["WHO_OWES_ER: M-C0:ER_RECEIVED"],
        "do_now_pin": ["write-inject C0"],
        "measure": {"digest": "378034c7", "measured_at": "2026-09-06T22:40:00Z"},
        "inbox": {
            "owner_inject_ready_total": 0,
            "addressed_fresh_24h_total": 2,
            "incoming_total": 1490,
        },
        "last_send": {"delivery": "OK", "path": "/tmp/LAST_SEND.json"},
        "mini_link": {"flap": {"state": "CU_READY"}},
        "panes": {"live_panes": ["M-A0", "M-C0"], "worktree": "/tmp"},
        "wf": {
            "cp": "WO-NEXT",
            "state": "done",
            "receipt": "delivered",
            "packet_label": "WO-NEXT",
            "path_match": True,
        },
    }
    base.update(overrides)
    return base


class PulseProjection(unittest.TestCase):
    def test_ready_stays(self):
        self.assertEqual(project_pulse({"state": "CU_READY"}), "CU_READY")

    def test_disconnected_is_offline(self):
        self.assertEqual(project_pulse({"state": "DISCONNECTED"}), "OFFLINE")

    def test_everything_else_flapping(self):
        for state in ("UNKNOWN", "MACHINES_OK", "CU_FLAPPING", "COPY_FAIL", "COPY_OK"):
            self.assertEqual(project_pulse({"state": state}), "FLAPPING", state)


class InboxFirstLine(unittest.TestCase):
    def test_now_line_has_no_incoming(self):
        line = inbox_now_line(
            {
                "owner_inject_ready_total": 1,
                "addressed_fresh_24h_total": 2,
                "incoming_total": 1490,
            },
            {"delivery": "OK"},
        )
        self.assertTrue(line.startswith("now inject=1"))
        self.assertIn("addressed_fresh=2", line)
        self.assertIn("last_send=OK", line)
        self.assertNotIn("incoming=", line)

    def test_banner_first_inbox_line_regex(self):
        import importlib.util

        spec = importlib.util.spec_from_file_location(
            "measure_cli_banner", HERE / "cli.py"
        )
        mod = importlib.util.module_from_spec(spec)
        assert spec.loader is not None
        spec.loader.exec_module(mod)
        buf = io.StringIO()
        with patch("sys.stdout", buf):
            with patch.object(mod, "_last_send_for_banner", return_value={"delivery": "OK"}):
                mod._print_measure_banner(
                    {
                        "reuse": False,
                        "measured_at": "t",
                        "digest": "abc",
                        "rows": [],
                        "inbox": {
                            "owner_inject_ready_total": 0,
                            "addressed_fresh_24h_total": 3,
                            "incoming_total": 1490,
                        },
                    }
                )
        text = buf.getvalue()
        now_lines = [ln for ln in text.splitlines() if ln.startswith("now inject=")]
        self.assertEqual(len(now_lines), 1)
        self.assertNotIn("incoming=", now_lines[0])
        self.assertNotRegex(now_lines[0], r"incoming=")
        self.assertNotRegex(text, r"(?m)^(?!incoming_archive:).*incoming=")


class SlimProjection(unittest.TestCase):
    def test_golden_slim(self):
        slim = project_slim(_card())
        self.assertEqual(slim["schema"], "gbotar0.summon.slim/1.0")
        self.assertEqual(slim["mode"], "slim")
        self.assertEqual(slim["digest"], "378034c7")
        self.assertEqual(slim["host"]["pulse"], "CU_READY")
        self.assertEqual(slim["host"]["raw_state"], "CU_READY")
        self.assertEqual(slim["inbox_now"]["inject_ready"], 0)
        self.assertEqual(slim["inbox_now"]["addressed_fresh"], 2)
        self.assertEqual(slim["inbox_now"]["last_send"]["delivery"], "OK")
        self.assertEqual(slim["wf"]["cp"], "WO-NEXT")
        self.assertTrue(slim["wf"]["path_match"])
        codes = [a["code"] for a in slim["alerts"]]
        self.assertIn("WHO_OWES_ER", codes)
        md = render_summon_slim_md(slim)
        self.assertIn("now inject=0", md)
        self.assertNotIn("incoming=", md)
        self.assertIn("stamp ≠ runtime", md)
        self.assertIn("stale=", md)

    def test_stale_measure_blocks_act_and_cites_age(self):
        card = _card(
            alerts=["MEASURE_STALE: age_s=22000 ttl=900 — sample ≠ now"],
            measure={
                "digest": "378034c7",
                "measured_at": "2026-09-08T13:02:02-04:00",
                "age_s": 22000.0,
                "ttl_seconds": 900,
                "stale": True,
            },
            sector_reality={
                "gate4": {
                    "state": "BLOCKED",
                    "s13_display": "LIVE_PERMIT_NOT_RUNTIME",
                }
            },
        )
        slim = project_slim(card)
        self.assertTrue(slim["measure_stale"])
        self.assertEqual(slim["measure_age_s"], 22000.0)
        self.assertEqual(slim["s13"], "LIVE_PERMIT_NOT_RUNTIME")
        self.assertIn("MEASURE_STALE", [a["code"] for a in slim["alerts"]])
        md = render_summon_slim_md(slim)
        self.assertIn("LIVE_PERMIT_NOT_RUNTIME", md)
        self.assertIn("stale=True", md)
        self.assertIn("MEASURE_STALE:", md)
        self.assertNotIn("MEASURE_STALE: MEASURE_STALE", md)

    def test_alert_detail_strips_code_prefix(self):
        obj = _as_alert("MEASURE_STALE: age_s=22000 ttl=900 — sample ≠ now", _card())
        self.assertEqual(obj["code"], "MEASURE_STALE")
        self.assertEqual(obj["detail"], "age_s=22000 ttl=900 — sample ≠ now")
        who = _as_alert("WHO_OWES_ER: M-C0:ER_RECEIVED", _card())
        self.assertEqual(who["code"], "WHO_OWES_ER")
        self.assertEqual(who["detail"], "M-C0:ER_RECEIVED")
        nform = _as_alert("WHO_OWES_ER n=1: M-C0:ER_ABSENT", _card())
        self.assertEqual(nform["code"], "WHO_OWES_ER")
        self.assertEqual(nform["detail"], "n=1: M-C0:ER_ABSENT")

    def test_clock_split_when_live_green_and_sample_holdout(self):
        alerts = _triad_clock_alerts(
            {"ok": True, "green": True, "holdout": [], "state": "GREEN"},
            {"all_current": False, "holdout": ["M-A0"]},
        )
        self.assertEqual(len(alerts), 1)
        self.assertTrue(alerts[0].startswith("TRIAD_CLOCK_SPLIT:"))
        self.assertIn("live=GREEN", alerts[0])
        self.assertIn("M-A0", alerts[0])

    def test_clock_split_silent_when_both_green(self):
        alerts = _triad_clock_alerts(
            {"ok": True, "green": True, "holdout": []},
            {"all_current": True, "holdout": []},
        )
        self.assertEqual(alerts, [])

    def test_triad_live_when_clocks_agree_not_green(self):
        alerts = _triad_clock_alerts(
            {
                "ok": True,
                "green": False,
                "holdout": ["M-A0"],
                "mini": {"M-A0": {"status": "ATTESTED"}},
            },
            {"all_current": False, "holdout": ["M-A0"]},
        )
        self.assertEqual(len(alerts), 1)
        self.assertTrue(alerts[0].startswith("TRIAD_LIVE:"))

    def test_successor_mutes_wave_as_do_now(self):
        card = _card(
            wave={
                "open": False,
                "muted": True,
                "stale": True,
                "id": "OWNER_IMMEDIATE_20260903T1258ET",
                "project": "successor",
                "successor": {
                    "auth_sha256": "aa" * 32,
                    "commission_sha256": "bb" * 32,
                    "package_sha256": "cc" * 32,
                    "next": "receipt_gap",
                },
            }
        )
        slim = project_slim(card)
        self.assertIn("Gate4 successor gap", slim["do_now"])
        self.assertIn("receipt_gap", slim["do_now"])
        self.assertNotIn("S16", slim["do_now"] or "")
        md = render_summon_slim_md(slim)
        self.assertIn("successor:", md)

    def test_lane_scopes_pin_not_alerts(self):
        card = _card(do_now_pin=["write-inject C0", "tty-inject A0"])
        slim = project_slim(card, lane="C0")
        self.assertEqual(slim["lane"], "C0")
        self.assertIn("C0", str(slim.get("do_now") or ""))
        codes = [a["code"] for a in slim["alerts"]]
        self.assertIn("WHO_OWES_ER", codes)


class S13VectorLabel(unittest.TestCase):
    def test_permit_not_runtime(self):
        from render import s13_vector_label  # noqa: E402

        out = s13_vector_label(
            "LIVE; worktree_signer=PRESENT; provision=EXISTING_ROOT_D1A_ONLY_NOT_S13_STOP"
        )
        self.assertTrue(out.startswith("LIVE_PERMIT_NOT_RUNTIME"))
        self.assertIn("NOT_S13", out)
        self.assertEqual(s13_vector_label("NOT_GREEN"), "NOT_GREEN")


class WfSpineImport(unittest.TestCase):
    def test_spine_reads_sqlite_without_db_import_error(self):
        from surface import _wf_spine_block

        wt = Path("/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2")
        rec = _wf_spine_block(wt)
        self.assertNotIn("No module named 'db'", str(rec.get("error") or ""))
        self.assertEqual(rec.get("packet_label"), "WO-S13-RLDLOMLAN")
        if rec.get("cp"):
            self.assertEqual(rec.get("cp"), rec.get("packet_label"))
            self.assertTrue(rec.get("path_match"))


class MayAct(unittest.TestCase):
    def _slim(self, **overrides):
        slim = {
            "digest": "abc",
            "cite": {"digest": "abc"},
            "host": {"pulse": "CU_READY", "raw_state": "CU_READY"},
            "alerts": [],
            "inbox_now": {"last_send": {"delivery": "OK", "path": "/tmp/x"}},
        }
        slim.update(overrides)
        return slim

    def test_look_always_allow(self):
        with patch("may_act._load_slim", return_value=self._slim(host={"pulse": "FLAPPING", "raw_state": "CU_FLAPPING"})):
            rec = may_act("look")
        self.assertEqual(rec["verdict"], "ALLOW")
        self.assertEqual(rec["schema"], "gbotar0.may-act/1.0")

    def test_offline_still_blocks_inject(self):
        with patch("may_act._load_slim", return_value=self._slim(host={"pulse": "OFFLINE", "raw_state": "DISCONNECTED"})):
            rec = may_act("inject")
        self.assertEqual(rec["verdict"], "BLOCK")
        self.assertIn("OFFLINE", rec["reason"])

    def test_mirror_flap_allows_inject_when_panes_live(self):
        slim = self._slim(
            host={"pulse": "FLAPPING", "raw_state": "CU_FLAPPING", "live_panes": 3},
            inbox_now={"last_send": {"delivery": "OK", "path": "/tmp/x"}},
        )
        with patch("may_act._load_slim", return_value=slim):
            rec = may_act("inject")
        self.assertEqual(rec["verdict"], "ALLOW")

    def test_mirror_flap_holds_non_inject(self):
        slim = self._slim(
            host={"pulse": "FLAPPING", "raw_state": "CU_FLAPPING", "live_panes": 3},
            inbox_now={"last_send": {"delivery": "OK", "path": "/tmp/x"}},
        )
        with patch("may_act._load_slim", return_value=slim):
            rec = may_act("unpark")
        self.assertEqual(rec["verdict"], "HOLD")
        self.assertIn("mirror-flap", rec["reason"])

    def test_flapping_without_liveness_blocks_inject(self):
        slim = self._slim(
            host={"pulse": "FLAPPING", "raw_state": "CU_FLAPPING", "live_panes": 0},
            inbox_now={"last_send": {"delivery": "MISSING", "path": "/tmp/x"}},
        )
        with patch("may_act._load_slim", return_value=slim):
            rec = may_act("inject")
        self.assertEqual(rec["verdict"], "BLOCK")
        self.assertIn("FLAPPING", rec["reason"])

    def test_block_write_tty_unconfirmed(self):
        with patch("may_act._load_slim", return_value=self._slim()):
            with patch("may_act._write_tty_unconfirmed", return_value=True):
                rec = may_act("write-inject")
        self.assertEqual(rec["verdict"], "BLOCK")
        self.assertIn("TTY", rec["reason"])

    def test_block_wf_cp_lag(self):
        slim = self._slim(
            alerts=[{"code": "WF_CP_LAG", "detail": "sqlite≠packet", "blocks_act": True}]
        )
        with patch("may_act._load_slim", return_value=slim):
            with patch("may_act._dirty_unrelated", return_value=False):
                rec = may_act("unpark")
        self.assertEqual(rec["verdict"], "BLOCK")
        self.assertIn("WF_CP_LAG", rec["reason"])

    def test_hold_measure_stale_on_triad_fire(self):
        slim = self._slim(
            alerts=[{"code": "MEASURE_STALE", "detail": "age_s=22000", "blocks_act": True}]
        )
        with patch("may_act._load_slim", return_value=slim):
            with patch("may_act._dirty_unrelated", return_value=False):
                rec = may_act("triad-fire")
        self.assertEqual(rec["verdict"], "HOLD")
        self.assertIn("MEASURE_STALE", rec["reason"])

    def test_block_empty_evidence(self):
        slim = self._slim(
            alerts=[{"code": "CAPSULE_EMPTY_EVIDENCE", "detail": "empty", "blocks_act": True}]
        )
        with patch("may_act._load_slim", return_value=slim):
            with patch("may_act._dirty_unrelated", return_value=False):
                rec = may_act("wf-drain")
        self.assertEqual(rec["verdict"], "BLOCK")
        self.assertIn("CAPSULE_EMPTY_EVIDENCE", rec["reason"])

    def test_owner_hops_block(self):
        with patch("may_act._load_slim", return_value=self._slim()):
            for intent in ("stamp", "path1", "remint"):
                rec = may_act(intent)
                self.assertEqual(rec["verdict"], "BLOCK", intent)

    def test_unknown_intent_hold(self):
        with patch("may_act._load_slim", return_value=self._slim()):
            rec = may_act("invent-green")
        self.assertEqual(rec["verdict"], "HOLD")
        self.assertIn("closed set", rec["reason"])
        self.assertIn("tty-inject", rec["reason"])
        self.assertEqual(rec["do"], "gbotar0 may-act --list")
        self.assertIn("example", rec)

    def test_first_token_tty_inject_is_known(self):
        with patch("may_act._load_slim", return_value=self._slim()):
            rec = may_act("tty-inject G0 header allowlist", lane="G0")
        self.assertEqual(rec["intent"], "tty-inject")
        self.assertNotEqual(rec["verdict"], "HOLD")
        self.assertEqual(rec["lane"], "G0")

    def test_list_intents_closed_set(self):
        from may_act import list_intents, parse_intent

        listed = list_intents()
        self.assertIn("tty-inject", listed["act"])
        self.assertEqual(listed["example"], "gbotar0 may-act tty-inject --lane G0")
        intent, lane = parse_intent("tty-inject G0 header allowlist")
        self.assertEqual(intent, "tty-inject")
        self.assertEqual(lane, "G0")


class RouteDebt(unittest.TestCase):
    def test_projects_chase_closed(self):
        from chase import route_debt  # noqa: E402

        out = route_debt(home=Path("/tmp"), wave={"open": False}, worktree=None)
        self.assertTrue(out["ok"])
        self.assertFalse(out["open"])
        self.assertEqual(out["rows"], [])
        self.assertIn(out["schema"], {"gbotar0.decision/1.0", "gbotar0.route.debt/1.1"})
        self.assertIn("NO_LIVE_DEBT", out.get("sentence") or "")

    def test_next_from_chase_rows(self):
        from chase import route_debt  # noqa: E402

        chase = {
            "open": True,
            "wave_id": "W1",
            "lanes": [
                {
                    "lane": "C0",
                    "mini": "M-C0",
                    "last_message_id": "IR.C0.1",
                    "delivery_status": "DELIVERY_UNRECORDED",
                    "ack": False,
                    "owes_er": False,
                    "execution_lifecycle": "ABSENT",
                    "delivery_age_s": 9,
                },
                {
                    "lane": "A0",
                    "mini": "M-A0",
                    "last_message_id": "IR.A0.1",
                    "delivery_status": "RECORDED",
                    "ack": True,
                    "owes_er": True,
                    "execution_lifecycle": "ABSENT",
                    "delivery_age_s": 40,
                },
            ],
        }
        with patch("chase.chase_wave_lanes", return_value=chase):
            out = route_debt(home=Path("/tmp"), wave={"open": True}, worktree=None)
        by = {r["lane"]: r for r in out["rows"]}
        self.assertEqual(by["C0"]["next"], "STOP")
        self.assertEqual(by["A0"]["next"], "write-inject")
        self.assertEqual(out["identity"], "IR.A0.1")
        self.assertEqual(out["next_verb"], "write-inject")

    def test_hides_aged_unrecorded_when_wave_closed(self):
        from chase import route_debt  # noqa: E402

        chase = {
            "open": False,
            "wave_id": None,
            "lanes": [
                {
                    "lane": "C0",
                    "mini": "M-C0",
                    "last_message_id": "UNRECORDED.C0.old",
                    "delivery_status": "DELIVERY_UNRECORDED",
                    "ack": False,
                    "owes_er": False,
                    "execution_lifecycle": "ABSENT",
                    "delivery_age_s": 439215,
                }
            ],
        }
        with patch("chase.chase_wave_lanes", return_value=chase):
            live = route_debt(home=Path("/tmp"), wave={"open": False}, worktree=None)
            archived = route_debt(
                home=Path("/tmp"), wave={"open": False}, worktree=None, archive=True
            )
        self.assertEqual(live["live_n"], 0)
        self.assertEqual(live["rows"], [])
        self.assertIn("NO_LIVE_DEBT", live["sentence"])
        self.assertEqual(archived["archive_n"], 1)
        self.assertEqual(len(archived["rows"]), 1)


if __name__ == "__main__":
    raise SystemExit(unittest.main())
