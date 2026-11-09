"""Interstitial loop — inspect, then continue or stop. No Agentastic."""
from __future__ import annotations

import unittest

from loop.after import after, cut_routine
from loop.engine import spool_lanes_of
from loop.classify import classify
from loop.engine import inspect_step, spool_lanes_of
from loop.kinds import COMPACT, KINDS, ROUTINES, WAVE
from loop.speak import SPEAK, line


class Kinds(unittest.TestCase):
    def test_four_classes(self):
        self.assertEqual(set(KINDS), {"command", "sequence", "routine", "coupling"})

    def test_eight_routines(self):
        self.assertEqual(len(ROUTINES), 8)
        self.assertIn("attest", ROUTINES)

    def test_wave_names_split(self):
        self.assertIn("gbotar0 wave", WAVE)
        self.assertIn("lane-wave", WAVE)

    def test_compact(self):
        self.assertEqual(COMPACT, ("gap", "complete", "attest"))


class Classify(unittest.TestCase):
    def test_triad_green(self):
        rec = classify("triad-fire", {"green": True, "holdout": []})
        self.assertEqual(rec["state"], "green")
        self.assertTrue(rec["silence"])

    def test_triad_holdout_is_expired_not_in_flight(self):
        rec = classify("triad-status", {"green": False, "holdout": ["M-A0"]})
        self.assertEqual(rec["state"], "expired")
        self.assertFalse(rec["silence"])

    def test_triad_true_in_flight(self):
        rec = classify(
            "triad-status",
            {"green": False, "holdout": ["M-A0"], "in_flight": True, "moving": ["A0"]},
        )
        self.assertEqual(rec["state"], "moving")

    def test_triad_land_fail(self):
        rec = classify("triad-fire", {"blocked_n": 2, "green": False})
        self.assertEqual(rec["state"], "land-fail")

    def test_wave_land_fail(self):
        rec = classify("lane-wave", {"blocked_n": 1, "landed_n": 8})
        self.assertEqual(rec["state"], "land-fail")

    def test_pulse_gate(self):
        rec = classify("lane-pulse", {"classes": {"gate": ["C0"]}})
        self.assertEqual(rec["state"], "gate")

    def test_pulse_spooled_beats_moving(self):
        rec = classify("lane-pulse", {"classes": {"spooled": ["C0"], "moving": ["A0"]}})
        self.assertEqual(rec["state"], "spooled")
        self.assertFalse(rec["silence"])

    def test_pulse_spooled_beats_green_claim(self):
        rec = classify("lane-pulse", {"classes": {"spooled": ["C0"], "green-claim": ["A3"]}})
        self.assertEqual(rec["state"], "spooled")

    def test_dirty(self):
        rec = classify("git porcelain", {"dirty": True}, dirty=True)
        self.assertEqual(rec["state"], "dirty")

    def test_drain_done_idle_is_moving(self):
        rec = classify("wf drain", {"ok": True, "action": "cp_idle", "escalate": False})
        self.assertEqual(rec["state"], "moving")
        self.assertTrue(rec["silence"])

    def test_drain_empty_kernel_is_stall(self):
        rec = classify("wf drain", {"ok": False, "action": "cp_idle", "escalate": True})
        self.assertEqual(rec["state"], "stall")
        self.assertFalse(rec["silence"])


