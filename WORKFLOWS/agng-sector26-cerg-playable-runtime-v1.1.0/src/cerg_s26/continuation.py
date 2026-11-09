"""S26 candidate continuation of the existing S13 checkpoint controller.

This module does not create ADMISSION, accepted RASe results, audit PASS, or G0
registration. It consumes exact receipts, stages a candidate, and waits for the
existing controller's independent AUDIT and REGISTRATION edges.
"""
from __future__ import annotations

import json
from dataclasses import asdict
from datetime import datetime
from pathlib import Path

from agng_grag_op import product
from agng_grag_op.operator_surface import load_checkpoint

from .backend import require_offline_port
from .evidence import RunStore, canonical, contained, digest, physical, read_bytes, ref, verify_ref, strict_json
from .membrane.bounded_generation import BoundedGenerationController, CritiqueDraft, GeneratedClaim, GenerationAttempt
from .membrane.catalog import CatalogAdapter
from .membrane.citation import verify_exact_citation
from .membrane.contracts import MembraneHold
from .membrane.philosophical_records import build_passage_span
from .membrane.rase_paths import RasePathDescriptor, bind_five_rase_paths
from .membrane.staging import CreateOnceStager
from .membrane.window_reader import BoundedWindowReader


def decode_attempt(raw: bytes) -> GenerationAttempt:
    if len(raw) > 2 * 1024 * 1024:
        raise MembraneHold("INSUFFICIENT_EVIDENCE", "raw generation exceeds bounded response size")
    value = strict_json(raw)
    if not isinstance(value, dict):
        raise ValueError("generation object required")
    if value.get("draft") is not None:
        draft = dict(value["draft"])
        draft["claims"] = tuple(GeneratedClaim(**{**c, "citation_span_ids": tuple(c["citation_span_ids"])}) for c in draft["claims"])
        draft["searched_countercontext_span_ids"] = tuple(draft["searched_countercontext_span_ids"])
        value["draft"] = CritiqueDraft(**draft)
    return GenerationAttempt(**value)


def verify_paths(state: dict, witness, descriptor_refs: tuple[dict, ...]):
    descriptors = []
    for reference in descriptor_refs:
        payload = json.loads(verify_ref(reference))
        if set(payload) != {"descriptor", "result"}:
            raise MembraneHold("BINDING_MISMATCH", "lens envelope requires descriptor and exact result ref")
        fields = dict(payload["descriptor"])
        declared = fields.pop("descriptor_sha256")
        if digest(canonical(fields)) != declared:
            raise MembraneHold("BINDING_MISMATCH", "descriptor canonical checksum mismatch")
        item = RasePathDescriptor(**payload["descriptor"])
        verify_ref(payload["result"])
        if payload["result"]["sha256"] != item.result_sha256:
            raise MembraneHold("BINDING_MISMATCH", "lens result differs from descriptor")
        accepted = state["evidence"].get(item.terminal)
        if not accepted or accepted["artifact"] != payload["result"]:
            raise MembraneHold("BINDING_MISMATCH", "lens is not the exact S13 accepted artifact")
        descriptors.append(item)
    barrier = bind_five_rase_paths(tuple(descriptors))
    if (barrier.run_id, barrier.wave_set_id, barrier.witness_id, barrier.source_snapshot_sha256,
            barrier.source_sha256, barrier.revision_id) != (
            state["run_id"], state["wave_set_id"], witness.witness_id, witness.source_snapshot_sha256,
            witness.source_sha256, witness.revision_id):
        raise MembraneHold("BINDING_MISMATCH", "five-path barrier is not the current run/witness")
    if barrier.status != "FIVE_EXACT_TERMINALS":
        raise MembraneHold("INSUFFICIENT_EVIDENCE", "one or more independent lenses is insufficient")
    return barrier


