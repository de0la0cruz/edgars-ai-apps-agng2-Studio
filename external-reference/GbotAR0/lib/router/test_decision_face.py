"""land, pin, can, write-inject import, pane bind. No live Mini."""
from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
LIB = HERE.parent
if str(LIB) not in sys.path:
    sys.path.insert(0, str(LIB))

from router.capability import FACE_PEERS, can, help_verbs, matrix  # noqa: E402
from router.land import land  # noqa: E402
from router.mini_green import pane_bind_check, pane_key, same_pane  # noqa: E402
from router.pin import pin  # noqa: E402


class WriteInjectImport(unittest.TestCase):
    def test_cli_as_script_imports_write_inject(self):
        proc = subprocess.run(
            [sys.executable, str(HERE / "cli.py"), "write-inject", "--help"],
            cwd=str(LIB.parent),
            capture_output=True,
            text=True,
        )
        self.assertNotIn("ImportError", proc.stderr + proc.stdout)
        self.assertEqual(proc.returncode, 0)
        self.assertIn("WRITE_RECEIPT", proc.stdout)

    def test_can_write_inject_runnable(self):
        rec = can("write-inject")
        self.assertTrue(rec["runnable"], rec)
        self.assertEqual(rec["state"], "RUNNABLE")


class LandLook(unittest.TestCase):
    def test_requires_id(self):
        rec = land("")
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertEqual(rec["stop_reason"], "NAME_AN_ID")

    def test_prompt_miss_is_stop_not_write_or_resend(self):
        with (
            patch("router.land.load_delivery", return_value={"message_id": "IR.C0.1.raw", "to_lane": "C0", "spool": True}),
            patch("router.land.load_execution_receipt", return_value=None),
            patch("router.land.is_spool_delivery", return_value=True),
            patch("router.land.delivery_typed", return_value=False),
        ):
            rec = land("IR.C0.1.raw")
        self.assertTrue(rec["prompt_miss"])
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertEqual(rec["stop_reason"], "UNCONFIRMED_TTY_RECONCILE")
        self.assertFalse(rec["er_present"])

    def test_typed_absent_er_is_write_inject(self):
        with (
            patch("router.land.load_delivery", return_value={"message_id": "IR.C0.1.raw", "cli_confirmed": True}),
            patch("router.land.load_execution_receipt", return_value=None),
            patch("router.land.is_spool_delivery", return_value=False),
            patch("router.land.delivery_typed", return_value=True),
        ):
            rec = land("IR.C0.1.raw")
        self.assertEqual(rec["next_verb"], "write-inject")
        self.assertEqual(rec["lifecycle"], "ABSENT")

    def test_received_is_not_done(self):
        with (
            patch("router.land.load_delivery", return_value={"message_id": "IR.C0.1.raw", "cli_confirmed": True}),
            patch(
                "router.land.load_execution_receipt",
                return_value={"lifecycle": "RECEIVED", "message_id": "IR.C0.1.raw"},
            ),
            patch("router.land.is_spool_delivery", return_value=False),
            patch("router.land.delivery_typed", return_value=True),
            patch("router.land.execution_proven", return_value=False),
        ):
            rec = land("IR.C0.1.raw")
        self.assertEqual(rec["er_lifecycle"], "RECEIVED")
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertEqual(rec["stop_reason"], "RECEIVED_NOT_DONE")
        self.assertNotEqual(rec["lifecycle"], "DONE")

    def test_spool_plus_received_is_stop_not_tty(self):
        with (
            patch("router.land.load_delivery", return_value={"message_id": "IR.C0.1.raw", "spool": True}),
            patch(
                "router.land.load_execution_receipt",
                return_value={"lifecycle": "RECEIVED", "message_id": "IR.C0.1.raw"},
            ),
            patch("router.land.is_spool_delivery", return_value=True),
            patch("router.land.delivery_typed", return_value=False),
            patch("router.land.execution_proven", return_value=False),
        ):
            rec = land("IR.C0.1.raw")
        self.assertTrue(rec["prompt_miss"] or rec["spool"])
        self.assertFalse(rec["typed"])
        self.assertEqual(rec["er_lifecycle"], "RECEIVED")
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertEqual(rec["stop_reason"], "RECEIVED_NOT_DONE")

    def test_single_uuid_uri_does_not_license_type(self):
        with (
            patch(
                "router.land.load_delivery",
                return_value={
                    "message_id": "IR.C0.1.raw",
                    "to_lane": "C0",
                    "spool": True,
                    "endpoint_subject": "agentastic://74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD/C0",
                },
            ),
            patch("router.land.load_execution_receipt", return_value=None),
            patch("router.land.is_spool_delivery", return_value=True),
            patch("router.land.delivery_typed", return_value=False),
        ):
            rec = land("IR.C0.1.raw")
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertEqual(rec["stop_reason"], "UNCONFIRMED_TTY_RECONCILE")
        self.assertIsNone(rec.get("repair"))
        self.assertIsNone(rec.get("pane"))

    def test_write_next_stops_when_mcp_down(self):
        term = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        with (
            patch(
                "router.land.load_delivery",
                return_value={
                    "message_id": "IR.C0.1.raw",
                    "to_lane": "C0",
                    "cli_confirmed": True,
                    "endpoint_subject": (
                        "agentastic://2225dc1b-5b7d-4e5f-8e1d-8a5c8a3c1a11/"
                        f"{term}/C0"
                    ),
                },
            ),
            patch("router.land.load_execution_receipt", return_value=None),
            patch("router.land.is_spool_delivery", return_value=False),
            patch("router.land.delivery_typed", return_value=True),
            patch("router.mcp_pane_reload.discover_pane", return_value=term),
            patch(
                "router.mcp_pane_reload.mcp_up",
                return_value={"ok": False, "n": 0},
            ),
        ):
            rec = land("IR.C0.1.raw")
        self.assertEqual(rec["next_verb"], "STOP")
        self.assertEqual(rec["stop_reason"], "MCP_NOT_UP")
        self.assertEqual(rec.get("repair"), "gbotar0 mcp-pane-reload")
        self.assertEqual(rec.get("pane"), term)

    def test_never_tty_when_er_present(self):
        for lc in ("RECEIVED", "EXECUTING", "WAITING", "TERMINAL_PASS", "TERMINAL_FAIL", "BLOCKED"):
            with (
                patch("router.land.load_delivery", return_value={"message_id": "IR.C0.1.raw", "spool": True}),
                patch(
                    "router.land.load_execution_receipt",
                    return_value={"lifecycle": lc, "message_id": "IR.C0.1.raw"},
                ),
                patch("router.land.is_spool_delivery", return_value=True),
                patch("router.land.delivery_typed", return_value=False),
                patch("router.land.execution_proven", return_value=lc == "TERMINAL_PASS"),
            ):
                rec = land("IR.C0.1.raw")
            self.assertEqual(rec["next_verb"], "STOP", lc)
            self.assertNotEqual(rec["next_verb"], "tty-inject", lc)


