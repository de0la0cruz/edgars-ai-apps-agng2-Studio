"""Offline B6 saved/ingress result tests; no producer or transport is invoked."""
import copy
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import test_playable_admission as fixtures
from agng_grag_op.admission import AdmissionError, seal_task_assignment, seal_task_result
from agng_grag_op.state import (REQUIRED_LENSES, evidence_barrier, merge_dicts,
                               validate_task_set, validated_results)
from agng_grag_op.orchestrator import (await_raSe_results, compute_remainder,
                                      dispatch_raSe_tasks)


class SavedResultTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="b6-c1-offline-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        fixture = fixtures.PlayableAdmissionTests()
        tasks = [fixture.assignment(self.root, lens) for lens in sorted(REQUIRED_LENSES)]
        results = [fixture.result(a, self.root / (a["task"]["lens"] + ".txt")) for a in tasks]
        first = tasks[0]
        self.state = {
            "request": {"run_id": first["task"]["run_id"], "output_root": str(self.root)},
            "tasks": tasks,
            "results": {r["task_id"]: r for r in results},
            "graph_snapshot_digest": first["task"]["graph_snapshot_digest"],
            "subgraph_digest": first["task"]["subgraph_digest"],
            "task_deadline_utc": first["deadline_utc"],
            "known_evidence_ids": [e for a in tasks for e in a["task"]["evidence_ids"]],
            "endpoint_identity_by_lens": {a["task"]["lens"]: a["endpoint_identity"] for a in tasks},
            "evidence_ids_by_lens": {a["task"]["lens"]: a["task"]["evidence_ids"] for a in tasks},
            "instructions_by_lens": {a["task"]["lens"]: a["task"]["instructions"] for a in tasks},
            "runtime": Mock(),
        }
        for key in ("request_digest", "source_selection_digest", "component_lock_digest",
                    "model_lock_digest", "schema_lock_digest", "resource_admission"):
            self.state[key] = copy.deepcopy(first[key])

    def test_valid_saved_results_reread_without_interrupt(self):
        with patch("langgraph.types.interrupt") as interrupt:
            self.assertTrue(evidence_barrier(self.state))
            self.assertEqual(await_raSe_results(self.state)["results"], self.state["results"])
            interrupt.assert_not_called()

    def test_bare_five_labels_rejected(self):
        self.assertFalse(evidence_barrier({"results": {
            l: {"lens": l, "status": "COMPLETED_WITH_RECEIPT"} for l in REQUIRED_LENSES}}))

    def test_all_frozen_pins_checked(self):
        for key in ("request_digest", "source_selection_digest", "component_lock_digest",
                    "model_lock_digest", "schema_lock_digest", "graph_snapshot_digest",
                    "subgraph_digest", "resource_admission", "task_deadline_utc"):
            with self.subTest(key=key):
                state = copy.deepcopy(self.state)
                state[key] = "drift"
                with self.assertRaises(AdmissionError): validated_results(state)

    def test_wrong_run_even_with_consistent_task_and_result_rejected(self):
        state = copy.deepcopy(self.state)
        state["request"]["run_id"] = "other-run"
        with self.assertRaises(AdmissionError): validated_results(state)

    def test_duplicate_lens_and_duplicate_id_rejected(self):
        for field in ("lens", "task_id"):
            state = copy.deepcopy(self.state)
            state["tasks"][0]["task"][field] = state["tasks"][1]["task"][field]
            state["tasks"][0] = seal_task_assignment(state["tasks"][0])
            with self.subTest(field=field), self.assertRaises(AdmissionError):
                validate_task_set(state)

    def test_one_valid_task_is_not_five_task_barrier(self):
        state = copy.deepcopy(self.state)
        state["tasks"] = state["tasks"][:1]
        self.assertFalse(evidence_barrier(state))

    def test_artifact_drift_rejected_saved_and_remainder(self):
        (self.root / "REGISTRY.txt").write_text("drift", encoding="utf-8")
        self.assertFalse(evidence_barrier(self.state))
        with self.assertRaises(AdmissionError): await_raSe_results(self.state)
        with self.assertRaises(AdmissionError): compute_remainder(self.state)
        self.state["runtime"].compute_remainder.assert_not_called()

    def test_result_binding_mismatches_rejected(self):
        for field, value in (("run_id", "other"), ("producer_endpoint", "agentastic://wrong/seat/A1"),
                             ("source_selection_digest", "f" * 64), ("cited_evidence_ids", ["unassigned"])):
            state = copy.deepcopy(self.state)
            key = next(iter(state["results"]))
            state["results"][key][field] = value
            state["results"][key] = seal_task_result(state["results"][key])
            with self.subTest(field=field), self.assertRaises(AdmissionError):
                await_raSe_results(state)

    def test_miskeyed_result_rejected(self):
        state = copy.deepcopy(self.state)
        key = next(iter(state["results"]))
        state["results"]["alias"] = state["results"].pop(key)
        with self.assertRaises(AdmissionError): validated_results(state)

    def test_identical_duplicate_noop_detached(self):
        result = merge_dicts(self.state["results"], self.state["results"])
        self.assertEqual(result, self.state["results"])
        next(iter(result.values()))["claims"].append({"changed": True})
        self.assertNotEqual(result, self.state["results"])

    def test_conflicting_duplicate_denied_before_reducer(self):
        right = copy.deepcopy(self.state["results"])
        next(iter(right.values()))["claims"].append({"changed": True})
        with self.assertRaises(AdmissionError): merge_dicts(self.state["results"], right)

    def test_ingress_validated_even_if_runtime_validator_returns_bad_data(self):
        state = copy.deepcopy(self.state)
        state["results"] = {}
        state["runtime"].validate_task_results.return_value = {
            l: {"lens": l, "status": "COMPLETED_WITH_RECEIPT"} for l in REQUIRED_LENSES}
        with patch("langgraph.types.interrupt", return_value=[]):
            with self.assertRaises(AdmissionError): await_raSe_results(state)

    def test_partial_saved_results_and_full_valid_resume(self):
        state = copy.deepcopy(self.state)
        state["results"].pop(next(iter(state["results"])))
        state["runtime"].validate_task_results.return_value = self.state["results"]
        with patch("langgraph.types.interrupt", return_value=list(self.state["results"].values())):
            self.assertEqual(await_raSe_results(state)["results"], self.state["results"])

    def test_raw_conflicting_duplicate_rejected_before_runtime_reduction(self):
        state = copy.deepcopy(self.state)
        state["results"] = {}
        incoming = copy.deepcopy(list(self.state["results"].values()))
        duplicate = copy.deepcopy(incoming[0])
        duplicate["observations"].append({"different": True})
        incoming.append(seal_task_result(duplicate))
        with patch("langgraph.types.interrupt", return_value=incoming):
            with self.assertRaisesRegex(AdmissionError, "conflicting duplicate"):
                await_raSe_results(state)
        state["runtime"].validate_task_results.assert_not_called()

    def test_raw_identical_duplicate_noop(self):
        state = copy.deepcopy(self.state)
        state["results"] = {}
        incoming = copy.deepcopy(list(self.state["results"].values()))
        incoming.append(copy.deepcopy(incoming[0]))
        with patch("langgraph.types.interrupt", return_value=incoming):
            self.assertEqual(await_raSe_results(state)["results"], self.state["results"])

    def test_conflicting_saved_and_resume_cannot_overwrite(self):
        state = copy.deepcopy(self.state)
        state["results"].pop(next(iter(state["results"])))
        incoming = copy.deepcopy(self.state["results"])
        next(iter(state["results"].values()))["observations"].append({"different": True})
        key = next(iter(state["results"]))
        state["results"][key] = seal_task_result(state["results"][key])
        state["runtime"].validate_task_results.return_value = incoming
        with patch("langgraph.types.interrupt", return_value=list(incoming.values())):
            with self.assertRaisesRegex(AdmissionError, "conflicting duplicate"):
                await_raSe_results(state)

    def test_preparation_is_not_dispatch(self):
        self.state["runtime"].make_task_assignments.return_value = self.state["tasks"]
        self.assertEqual(dispatch_raSe_tasks(self.state)["stage"], "EVIDENCE_TASKS_PREPARED")

    def test_placeholder_endpoint_cannot_replace_bound_endpoint(self):
        state = copy.deepcopy(self.state)
        state["tasks"][0]["task"]["assigned_endpoint"] = "MINI/CHILD/ASTSP"
        with self.assertRaises(AdmissionError): validate_task_set(state)

    def test_missing_frozen_context_fails_closed(self):
        for key in ("tasks", "request", "endpoint_identity_by_lens", "known_evidence_ids"):
            state = copy.deepcopy(self.state)
            state.pop(key)
            with self.subTest(key=key), self.assertRaises(AdmissionError): validated_results(state)
