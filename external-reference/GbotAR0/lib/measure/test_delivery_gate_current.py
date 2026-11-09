"""Focused regression: current panes, immutable identity, and non-authoritative caches."""
import copy
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.dont_write_bytecode = True
ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "lib"))
sys.path.insert(0, str(ROOT / "lib/measure"))
import engine
import may_act as gate
import surface
from router.panes import _normalize_terminal_rows

PANE = "5EEDAC42-9329-4519-9F89-38E3A21134BD"
OTHER = "456D2584-5720-45BD-950D-460C9CDF98C4"
WS = "B5384872-96AC-47E2-BA4F-27990B11815E"
LIVE = {"instance": "69689", "root": "/fixture/wt", "workspace_id": WS,
        "roles": {"C0": {"terminal_id": PANE}}}
ROW = {"id": PANE, "title": "M-C0", "workspace_id": WS, "worktree_path": "/fixture/wt"}

class CurrentPaneMeasurement(unittest.TestCase):
    def measure(self, live=None, rows=None, changed=None):
        live = copy.deepcopy(LIVE if live is None else live)
        rows = copy.deepcopy([ROW] if rows is None else rows)
        with patch.object(engine, "_load_route_live", side_effect=[live, live if changed is None else changed]), \
             patch("router.panes.probe_terminals", return_value=_normalize_terminal_rows(rows)) as probe, \
             patch("router.panes.load_registry", return_value={"lanes": []}), \
             patch("router.panes._load_cache", return_value={}):
            result = engine._mini_panes_live({"worktree": "/fixture/wt"})
        return result, probe

    def test_real_roster_needs_no_saved_live_boolean(self):
        result, probe = self.measure()
        self.assertEqual(result, ["M-C0"])
        probe.assert_called_once_with(LIVE)

    def test_saved_live_boolean_is_not_proof(self):
        live = copy.deepcopy(LIVE)
        live["roles"]["C0"].update(status="LIVE", present=True)
        self.assertEqual(self.measure(live=live, rows=[])[0], [])

    def test_wrong_instance_no_inventory(self):
        live = dict(LIVE, instance="4554")
        self.assertEqual(self.measure(live=live, rows=[])[0], [])

    def test_missing_instance_cannot_follow_primary(self):
        result, probe = self.measure(live=dict(LIVE, instance=None))
        self.assertEqual(result, [])
        probe.assert_not_called()

    def test_missing_workspace_cannot_use_title(self):
        self.assertEqual(self.measure(live=dict(LIVE, workspace_id=None))[0], [])

    def test_wrong_route_worktree(self):
        result, probe = self.measure(live=dict(LIVE, root="/wrong"))
        self.assertEqual(result, [])
        probe.assert_not_called()

    def test_wrong_observed_worktree(self):
        self.assertEqual(self.measure(rows=[dict(ROW, worktree_path="/wrong")])[0], [])

    def test_missing_observed_worktree(self):
        self.assertEqual(self.measure(rows=[dict(ROW, worktree_path=None)])[0], [])

    def test_wrong_workspace(self):
        self.assertEqual(self.measure(rows=[dict(ROW, workspace_id="stale")])[0], [])

    def test_wrong_pane_same_title(self):
        self.assertEqual(self.measure(rows=[dict(ROW, id=OTHER)])[0], [])

    def test_duplicate_title_fails(self):
        self.assertEqual(self.measure(rows=[ROW, dict(ROW, id=OTHER)])[0], [])

    def test_missing_root_binding_no_registry_fallback(self):
        self.assertEqual(self.measure(live=dict(LIVE, roles={"C0": {}}))[0], [])

    def test_explicit_not_present_preserved(self):
        self.assertEqual(self.measure(live=dict(LIVE, roles={"C0": {"terminal_id": PANE, "present": False}}))[0], [])

    def test_route_changed_during_measurement(self):
        self.assertEqual(self.measure(changed=dict(LIVE, instance="next"))[0], [])

    def test_probe_denied_fails_closed(self):
        with patch.object(engine, "_load_route_live", return_value=LIVE), \
             patch("router.panes.probe_terminals", side_effect=PermissionError("denied")):
            self.assertEqual(engine._mini_panes_live({"worktree": "/fixture/wt"}), [])

class CurrentActSample(unittest.TestCase):
    def test_fresh_ignores_cached_allow_or_block(self):
        for verdict in ("ALLOW", "BLOCK"):
            with tempfile.TemporaryDirectory() as td:
                cache = Path(td) / "cached.json"
                cache.write_text('{"schema":"old","verdict":"' + verdict + '"}')
                with patch.object(surface, "SUMMON_SLIM_JSON", cache), \
                     patch.object(surface, "build_summon", return_value={"fresh": True}) as build, \
                     patch.object(surface, "project_slim", return_value={"new": True}) as project:
                    self.assertEqual(gate._load_slim("C0", fresh=True), {"new": True})
                    build.assert_called_once_with()
                    project.assert_called_once_with({"fresh": True}, lane="C0")

    def test_all_act_intents_require_current_sample(self):
        for intent in gate.ACT_INTENTS:
            with patch.object(gate, "_load_slim", return_value={"host": {"pulse": "OFFLINE"}}) as load, \
                 patch("andon.andon_blocks", return_value=None):
                gate.may_act(intent, lane="C0")
                load.assert_called_once_with("C0", fresh=True)

    def test_andon_not_bypassed(self):
        with patch.object(gate, "_load_slim", return_value={"host": {"pulse": "CU_READY"}}), \
             patch("andon.andon_blocks", return_value={"reason": "EXPLICIT_HOLD"}):
            result = gate.may_act("tty-inject", lane="C0")
        self.assertEqual(result["verdict"], "BLOCK")
        self.assertEqual(result["reason"], "EXPLICIT_HOLD")

    def test_copy_ok_without_live_panes_still_blocked(self):
        with patch.object(gate, "_load_slim", return_value={"host": {"pulse": "FLAPPING", "raw_state": "COPY_OK", "live_panes": 0}}), \
             patch("andon.andon_blocks", return_value=None):
            self.assertEqual(gate.may_act("tty-inject", lane="C0")["verdict"], "BLOCK")

if __name__ == "__main__":
    unittest.main()