class PinLook(unittest.TestCase):
    def test_expect_sha_match_and_assert(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-pin-"))
        path = tmp / "card.json"
        path.write_text(json.dumps({"boundFeed": None, "parked": True}) + "\n", encoding="utf-8")
        digest = __import__("hashlib").sha256(path.read_bytes()).hexdigest()
        rec = pin(path, expect=digest[:8], asserts=["boundFeed=null", "parked=true"])
        self.assertTrue(rec["match"], rec)
        self.assertEqual(rec["sentence"], "MATCH")

    def test_only_dir(self):
        tmp = Path(tempfile.mkdtemp(prefix="gbotar0-only-"))
        (tmp / "README.md").write_text("x\n", encoding="utf-8")
        rec = pin(tmp / "README.md", expect=None, only_dir=tmp, only_name="README.md")
        self.assertTrue(rec["match"], rec)
        miss = pin(tmp / "README.md", expect=None, only_dir=tmp, only_name="GONE")
        self.assertFalse(miss["match"])
        self.assertEqual(miss["sentence"].split(" · ", 1)[0], "MISMATCH")


class PaneBind(unittest.TestCase):
    def test_mismatch_fails_closed(self):
        attested = "74A5DDEA-0000-0000-0000-000000000001"
        work = "6C4A3432-0000-0000-0000-000000000002"
        parsed = {
            "green": True,
            "mini": {
                "M-C0": {"pane": attested, "current": True},
                "M-A0": {"pane": attested, "current": True},
                "M-G0": {"pane": attested, "current": True},
            },
        }
        reg = {
            "lanes": {
                "C0": {"agentastic_pane": work},
                "A0": {"agentastic_pane": attested},
                "G0": {"agentastic_pane": attested},
            }
        }
        rec = pane_bind_check(parsed, registry=reg)
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["code"], "PANE_MISMATCH")
        self.assertEqual(rec["mismatches"][0]["lane"], "C0")

    def test_unknown_pane_is_not_same(self):
        self.assertFalse(same_pane(None, {"pane": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"}))
        self.assertFalse(same_pane({"pane": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"}, None))
        self.assertFalse(same_pane({"root_id": "C0"}, {"root_id": "M-C0"}))

    def test_unknown_pane_bind_is_not_green(self):
        parsed = {"mini": {"M-C0": {"pane": None}, "M-A0": {"pane": None}, "M-G0": {"pane": None}}}
        rec = pane_bind_check(parsed, registry={"lanes": {}})
        self.assertFalse(rec["ok"])
        self.assertEqual(rec["code"], "PROVENANCE_UNKNOWN")



class PaneKeyTerminal(unittest.TestCase):
    def test_agentastic_uri_uses_second_uuid(self):
        workspace = "74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD"
        terminal = "70970C8D-0CF6-4379-A6EC-33035550C6DA"
        subj = f"agentastic://{workspace}/{terminal}/A0"
        self.assertEqual(pane_key({"endpoint_subject": subj}), terminal)
        self.assertNotEqual(pane_key({"endpoint_subject": subj}), workspace)

    def test_agentastic_uri_workspace_neq_terminal_bind(self):
        workspace = "0BF27119-EE7B-46C4-8FDB-4932DF49BFE6"
        terminal = "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"
        parsed = {
            "mini": {
                "M-C0": {"pane": pane_key({"endpoint_subject": f"agentastic://{workspace}/{terminal}/C0"}), "current": True},
                "M-A0": {"pane": terminal, "current": True},
                "M-G0": {"pane": terminal, "current": True},
            }
        }
        reg = {"lanes": {"C0": {"agentastic_pane": terminal}, "A0": {"agentastic_pane": terminal}, "G0": {"agentastic_pane": terminal}}}
        rec = pane_bind_check(parsed, registry=reg)
        self.assertTrue(rec["ok"], rec)
        self.assertIsNone(rec["code"])

    def test_agentastic_uri_fail_closed_without_terminal(self):
        # only workspace UUID after scheme — not enough
        self.assertIsNone(pane_key({"endpoint_subject": "agentastic://74A5DDEA-D049-4F27-82C8-7FD5E42CC8FD/A0"}))
        self.assertIsNone(pane_key({"endpoint_subject": "agentastic://not-a-uuid/also-bad/A0"}))

    def test_bare_pane_still_works(self):
        pane = "456D2584-5720-45BD-950D-460C9CDF98C4"
        self.assertEqual(pane_key({"pane": pane}), pane)
        self.assertEqual(pane_key({"endpoint_subject": f"agentastic/{pane}/G0"}), pane)


class CapabilityMatrix(unittest.TestCase):
    def test_debt_imports(self):
        rec = can("route-debt")
        self.assertEqual(rec["state"], "RUNNABLE", rec)
        rec2 = can("debt")
        self.assertEqual(rec2["state"], "RUNNABLE", rec2)

    def test_chase_module_imports_on_314(self):
        import importlib
        import sys
        from pathlib import Path

        measure = Path(LIB) / "measure"
        if str(measure) not in sys.path:
            sys.path.insert(0, str(measure))
        chase = importlib.import_module("chase")
        self.assertTrue(hasattr(chase, "ACK_TYPED_RE"))
        self.assertTrue(hasattr(chase, "route_debt"))

    def test_can_no_dead(self):
        rec = matrix()
        self.assertEqual(rec.get("dead"), [], rec.get("dead"))

    def test_help_subset_can(self):
        names = {r["verb"] for r in matrix()["rows"]}
        for verb in help_verbs():
            self.assertIn(verb, names, verb)
        for verb in FACE_PEERS:
            self.assertIn(verb, names, verb)

    def test_help_text_verbs_are_in_can(self):
        from router.capability import face_help

        text = face_help()
        names = {r["verb"] for r in matrix()["rows"]}
        peers = []
        for line in text.splitlines():
            line = line.strip()
            if not line.startswith("gbotar0 "):
                continue
            token = line.split()[1]
            if token in {"look"}:
                self.assertIn("look", names)
                peers.append("look")
                continue
            verb = token.split("<", 1)[0]
            if verb:
                self.assertIn(verb, names, verb)
                peers.append(verb)
        self.assertLessEqual(len(peers), 12, peers)

    def test_look_help_lists_buried_not_face(self):
        from router.capability import buried_list, face_help

        buried = buried_list()
        self.assertIn("buried", buried)
        self.assertIn("debt", buried)
        self.assertNotIn("gbotar0 land", buried)
        face = face_help()
        self.assertIn("gbotar0 land", face)
        self.assertIn("Help performs no capability probes.", face)


class DebtSentence(unittest.TestCase):
    def test_debt_keys_off_land(self):
        from measure.chase import route_debt

        chase = {
            "open": True,
            "wave_id": "W1",
            "lanes": [
                {
                    "lane": "C0",
                    "mini": "M-C0",
                    "last_message_id": "IR.C0.live",
                    "delivery_status": "RECORDED",
                    "ack": True,
                    "owes_er": True,
                    "execution_lifecycle": "ABSENT",
                    "delivery_age_s": 10,
                }
            ],
        }
        land_rec = {
            "schema": "gbotar0.decision/1.0",
            "identity": "IR.C0.live",
            "lifecycle": "ABSENT",
            "er_lifecycle": "ABSENT",
            "next_verb": "tty-inject",
            "stop_reason": None,
            "er_present": False,
            "sentence": "IR.C0.live · lifecycle=ABSENT · next=tty-inject",
        }
        with (
            patch("measure.chase.chase_wave_lanes", return_value=chase),
            patch("measure.chase._close_look", return_value=land_rec),
        ):
            out = route_debt(home=Path("/tmp"), wave={"open": True}, worktree=None)
        self.assertEqual(out["next_verb"], "tty-inject")
        self.assertEqual(out["identity"], "IR.C0.live")

    def test_default_hides_unrecorded(self):
        from measure.chase import UNRECORDED_ARCHIVE_AFTER_S, _debt_archived

        row = {
            "delivery": "DELIVERY_UNRECORDED",
            "next": "STOP",
            "age_s": UNRECORDED_ARCHIVE_AFTER_S + 10,
        }
        self.assertTrue(_debt_archived(row, open_wave=True))


if __name__ == "__main__":
    raise SystemExit(unittest.main())