class After(unittest.TestCase):
    def test_triad_fire_mandates_status(self):
        card = after("triad-fire", {"ok": True, "landed_n": 3, "unique_tty": True})
        self.assertEqual(card["next"]["name"], "triad_status")
        self.assertTrue(card["mandated"])

    def test_green_does_not_refire(self):
        card = after("triad-status", {"green": True})
        self.assertTrue(card["stop"])
        self.assertEqual(card["next"]["name"], "STOP")

    def test_expired_idle_names_fire(self):
        card = after("triad-status", {"green": False, "holdout": ["M-C0"], "in_flight": False})
        self.assertFalse(card["stop"])
        self.assertEqual(card["next"]["name"], "triad_fire")
        self.assertTrue(card["act_needed"])
        self.assertNotIn("in-flight", (card["next"].get("reason") or ""))
        self.assertIn("not in-flight", card["speak"])

    def test_true_in_flight_stops_fire(self):
        card = after(
            "triad-status",
            {"green": False, "holdout": ["M-C0"], "in_flight": True, "moving": ["A0"]},
        )
        self.assertTrue(card["stop"])
        self.assertEqual(card["next"]["name"], "STOP")
        self.assertIn("in-flight", card["next"]["reason"])

    def test_fire_then_expired_looks_status(self):
        card = after("triad-fire", {"green": False, "holdout": ["M-C0"], "in_flight": False})
        self.assertFalse(card["stop"])
        self.assertEqual(card["next"]["name"], "triad_status")
        self.assertTrue(card["mandated"])
        self.assertNotIn("in-flight", (card["next"].get("reason") or ""))

    def test_lane_send_mandates_receipt(self):
        card = after("lane-send", {"ok": True, "message_id": "x"})
        self.assertEqual(card["next"]["name"], "lane_receipt")
        self.assertTrue(card["mandated"])

    def test_pulse_spooled_fires_tty_inject(self):
        card = after("lane-pulse", {"classes": {"spooled": ["C0"]}})
        self.assertFalse(card["stop"])
        self.assertEqual(card["next"]["name"], "tty_inject")
        self.assertTrue(card["auto"])
        self.assertTrue(card["mandated"])
        self.assertFalse(card["act_needed"])
        self.assertNotEqual(card["next"].get("name"), "pulse")
        self.assertNotEqual(card["next"].get("name"), "lane_send")

    def test_lane_send_spool_fires_tty_inject(self):
        card = after("lane-send", {"ok": True, "lifecycle": "SPOOL_ONLY", "spool": True, "message_id": "IR.C0.x.card"})
        self.assertEqual(card["next"]["name"], "tty_inject")
        self.assertTrue(card["auto"])
        self.assertTrue(card["mandated"])
        self.assertFalse(card["act_needed"])
        self.assertNotEqual(card["next"].get("name"), "lane_send")

    def test_mcp_spool_does_not_type(self):
        card = after("lane-pulse", {"classes": {"spooled": ["C0"]}}, surface="mcp")
        self.assertTrue(card["stop"])
        self.assertEqual(card["next"]["name"], "tty_inject")
        self.assertFalse(card["mandated"])

    def test_tty_inject_confirmed_write_injects(self):
        card = after("tty-inject", {"ok": True, "cli_confirmed": True, "message_id": "IR.C0.x.card"})
        self.assertFalse(card["stop"])
        self.assertEqual(card["next"]["name"], "write_inject")
        self.assertTrue(card["auto"])
        self.assertTrue(card["mandated"])
        self.assertIn("lane_wave", card["never"])
        self.assertEqual(card["class"], "write-due")

    def test_write_inject_stops(self):
        card = after("write-inject", {"ok": True, "write_typed": True, "er_present": False, "message_id": "IR.C0.x.card"})
        self.assertTrue(card["stop"])
        self.assertEqual(card["next"]["name"], "STOP")
        self.assertIn("invent ER", card["never"])

    def test_tty_inject_still_spool_stops(self):
        card = after("tty-inject", {"ok": False, "spool": True, "cli_confirmed": False})
        self.assertTrue(card["stop"])
        self.assertEqual(card["class"], "spooled")
        self.assertIn("lane_wave", card["never"])

    def test_incoming_stops(self):
        card = after("incoming", {"ok": True, "look": True})
        self.assertTrue(card["stop"])
        self.assertEqual(card["next"]["name"], "STOP")
        self.assertIn("lane_send", card["never"])
        self.assertIn("lane_wave", card["never"])

    def test_addressed_does_not_beat_spooled(self):
        rec = classify("lane-pulse", {"classes": {"spooled": ["C0"], "addressed": ["C0", "G0"]}})
        self.assertEqual(rec["state"], "spooled")
        self.assertIn("addressed", rec["detail"])

    def test_measure_never_wave(self):
        card = after("measure", {"ok": True})
        self.assertIn("lane_wave", card["never"])

    def test_mcp_owner_stops(self):
        card = after("approve_gate", {}, surface="mcp")
        self.assertTrue(card["stop"])
        self.assertTrue(card["owner"])

    def test_spool_lanes_from_pulse_and_send(self):
        self.assertEqual(spool_lanes_of({"classes": {"spooled": ["C0", "A0"]}}), ["C0", "A0"])
        self.assertEqual(
            spool_lanes_of({"lane": "C1", "spool": True, "lifecycle": "SPOOL_ONLY"}),
            ["C1"],
        )
        self.assertIsNone(spool_lanes_of({"lane": "C0", "cli_confirmed": True, "lifecycle": "INJECTED"}))

    def test_pin_match_stops(self):
        card = after("pin", {"match": True, "lifecycle": "MATCH"})
        self.assertTrue(card["stop"])
        self.assertEqual(card["next"]["name"], "STOP")
        self.assertIn("MATCH as fire", card["never"])

    def test_land_write_due_names_write_inject(self):
        card = after("land", {"next_verb": "write-inject", "identity": "IR.A0.x"})
        self.assertEqual(card["class"], "write-due")
        self.assertEqual(card["next"]["name"], "write_inject")

    def test_capp0_send_stops_not_signed(self):
        card = after("capp0 send", {"lifecycle": "PASTE_LANDED"})
        self.assertTrue(card["stop"])
        self.assertIn("SIGNED", card["next"]["reason"])
        self.assertIn("PASTE_LANDED as SIGNED", card["never"])