def verify_context(source_root, catalog, witness, request, spans, quotes, *, max_source_bytes):
    if catalog.snapshot_sha256 != witness.source_snapshot_sha256:
        raise MembraneHold("STALE_SNAPSHOT", "catalog/witness snapshot mismatch")
    entry = CatalogAdapter(catalog).get(witness.witness_id)
    if (entry.archive_relative_path, entry.source_sha256) != (witness.relative_path, witness.source_sha256):
        raise MembraneHold("STALE_SNAPSHOT", "catalog/witness revision mismatch")
    if entry.bytes > max_source_bytes:
        raise MembraneHold("RESOURCE_HOLD", "witness exceeds bounded H4 whole-witness verifier cap")
    reader = BoundedWindowReader(physical(source_root), CatalogAdapter(catalog), max_window_bytes=max_source_bytes)
    raw = reader.read(witness.witness_id, start_byte=0, length=entry.bytes, offset_unit="UTF8_BYTE").raw_bytes
    if digest(raw) != witness.source_sha256:
        raise MembraneHold("STALE_SNAPSHOT", "full source revision hash differs")
    selected = set(request.context_plan.selected_span_ids)
    required = {request.context_plan.primary_span_id, *request.context_plan.qualification_span_ids, *request.context_plan.countercontext_span_ids}
    if not required.issubset(selected) or set(spans) != selected or set(quotes) != selected:
        raise MembraneHold("CITATION_MISMATCH", "context qualification/countercontext must survive windowing")
    verifications = {}
    for key, span in spans.items():
        if key != span.span_id or span != build_passage_span(witness, span.start_byte, span.end_byte):
            raise MembraneHold("CITATION_MISMATCH", "full M01 span identity mismatch")
        quote = quotes[key]
        result = verify_exact_citation(witness, raw, span, quote["quote"].encode("utf-8"),
            claimed_edition=quote["edition"], claimed_revision_id=quote["revision_id"],
            claimed_locus=quote["locus"], offset_unit=quote["offset_unit"])
        if result.terminal != "EXACT":
            raise MembraneHold(result.terminal, "citation failed exact H4 verification")
        verifications[key] = result
    return raw, verifications


def continue_offline(**kwargs):
    require_offline_port(kwargs["backend"], kwargs["profile"])
    return _continue(**kwargs, proof_class="OFFLINE_TEST_DOUBLE")


def continue_admitted(execution):
    """One host-wide generation phase under an exact external G0 admission pin."""
    with RunStore(Path(execution.admission["phase_lock_root"])).lock():
        kwargs = execution.kwargs()
        if kwargs["backend"].evidence_class != "LOCAL_PROCESS_EXECUTION":
            raise MembraneHold("BACKEND_UNBOUND", "real path cannot accept a test-double proof")
        outcome = _continue(**kwargs, proof_class="LOCAL_PROCESS_EXECUTION",
            authority_sha256=execution.binding_sha256,
            pre_start=lambda: execution.check(starting=True))
        if outcome["terminal"] == "EXACT_RESULT":
            stage = kwargs["state_root"] / "s26-staging"
            with RunStore(stage).lock():
                progress = product.advance(kwargs["state_root"], stage, kwargs["generation_root"])
            outcome = {**outcome, "s13": progress, "nextExact": "A0_EXACT_CANDIDATE_AUDIT"}
        return outcome


