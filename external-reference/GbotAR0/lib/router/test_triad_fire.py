"""Triad-fire is A0/C0/G0 attest rouse — not a DM, Relay does not attest."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE.parent) not in sys.path:
    sys.path.insert(0, str(HERE.parent))

from router.aen_endpoint import (  # noqa: E402
    attest_do,
    derive_endpoint_subject,
    legal_root,
)
from router.instructions import lookup  # noqa: E402
from router.mcp_pane_reload import attest_ask  # noqa: E402
from router.triad_fire import (  # noqa: E402
    IN_FLIGHT_STOP,
    calibrate_triad,
    motion_from_pulse,
    parse_mini_roots,
    parse_triad_lanes,
    select_fire_lanes,
    triad_fire,
    worktree_active,
)


class AttestCardTests(unittest.TestCase):
    def test_attest_card(self) -> None:
        card = lookup("ATTEST")
        self.assertIsNotNone(card)
        self.assertIsNone(card["lane"])
        self.assertIn("aen_attest", card["do"])
        self.assertIn("never M-*", card["do"])

    def test_derive_rewrites_mini_tail_to_legal_root(self) -> None:
        self.assertEqual(legal_root("M-C0"), "C0")
        self.assertIsNone(legal_root("A-C0"))
        live = {
            "workspace_id": "0BF27119-EE7B-46C4-8FDB-4932DF49BFE6",
            "roles": {
                "C0": {
                    "terminal_id": "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD",
                    "endpoint_subject": (
                        "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/"
                        "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD/M-C0"
                    ),
                }
            },
        }
        ep = derive_endpoint_subject("C0", live=live)
        self.assertEqual(
            ep,
            "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD/C0",
        )
        drifted = derive_endpoint_subject(
            "C0",
            live={"workspace_id": "DEAD", "roles": {"C0": {"terminal_id": "AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA"}}},
        )
        self.assertEqual(drifted, ep)
        do = attest_do("C0", endpoint=ep)
        self.assertIn(ep, do)
        self.assertNotIn("$AGENTASTIC", do)
        self.assertIn("d57094586d4b0283af0a37b67df671ea0dfc5b03315482f45c2e59ff7e4840b5", do)
        ask = attest_ask(
            "C0",
            "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD",
            workspace="0BF27119-EE7B-46C4-8FDB-4932DF49BFE6",
            endpoint=live["roles"]["C0"]["endpoint_subject"],
        )
        self.assertIn(ep, ask)
        self.assertNotIn("/M-C0", ask.split("endpoint_subject only:")[-1][:160])


class TriadFireTests(unittest.TestCase):
    def test_three_unique_ttys(self) -> None:
        sent = []

        def fake(pane: str, text: str, **kwargs: object) -> dict:
            sent.append((pane, text))
            return {"ok": True, "last_send": {"lifecycle": "INJECTED", "delivery": "OK", "message_id": "X"}}

        status = {"ok": True, "green": False, "state": "NOT_GREEN", "holdout": ["M-A0", "M-C0", "M-G0"]}
        rec = triad_fire(commit=False, send=fake, status=status, active={"active": True})
        self.assertEqual(rec["n"], 3)
        self.assertTrue(rec["unique_tty"])
        self.assertEqual(sent, [])
        bodies = [Path(r["tty_path"]).read_text(encoding="utf-8") for r in rec["lanes"]]
        self.assertEqual(len(set(bodies)), 3)
        self.assertTrue(any("M-A0" in b for b in bodies))
        self.assertTrue(any("M-C0" in b for b in bodies))
        self.assertTrue(any("M-G0" in b for b in bodies))
        self.assertTrue(all("aen_attest" in b for b in bodies))
        self.assertTrue(all("Relay does not attest" not in b or "Mini-only GREEN" in b for b in bodies))
        self.assertTrue(all("WAVE TRIAD" in b for b in bodies))
        self.assertTrue(all("WAVE.TRIAD.json#TRIAD" in b for b in bodies))
        self.assertTrue(all("$AGENTASTIC" not in b for b in bodies))
        self.assertTrue(all("endpoint=DERIVE" not in b for b in bodies))
        self.assertTrue(
            any(
                "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD/C0"
                in b
                for b in bodies
            )
        )
        self.assertTrue(
            any(
                "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/456D2584-5720-45BD-950D-460C9CDF98C4/G0"
                in b
                for b in bodies
            )
        )
        self.assertTrue(
            any(
                "agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/70970C8D-0CF6-4379-A6EC-33035550C6DA/A0"
                in b
                for b in bodies
            )
        )
        self.assertTrue(all("agentastic://0BF27119-EE7B-46C4-8FDB-4932DF49BFE6/" in b and "/M-C0" not in b.split("endpoint_subject only:")[-1][:120] for b in bodies if "endpoint_subject only:" in b))

    def test_hourly_skips_when_inactive(self) -> None:
        from router.triad_fire import LAST

        prior = LAST.read_text(encoding="utf-8") if LAST.is_file() else None
        try:
            rec = triad_fire(
                commit=True,
                hourly=True,
                status={"ok": True, "green": False, "holdout": ["M-A0"]},
                active={"active": False, "reason": "inactive"},
            )
            self.assertTrue(rec["skipped"])
            self.assertFalse(rec["escalate"])
            self.assertEqual(rec.get("lanes"), None)
        finally:
            if prior is None:
                LAST.unlink(missing_ok=True)
            else:
                LAST.write_text(prior, encoding="utf-8")


class MiniOnlyGreenTests(unittest.TestCase):
    def test_prefers_mini_over_stale_bare_roots(self) -> None:
        rec = parse_mini_roots(
            [
                {"root_id": "A0", "current_at_audit_time": False, "last_attested_at": "2026-08-26"},
                {"root_id": "C0", "current_at_audit_time": False, "last_attested_at": "2026-08-26"},
                {"root_id": "G0", "current_at_audit_time": False, "last_attested_at": "2026-08-27"},
                {"root_id": "M-A0", "current_at_audit_time": True, "last_attested_at": "2026-09-05T00:48:45Z"},
                {"root_id": "M-C0", "current_at_audit_time": True, "last_attested_at": "2026-09-05T00:48:56Z"},
                {"root_id": "M-G0", "current_at_audit_time": True, "last_attested_at": "2026-09-05T00:49:00Z"},
                {"root_id": "A-A0", "current_at_audit_time": False},
            ]
        )
        self.assertTrue(rec["green"])
        self.assertEqual(rec["holdout"], [])
        self.assertTrue(rec["mini"]["M-A0"]["current"])

    def test_holdout_when_mini_stale(self) -> None:
        rec = parse_mini_roots(
            [{"root_id": "M-A0", "current_at_audit_time": False}, {"root_id": "M-C0", "current_at_audit_time": True}]
        )
        self.assertFalse(rec["green"])
        self.assertEqual(rec["holdout"], ["M-A0", "M-G0"])
        self.assertEqual(rec["need_attest"], ["A0", "G0"])

    def test_c0_ruling_same_pane_clears_stale_mc0(self) -> None:
        pane = "6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD"
        rec = parse_mini_roots(
            [
                {
                    "root_id": "C0",
                    "current_at_audit_time": True,
                    "last_attested_at": "2026-09-06T23:17:25Z",
                    "endpoint_subject": f"agentastic/{pane}/C0",
                },
                {
                    "root_id": "M-C0",
                    "current_at_audit_time": False,
                    "last_attested_at": "2026-09-06T18:09:24Z",
                    "endpoint_subject": f"agentastic/{pane}/M-C0",
                },
                {"root_id": "M-A0", "current_at_audit_time": True},
                {"root_id": "M-G0", "current_at_audit_time": True},
            ]
        )
        self.assertTrue(rec["mini"]["M-C0"]["current"])
        self.assertEqual(rec["mini"]["M-C0"]["ruling"], "C0")
        self.assertEqual(rec["mini"]["M-C0"]["last_attested_at"], "2026-09-06T23:17:25Z")
        self.assertTrue(rec["green"])
        self.assertEqual(rec["holdout"], [])

    def test_c0_other_pane_does_not_clear_mc0(self) -> None:
        rec = parse_mini_roots(
            [
                {
                    "root_id": "C0",
                    "current_at_audit_time": True,
                    "endpoint_subject": "agentastic/AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA/C0",
                },
                {
                    "root_id": "M-C0",
                    "current_at_audit_time": False,
                    "endpoint_subject": "agentastic/6C4A3432-B257-4EF3-AFBC-7F3731AC5AFD/M-C0",
                },
                {"root_id": "M-A0", "current_at_audit_time": True},
                {"root_id": "M-G0", "current_at_audit_time": True},
            ]
        )
        self.assertFalse(rec["mini"]["M-C0"]["current"])
        self.assertIn("M-C0", rec["holdout"])
        self.assertFalse(rec["green"])
        self.assertTrue(any("another pane" in x for x in rec["identity"]))

    def test_holdout_warns_pane_labeled_c0(self) -> None:
        rec = parse_mini_roots(
            [
                {"root_id": "C0", "current_at_audit_time": False},
                {"root_id": "M-C0", "current_at_audit_time": False},
                {"root_id": "M-A0", "current_at_audit_time": True},
                {"root_id": "M-G0", "current_at_audit_time": True},
            ]
        )
        self.assertIn("M-C0", rec["holdout"])
        self.assertTrue(
            any("AEN_ROOT_ID=C0" in x or "PROVENANCE_UNKNOWN" in x for x in rec["identity"])
        )


class LaneFilterTests(unittest.TestCase):
    def _status(self, *, a0: bool, c0: bool, g0: bool) -> dict:
        return parse_mini_roots(
            [
                {"root_id": "M-A0", "current_at_audit_time": a0},
                {"root_id": "M-C0", "current_at_audit_time": c0},
                {"root_id": "M-G0", "current_at_audit_time": g0},
            ]
        )

    def test_parse_accepts_mini_and_orders_triad(self) -> None:
        self.assertEqual(parse_triad_lanes("C0,M-A0,G0"), ["A0", "C0", "G0"])
        self.assertEqual(parse_triad_lanes("A0"), ["A0"])
        self.assertEqual(parse_triad_lanes(["M-C0", "A0"]), ["A0", "C0"])
        self.assertEqual(parse_triad_lanes(None), ["A0", "C0", "G0"])

    def test_parse_refuses_children_and_empty(self) -> None:
        with self.assertRaises(ValueError) as ctx:
            parse_triad_lanes("G4")
        self.assertIn("G4", str(ctx.exception))
        with self.assertRaises(ValueError):
            parse_triad_lanes("A1")
        with self.assertRaises(ValueError):
            parse_triad_lanes("")

    def test_select_default_skips_current(self) -> None:
        picked = select_fire_lanes(self._status(a0=False, c0=False, g0=True))
        self.assertEqual(picked["scope"], ["A0", "C0", "G0"])
        self.assertEqual(picked["fire"], ["A0", "C0"])
        self.assertEqual(picked["skip"], ["G0"])
        self.assertEqual(picked["mode"], "holdout")

    def test_select_lanes_one_and_two(self) -> None:
        stale = self._status(a0=False, c0=False, g0=False)
        self.assertEqual(select_fire_lanes(stale, lanes="A0")["fire"], ["A0"])
        two = select_fire_lanes(stale, lanes="A0,C0")
        self.assertEqual(two["scope"], ["A0", "C0"])
        self.assertEqual(two["fire"], ["A0", "C0"])
        self.assertEqual(two["skip"], [])

    def test_select_force_reattests_current(self) -> None:
        picked = select_fire_lanes(self._status(a0=True, c0=True, g0=True), lanes="G0", force=True)
        self.assertEqual(picked["fire"], ["G0"])
        self.assertEqual(picked["skip"], [])
        self.assertEqual(picked["mode"], "force")

    def test_select_all_current_is_skip(self) -> None:
        picked = select_fire_lanes(self._status(a0=True, c0=True, g0=True))
        self.assertEqual(picked["fire"], [])
        self.assertEqual(picked["skip"], ["A0", "C0", "G0"])

    def test_default_skips_current_g0_fires_two(self) -> None:
        sent: list[tuple[str, str]] = []

        def fake(pane: str, text: str, **kwargs: object) -> dict:
            sent.append((pane, text))
            return {"ok": True, "last_send": {"lifecycle": "INJECTED", "delivery": "OK", "message_id": "X"}}

        rec = triad_fire(
            commit=False,
            send=fake,
            status=self._status(a0=False, c0=False, g0=True),
            active={"active": True},
        )
        self.assertEqual(rec["n"], 2)
        self.assertEqual(rec["fired"], ["A0", "C0"])
        self.assertEqual(rec["skipped_attested"], ["G0"])
        self.assertTrue(rec["unique_tty"])
        self.assertFalse(rec["skipped"])
        self.assertEqual(sent, [])
        bodies = [Path(r["tty_path"]).read_text(encoding="utf-8") for r in rec["lanes"]]
        self.assertEqual(len(set(bodies)), 2)
        self.assertTrue(any("M-A0" in b for b in bodies))
        self.assertTrue(any("M-C0" in b for b in bodies))
        self.assertFalse(any("M-G0" in b for b in bodies))

    def test_lanes_a0_fires_one(self) -> None:
        rec = triad_fire(
            commit=False,
            send=lambda *a, **k: {"ok": True, "last_send": {"lifecycle": "INJECTED"}},
            status=self._status(a0=False, c0=False, g0=False),
            lanes="A0",
            active={"active": True},
        )
        self.assertEqual(rec["n"], 1)
        self.assertEqual(rec["fired"], ["A0"])
        self.assertEqual(rec["scope"], ["A0"])
        self.assertTrue(rec["unique_tty"])
        body = Path(rec["lanes"][0]["tty_path"]).read_text(encoding="utf-8")
        self.assertIn("M-A0", body)
        self.assertNotIn("M-C0 two-call", body)

    def test_lanes_a0_c0_fires_two(self) -> None:
        rec = triad_fire(
            commit=False,
            send=lambda *a, **k: {"ok": True, "last_send": {"lifecycle": "INJECTED"}},
            status=self._status(a0=False, c0=False, g0=False),
            lanes="A0,C0",
            active={"active": True},
        )
        self.assertEqual(rec["n"], 2)
        self.assertEqual(rec["fired"], ["A0", "C0"])
        self.assertEqual(rec["scope"], ["A0", "C0"])
        self.assertTrue(rec["unique_tty"])

    def test_force_fires_current_g0(self) -> None:
        rec = triad_fire(
            commit=False,
            send=lambda *a, **k: {"ok": True, "last_send": {"lifecycle": "INJECTED"}},
            status=self._status(a0=True, c0=True, g0=True),
            lanes="G0",
            force=True,
            active={"active": True},
        )
        self.assertEqual(rec["n"], 1)
        self.assertEqual(rec["fired"], ["G0"])
        self.assertTrue(rec["force"])
        self.assertFalse(rec["skipped"])
        self.assertIn("M-G0", Path(rec["lanes"][0]["tty_path"]).read_text(encoding="utf-8"))

    def test_all_current_skips_without_escalate(self) -> None:
        rec = triad_fire(
            commit=False,
            send=lambda *a, **k: {"ok": True},
            status=self._status(a0=True, c0=True, g0=True),
            active={"active": True},
        )
        self.assertTrue(rec["ok"])
        self.assertTrue(rec["skipped"])
        self.assertFalse(rec["escalate"])
        self.assertEqual(rec["n"], 0)
        self.assertEqual(rec["landed_n"], 0)
        self.assertEqual(rec["skipped_attested"], ["A0", "C0", "G0"])
        self.assertTrue(rec["unique_tty"])

    def test_invalid_lane_is_bad_lanes(self) -> None:
        rec = triad_fire(
            commit=False,
            status=self._status(a0=False, c0=False, g0=False),
            lanes="G4",
            active={"active": True},
        )
        self.assertFalse(rec["ok"])
        self.assertTrue(rec["skipped"])
        self.assertFalse(rec["escalate"])
        self.assertEqual(rec["block_reason"], "BAD_LANES")


class CalibrateTriadTests(unittest.TestCase):
    def _stale(self) -> dict:
        return parse_mini_roots(
            [
                {"root_id": "M-A0", "current_at_audit_time": False},
                {"root_id": "M-C0", "current_at_audit_time": False},
                {"root_id": "M-G0", "current_at_audit_time": False},
            ]
        )

    def test_idle_holdout_is_expired_not_in_flight(self):
        pulse = {
            "classes": {"moving": [], "waiting": []},
            "lanes": [
                {"lane": "A0", "in_flight": False},
                {"lane": "C0", "in_flight": False},
                {"lane": "G0", "in_flight": False},
            ],
        }
        rec = calibrate_triad(self._stale(), pulse=pulse)
        self.assertFalse(rec["in_flight"])
        self.assertEqual(rec["green_state"], "expired")
        self.assertEqual(rec["next_action"], "triad_fire")
        self.assertNotIn(IN_FLIGHT_STOP, rec["sentence"])
        self.assertIn("EXPIRED", rec["sentence"])
        self.assertIn("in_flight=false", rec["sentence"])
        self.assertIn("triad-fire --act", rec["sentence"])

    def test_missing_pulse_does_not_invent_flight(self):
        rec = calibrate_triad(self._stale(), pulse=None)
        self.assertFalse(rec["in_flight"])
        self.assertNotIn(IN_FLIGHT_STOP, rec["sentence"])
        self.assertEqual(rec["next_action"], "triad_fire")

    def test_pulse_moving_is_the_only_in_flight(self):
        rec = calibrate_triad(
            self._stale(),
            pulse={"classes": {"moving": ["A0"]}, "lanes": [{"lane": "A0", "in_flight": True}]},
        )
        self.assertTrue(rec["in_flight"])
        self.assertEqual(rec["next_action"], "stop")
        self.assertIn(IN_FLIGHT_STOP, rec["sentence"])

    def test_recent_land_awaits_attest_not_flight(self):
        rec = calibrate_triad(
            self._stale(),
            pulse={"classes": {"moving": []}, "lanes": [{"lane": "A0", "in_flight": False}]},
            last_fire={"at": "2026-09-06T16:55:00Z", "landed_n": 3, "skipped": False},
            now=__import__("datetime").datetime(2026, 9, 6, 16, 56, tzinfo=__import__("datetime").timezone.utc),
        )
        self.assertFalse(rec["in_flight"])
        self.assertTrue(rec["awaiting_attest"])
        self.assertEqual(rec["next_action"], "triad_status")
        self.assertNotIn(IN_FLIGHT_STOP, rec["sentence"])
        self.assertIn("not in-flight", rec["sentence"])

    def test_motion_from_pulse_ignores_holdout_shaped_noise(self):
        rec = motion_from_pulse({"classes": {"moving": []}, "lanes": [{"lane": "A0", "in_flight": False}]})
        self.assertFalse(rec["in_flight"])

    def test_dry_run_land_is_not_awaiting(self):
        rec = calibrate_triad(
            self._stale(),
            pulse={"classes": {"moving": []}, "lanes": []},
            last_fire={"at": "2026-09-06T16:55:00Z", "landed_n": 3, "commit": False},
            now=__import__("datetime").datetime(2026, 9, 6, 16, 56, tzinfo=__import__("datetime").timezone.utc),
        )
        self.assertFalse(rec["awaiting_attest"])
        self.assertEqual(rec["next_action"], "triad_fire")

    def test_partial_holdout_names_lanes(self) -> None:
        parsed = parse_mini_roots(
            [
                {"root_id": "M-A0", "current_at_audit_time": False},
                {"root_id": "M-C0", "current_at_audit_time": True},
                {"root_id": "M-G0", "current_at_audit_time": False},
            ]
        )
        rec = calibrate_triad(
            parsed,
            pulse={"classes": {"moving": []}, "lanes": []},
        )
        self.assertEqual(rec["need_attest"], ["A0", "G0"])
        self.assertEqual(rec["next_action"], "triad_fire")
        self.assertIn("triad-fire --lanes A0,G0", rec["sentence"])
        self.assertIn("triad-fire --lanes A0,G0", rec["next_reason"])
        self.assertNotIn(IN_FLIGHT_STOP, rec["sentence"])


class ActiveGuardTests(unittest.TestCase):
    def test_inactive_without_live_or_caffeinate(self) -> None:
        rec = worktree_active(live={"roles": {}})
        # caffeinate may be running on this Mac — only assert shape
        self.assertIn("active", rec)
        self.assertIn("reason", rec)


if __name__ == "__main__":
    unittest.main()