class RoutineCut(unittest.TestCase):
    def test_morning_triad_fail_skips_wave(self):
        rec = inspect_step("morning", "triad-fire", {"blocked_n": 3})
        self.assertTrue(rec["stop"])
        self.assertIn("lane-wave", rec["skip"])

    def test_morning_dirty_does_not_block_triad(self):
        rec = inspect_step("morning", "git porcelain", {"dirty": True}, dirty=True)
        self.assertFalse(rec["stop"])
        self.assertEqual(rec["wave_commit"], False)

    def test_morning_prefix_does_not_inherit_follow_stop(self):
        for cmd in ("caffeinate", "wf mcp start", "wake", "play", "wf drain"):
            rec = inspect_step("morning", cmd, {"ok": True, "code": 0})
            self.assertFalse(rec["stop"], cmd)

    def test_steer_drain_idle_continues_to_pulse(self):
        rec = inspect_step(
            "steer",
            "wf drain",
            {"ok": True, "action": "cp_idle", "escalate": False, "code": 0},
        )
        self.assertFalse(rec["stop"])

    def test_morning_triad_skip_still_waves(self):
        rec = inspect_step("morning", "triad-fire", {"skipped": True, "green": True})
        self.assertFalse(rec["stop"])
        self.assertNotIn("lane-wave", rec["skip"])

    def test_wave_play_does_not_abort_lane_wave(self):
        rec = inspect_step("wave", "play", {"ok": True})
        self.assertFalse(rec["stop"])

    def test_attest_green_skips_fire(self):
        rec = inspect_step("attest", "triad status", {"green": True})
        self.assertTrue(rec["stop"])
        self.assertIn("triad-fire", rec["skip"])

    def test_decide_always_owner(self):
        rec = cut_routine("decide", "lane-pulse", "look-complete")
        self.assertEqual(rec.get("stop"), "owner-yes-no")

    def test_morning_run_reaches_triad_and_wave(self):
        from unittest.mock import patch

        import routines.cli as rcli

        ok = {"ok": True, "code": 0, "out": "ok", "err": ""}
        captured: dict = {}

        def capture(name, card):
            captured["name"] = name
            captured["card"] = card

        with (
            patch.object(rcli, "_caffeinate", return_value=ok),
            patch.object(rcli, "_run", return_value=ok),
            patch.object(rcli, "_doctor", return_value=ok),
            patch.object(rcli, "_git_porcelain", return_value={**ok, "dirty": False}),
            patch.object(
                rcli,
                "_triad_fire",
                return_value={**ok, "rollup": {"ok": True, "skipped": True, "green": True}},
            ),
            patch.object(
                rcli,
                "_lane_wave",
                return_value={
                    **ok,
                    "rollup": {"ok": True, "unique_tty": True, "landed_n": 9, "blocked_n": 0},
                },
            ),
            patch.object(rcli, "_write_last", side_effect=capture),
        ):
            rc = rcli.run("morning")
        names = [s["name"] for s in (captured.get("card") or {}).get("steps") or []]
        self.assertEqual(rc, 0)
        self.assertIn("caffeinate", names)
        self.assertIn("triad-fire", names)
        self.assertIn("lane-wave", names)
        self.assertGreater(len(names), 3)
        self.assertNotEqual(names, ["caffeinate"])


class Speak(unittest.TestCase):
    def test_set(self):
        self.assertIn("holdout", SPEAK)
        self.assertIn("expired", SPEAK)
        self.assertIn("land-fail", SPEAK)

    def test_expired_speak_is_not_in_flight(self):
        spoken = line("expired", detail="['M-A0']")
        self.assertTrue(spoken.startswith("EXPIRED"))
        self.assertIn("not in-flight", spoken)
        self.assertNotIn("STOP — in-flight", spoken)

    def test_silence_moving(self):
        self.assertEqual(line("moving"), "")

    def test_green_silent(self):
        self.assertEqual(line("green"), "")

    def test_spooled_speaks(self):
        self.assertEqual(line("spooled", detail="C0"), "spooled → tty-inject --act C0")

    def test_write_due_speaks(self):
        self.assertEqual(line("write-due", detail="C0"), "typed → write-inject --act C0")


if __name__ == "__main__":
    unittest.main()
