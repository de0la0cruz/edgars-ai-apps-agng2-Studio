#!/usr/bin/env python3
"""Friction tests: argv harden, DO NOW pin, Mini flap. No live Mini required."""
from __future__ import annotations

import json
import sys
import tempfile
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "router"))
sys.path.insert(0, str(ROOT / "leverage"))

from engine import _parse_json_blob, derive_state  # noqa: E402
from flap import classify_flap  # noqa: E402
from holds import generate_hold_pred, hold_is_effective, lookup_hold  # noqa: E402
from inboxes import measure_inboxes  # noqa: E402

from argv import inject_script_argv, parse_inject_argv  # noqa: E402


class TriadParse(unittest.TestCase):
    def test_parse_roots_json(self):
        raw = 'noise\n{\n  "triad": {"state": "NOT_GREEN"},\n  "roots": [\n    {"root_id": "M-A0", "current_at_audit_time": true},\n    {"root_id": "M-C0", "current_at_audit_time": true},\n    {"root_id": "M-G0", "current_at_audit_time": true}\n  ]\n}\n'
        blob = _parse_json_blob(raw)
        self.assertIsNotNone(blob)
        self.assertEqual(blob["triad"]["state"], "NOT_GREEN")
        self.assertTrue(all(r["current_at_audit_time"] for r in blob["roots"]))

    def test_derive_s02_green_only_when_mini_current(self):
        sec = {"id": "S02", "name": "LOCAL_TRIAD"}
        preds = [
            {"name": "triad_status", "value": "GREEN"},
            {"name": "triad_state", "value": "NOT_GREEN"},
            {"name": "m_a0_current", "value": "true"},
            {"name": "m_c0_current", "value": "true"},
            {"name": "m_g0_current", "value": "true"},
        ]
        state, nxt = derive_state(sec, preds, [])
        self.assertEqual(state, "TRIAD_GREEN")
        self.assertIsNone(nxt)

    @patch("engine._mini_panes_live", return_value=[])
    def test_derive_s02_not_green_when_mini_stale(self, _probe):
        sec = {"id": "S02", "name": "LOCAL_TRIAD"}
        preds = [
            {"name": "triad_status", "value": "NOT_GREEN"},
            {"name": "triad_state", "value": "NOT_GREEN"},
            {"name": "m_a0_current", "value": "false"},
            {"name": "m_c0_current", "value": "true"},
            {"name": "m_g0_current", "value": "true"},
        ]
        state, nxt = derive_state(sec, preds, [])
        self.assertTrue(state.startswith("TRIAD_"))
        self.assertNotEqual(state, "TRIAD_GREEN")
        self.assertIsNotNone(nxt)


class HoldsRegistry(unittest.TestCase):
    def test_generate_scoped_lift(self):
        h = lookup_hold("generate_post_056")
        self.assertIsNotNone(h)
        self.assertFalse(hold_is_effective(h))
        pred = generate_hold_pred("2026-09-03T12:00:00-04:00")
        self.assertEqual(pred["value"], "SCOPED_LIFT")
        self.assertFalse(pred["present"])

    def test_alias_old_prose_resolves(self):
        h = lookup_hold("GENERATE held after 056")
        self.assertEqual(h["id"], "generate_post_056")
        self.assertFalse(hold_is_effective(h))


class ParkedSectors(unittest.TestCase):
    def test_parked_flag(self):
        state, nxt = derive_state({"id": "S05", "name": "PROVIDER", "parked": True}, [], [])
        self.assertEqual(state, "PARKED_NO_PROBE")
        self.assertIsNone(nxt)

    def test_empty_unparked_is_parked_no_probe_not_unmeasured(self):
        state, nxt = derive_state({"id": "S08", "name": "JOINED", "files": [], "special": []}, [], [])
        self.assertEqual(state, "PARKED_NO_PROBE")
        self.assertNotEqual(state, "UNMEASURED_OR_NO_PACKAGE")


