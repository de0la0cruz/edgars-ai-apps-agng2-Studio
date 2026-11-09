from __future__ import annotations

import hashlib
import inspect
import json
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from unittest.mock import patch

from agng_grag_op.membrane.citation import attach_citation, verify_exact_citation
from agng_grag_op.membrane.context_planner import compile_context_plan
from agng_grag_op.membrane.external_reference import (
    ExternalReferenceResolver,
    FrozenExternalReference,
)
from agng_grag_op.membrane.philosophical_records import (
    ArgumentCandidate,
    CitationLocator,
    ConceptSenseObservation,
    CorpusWitness,
    PassageSpan,
    build_passage_span,
    derive_span_id,
)
from agng_grag_op.membrane.segmentation import (
    NativeBoundary,
    navigation_segment,
    segment_native_structure,
)


H = "a" * 64
P = "b" * 64
Q = "c" * 64
SOURCE = b"Because A, therefore B.\nHowever, B is qualified.\nObjection: not-B.\n"
LINE_1 = b"Because A, therefore B."
LINE_2 = b"However, B is qualified."
LINE_3 = b"Objection: not-B."


def offsets(piece: bytes) -> tuple[int, int]:
    start = SOURCE.index(piece)
    return start, start + len(piece)


def witness(*, revision: str = "rev-1", source_sha256: str | None = None) -> CorpusWitness:
    locators = tuple(
        CitationLocator("PARAGRAPH", f"p{index}", *offsets(piece))
        for index, piece in enumerate((LINE_1, LINE_2, LINE_3), 1)
    )
    return CorpusWitness(
        witness_id="witness-1",
        work_id="work-1",
        source_snapshot_sha256=H,
        source_sha256=source_sha256 or hashlib.sha256(SOURCE).hexdigest(),
        relative_path="philosophy/work.txt",
        revision_id=revision,
        language="en",
        edition="edition-1",
        translation="UNKNOWN",
        citation_scheme="PARAGRAPH",
        locators=locators,
    )


def span(number: int = 1):
    start, end = offsets((LINE_1, LINE_2, LINE_3)[number - 1])
    return build_passage_span(witness(), start, end)


def argument(*, status: str = "ARGUMENT_RELATION_CANDIDATE", producer: str = "MODEL") -> ArgumentCandidate:
    return ArgumentCandidate(
        argument_id="arg-1",
        witness_id="witness-1",
        unit_type="PREMISE_CANDIDATE",
        relation_type="SUPPORTS",
        relation_status=status,
        producer_class=producer,
        producer_office="M04-test-producer",
        span_ids=(span(1).span_id,),
        deterministic_cues=("therefore",),
        qualification_span_ids=(span(2).span_id,),
        counterevidence_span_ids=(span(3).span_id,),
        provenance_sha256=P,
    )