def _continue(*, state_root: Path, generation_root: Path, source_root: Path,
                     catalog, witness, request, profile, spans: dict, quotes: dict,
                     descriptor_refs: tuple, gate, phases, host_digest: str,
                     backend, now: datetime, max_source_bytes: int = 1024 * 1024,
                     proof_class: str, authority_sha256=None, pre_start=lambda: None) -> dict:
    """Shared continuation; the entrypoint fixes the proof class and authority.

    Inputs and outputs live in the run's private staging directory; exact S13
    accepted evidence is required even for offline test fixtures. The separate
    real-backend selection stays fail-closed, never silently defaults to mock.
    """
    checkpoint, state = product.verify_state_root(state_root, generation_root)
    stage_root = contained(state_root / "s26-staging", Path(state["output_root"]))
    source_root = physical(source_root)
    if source_root == stage_root or source_root in stage_root.parents or stage_root in source_root.parents:
        raise MembraneHold("BOUNDARY_RISK", "source and staging must be disjoint")
    store = RunStore(stage_root)
    # One invocation key for the whole run. A changed idempotency key cannot
    # manufacture a second generation for an already-started run.
    identity = {"request": asdict(request), "profile": asdict(profile), "witness": asdict(witness),
                "catalog": asdict(catalog), "spans": {k: asdict(v) for k, v in spans.items()},
                "quotes": quotes, "descriptors": descriptor_refs, "host": host_digest,
                "proof_class": proof_class, "authority_sha256": authority_sha256}
    input_digest = digest(canonical(identity))
    with store.lock():
        if store.path("generation.started.json").exists():
            started = json.loads(read_bytes(store.path("generation.started.json")))
            if started.get("input_sha256") != input_digest:
                raise MembraneHold("EFFECT_CONFLICT", "run already binds another generation input")
            if not store.path("generation.finished.json").exists():
                raise MembraneHold("UNKNOWN_EFFECT", "generation started but has no verified completion; no retry")
            done = json.loads(read_bytes(store.path("generation.finished.json")))
            if (done.get("input_sha256") != input_digest or done.get("proofClass") != proof_class
                    or done.get("green") is not False or done.get("live") is not False
                    or done.get("terminal") not in {"EXACT_RESULT", "INSUFFICIENT_EVIDENCE"}):
                raise MembraneHold("EFFECT_CONFLICT", "completion journal binding mismatch")
            for artifact in done["artifacts"]:
                verify_ref(artifact)
            verify_paths(state, witness, descriptor_refs)
            verify_context(source_root, catalog, witness, request, spans, quotes, max_source_bytes=max_source_bytes)
            return {**done, "replayed": True}
        if state["stage"] != "EVIDENCE_BARRIER_CLOSED_WAITING_CANDIDATE":
            raise MembraneHold("NAMED_WAIT", "S13 must be waiting for CANDIDATE")
        if (request.run_id, request.wave_set_id) != (state["run_id"], state["wave_set_id"]):
            raise MembraneHold("BINDING_MISMATCH", "generation is not for this run")
        barrier = verify_paths(state, witness, descriptor_refs)
        raw_source, citations = verify_context(source_root, catalog, witness, request, spans, quotes, max_source_bytes=max_source_bytes)
        envelope = gate.require_current(request.resource_admission_sha256, expected_phase=profile.phase, now=now)
        if (envelope.host_profile_digest, envelope.model_profile_digest, envelope.engine_digest) != (host_digest, profile.profile_sha256, profile.model_sha256):
            raise MembraneHold("RESOURCE_HOLD", "M06 does not bind the exact host/model/profile")
        if "SPARK_CATALYSIS:OBSERVED_GONE" not in phases.events:
            raise MembraneHold("RESOURCE_HOLD", "Spark shutdown is not observed")
        if request.profile_sha256 != profile.profile_sha256:
            raise MembraneHold("RESOURCE_HOLD", "generation profile drift")
        pre_start()
        started = store.write("generation.started.json", canonical({"input_sha256": input_digest, "run_id": request.run_id,
            "checkpoint": ref(checkpoint), "evidence_class": proof_class,
            "authority_sha256": authority_sha256, "automaticRetry": False}))
        raw_ref = None

        def generate(item):
            nonlocal raw_ref
            try:
                raw = backend.generate_raw(item)
            except BaseException:
                partial = getattr(backend, "raw", b"")
                if partial:
                    store.write("generation.partial.raw", partial)
                raise
            if not isinstance(raw, bytes) or len(raw) > 2 * 1024 * 1024:
                raise MembraneHold("INSUFFICIENT_EVIDENCE", "backend returned invalid or oversized raw output")
            raw_ref = store.write("generation.raw.json", raw)  # before ANY parse/postcheck
            return backend.decode(raw) if hasattr(backend, "decode") else decode_attempt(raw)

        lifecycle_ref = None
        try:
            result = BoundedGenerationController(gate, phases, CreateOnceStager(stage_root),
                expected_host_profile_digest=host_digest).execute(request=request, witness=witness, profile=profile,
                spans=spans, citations=citations, now=now, start=backend.start,
                observe_resident_llms=backend.resident_llms, generate=generate,
                stop=backend.stop, observe_gone=backend.observed_gone)
        except BaseException as error:
            store.write("generation.failure.json", canonical({"input_sha256": input_digest,
                "terminal": getattr(error, "terminal", "UNKNOWN_EFFECT"),
                "automaticRetry": False, "green": False, "live": False}))
            raise
        finally:
            if hasattr(backend, "observations"):
                lifecycle_ref = store.write("generation.lifecycle.json", canonical({"input_sha256": input_digest,
                    "proof_class": proof_class, "observations": backend.observations}))
        # Check source again after generation, before any candidate descriptor.
        verify_context(source_root, catalog, witness, request, spans, quotes, max_source_bytes=max_source_bytes)
        artifacts = [started, raw_ref]
        if lifecycle_ref is not None:
            artifacts.append(lifecycle_ref)
        if result.stage is not None:
            h5 = ref(Path(result.stage.path))
            body = json.loads(verify_ref(h5))
            source_path = contained(source_root / witness.relative_path, source_root)
            # S13 resolves relative source references by walking run ancestors.
            common = Path(__import__("os").path.commonpath([source_path, stage_root]))
            source_relative = source_path.relative_to(common).as_posix()
            claims = []
            for claim in body["claims"]:
                cits = [{"span_id": sid, "offset_unit": "UTF8_BYTE", "start_offset": spans[sid].start_byte,
                    "end_offset": spans[sid].end_byte, "text_digest": citations[sid].raw_span_sha256,
                    "relative_path": witness.relative_path, "revision_id": witness.revision_id,
                    "edition": witness.edition} for sid in claim["citation_span_ids"]]
                claims.append({**claim, "citations": cits})
            candidate = {"schema": "agng.s26.s13-candidate.v1", "run_id": request.run_id,
                "status": "PROPOSED_NOT_CANONICAL_NOT_APPROVED", "sourceLocalOnly": True,
                "canonicalTruthClaimed": False, "green": False, "live": False,
                "source": {"path": source_relative, "sha256": digest(raw_source), "bytes": len(raw_source)},
                "answer": body["substantive_candidate"], "limitations": body["unresolved_remainder"],
                "claims": claims, "s26": {"h5": h5, "raw": raw_ref, "witness": asdict(witness),
                    "context": asdict(request.context_plan), "alternative_reading": body["alternative_reading"],
                    "counterpressure": body["counterpressure"], "ranks": dict(barrier.ranks),
                    "evidence_classes": dict(barrier.evidence_classes), "proof_class": proof_class}}
            candidate_ref = store.write("candidate.json", canonical(candidate))
            descriptor = {"schema": "agng.sector13.operator-evidence.v1", "run_id": request.run_id,
                "kind": "CANDIDATE", "status": candidate["status"], "artifact": candidate_ref, "bindings": {}}
            descriptor_ref = store.write("candidate.evidence.json", canonical(descriptor))
            artifacts += [h5, candidate_ref, descriptor_ref]
        done = {"terminal": result.terminal, "artifacts": artifacts, "input_sha256": input_digest,
                "providerCalls": 0, "providerSpend": 0, "proofClass": proof_class,
                "localGenerationCalls": 1 if proof_class == "LOCAL_PROCESS_EXECUTION" else 0,
                "green": False, "live": False, "integrated": False, "path1Hold": True,
                "nextExact": "A0_AUDIT_THEN_G0_REGISTER" if result.stage else "INSUFFICIENT_EVIDENCE"}
        store.write("generation.finished.json", canonical(done))
        return {**done, "replayed": False}