class InboxPlane(unittest.TestCase):
    def test_counts_skip_sha256(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / ".agng" / "inbox" / "g0"
            incoming = root / "incoming"
            incoming.mkdir(parents=True)
            (incoming / "note.txt").write_text("x")
            (incoming / "note.txt.sha256").write_text("deadbeef")
            (root / "OWNER.ready").write_text("ready")
            (root / "OWNER_INJECT_TEST.TODAY.v1.md.ready").write_text("inject")
            payload = measure_inboxes(td, "2026-09-03T12:00:00-04:00")
            g0 = next(l for l in payload["lanes"] if l["id"] == "g0")
            self.assertEqual(g0["incoming_count"], 1)
            # OWNER.ready is leftover noise — inject/morn only counts OWNER_INJECT*
            self.assertEqual(g0["top_ready_count"], 1)
            self.assertEqual(g0["owner_inject_ready_count"], 1)
            self.assertEqual(g0["newest_incoming_name"], "note.txt")
            self.assertEqual(payload["ready_total"], 1)
            self.assertEqual(payload["owner_inject_ready_total"], 1)
            self.assertIn("g0", payload["ready_lanes"])
            self.assertIn("g0", payload["inject_ready_lanes"])
            a0 = next(l for l in payload["lanes"] if l["id"] == "a0")
            self.assertFalse(a0["present"])
            self.assertTrue(a0["search_scope"])
            self.assertIn("incoming_fresh_24h_total", payload)
            self.assertEqual(payload["do_now_pin_law"].split("—")[0].strip().startswith("inject_ready"), True)

    def test_lane_root_payload_is_visible(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / ".agng" / "inbox" / "gx"
            incoming = root / "incoming"
            incoming.mkdir(parents=True)
            (incoming / "old-in-incoming.txt").write_text("old")
            import os

            old = datetime.now().timestamp() - 60 * 60 * 48
            os.utime(incoming / "old-in-incoming.txt", (old, old))
            (root / "M_A0_INBOX_INDEX_POINTER_REF_TO_M_GX.20260904T1416Z.v1.json").write_text("{}")
            payload = measure_inboxes(td, "now")
            gx = next(l for l in payload["lanes"] if l["id"] == "gx")
            self.assertEqual(gx["incoming_count"], 2)
            self.assertEqual(gx["incoming_fresh_24h_count"], 1)
            self.assertIn("POINTER_REF_TO_M_GX", gx["newest_incoming_name"])
            self.assertEqual(gx["newest_incoming_depth"], "<lane>/")
            self.assertIn("gx", payload["fresh_incoming_lanes"])

    def test_chase_ready_is_not_owner_inject(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / ".agng" / "inbox" / "c0"
            incoming = root / "incoming"
            incoming.mkdir(parents=True)
            (root / "M_G0_CRITICAL_PATH_CHASE_20260903T020141Z.v1.md.ready").write_text("chase")
            payload = measure_inboxes(td, "now")
            c0 = next(l for l in payload["lanes"] if l["id"] == "c0")
            self.assertEqual(c0["owner_inject_ready_count"], 0)
            self.assertEqual(c0["top_ready_count"], 0)
            self.assertNotIn("c0", payload["inject_ready_lanes"])
            self.assertEqual(payload["owner_inject_ready_total"], 0)

    def test_stale_owner_inject_ready_is_leftover(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / ".agng" / "inbox" / "c0"
            (root / "incoming").mkdir(parents=True)
            stale = root / "OWNER_INJECT_M_C0_INBOX_THEN_FANIN_S16.20260903T0806ET.v1.md.ready"
            stale.write_text("old")
            import os

            old = datetime.now().timestamp() - 60 * 60 * 48
            os.utime(stale, (old, old))
            payload = measure_inboxes(td, "now")
            c0 = next(l for l in payload["lanes"] if l["id"] == "c0")
            self.assertEqual(c0["owner_inject_ready_count"], 0)
            self.assertNotIn("c0", payload["inject_ready_lanes"])

    def test_fresh_incoming_window(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td) / ".agng" / "inbox" / "c0" / "incoming"
            root.mkdir(parents=True)
            fresh = root / "fresh-note.txt"
            fresh.write_text("new")
            stale = root / "stale-note.txt"
            stale.write_text("old")
            old = datetime.now().timestamp() - 60 * 60 * 48
            import os

            os.utime(stale, (old, old))
            payload = measure_inboxes(td, "now")
            c0 = next(l for l in payload["lanes"] if l["id"] == "c0")
            self.assertEqual(c0["incoming_count"], 2)
            self.assertEqual(c0["incoming_fresh_24h_count"], 1)
            self.assertEqual(payload["incoming_fresh_24h_total"], 1)
            self.assertIn("c0", payload["fresh_incoming_lanes"])

    def test_to_array_addressed_excludes_misfile(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            incoming = Path(td) / ".agng" / "inbox" / "c0" / "incoming"
            incoming.mkdir(parents=True)
            (incoming / "to-c0.v1.json").write_text(
                json.dumps({"to": ["MINI/M-C0"], "issuedBy": "A0", "card": "ATTEST"}),
                encoding="utf-8",
            )
            (incoming / "misfile.v1.json").write_text(
                json.dumps({"to": ["M-A0"], "issuedBy": "C0", "card": "BUILD"}),
                encoding="utf-8",
            )
            payload = measure_inboxes(td, "now")
            c0 = next(l for l in payload["lanes"] if l["id"] == "c0")
            self.assertEqual(c0["incoming_count"], 2)
            self.assertEqual(c0["addressed_fresh_24h_count"], 1)
            self.assertEqual(c0["addressed_issued_by"], ["A0"])
            self.assertIn("ATTEST", c0["addressed_cards"])
            self.assertNotIn("BUILD", c0["addressed_cards"])
            self.assertEqual(payload["schema"], "gbotar0.inbox/1.3")
            self.assertTrue(payload["do_now_pin_law"].startswith("inject_ready"))
            self.assertIn("addressed", payload["do_now_pin_law"])


class InjectArgv(unittest.TestCase):
    def test_pred_then_commit(self):
        p = parse_inject_argv(["S13_GATE_4", "--commit"])
        self.assertTrue(p.ok)
        self.assertEqual(p.predicate_id, "S13_GATE_4")
        self.assertTrue(p.commit)

    def test_commit_then_pred(self):
        p = parse_inject_argv(["--commit", "S13_GATE_4"])
        self.assertTrue(p.ok)
        self.assertEqual(p.predicate_id, "S13_GATE_4")
        self.assertTrue(p.commit)

    def test_flag_as_pred_rejected(self):
        p = parse_inject_argv(["--help"])
        self.assertTrue(p.help_requested)
        p2 = parse_inject_argv(["--commit"])
        self.assertFalse(p2.ok)
        self.assertIn("predicate_id required", p2.errors)

    def test_unknown_flag(self):
        p = parse_inject_argv(["S13_GATE_4", "--force"])
        self.assertFalse(p.ok)
        self.assertTrue(any("unknown flag" in e for e in p.errors))

    def test_script_argv_allowlisted(self):
        argv = inject_script_argv(Path("/tmp/inject.sh"), "C0", Path("/tmp/x.tty.txt"))
        self.assertEqual(
            argv,
            ["/tmp/inject.sh", "--role", "C0", "--file", "/tmp/x.tty.txt", "--no-screen"],
        )


class MiniFlap(unittest.TestCase):
    def test_disconnected(self):
        f = classify_flap(
            live_panes=[],
            connected=False,
            copy_to_box_last_ok=None,
            last_export_sha=None,
        )
        self.assertEqual(f["state"], "DISCONNECTED")

    def test_machines_ok(self):
        f = classify_flap(
            live_panes=["M-A0"],
            connected=True,
            copy_to_box_last_ok=None,
            last_export_sha=None,
        )
        self.assertEqual(f["state"], "MACHINES_OK")

    def test_cu_flapping_unconfirmed(self):
        f = classify_flap(
            live_panes=["M-A0"],
            connected=True,
            copy_to_box_last_ok=None,
            last_export_sha="abc",
            last_export_at="2026-09-04T01:00:00Z",
        )
        self.assertEqual(f["state"], "CU_FLAPPING")

    def test_cu_flapping_aged(self):
        now = datetime(2026, 9, 4, 12, 0, tzinfo=timezone.utc)
        old = (now - timedelta(hours=5)).strftime("%Y-%m-%dT%H:%M:%SZ")
        f = classify_flap(
            live_panes=["M-C0"],
            connected=True,
            copy_to_box_last_ok=old,
            last_export_sha="d2c0",
            last_export_at=old,
            now=now,
        )
        self.assertEqual(f["state"], "CU_FLAPPING")
        self.assertTrue(f["copy_aged"])

    def test_cu_ready_fresh(self):
        now = datetime(2026, 9, 4, 12, 0, tzinfo=timezone.utc)
        fresh = (now - timedelta(minutes=10)).strftime("%Y-%m-%dT%H:%M:%SZ")
        f = classify_flap(
            live_panes=["M-C0"],
            connected=True,
            copy_to_box_last_ok=fresh,
            last_export_sha="d2c0",
            last_export_at=fresh,
            now=now,
        )
        self.assertEqual(f["state"], "CU_READY")
        self.assertFalse(f["copy_aged"])

    def test_copy_fail(self):
        f = classify_flap(
            live_panes=["M-A0"],
            connected=True,
            copy_to_box_last_ok=None,
            last_export_sha="x",
            export_missing=["lib"],
        )
        self.assertEqual(f["state"], "COPY_FAIL")


class DoNowPin(unittest.TestCase):
    def test_pin_orders_inject_last_send_fresh(self):
        from instruct import donow_pin  # noqa: E402

        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            (home / "state/inbox").mkdir(parents=True)
            (home / "state/router").mkdir(parents=True)
            (home / "state/inbox/LATEST.json").write_text(
                json.dumps(
                    {
                        "inject_ready_lanes": ["c0"],
                        "owner_inject_ready_total": 1,
                        "morn_ready_total": 0,
                        "ready_total": 1,
                        "incoming_fresh_24h_total": 2,
                        "incoming_total": 800,
                        "fresh_incoming_lanes": ["a0"],
                        "lanes": [
                            {
                                "id": "a0",
                                "addressed_fresh_24h_count": 2,
                                "addressed_sentence": "Fresh incoming on a0",
                            }
                        ],
                    }
                ),
                encoding="utf-8",
            )
            (home / "state/router/LAST_SEND.json").write_text(
                json.dumps(
                    {
                        "delivery": "OK",
                        "message_id": "IR.C0.test",
                        "to_lane": "C0",
                        "at": "2026-09-04T00:00:00Z",
                    }
                ),
                encoding="utf-8",
            )
            pin = donow_pin(home)
            self.assertEqual(len(pin), 3)
            self.assertIn("Owner inject", pin[0])
            self.assertIn("Fresh incoming", pin[1])
            self.assertIn("LAST_SEND OK", pin[2])
            self.assertNotIn("800", "".join(pin))  # historical incoming_total is not DO NOW



class LastActivity(unittest.TestCase):
    def test_pane_newer_marks_router_stale(self):
        from last_activity import reconcile_last_activity  # noqa: E402

        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            wt = home / "wt"
            tid = "AAAA-BBBB"
            inbox = wt / ".agentastic" / "inbox"
            inbox.mkdir(parents=True)
            live = wt / ".agentastic" / ".state"
            live.mkdir(parents=True)
            (live / "route-live-LATEST.json").write_text(
                json.dumps(
                    {
                        "roles": {
                            "C0": {"terminal_id": tid, "mini": "M-C0"},
                            "A0": {"terminal_id": "X", "mini": "M-A0"},
                            "G0": {"terminal_id": "Y", "mini": "M-G0"},
                        }
                    }
                ),
                encoding="utf-8",
            )
            (inbox / f"{tid}.md").write_text(
                "## 2026-09-04T10:30:48Z\n\n# Owner via GbotAR0 broadcast\n",
                encoding="utf-8",
            )
            # touch A0/G0 empty
            (inbox / "X.md").write_text("## 2026-09-01T00:00:00Z\n", encoding="utf-8")
            (inbox / "Y.md").write_text("## 2026-09-01T00:00:00Z\n", encoding="utf-8")
            last = {
                "present": True,
                "at": "2026-09-04T00:17:57Z",
                "delivery": "OK",
                "message_id": "IR.C0.old",
                "target": "C0",
                "path": str(home / "state/router/LAST_SEND.json"),
            }
            out = reconcile_last_activity(home, {"worktree": str(wt)}, last_send=last)
            self.assertTrue(out["stale_router_last_send"])
            self.assertEqual(out["newest"]["source"], "agentastic_pane")
            self.assertEqual(out["newest"]["at"], "2026-09-04T10:30:48Z")


class RosterImport(unittest.TestCase):
    def test_maps_importable_from_measure_path(self):
        import importlib
        import sys
        from pathlib import Path

        measure = str(Path(__file__).resolve().parent)
        lib = str(Path(__file__).resolve().parents[1])
        # simulate measure-only path then surface fix
        sys.path = [p for p in sys.path if p not in (measure, lib)]
        sys.path.insert(0, measure)
        sys.path.insert(0, lib)
        mod = importlib.import_module("maps.critical")
        card = mod.map_card()
        self.assertIn(card.get("version"), ("v5", "v4"))
        self.assertTrue(card.get("active_sector_ids"))

class ChaseAndTriad(unittest.TestCase):
    def test_triad_currency_from_measure_rows(self):
        from chase import triad_currency_from_measure  # noqa: E402

        measure = {
            "rows": [
                {
                    "id": "S02",
                    "predicates": [
                        {"name": "m_a0_current", "value": "false", "note": "M-A0 last_attested_at=2026-09-04T10:07:20.388Z"},
                        {"name": "m_c0_current", "value": "false", "note": "M-C0 last_attested_at=2026-09-03T12:13:37.063Z"},
                        {"name": "m_g0_current", "value": "true", "note": "M-G0 last_attested_at=2026-09-04T10:08:43.995Z"},
                    ],
                }
            ]
        }
        out = triad_currency_from_measure(measure)
        self.assertFalse(out["all_current"])
        self.assertEqual(out["holdout"], ["M-A0", "M-C0"])
        by = {r["root_id"]: r for r in out["roots"]}
        self.assertTrue(by["M-G0"]["current_at_audit_time"])
        self.assertFalse(by["M-A0"]["current_at_audit_time"])

    def test_aen_seq_stamps_do_not_overwrite_sample_current(self):
        from chase import apply_aen_seq_stamps  # noqa: E402

        triad = {
            "roots": [
                {"root_id": "M-A0", "current_at_audit_time": False, "last_seq": None},
                {"root_id": "M-C0", "current_at_audit_time": False, "last_seq": None},
                {"root_id": "M-G0", "current_at_audit_time": True, "last_seq": 3},
            ],
            "all_current": False,
            "holdout": ["M-A0", "M-C0"],
        }
        out = apply_aen_seq_stamps(
            triad,
            {
                "M-A0": {"current": True, "seq": 11, "last_attested_at": "2026-09-08T21:51:00Z"},
                "M-C0": {"current": True, "seq": 12},
                "M-G0": {"current": True, "seq": 13},
            },
        )
        by = {r["root_id"]: r for r in out["roots"]}
        self.assertFalse(by["M-A0"]["current_at_audit_time"])
        self.assertFalse(by["M-C0"]["current_at_audit_time"])
        self.assertTrue(by["M-G0"]["current_at_audit_time"])
        self.assertEqual(by["M-A0"]["last_seq"], 11)
        self.assertEqual(out["holdout"], ["M-A0", "M-C0"])
        self.assertFalse(out["all_current"])

    def test_chase_closed_wave(self):
        from chase import chase_wave_lanes  # noqa: E402
        from pathlib import Path

        out = chase_wave_lanes(Path("/tmp"), wave={"open": False}, worktree=None)
        self.assertFalse(out["open"])
        self.assertEqual(out["lanes"], [])
        self.assertEqual(out.get("who_owes_n"), 0)

    def test_owes_er_typed_blocked_is_not_write_debt(self):
        from chase import _owes_er  # noqa: E402

        # Typed terminal ER (BLOCKED / PASS / FAIL) is a written receipt — not write-debt.
        self.assertEqual(_owes_er("RECORDED", "BLOCKED"), (False, None))
        self.assertEqual(_owes_er("RECORDED", "TERMINAL_PASS"), (False, None))
        self.assertEqual(_owes_er("RECORDED", "TERMINAL_FAIL"), (False, None))
        self.assertEqual(_owes_er("RECORDED", "ABSENT"), (True, "ER_ABSENT"))
        self.assertEqual(_owes_er("RECORDED", None), (True, "ER_ABSENT"))
        self.assertEqual(_owes_er("RECORDED", "RECEIVED"), (False, None))
        self.assertEqual(_owes_er("RECORDED", "EXECUTING"), (False, None))
        self.assertEqual(_owes_er("UNRECORDED", None), (False, None))

    def test_s13b_ladder_holdout_not_prep_verify(self):
        from assets import derive_ladder  # noqa: E402

        items = []
        by_step = {}
        for n in range(1, 7):
            it = {"sha256": f"{n:02d}", "terminal": "ok", "path": f"/tmp/s{n}.json"}
            by_step[str(n)] = [it]
            items.append(it)
        hold = {
            "sha256": "07",
            "terminal": "BLOCKED_S13B_HUMAN_REVIEWED_HOLDOUT_REQUIRED",
            "path": "/tmp/s07.json",
        }
        by_step["7"] = [hold]
        items.append(hold)
        ladder = derive_ladder({}, {"by_step": by_step, "items": items})
        self.assertIn("BLOCKED_07", ladder["prefix"])
        self.assertIn("HUMAN_HOLDOUT", ladder["prefix"])
        self.assertNotIn("prep/verify", ladder["prefix"])
        self.assertNotEqual(ladder["prefix"], "ARCHIVE_PRESENT")

    def test_s13b_zip_only_is_staged_01(self):
        sec = {"id": "S13B", "name": "CERG"}
        preds = [{"name": "archive_zip", "value": "PRESENT", "sha256": "fd83c55d" + "0" * 56}]
        state, nxt = derive_state(sec, preds, [])
        self.assertEqual(state, "STAGED_01")
        self.assertNotEqual(state, "ARCHIVE_PRESENT")
        self.assertNotIn("prep/verify", state)
        self.assertEqual(nxt, "next: S13B-02")

    def test_s13a_next_act_does_not_forbid_existing_dest(self):
        sec = {"id": "S13A", "name": "ROUTING"}
        preds = [
            {"name": "s13a_live", "value": "NOT_LIVE"},
            {"name": "s13a_package", "value": "PRESENT"},
        ]
        state, nxt = derive_state(sec, preds, [])
        self.assertIn("admitted=false", state)
        self.assertIn("SWAP_FENCE_HOLDS", nxt)
        self.assertNotIn("do not pre-create", nxt)

    def test_s12_prefers_package_verify_over_stale_canary(self):
        sec = {"id": "S12", "name": "REGEX"}
        preds = [
            {"name": "auditResult", "value": "DISCHARGED_RECONCILED_THREE_UNDETERMINED_CARRIED"},
            {"name": "real_world_canary", "value": "EXECUTED_HOST_PASS_PACKAGE_VERIFY_FAIL_PREEXISTING"},
            {"name": "package_verify", "value": "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE"},
        ]
        state, nxt = derive_state(sec, preds, [])
        self.assertTrue(state.startswith("NOT_GREEN"))
        self.assertIn("package_verify=PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE", state)
        self.assertNotIn("PACKAGE_VERIFY_FAIL_PREEXISTING", state)
        self.assertIn("CANDIDATE_NOT_ACTIVE", nxt)
        self.assertIn("do not stamp APPROVED_ACTIVE", nxt)

    def test_flap_next_act_when_not_ready(self):
        from flap import classify_flap  # noqa: E402

        f = classify_flap(
            live_panes=["M-A0"],
            connected=True,
            copy_to_box_last_ok=None,
            last_export_sha="abc",
            last_export_at="2026-09-04T01:00:00Z",
        )
        self.assertEqual(f["state"], "CU_FLAPPING")
        self.assertTrue(f.get("next_act"))
        self.assertIn("CopyToBox", f["next_act"])

    def test_project_pulse_folds_fsm(self):
        from flap import project_pulse  # noqa: E402

        self.assertEqual(project_pulse({"state": "CU_READY"}), "CU_READY")
        self.assertEqual(project_pulse({"state": "DISCONNECTED"}), "OFFLINE")
        self.assertEqual(project_pulse({"state": "COPY_OK"}), "FLAPPING")


class DeliveryRecord(unittest.TestCase):
    def test_record_delivery_writes_last_send_and_receipt(self):
        import json
        import tempfile
        from pathlib import Path
        import router.delivery as delivery  # noqa: E402

        with tempfile.TemporaryDirectory() as td:
            home = Path(td)
            delivery.HOME = home
            delivery.LAST_SEND = home / "state/router/LAST_SEND.json"
            delivery.RECEIPTS = home / "state/router/receipts"
            delivery.BY_TARGET = delivery.RECEIPTS / "by_target"
            out = delivery.record_delivery(
                {
                    "message_id": "IR.A0.TEST.1",
                    "to_lane": "A0",
                    "pane": "AAAA-BBBB",
                    "rc": 0,
                    "stdout": "ok:true",
                    "stderr": "",
                    "at": "2026-09-04T12:00:00Z",
                    "lifecycle": "INJECTED",
                    "note": "test",
                },
                force_delivery="OK",
            )
            self.assertEqual(out["delivery"], "OK")
            self.assertTrue(delivery.LAST_SEND.is_file())
            self.assertTrue((delivery.RECEIPTS / "IR.A0.TEST.1.delivery.json").is_file())
            latest = json.loads((delivery.BY_TARGET / "A0.latest.json").read_text())
            self.assertEqual(latest["message_id"], "IR.A0.TEST.1")

    def test_promote_skips_relay_packet(self):
        import router.delivery as delivery  # noqa: E402

        out = delivery.promote_observed_activity(
            {
                "stale_router_last_send": True,
                "newest": {"source": "relay_packet", "at": "2026-09-04T12:00:00Z"},
            }
        )
        self.assertIsNone(out)

if __name__ == "__main__":
    raise SystemExit(unittest.main())