class H4PhilosophicalContextTests(unittest.TestCase):
    def test_m01_witness_preserves_unknown_and_rejects_unsafe_path(self) -> None:
        item = witness()
        self.assertEqual(item.translation, "UNKNOWN")
        with self.assertRaisesRegex(ValueError, "safe relative"):
            replace(item, relative_path="../source.txt")

    def test_full_span_id_uses_domain_separated_canonical_tuple(self) -> None:
        item = span(1)
        self.assertEqual(len(item.span_id), 64)
        expected = derive_span_id(
            source_snapshot_sha256=item.source_snapshot_sha256,
            witness_id=item.witness_id,
            source_sha256=item.source_sha256,
            revision_id=item.revision_id,
            offset_unit=item.offset_unit,
            start_byte=item.start_byte,
            end_byte=item.end_byte,
        )
        self.assertEqual(item.span_id, expected)
        with self.assertRaisesRegex(ValueError, "canonical tuple"):
            replace(item, span_id=Q)

    def test_negative_23_changed_bytes_revision_and_offset_unit_change_identity(self) -> None:
        item = span(1)
        values = {
            item.span_id,
            derive_span_id(
                source_snapshot_sha256=H,
                witness_id=item.witness_id,
                source_sha256=Q,
                revision_id=item.revision_id,
                offset_unit="UTF8_BYTE",
                start_byte=item.start_byte,
                end_byte=item.end_byte,
            ),
            derive_span_id(
                source_snapshot_sha256=H,
                witness_id=item.witness_id,
                source_sha256=item.source_sha256,
                revision_id="rev-2",
                offset_unit="UTF8_BYTE",
                start_byte=item.start_byte,
                end_byte=item.end_byte,
            ),
            derive_span_id(
                source_snapshot_sha256=H,
                witness_id=item.witness_id,
                source_sha256=item.source_sha256,
                revision_id=item.revision_id,
                offset_unit="UNICODE_CODEPOINT",
                start_byte=item.start_byte,
                end_byte=item.end_byte,
            ),
        }
        self.assertEqual(len(values), 4)
        with self.assertRaisesRegex(ValueError, "only UTF8_BYTE"):
            build_passage_span(witness(), item.start_byte, item.end_byte, offset_unit="UNICODE_CODEPOINT")

    def test_structure_first_segmentation_uses_attested_locator(self) -> None:
        candidates = segment_native_structure(
            witness(), SOURCE, (NativeBoundary("p1", *offsets(LINE_1), "PARAGRAPH"),), profile_sha256=P
        )
        self.assertEqual(len(candidates), 1)
        self.assertEqual(candidates[0].method, "ATTESTED_NATIVE_STRUCTURE")
        self.assertFalse(candidates[0].seg_id_is_citation)
        self.assertNotEqual(candidates[0].seg_id, candidates[0].span.span_id)

    def test_segmentation_rejects_wrong_source_and_wrong_locator(self) -> None:
        boundary = NativeBoundary("p1", *offsets(LINE_1), "PARAGRAPH")
        with self.assertRaisesRegex(ValueError, "pinned witness"):
            segment_native_structure(witness(), SOURCE + b"changed", (boundary,), profile_sha256=P)
        with self.assertRaisesRegex(ValueError, "witness locator"):
            segment_native_structure(
                witness(), SOURCE, (NativeBoundary("p2", *offsets(LINE_1), "PARAGRAPH"),), profile_sha256=P
            )

    def test_optional_tiling_is_navigation_only_and_not_citation(self) -> None:
        item = navigation_segment("witness-1", (span(1).span_id, span(2).span_id), profile_sha256=P)
        self.assertEqual(item.evidence_class, "DERIVED_NAVIGATION_ONLY")
        self.assertFalse(item.segment_id_is_citation)

    def test_exact_citation_verifies_raw_bytes(self) -> None:
        result = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1,
            claimed_edition="edition-1", claimed_revision_id="rev-1", claimed_locus="p1", offset_unit="UTF8_BYTE"
        )
        self.assertEqual(result.terminal, "EXACT")
        self.assertEqual(result.raw_span_sha256, hashlib.sha256(LINE_1).hexdigest())

    def test_wrong_locus_never_returns_exact(self) -> None:
        result = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1,
            claimed_edition="edition-1", claimed_revision_id="rev-1", claimed_locus="p2", offset_unit="UTF8_BYTE"
        )
        self.assertEqual(result.terminal, "LOCATOR_MISMATCH")

    def test_wrong_edition_never_returns_exact(self) -> None:
        result = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1,
            claimed_edition="edition-2", claimed_revision_id="rev-1", claimed_locus="p1", offset_unit="UTF8_BYTE"
        )
        self.assertEqual(result.terminal, "EDITION_MISMATCH")

    def test_wrong_revision_never_returns_exact(self) -> None:
        result = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1,
            claimed_edition="edition-1", claimed_revision_id="rev-2", claimed_locus="p1", offset_unit="UTF8_BYTE"
        )
        self.assertEqual(result.terminal, "REVISION_MISMATCH")

    def test_wrong_offset_unit_never_returns_exact(self) -> None:
        result = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1,
            claimed_edition="edition-1", claimed_revision_id="rev-1", claimed_locus="p1", offset_unit="UNICODE_CODEPOINT"
        )
        self.assertEqual(result.terminal, "OFFSET_UNIT_MISMATCH")

    def test_fuzzy_or_normalized_quote_never_returns_exact(self) -> None:
        result = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1.lower(),
            claimed_edition="edition-1", claimed_revision_id="rev-1", claimed_locus="p1", offset_unit="UTF8_BYTE"
        )
        self.assertEqual(result.terminal, "CITATION_MISMATCH")
        self.assertIsNone(result.raw_span_sha256)

    def test_negative_22_exact_model_supports_stays_candidate(self) -> None:
        verification = verify_exact_citation(
            witness(), SOURCE, span(1), LINE_1,
            claimed_edition="edition-1", claimed_revision_id="rev-1", claimed_locus="p1", offset_unit="UTF8_BYTE"
        )
        bound = attach_citation(argument(), verification)
        self.assertEqual(bound.citation_terminal, "EXACT")
        self.assertEqual(bound.relation_status, "ARGUMENT_RELATION_CANDIDATE")
        with self.assertRaisesRegex(ValueError, "remain candidate"):
            argument(status="SOURCE_EXPLICIT_ARGUMENT_RELATION", producer="MODEL")
        with self.assertRaisesRegex(ValueError, "exact source reconstruction"):
            argument(status="SOURCE_EXPLICIT_ARGUMENT_RELATION", producer="SOURCE_RECONSTRUCTION")

    def test_deterministic_cues_stay_candidate(self) -> None:
        item = argument(producer="DETERMINISTIC")
        self.assertEqual(item.deterministic_cues, ("therefore",))
        self.assertEqual(item.relation_status, "ARGUMENT_RELATION_CANDIDATE")

    def test_m02_sense_is_scoped_and_span_anchored(self) -> None:
        item = ConceptSenseObservation(
            observation_id="sense-1", witness_id="witness-1", span_ids=(span(1).span_id,),
            surface_form="being", gloss="source-local use", scope="witness-1:p1",
            nearby_contrast="non-being", mapping_status="MODEL_PROPOSED_MAPPING",
            provenance_sha256=P,
        )
        self.assertEqual(item.scope, "witness-1:p1")
        with self.assertRaisesRegex(ValueError, "external reference"):
            replace(item, mapping_status="EXTERNAL_REFERENCE_MAPPING")

    def test_m04_preserves_qualification_and_countercontext(self) -> None:
        plan = compile_context_plan(
            witness_id="witness-1", primary_span_id=span(1).span_id,
            qualification_span_ids=(span(2).span_id,), countercontext_span_ids=(span(3).span_id,),
            sibling_span_ids=(Q,), omitted_levels=("corpus", "work"), max_spans=3, token_limit=900,
        )
        self.assertIn(span(2).span_id, plan.selected_span_ids)
        self.assertIn(span(3).span_id, plan.selected_span_ids)
        self.assertNotIn(Q, plan.selected_span_ids)

    def test_m04_fails_when_window_cannot_preserve_required_context(self) -> None:
        with self.assertRaisesRegex(ValueError, "cannot omit"):
            compile_context_plan(
                witness_id="witness-1", primary_span_id=span(1).span_id,
                qualification_span_ids=(span(2).span_id,), countercontext_span_ids=(span(3).span_id,),
                sibling_span_ids=(), omitted_levels=(), max_spans=2, token_limit=500,
            )

    def test_external_reference_requires_frozen_owner_admitted_bytes(self) -> None:
        frozen = FrozenExternalReference(
            reference_id="sep-2026", scheme="SEP", version="2026-01", content_sha256=H,
            license_terms="frozen terms", retrieved_at_utc="2026-01-01T00:00:00Z",
            provenance_sha256=P, owner_admitted=True,
        )
        resolution = ExternalReferenceResolver({frozen.reference_id: frozen}).resolve("sep-2026", scheme="SEP")
        self.assertEqual(resolution.status, "EXTERNAL_REFERENCE")
        self.assertEqual(resolution.content_sha256, H)

    def test_negative_24_unbound_reference_has_no_io_or_mutation(self) -> None:
        resolver = ExternalReferenceResolver({})
        with tempfile.TemporaryDirectory() as directory:
            before = tuple(Path(directory).iterdir())
            with patch("builtins.open", side_effect=AssertionError("no filesystem fetch")), patch(
                "urllib.request.urlopen", side_effect=AssertionError("no network fetch")
            ):
                resolution = resolver.resolve("inpho-missing", scheme="INPHO")
            after = tuple(Path(directory).iterdir())
        self.assertEqual(resolution.status, "EXTERNAL_REFERENCE_UNBOUND")
        self.assertIsNone(resolution.content_sha256)
        self.assertEqual(before, after)

    def test_unadmitted_reference_is_unbound(self) -> None:
        frozen = FrozenExternalReference(
            reference_id="skos-draft", scheme="SKOS", version="draft", content_sha256=H,
            license_terms="terms", retrieved_at_utc="2026-01-01T00:00:00Z",
            provenance_sha256=P, owner_admitted=False,
        )
        result = ExternalReferenceResolver({frozen.reference_id: frozen}).resolve("skos-draft", scheme="SKOS")
        self.assertEqual(result.status, "EXTERNAL_REFERENCE_UNBOUND")

    def test_schemas_strict_and_h4_has_no_forbidden_runtime_surface(self) -> None:
        root = Path(__file__).resolve().parents[1]
        names = (
            "CorpusWitness.schema.v1.json", "PassageCandidate.schema.v1.json",
            "ConceptSenseObservation.schema.v1.json", "ArgumentCandidate.schema.v1.json",
            "ContextPlan.schema.v1.json", "CitationVerification.schema.v1.json",
            "ExternalReferenceResolution.schema.v1.json",
        )
        for name in names:
            schema = json.loads((root / "schemas" / name).read_text(encoding="utf-8"))
            self.assertFalse(schema["additionalProperties"])
        modules = (
            "philosophical_records", "segmentation", "citation", "context_planner", "external_reference"
        )
        source = "".join(
            inspect.getsource(__import__(f"agng_grag_op.membrane.{name}", fromlist=["*"])) for name in modules
        ).lower()
        for token in ("import membrane" + ".py", "neo4j", "deltalake", "query_" + "graph", "subprocess"):
            self.assertNotIn(token, source)


if __name__ == "__main__":
    unittest.main()
