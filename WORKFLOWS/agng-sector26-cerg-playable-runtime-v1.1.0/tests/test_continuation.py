"""Synthetic offline evidence only; no real admission/audit/provider invocation."""
import json
import os
import tempfile
import unittest
from dataclasses import asdict, replace
from datetime import datetime, timezone
from pathlib import Path

import fixtures_h5 as f
import test_playable_admission as plans
from agng_grag_op import product
from agng_grag_op.operator_surface import create_plan_checkpoint, load_checkpoint, resume_checkpoint, result_projection, EXPECTED_STATUS

from cerg_s26.continuation import continue_offline, verify_context
from cerg_s26.evidence import canonical, digest, ref, RunStore
from cerg_s26.membrane.contracts import CatalogEntry, FrozenCatalog, MembraneHold
from cerg_s26.membrane.rase_paths import LENS_TERMINALS, LENS_ENGINES
from cerg_s26.membrane.resource_admission import ResourceAdmissionGate


class OfflinePort:
    evidence_class = "OFFLINE_TEST_DOUBLE"

    def __init__(self):
        self.calls = 0
        self.starts = 0
        self.stopped = False
        self.raw = canonical(asdict(f.GenerationAttempt("EXACT_RESULT", f.draft(), output_tokens=180)))

    def start(self):
        self.starts += 1
        return "offline-model-1"

    def resident_llms(self):
        return ("offline-model-1",)

    def generate_raw(self, request):
        self.calls += 1
        return self.raw

    def stop(self, pid):
        self.stopped = True

    def observed_gone(self, pid):
        return self.stopped


class ContinuationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(prefix="s26-offline-")
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.source = self.root / "source"
        self.file = self.source / "philosophy/work.txt"
        self.file.parent.mkdir(parents=True)
        self.file.write_bytes(f.SOURCE)
        st = self.file.stat()
        self.catalog = FrozenCatalog(f.SNAPSHOT, "0" * 64, (CatalogEntry("witness-1", "philosophy/work.txt", digest(f.SOURCE), len(f.SOURCE), "text/plain", "SUPPORTED", st.st_dev, st.st_ino, st.st_mtime_ns),))
        self.gen = self.root / "GENERATIONS/RLDLOMLAN"
        self.run = self.gen / "wave-1/run-1"
        self.state = self.run / "control"
        self.stage = self.state / "s26-staging"
        self.stage.mkdir(parents=True, mode=0o700)
        self.evidence = self.state / "evidence"
        self.evidence.mkdir()
        schema = json.loads((plans.ROOT / "schemas/playable-run-plan.v1.schema.json").read_text())
        plan = plans.schema_shape(schema, schema)
        plans.materialize_artifact_refs(plan, self.root)
        plan.update(run_id="run-1", wave_set_id="wave-1")
        plan["output"].update(logical_run_root=str(self.run), resolved_run_root=str(self.run))
        plan_path = self.root / "plan.json"
        plan_path.write_bytes(canonical(plan))
        case = self.root / "case.json"
        case.write_bytes(canonical({"schema": "agng.sector13.operator-case.v1", "run_id": "run-1", "case_id": "offline-case", "question": f.request().question}))
        create_plan_checkpoint(plan_path, plan, case, self.state / "checkpoint-000.json")
        self.descriptor("ADMISSION", {"class": "OFFLINE_ADMISSION_FIXTURE"})
        self.refs = []
        for lens, terminal in LENS_TERMINALS.items():
            evidence = self.descriptor(terminal, {"class": "OFFLINE_LENS_FIXTURE", "lens": lens})
            artifact = json.loads(evidence.read_text())["artifact"]
            item = dict(run_id="run-1", wave_set_id="wave-1", source_snapshot_sha256=f.SNAPSHOT,
                witness_id="witness-1", revision_id="rev-1", source_sha256=digest(f.SOURCE), lens=lens,
                terminal=terminal, evidence_class="OFFLINE_FIXTURE", rank=1, engine=LENS_ENGINES[lens], result_sha256=artifact["sha256"])
            if lens == "RASE_SPARK":
                item.update(engine_version="3.5.7", resource_admission_sha256="9" * 64,
                    process_id="offline-spark-1", spark_stopped=True, process_observed_gone=True)
            item["descriptor_sha256"] = digest(canonical(item))
            path = self.root / f"lens-{lens}.json"
            path.write_bytes(canonical({"descriptor": item, "result": artifact}))
            self.refs.append(ref(path))
        product.advance(self.state, self.evidence, self.gen)
        self.port = OfflinePort()
        self.quotes = {span.span_id: dict(quote=f.PASSAGES[i].decode(), edition="edition-1", revision_id="rev-1", locus=f"p{i+1}", offset_unit="UTF8_BYTE") for i, span in enumerate(f.spans().values())}
        self.kw = dict(state_root=self.state, generation_root=self.gen, source_root=self.source,
            catalog=self.catalog, witness=f.witness(), request=f.request(), profile=f.profile(),
            spans=f.spans(), quotes=self.quotes, descriptor_refs=tuple(self.refs),
            gate=ResourceAdmissionGate({f.ADMISSION: f.admission()}), phases=f.spark_completed(),
            host_digest=f.HOST, backend=self.port, now=datetime(2026, 9, 27, 21, tzinfo=timezone.utc))

    def descriptor(self, kind, content, bindings=None):
        artifact = self.root / f"{kind}.json"
        artifact.write_bytes(canonical(content))
        path = self.evidence / f"{kind}.json"
        path.write_bytes(canonical({"schema": "agng.sector13.operator-evidence.v1", "run_id": "run-1", "kind": kind,
            "status": EXPECTED_STATUS[kind], "artifact": ref(artifact), "bindings": bindings or {}}))
        return path

    def call(self, **changes):
        return continue_offline(**{**self.kw, **changes})

    def test_full_s13_h5_candidate_audit_registration_path_and_noop_resume(self):
        first = self.call()
        self.assertEqual(first["terminal"], "EXACT_RESULT")
        self.assertFalse(first["green"])
        second = self.call()
        self.assertTrue(second["replayed"])
        self.assertEqual(self.port.calls, 1)
        candidate_descriptor = self.stage / "candidate.evidence.json"
        current = product.latest_checkpoint(self.state)
        resume_checkpoint(current, [("CANDIDATE", candidate_descriptor)], self.state / "checkpoint-003.json")
        state = load_checkpoint(product.latest_checkpoint(self.state))
        self.assertEqual(state["waits"], ["AUDIT"])
        candidate = state["evidence"]["CANDIDATE"]["artifact"]
        body = json.loads(Path(candidate["path"]).read_text())
        self.assertEqual(body["claims"][0]["relation_status"], "ARGUMENT_RELATION_CANDIDATE")
        self.assertEqual(len(body["s26"]["ranks"]), 5)
        audit = self.descriptor("AUDIT", {"class": "OFFLINE_AUDIT_FIXTURE_NOT_A0", "decision": "PASS", "subject": candidate}, {"candidate_sha256": candidate["sha256"]})
        product.advance(self.state, self.evidence, self.gen)
        self.assertEqual(load_checkpoint(product.latest_checkpoint(self.state))["waits"], ["REGISTRATION"])
        audit_ref = json.loads(audit.read_text())["artifact"]
        self.descriptor("REGISTRATION", {"class": "OFFLINE_REGISTRATION_FIXTURE_NOT_G0", "terminal": EXPECTED_STATUS["REGISTRATION"], "candidate": candidate, "audit": audit_ref}, {"candidate_sha256": candidate["sha256"], "audit_sha256": audit_ref["sha256"]})
        final = product.advance(self.state, self.evidence, self.gen)
        self.assertEqual(final["terminal"], "CERG_FULL_RUN_COMPLETE")
        result = result_projection(product.latest_checkpoint(self.state))
        self.assertFalse(result["green"])
        self.assertEqual(self.port.calls, 1)
        self.assertEqual(self.file.read_bytes(), f.SOURCE)

    def test_no_real_backend_or_mock_fallback(self):
        self.port.evidence_class = "LOCAL_REAL"
        with self.assertRaisesRegex(MembraneHold, "binding"):
            self.call()
        self.assertEqual(self.port.calls, 0)

    def test_raw_persisted_before_invalid_output_rejected_and_no_retry(self):
        self.port.raw = b"not JSON"
        with self.assertRaises(ValueError):
            self.call()
        self.assertEqual((self.stage / "generation.raw.json").read_bytes(), b"not JSON")
        self.assertTrue(self.port.stopped)
        with self.assertRaisesRegex(MembraneHold, "no retry"):
            self.call()
        self.assertEqual(self.port.calls, 1)

    def test_different_request_never_reinvokes(self):
        self.call()
        with self.assertRaisesRegex(MembraneHold, "another generation input"):
            self.call(request=replace(f.request(), idempotency_key="8" * 64))
        self.assertEqual(self.port.calls, 1)

    def test_missing_or_forged_or_cross_run_lens_never_calls(self):
        with self.assertRaises(ValueError):
            self.call(descriptor_refs=tuple(self.refs[:-1]))
        r = dict(self.refs[0], sha256="0" * 64)
        with self.assertRaises(MembraneHold):
            self.call(descriptor_refs=(r, *self.refs[1:]))
        path = Path(self.refs[0]["path"])
        data = json.loads(path.read_text())
        data["descriptor"]["run_id"] = "other-run"
        fields = dict(data["descriptor"])
        fields.pop("descriptor_sha256")
        data["descriptor"]["descriptor_sha256"] = digest(canonical(fields))
        path.write_bytes(canonical(data))
        with self.assertRaises(ValueError):
            self.call(descriptor_refs=(ref(path), *self.refs[1:]))
        self.assertEqual(self.port.calls, 0)

    def test_citation_units_edition_locus_and_revision_fail(self):
        key = next(iter(self.quotes))
        for field, value in (("offset_unit", "CHAR"), ("edition", "other"), ("revision_id", "other"), ("locus", "wrong")):
            with self.subTest(field=field):
                quotes = {k: dict(v) for k, v in self.quotes.items()}
                quotes[key][field] = value
                with self.assertRaises(MembraneHold):
                    self.call(quotes=quotes)
        self.assertEqual(self.port.calls, 0)

    def test_source_drift_same_length_and_mtime_fails_full_hash(self):
        st = self.file.stat()
        self.file.write_bytes(f.SOURCE.replace(b"finitude", b"infinite"))
        os.utime(self.file, ns=(st.st_atime_ns, st.st_mtime_ns))
        with self.assertRaisesRegex(MembraneHold, "revision hash"):
            self.call()
        self.assertEqual(self.port.calls, 0)

    def test_unsupported_format_retained_not_called(self):
        catalog = replace(self.catalog, entries=(replace(self.catalog.entries[0], admission_status="PENDING_UNSUPPORTED"),))
        with self.assertRaisesRegex(MembraneHold, "unsupported"):
            self.call(catalog=catalog)
        self.assertTrue(self.file.exists())

    def test_stale_m06_wrong_host_or_spark_not_gone(self):
        changes = [dict(gate=ResourceAdmissionGate({})), dict(host_digest="7" * 64), dict(phases=f.HeavyPhaseCoordinator()), dict(now=datetime(2026,9,30,tzinfo=timezone.utc))]
        for change in changes:
            with self.subTest(change=change), self.assertRaises(MembraneHold):
                self.call(**change)
        self.assertEqual(self.port.starts, 0)

    def test_concurrent_lock_never_duplicates(self):
        with RunStore(self.stage).lock():
            with self.assertRaisesRegex(MembraneHold, "run lock"):
                self.call()
        self.assertEqual(self.port.calls, 0)

    def test_insufficiency_is_persisted_without_candidate_or_retry(self):
        self.port.raw = canonical(asdict(f.GenerationAttempt("INSUFFICIENT_EVIDENCE", insufficiency_reason="offline countercontext insufficient")))
        self.assertEqual(self.call()["terminal"], "INSUFFICIENT_EVIDENCE")
        self.assertTrue(self.call()["replayed"])
        self.assertFalse((self.stage / "candidate.json").exists())
        self.assertEqual(self.port.calls, 1)

    def test_canned_response_and_model_promotion_reject(self):
        self.port.raw = canonical(asdict(f.GenerationAttempt("EXACT_RESULT", replace(f.draft(), substantive_candidate="{{ substantive candidate goes here }}"), output_tokens=100)))
        with self.assertRaisesRegex(MembraneHold, "template"):
            self.call()
        self.assertFalse((self.stage / "candidate.json").exists())

    def test_partial_journal_never_restarts(self):
        (self.stage / "generation.started.json").write_bytes(b"{")
        with self.assertRaises(ValueError):
            self.call()
        self.assertEqual(self.port.calls, 0)

    def test_source_staging_alias_and_symlink_ref_rejected(self):
        link = self.root / "link.json"
        link.symlink_to(Path(self.refs[0]["path"]))
        with self.assertRaises(MembraneHold):
            ref(link)
        with self.assertRaises(MembraneHold):
            self.call(source_root=self.stage)

    def test_unload_failure_retains_raw_and_blocks_retry(self):
        self.port.observed_gone = lambda pid: False
        with self.assertRaises(MembraneHold):
            self.call()
        self.assertTrue((self.stage / "generation.raw.json").exists())
        self.assertFalse((self.stage / "candidate.json").exists())
        with self.assertRaisesRegex(MembraneHold, "no retry"):
            self.call()
