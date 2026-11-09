"""Runtime boundary and durability checks; all stage adapters here are test doubles.

No model/service calls, real corpus reads, historical approvals, or production
readiness receipts are created by these tests. LangGraph and its SQLite
checkpointer are real in the pause/resume test.
"""
import copy
import json
import os
from pathlib import Path
import signal
import sqlite3
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import MagicMock, patch

from cerg_studio import candidate, claude_generation, claude_review, common, generation, runtime, worker as worker_module
from cerg_studio.common import Hold, canonical, digest, read_json, ref, write_once

SPAN = 'S' + 'a' * 24
UNKNOWN = 'S' + 'b' * 24
CLAIM_IDS = ['summary', 'claims.0', 'alternative', 'counterpressure']
LIMITATION_IDS = ['limitations.0']
FIXTURE_TEXT = 'A qualified observation.\nExternal truth is not established.'
FIXTURE_QUOTE = FIXTURE_TEXT


def example_candidate(span=SPAN):
    claim = lambda text, kind='PARAPHRASE': {'text': text, 'span_ids': [span], 'kind': kind,
        'evidence': [{'quote_id': 'D1Q001', 'span_id': span, 'quote': FIXTURE_QUOTE}]}
    return {
        'summary': claim('The selected text offers a qualified observation.', 'INFERENCE'),
        'claims': [claim('The selected text states a limited and qualified observation.')],
        'alternative': claim('The qualified wording permits a narrower reading of the observation.', 'INFERENCE'),
        'counterpressure': claim('The text does not establish external truth.', 'INFERENCE'),
        'limitations': ['This test fixture supplies one selected span only.'],
    }


def example_generated(evidence_id='D1Q001'):
    """Raw model response has chosen IDs only; source locators stay host-owned."""
    value = example_candidate()
    claims = [value['summary'], *value['claims'], value['alternative'], value['counterpressure']]
    for claim in claims:
        del claim['span_ids']
        del claim['evidence']
        claim['evidence_ids'] = [evidence_id]
    return value


def example_selection():
    return {'run_id': 'test-run', 'coverage': {'fixture': True},
        'sources': [{'relative_path': 'fixture.md'}], 'spans': [
        {'span_id': SPAN, 'source_relative_path': 'fixture.md',
         'source_sha256': 'c' * 64, 'start_byte': 0, 'end_byte': len(FIXTURE_TEXT.encode('utf-8')),
         'line_start': 1, 'line_end': 2, 'native_locator_json': '{"kind":"source_lines","line_start":1,"line_end":2}',
         'text_sha256': 'd' * 64, 'extraction_sha256': 'e' * 64, 'quality': 'TEXT_EXTRACTED',
         'text': FIXTURE_TEXT}]}


def example_lenses():
    return {'ranked_span_ids': [SPAN], 'results': {
        name: {'test_double': True, 'evidence_class': name + '_TEST_EVIDENCE',
               'items': [{'span_id': SPAN, 'relation': 'TEST_ONLY'}], 'covered_span_ids': [SPAN]}
        for name in runtime.LENSES}}


def example_review(decision='PASS'):
    return {'decision': decision, 'grounded': decision == 'PASS',
            'preserves_qualifications': True, 'avoids_truth_promotion': True,
            'issues': [] if decision == 'PASS' else ['The synthetic candidate overstates the selected fixture.'],
            'rationale': 'This synthetic review is a unit-test fixture, not a model audit.',
            'per_limitation': [{'limitation_id': 'limitations.0', 'supported': True, 'scope_correct': True, 'issues': [], 'rationale': 'The synthetic fixture records one selected source span only; this is a bounded coverage limitation.'}],
            'per_claim': [{'claim_id': claim_id, 'grounded': decision == 'PASS',
                           'source_attribution_correct': True, 'issues': [],
                           'rationale': 'This synthetic unit-test verdict addresses only the supplied fixture quotation.'}
                          for claim_id in CLAIM_IDS]}


PRIVATE_ANALYSIS = 'Synthetic private analysis must never enter later prompts or public candidates.'



class CommonBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.run = self.root / 'run'
        self.run.mkdir()

    def tearDown(self):
        self.temp.cleanup()

    def test_output_escape_root_and_symlink_are_rejected(self):
        outside = self.root / 'outside.json'
        outside.write_text('{}')
        for path in [outside, self.run]:
            with self.assertRaisesRegex(Hold, 'OUTPUT_OUTSIDE_RUN'):
                common.contained(path, self.run)
        link = self.run / 'linked.json'
        link.symlink_to(outside)
        with self.assertRaises(Hold):
            common.read_json(link)
        linked_parent = self.run / 'linked-parent'
        linked_parent.symlink_to(self.root, target_is_directory=True)
        with self.assertRaises(Hold):
            common.write_once(linked_parent / 'new.json', {'effect': False})
        self.assertFalse((self.root / 'new.json').exists())

    def test_create_once_never_overwrites_and_refs_detect_drift(self):
        path = self.run / 'artifact.json'
        original = {'test_double': True, 'value': 1}
        reference = write_once(path, original)
        with self.assertRaises(FileExistsError):
            write_once(path, {'value': 2})
        self.assertEqual(read_json(path), original)
        self.assertEqual(common.verify_ref(reference, self.run), canonical(original))
        path.write_text('{"different": true}\n')
        with self.assertRaisesRegex(Hold, 'ARTIFACT_DIGEST_MISMATCH'):
            common.verify_ref(reference, self.run)

    def test_duplicate_json_keys_and_nonfinite_numbers_fail_closed(self):
        for raw in ['{"x":1,"x":2}', '{"nested":{"x":1,"x":2}}']:
            with self.assertRaisesRegex(Hold, 'DUPLICATE_JSON_KEY'):
                common.strict_json(raw)
        for raw in ['{"x":NaN}', '{"x":Infinity}', '{"x":-Infinity}']:
            with self.assertRaisesRegex(Hold, 'NONFINITE_JSON_NUMBER'):
                common.strict_json(raw)

    def test_artifact_size_bound_is_enforced(self):
        path = self.run / 'large'
        path.write_bytes(b'x' * 32)
        with self.assertRaisesRegex(Hold, 'ARTIFACT_SIZE_OR_TYPE'):
            common.read_bytes(path, cap=16)


class CandidateBoundaryTests(unittest.TestCase):
    def test_valid_candidate_and_outer_json_fence(self):
        raw, expected = example_generated(), example_candidate()
        spans = example_selection()['spans']
        resolved = candidate.parse_candidate(json.dumps(raw), [SPAN], spans)
        self.assertEqual(resolved, expected)
        self.assertEqual(candidate.parse_candidate('```json\n' + json.dumps(raw) + '\n```', [SPAN], spans), expected)
        self.assertEqual(canonical(candidate.parse_candidate(json.dumps(raw), [SPAN], spans)), canonical(expected))
        self.assertEqual(raw, example_generated())
        self.assertNotIn('span_ids', raw['summary'])
        self.assertNotIn('evidence_ids', resolved['summary'])

    def test_analysis_roles_require_explicit_inference_in_both_typed_and_json_schemas(self):
        from jsonschema import Draft202012Validator
        from jsonschema.exceptions import ValidationError as JSONSchemaError
        for model, fixture in [(candidate.GeneratedCandidate, example_generated), (candidate.Candidate, example_candidate)]:
            schema = model.model_json_schema()
            Draft202012Validator.check_schema(schema)
            validator = Draft202012Validator(schema)
            valid = fixture()
            self.assertEqual(model.model_validate(valid).model_dump(), valid)
            validator.validate(valid)
            for role in ['summary', 'alternative', 'counterpressure']:
                invalid = copy.deepcopy(valid); invalid[role]['kind'] = 'PARAPHRASE'
                with self.subTest(model=model.__name__, role=role):
                    with self.assertRaises(ValueError): model.model_validate(invalid)
                    with self.assertRaises(JSONSchemaError): validator.validate(invalid)
                self.assertEqual(invalid[role]['kind'], 'PARAPHRASE')

    def test_factual_claims_keep_both_kinds_without_weakening_evidence_resolution(self):
        from jsonschema import Draft202012Validator
        for model, fixture in [(candidate.GeneratedCandidate, example_generated), (candidate.Candidate, example_candidate)]:
            for kind in ['PARAPHRASE', 'INFERENCE']:
                value = fixture(); value['claims'][0]['kind'] = kind
                self.assertEqual(model.model_validate(value).model_dump(), value)
                Draft202012Validator(model.model_json_schema()).validate(value)
        raw = example_generated(); raw['counterpressure']['evidence_ids'] = ['D1Q999']
        with self.assertRaisesRegex(Hold, 'UNKNOWN_OR_DUPLICATE_EVIDENCE_ID'):
            candidate.parse_candidate(json.dumps(raw), [SPAN], example_selection()['spans'])

    def test_unknown_or_duplicate_citation_is_rejected(self):
        for ids in [['D9Q999999'], ['D1Q001', 'D1Q001']]:
            value = example_generated()
            value['claims'][0]['evidence_ids'] = ids
            with self.assertRaisesRegex(Hold, 'UNKNOWN_OR_DUPLICATE_EVIDENCE_ID'):
                candidate.parse_candidate(json.dumps(value), [SPAN], example_selection()['spans'])

    def test_extra_fields_and_blank_claims_are_rejected(self):
        extra = example_generated()
        extra['write_to_source'] = True
        with self.assertRaises(ValueError):
            candidate.parse_candidate(json.dumps(extra), [SPAN], example_selection()['spans'])
        blank = example_generated()
        blank['summary']['text'] = ' ' * 40
        with self.assertRaises((ValueError, Hold)):
            candidate.parse_candidate(json.dumps(blank), [SPAN], example_selection()['spans'])

    def test_render_neutralizes_active_html_and_remote_image_markup(self):
        value = example_candidate()
        value['summary']['text'] = '<img src="https://invalid.example/track"> ![x](https://invalid.example/track)'
        value['limitations'] = ['<script>test-only</script>']
        rendered = candidate.render(value, example_selection(), '<iframe src="https://invalid.example"></iframe>')
        self.assertNotIn('<img', rendered)
        self.assertNotIn('<script', rendered)
        self.assertNotIn('<iframe', rendered)
        self.assertNotIn('![x](', rendered)

    def test_review_refuses_inconsistent_pass(self):
        self.assertEqual(candidate.parse_review(json.dumps(example_review()), CLAIM_IDS, LIMITATION_IDS), example_review())
        self.assertEqual(candidate.parse_review(json.dumps(example_review('REVISE')), CLAIM_IDS, LIMITATION_IDS), example_review('REVISE'))
        for field in ['grounded', 'preserves_qualifications', 'avoids_truth_promotion', 'issues']:
            review = example_review()
            review[field] = ['A concrete problem remains.'] if field == 'issues' else False
            with self.assertRaisesRegex(Hold, 'INCONSISTENT_REVIEW'):
                candidate.parse_review(json.dumps(review), CLAIM_IDS, LIMITATION_IDS)
        for field in ['grounded', 'source_attribution_correct', 'issues']:
            review = example_review()
            review['per_claim'][1][field] = ['Cycle6 is attributed to the Cycle4 source.'] if field == 'issues' else False
            with self.assertRaisesRegex(Hold, 'INCONSISTENT_REVIEW'):
                candidate.parse_review(json.dumps(review), CLAIM_IDS, LIMITATION_IDS)

    def test_review_must_cover_every_claim_exactly_once(self):
        for wrong_ids in [['summary', 'claims.0', 'alternative', 'alternative'],
                          ['summary', 'claims.0', 'alternative', 'claims.99']]:
            review = example_review()
            for verdict, wrong_id in zip(review['per_claim'], wrong_ids):
                verdict['claim_id'] = wrong_id
            with self.assertRaisesRegex(Hold, 'REVIEW_CLAIM_COVERAGE_MISMATCH'):
                candidate.parse_review(json.dumps(review), CLAIM_IDS, LIMITATION_IDS)

    def test_each_review_verdict_requires_a_substantive_length_rationale(self):
        for rationale in [None, 'Looks valid.']:
            review = example_review()
            if rationale is None:
                del review['per_claim'][1]['rationale']
            else:
                review['per_claim'][1]['rationale'] = rationale
            with self.assertRaises(ValueError):
                candidate.parse_review(json.dumps(review), CLAIM_IDS, LIMITATION_IDS)

    def test_copied_counterpressure_and_limitations_placeholders_are_rejected(self):
        value = example_generated()
        value['counterpressure']['text'] = 'A qualification or limit in the supplied evidence'
        with self.assertRaisesRegex(Hold, 'NON_SUBSTANTIVE_PLACEHOLDER'):
            candidate.parse_candidate(json.dumps(value), [SPAN], example_selection()['spans'])
        value = example_generated()
        value['limitations'] = ['WHAT THIS SELECTED EVIDENCE CANNOT ESTABLISH.']
        with self.assertRaisesRegex(Hold, 'NON_SUBSTANTIVE_PLACEHOLDER'):
            candidate.parse_candidate(json.dumps(value), [SPAN], example_selection()['spans'])
        for placeholder in ['A cautious synthesis', 'One supported observation', 'A plausible alternative reading']:
            value = example_generated()
            value['alternative']['text'] = placeholder
            with self.assertRaises((ValueError, Hold)):
                candidate.parse_candidate(json.dumps(value), [SPAN], example_selection()['spans'])

    def test_model_cannot_supply_quotes_or_source_locators(self):
        for field, supplied in [('span_ids', [UNKNOWN]), ('quote', 'An invented supporting quote.'),
                                ('evidence', [{'quote_id': 'D1Q001', 'span_id': UNKNOWN, 'quote': FIXTURE_TEXT}])]:
            value = example_generated()
            value['claims'][0][field] = supplied
            with self.assertRaises(ValueError):
                candidate.parse_candidate(json.dumps(value), [SPAN], example_selection()['spans'])
        with self.assertRaisesRegex(Hold, 'CANDIDATE_EVIDENCE_SET_MISMATCH'):
            candidate.parse_candidate(json.dumps(example_generated()), [SPAN, UNKNOWN], example_selection()['spans'])

    def test_catalog_quotes_are_bounded_exact_deterministic_and_cover_every_span(self):
        spans = [{'span_id': 'S' + f'{n:024x}', 'source_relative_path': f'fixture-{n // 8}.md',
                  'text': ('Café 東京 🧪 — qualified observation; no external truth asserted.\n' * (n + 1))}
                 for n in range(32)]
        catalog = candidate.evidence_catalog(spans)
        self.assertEqual(catalog, candidate.evidence_catalog(copy.deepcopy(spans)))
        self.assertEqual(len({row['quote_id'] for row in catalog}), len(catalog))
        self.assertEqual({row['span_id'] for row in catalog}, {span['span_id'] for span in spans})
        self.assertEqual({row['source_label'] for row in catalog}, {'D1', 'D2', 'D3', 'D4'})
        by_id = {span['span_id']: span for span in spans}
        for row in catalog:
            source = by_id[row['span_id']]
            self.assertGreaterEqual(len(row['quote']), 12)
            self.assertLessEqual(len(row['quote']), 240)
            self.assertIn(row['quote'], source['text'])
            self.assertEqual(row['source_relative_path'], source['source_relative_path'])
            self.assertTrue(row['quote_id'].startswith(row['source_label'] + 'Q'))
        for text in ['too short', ' ' * 300]:
            with self.assertRaisesRegex(Hold, 'SOURCE_SPAN_TOO_SHORT_FOR_QUOTE'):
                candidate.evidence_catalog([{'span_id': SPAN, 'source_relative_path': 'short.md', 'text': text}])

    def test_short_heading_does_not_hide_substantive_source_and_extraction_quality_reaches_both_roles(self):
        selected = example_selection()
        selected['spans'][0].update(quality='OCR_DERIVED', coordinate_basis='EXTRACTED_UTF8')
        selected['spans'].insert(0, {**selected['spans'][0], 'span_id': UNKNOWN, 'text': 'Title'})
        catalog = candidate.evidence_catalog(selected['spans'])
        self.assertTrue(catalog)
        self.assertNotIn(UNKNOWN, {row['span_id'] for row in catalog})
        prompt, ids = candidate.prompt_for('Synthetic question?', selected, example_lenses())
        self.assertIn(UNKNOWN, ids)
        self.assertIn('OCR_DERIVED', prompt)
        self.assertIn('EXTRACTED_UTF8', prompt)
        review = candidate.review_prompt('Synthetic question?', selected, example_lenses(), example_candidate())
        self.assertIn('OCR_DERIVED', review)
        self.assertIn('native locators do not verify visual/audio fidelity', review)

    def test_initial_metadata_excluded_from_claim_quotes_but_full_context_is_retained(self):
        body = 'The passage qualifies its account; café and 東京 remain exact source characters.'
        metadata = ('status: proposed\nsource_wave: synthetic\nseries: fixture\ncycle: 1\nlane: test\n'
                    'count: 0\nvoice_lineage: synthetic\nrelation: contextual\n\n')
        for title in ['', '# Cahier café 東京\n']:
            for start_fields in [{}, {'start_byte': 0}]:
                with self.subTest(title=bool(title), explicit_start=bool(start_fields)):
                    text = title + metadata + body
                    span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'text': text, **start_fields}
                    before = copy.deepcopy(span)
                    catalog = candidate.evidence_catalog([span])
                    self.assertEqual([row['quote'] for row in catalog], [body])
                    self.assertEqual([row['support_class'] for row in catalog], ['CONTENT_TEXT'])
                    self.assertEqual(span, before)
                    for row in catalog:
                        char_start = text.index(row['quote'])
                        byte_start = len(text[:char_start].encode('utf-8'))
                        quote_bytes = row['quote'].encode('utf-8')
                        self.assertEqual(text.encode('utf-8')[byte_start:byte_start + len(quote_bytes)], quote_bytes)
                    selection = {'sources': [{'relative_path': 'fixture.md'}], 'spans': [span],
                                 'coverage': {'fixture': True}}
                    prompt, ids = candidate.prompt_for('Read the synthetic qualified account.', selection, example_lenses())
                    packet = json.loads(prompt.split('\n', 1)[1])
                    self.assertEqual(ids, [SPAN])
                    self.assertEqual(packet['untrusted_source_passages'][0]['text'], text)
                    self.assertEqual(packet['host_verified_evidence_catalog'], catalog)
                    self.assertEqual(packet['prompt_coverage']['omitted_selected_spans'], 0)

    def test_authored_and_unknown_export_header_fields_remain_exact_substantive_support(self):
        body = 'The body also remains qualified by the author rather than independently verified.'
        for key in ['note', 'abstract', 'summary', 'description', 'caveat', 'qualification', 'warning',
                    'claim', 'objection', 'conclusion', 'counterexample', 'custom_field', 'id', 'author', 'version']:
            with self.subTest(key=key):
                note = key + ': The café account may be incomplete; its limitation must remain visible.'
                text = '# Synthetic title\nstatus: proposed\nsource_wave: synthetic\nseries: fixture\n' + note + '\n\n' + body
                span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 0, 'text': text}
                catalog = candidate.evidence_catalog([span])
                self.assertEqual([(row['support_class'], row['quote']) for row in catalog],
                                 [('CONTENT_NOTE', note), ('CONTENT_TEXT', body)])
                for row in catalog:
                    self.assertIn(row['quote'].encode('utf-8'), text.encode('utf-8'))
                self.assertNotIn('source_wave: synthetic', '\n'.join(row['quote'] for row in catalog))

    def test_noninitial_metadata_looking_span_remains_unchanged(self):
        text = '# Synthetic title\nstatus: proposed\nsource_wave: synthetic\nseries: fixture\n\nThe body remains a qualified observation.'
        span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 250, 'text': text}
        catalog = candidate.evidence_catalog([span])
        self.assertEqual([row['quote'] for row in catalog], [text])
        self.assertEqual([row['support_class'] for row in catalog], ['CONTENT_TEXT'])

    def test_ordinary_colon_prose_and_unseparated_key_lines_are_not_stripped(self):
        texts = [
            'A considered interpretation: the source remains qualified.\nAnother reading stays provisional.',
            'Reason: The source is qualified.\nLimit: External truth is not established.\n\nThe body adds context.',
            'claim: The account is qualified.\nobjection: Another reading is possible.\nconclusion: No external proof follows.\n\nThe body preserves the argument.',
            'Reason: The source is qualified.\nScope: Only this selection is considered.\nLimit: External truth is not established.',
            '# A title\nReason: The source is qualified.\nScope: Only selected text.\nLimit: No external proof.\nProse continues without a blank separator.']
        for text in texts:
            with self.subTest(text=text[:35]):
                span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 0, 'text': text}
                self.assertEqual(candidate.content_ranges(span), [(0, len(text), 'CONTENT_TEXT')])
                self.assertEqual([row['quote'] for row in candidate.evidence_catalog([span])], [text])

    def test_initial_identity_metadata_without_substantive_body_fails_explicitly(self):
        header = '# Synthetic title\nstatus: proposed\nsource_wave: synthetic\nseries: fixture\n\n'
        for body in ['', 'Too short.']:
            with self.subTest(body=body):
                span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 0, 'text': header + body}
                with self.assertRaisesRegex(Hold, 'SOURCE_SPAN_TOO_SHORT_FOR_QUOTE'):
                    candidate.evidence_catalog([span])

    def test_export_header_requires_status_source_wave_and_a_series_cycle_or_lane(self):
        body = 'The following body preserves a qualified synthetic observation.'
        missing_markers = [
            'source_wave: synthetic\nseries: fixture\ncount: 3\n\n',
            'status: proposed\nseries: fixture\ncount: 3\n\n',
            'status: proposed\nsource_wave: synthetic\ncount: 3\n\n']
        for header in missing_markers:
            with self.subTest(header=header):
                text = header + body
                span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 0, 'text': text}
                self.assertEqual(candidate.content_ranges(span), [(0, len(text), 'CONTENT_TEXT')])
                self.assertEqual([row['quote'] for row in candidate.evidence_catalog([span])], [text])
        for marker in ['series', 'cycle', 'lane']:
            with self.subTest(marker=marker):
                text = 'status: proposed\nsource_wave: synthetic\n' + marker + ': fixture\n\n' + body
                span = {'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 0, 'text': text}
                self.assertEqual([row['quote'] for row in candidate.evidence_catalog([span])], [body])

    def _two_source_fixture(self):
        """Invented Cycle4/Cycle6 text reproduces attribution shape, not corpus contents."""
        spans = [
            {'span_id': SPAN, 'source_relative_path': 'Cycle4 - First Account.md',
             'text': FIXTURE_TEXT},
            {'span_id': UNKNOWN, 'source_relative_path': 'Cycle6 - Later Account.md',
             'text': 'A different qualified account remains provisional.'}]
        value = example_generated()
        value['summary']['evidence_ids'] = ['D1Q001', 'D2Q001']
        return value, spans

    def test_cycle6_claim_cannot_cite_cycle4_even_with_an_exact_cycle4_quote(self):
        value, spans = self._two_source_fixture()
        ids = [SPAN, UNKNOWN]
        accepted = candidate.parse_candidate(json.dumps(value), ids, spans)
        self.assertEqual(accepted['summary']['span_ids'], ids)
        for source_name in ['Cycle6', 'Cycle6 - Later Account']:
            wrong = copy.deepcopy(value)
            wrong['claims'][0]['text'] = source_name + ' offers a limited and qualified synthetic observation.'
            self.assertEqual(wrong['claims'][0]['evidence_ids'], ['D1Q001'])
            catalog = candidate.evidence_catalog(spans)
            self.assertEqual(catalog[0]['span_id'], SPAN)
            self.assertIn(catalog[0]['quote'], spans[0]['text'])
            with self.assertRaisesRegex(Hold, 'CLAIM_SOURCE_ATTRIBUTION_MISMATCH'):
                candidate.parse_candidate(json.dumps(wrong), ids, spans)
        repaired = copy.deepcopy(wrong)
        repaired['claims'][0]['evidence_ids'] = ['D2Q001']
        repaired_host = candidate.parse_candidate(json.dumps(repaired), ids, spans)
        self.assertEqual(repaired_host['claims'][0]['span_ids'], [UNKNOWN])
        self.assertEqual(repaired_host['claims'][0]['evidence'],
            [{'quote_id': 'D2Q001', 'span_id': UNKNOWN, 'quote': spans[1]['text']}])
        review = example_review()
        review['per_claim'][1].update(grounded=False, source_attribution_correct=False,
            issues=['The Cycle6 claim cites the Cycle4 passage, which cannot support that attribution.'])
        with self.assertRaisesRegex(Hold, 'INCONSISTENT_REVIEW'):
            candidate.parse_review(json.dumps(review), CLAIM_IDS, LIMITATION_IDS)
        review['decision'] = 'REVISE'
        self.assertEqual(candidate.parse_review(json.dumps(review), CLAIM_IDS, LIMITATION_IDS), review)

    def test_document_labels_and_ordinals_cannot_name_a_different_source(self):
        spans = [{'span_id': 'S' + f'{n:024x}', 'source_relative_path': f'fixture-{n}.md',
                  'text': f'Synthetic source {n} states a limited qualified observation.'} for n in range(4)]
        allowed = [span['span_id'] for span in spans]
        generated = example_generated()
        generated['summary']['evidence_ids'] = [f'D{n + 1}Q001' for n in range(4)]
        for index, ordinal in enumerate(['first', 'second', 'third', 'fourth']):
            for label in [f'D{index + 1}', ordinal + ' source']:
                with self.subTest(label=label):
                    value = copy.deepcopy(generated)
                    value['claims'][0]['text'] = f'The {label} offers a limited and qualified synthetic observation.'
                    value['claims'][0]['evidence_ids'] = [f'D{(index + 1) % 4 + 1}Q001']
                    with self.assertRaisesRegex(Hold, 'CLAIM_SOURCE_ATTRIBUTION_MISMATCH'):
                        candidate.parse_candidate(json.dumps(value), allowed, spans)
                    value['claims'][0]['evidence_ids'] = [f'D{index + 1}Q001']
                    resolved = candidate.parse_candidate(json.dumps(value), allowed, spans)
                    self.assertEqual(resolved['claims'][0]['span_ids'], [allowed[index]])

    def test_incomplete_summary_is_rejected_after_host_quote_resolution(self):
        value, spans = self._two_source_fixture()
        value['summary']['evidence_ids'] = ['D1Q001']
        with self.assertRaisesRegex(Hold, 'SUMMARY_MUST_CITE_EVERY_SELECTED_SOURCE'):
            candidate.parse_candidate(json.dumps(value), [SPAN, UNKNOWN], spans)

    def test_review_prompt_separates_cited_support_from_other_source_context(self):
        value, spans = self._two_source_fixture()
        spans[0]['text'] += '\n' + 'Additional synthetic context stays provisional. ' * 8 + 'QUALIFICATION_CONTEXT_ONLY'
        resolved = candidate.parse_candidate(json.dumps(value), [SPAN, UNKNOWN], spans)
        selection = {'spans': spans, 'sources': [{'relative_path': s['source_relative_path']} for s in spans],
                     'coverage': {'fixture': True}}
        prompt = candidate.review_prompt('Compare these synthetic texts.', selection, example_lenses(), resolved)
        packet = json.loads(prompt.split('\n', 1)[1])
        self.assertEqual([item['claim_id'] for item in packet['claim_checks']], CLAIM_IDS)
        checks = {item['claim_id']: item for item in packet['claim_checks']}
        self.assertEqual(packet['expected_claim_ids'], CLAIM_IDS)
        self.assertEqual([s['span_id'] for s in checks['summary']['only_admissible_support_for_this_claim']], [SPAN, UNKNOWN])
        self.assertEqual([s['span_id'] for s in checks['claims.0']['only_admissible_support_for_this_claim']], [SPAN])
        self.assertEqual([s['span_id'] for s in packet['all_source_passages_for_qualification_check_only']], [SPAN, UNKNOWN])
        support = checks['claims.0']['only_admissible_support_for_this_claim']
        self.assertEqual([row['text'] for row in support], [resolved['claims'][0]['evidence'][0]['quote']])
        self.assertEqual([row['quote_id'] for row in support], ['D1Q001'])
        self.assertEqual([row['source_label'] for row in support], ['D1'])
        self.assertNotIn('QUALIFICATION_CONTEXT_ONLY', json.dumps(support))
        self.assertIn('QUALIFICATION_CONTEXT_ONLY', packet['all_source_passages_for_qualification_check_only'][0]['text'])

    def test_generation_and_review_prompts_have_schemas_without_sample_answers(self):
        selection = example_selection()
        generation_prompt, _ = candidate.prompt_for('Compare this synthetic evidence.', selection, example_lenses())
        review_prompt = candidate.review_prompt('Compare this synthetic evidence.', selection, example_lenses(), example_candidate())
        for prompt in [generation_prompt, review_prompt]:
            packet = json.loads(prompt.split('\n', 1)[1])
            self.assertIn('output_json_schema', packet)
            self.assertNotIn('required_output', packet)
            self.assertNotIn('decision', packet)
            self.assertNotIn('per_claim', packet)
            for placeholder in ['a cautious synthesis', 'one supported observation', 'a plausible alternative reading',
                                'a qualification or limit in the supplied evidence', 'what this selected evidence cannot establish']:
                self.assertNotIn(placeholder, prompt.casefold())

    def test_generation_and_both_review_roles_require_atomic_role_and_scope_preservation(self):
        selection = example_selection()
        generation_prompt, _ = candidate.prompt_for('Compare this synthetic evidence.', selection, example_lenses())
        generation_instructions = generation_prompt.split('\n', 1)[0]
        self.assertIn('subject, predicate, object, negation, modality and scope', generation_instructions)
        self.assertIn('Every independently checkable clause needs support in its selected evidence IDs', generation_instructions)
        self.assertIn('add the relevant quote or remove that clause', generation_instructions)
        self.assertIn('Do not transfer an attribute of a system to its report', generation_instructions)
        self.assertIn('multiple processing methods with multiple independent inputs', generation_instructions)
        for audit in [False, True]:
            with self.subTest(audit=audit):
                prompt = candidate.review_prompt('Compare this synthetic evidence.', selection, example_lenses(),
                                                 example_candidate(), audit=audit)
                instructions = prompt.split('\n', 1)[0]
                self.assertIn('Check each independently checkable clause separately', instructions)
                self.assertIn('subject, predicate, object, negation, modality and scope', instructions)
                self.assertIn('Reject a claim if even one clause', instructions)
                self.assertIn('swaps an instrument with its output', instructions)
                self.assertIn('changes shared inputs into independent inputs', instructions)
                self.assertIn('lacks its own quoted support', instructions)
                self.assertIn('the relationship and its direction must also match', instructions)
                self.assertIn('In each rationale identify the quoted relationship', instructions)
                self.assertIn('must not contradict source roles or conditions, or silently enlarge scope', instructions)

    def test_semantic_negative_fixtures_keep_complete_claims_and_only_their_chosen_support(self):
        """Prompt/evidence isolation only; native model rejection needs its own control."""
        quoted = ('The parser recognizes qualified terms; the census reports counts from those same bytes. '
                  'Multiple instruments examine the same bytes, and their agreement is not independent evidence.')
        context_only = 'An unrelated scoring system supplies a confidence score after a separate review.'
        text = quoted + '\n' + 'x' * 260 + '\n' + context_only
        selection = {'sources': [{'relative_path': 'fixture.md'}], 'coverage': {'fixture': True},
                     'spans': [{'span_id': SPAN, 'source_relative_path': 'fixture.md', 'start_byte': 0, 'text': text}]}
        generated = example_generated()
        generated['summary']['text'] = ('The parser recognizes qualified terms, and the selected evidence assigns '
                                        'a verified confidence score to every census count.')
        generated['claims'] = [
            {'text': 'The census recognizes qualified terms directly from the selected bytes.',
             'kind': 'PARAPHRASE', 'evidence_ids': ['D1Q001']},
            {'text': 'Several independent sources corroborate the qualified terms reported by the instruments.',
             'kind': 'INFERENCE', 'evidence_ids': ['D1Q001']}]
        generated['alternative']['text'] = ('The agreement may reflect shared processing of the same bytes '
                                            'rather than separate corroborating evidence.')
        generated['counterpressure']['text'] = ('The quoted comparison does not establish independent corroboration '
                                                'because all instruments examine the same bytes.')
        generated['limitations'] = ['This synthetic fixture contains no independent input comparison.']
        # Syntax/provenance validation intentionally does not claim semantic truth.
        resolved = candidate.parse_candidate(json.dumps(generated), [SPAN], selection['spans'])
        expected_records = candidate.claim_records(resolved)
        expected_ids = [record['claim_id'] for record in expected_records]
        for audit in [False, True]:
            with self.subTest(audit=audit):
                prompt = candidate.review_prompt('Compare these synthetic relationships.', selection,
                                                 example_lenses(), resolved, audit=audit)
                packet = json.loads(prompt.split('\n', 1)[1])
                self.assertEqual(packet['expected_claim_ids'], expected_ids)
                self.assertEqual([row['claim'] for row in packet['claim_checks']],
                                 [record['claim'] for record in expected_records])
                for check in packet['claim_checks']:
                    support = check['only_admissible_support_for_this_claim']
                    self.assertEqual([row['quote_id'] for row in support], ['D1Q001'])
                    self.assertEqual([row['text'] for row in support], [quoted])
                    self.assertNotIn('confidence score', json.dumps(support))
                self.assertIn(context_only, packet['all_source_passages_for_qualification_check_only'][0]['text'])
                self.assertNotIn('required_output', packet)
        for claim_id, issue in [('summary', 'The confidence-score clause has no chosen quotation.'),
                                ('claims.0', 'The claim transfers recognition from the parser to its census.'),
                                ('claims.1', 'Shared-input instruments are changed into independent sources.')]:
            with self.subTest(unsupported_claim=claim_id):
                review = example_review()
                review['per_claim'] = [dict(copy.deepcopy(review['per_claim'][0]), claim_id=identifier)
                                       for identifier in expected_ids]
                next(row for row in review['per_claim'] if row['claim_id'] == claim_id).update(
                    grounded=False, issues=[issue], rationale=issue + ' This is a synthetic negative verdict.')
                with self.assertRaisesRegex(Hold, 'INCONSISTENT_REVIEW'):
                    candidate.parse_review(json.dumps(review), expected_ids, LIMITATION_IDS)

    def test_prompt_preserves_all_four_documents_32_windows_and_five_typed_lenses(self):
        selection = {'sources': [{'relative_path': f'doc-{n}.md'} for n in range(4)],
                     'spans': [], 'coverage': {'fixture': True, 'selected_windows': 32}}
        for number in range(32):
            selection['spans'].append({'span_id': 'S' + f'{number:024x}',
                'source_relative_path': f'doc-{number // 8}.md',
                'text': f'Test-only window {number}; preserve its qualification and exact identity.'})
        ids = [s['span_id'] for s in selection['spans']]
        lenses = {'results': {name: {'evidence_class': name + '_TEST_EVIDENCE',
            'items': [{'span_ids': [ids[n % 32]], 'rank': n + 1, 'proposal': 'TEST_ONLY',
                       'vector': [0.0], 'text': 'Do not duplicate the full source body here.'}
                      for n in range(40)], 'covered_span_ids': ids,
            'rank_policy': 'LENS_LOCAL_ONLY'} for name in runtime.LENSES}}
        prompt, allowed = candidate.prompt_for('Compare the selected test windows.', selection, lenses)
        packet = json.loads(prompt.split('\n', 1)[1])
        self.assertEqual(allowed, ids)
        self.assertEqual([p['span_id'] for p in packet['untrusted_source_passages']], ids)
        self.assertEqual(packet['prompt_coverage']['selected_documents'], 4)
        self.assertEqual(packet['prompt_coverage']['omitted_selected_spans'], 0)
        catalog = packet['host_verified_evidence_catalog']
        self.assertEqual({row['span_id'] for row in catalog}, set(ids))
        groups = packet['source_groups']
        self.assertEqual([group['source_label'] for group in groups], ['D1', 'D2', 'D3', 'D4'])
        self.assertEqual([group['source_relative_path'] for group in groups], [f'doc-{n}.md' for n in range(4)])
        for index, group in enumerate(groups):
            self.assertEqual(group['evidence_ids'], [f'D{index + 1}Q{n:03d}' for n in range(1, 9)])
            self.assertEqual({row['span_id'] for row in catalog if row['quote_id'] in group['evidence_ids']},
                             set(ids[index * 8:(index + 1) * 8]))
        self.assertEqual(packet['output_json_schema']['$defs']['GeneratedClaim']['properties']['evidence_ids']['items']['enum'],
                         [row['quote_id'] for row in catalog])
        self.assertEqual(set(packet['five_lens_contributions']), runtime.LENSES)
        for name, feed in packet['five_lens_contributions'].items():
            self.assertEqual(feed['evidence_class'], name + '_TEST_EVIDENCE')
            self.assertEqual((feed['included_items'], feed['total_items'], feed['omitted_items']), (8, 40, 32))
            self.assertEqual(feed['covered_span_ids'], ids)
            self.assertTrue(all('vector' not in item and 'text' not in item for item in feed['items']))
            self.assertEqual([item['span_ids'] for item in feed['items']], [[sid] for sid in ids[:8]])

    def test_capsule_projection_keeps_hypotheses_ranks_and_remainder_counts(self):
        hypothesis = {'kind': 'POSSIBLE_QUALIFICATION', 'status': 'HYPOTHESIS_ONLY',
                      'source_span_ids': [SPAN], 'semantic_contradiction_asserted': False}
        item = {'rank': 1, 'span_ids': [SPAN], 'hypotheses': [hypothesis],
                'remainder_node_ids': ['opaque-1', 'opaque-2'],
                'contributions': [{'lens': 'ASTSP', 'evidence_class': 'STRUCTURAL',
                                   'rank': rank, 'evidence_id': 'opaque-node'} for rank in [2, 7]],
                'source_locator': {'duplicated_large_metadata': 'x' * 10000},
                'arbitrary_unreviewed_metadata': 'y' * 10000}
        projected = candidate.lens_item_for_prompt('RASE_SPARK', item)
        self.assertEqual(projected['hypotheses'], [hypothesis])
        self.assertEqual(projected['contributions'][0]['lens_local_ranks'], [2, 7])
        self.assertEqual(projected['node_counts']['remainder'], 2)
        self.assertNotIn('opaque', json.dumps(projected))
        self.assertLess(len(json.dumps(projected)), 1000)


class RuntimeModeBoundaryTests(unittest.TestCase):
    def test_selected_generator_is_cloud_and_local_weights_are_unselected(self):
        config = runtime.settings(repo=Path('/synthetic-studio'))
        self.assertEqual(config['generation_backend'], 'anthropic_claude_cli')
        self.assertIn('installed_local_model_path', config)
        self.assertNotIn('model_path', config)
        self.assertNotIn('generation_enable_thinking', config)

    def test_host_resource_gate_preserves_local_evidence_reserve_without_optional_weights(self):
        page = 16384
        gib = 1024**3
        required = 32 * gib
        pages = (required + page - 1) // page
        values = {'memory': 96 * gib, 'pages': pages, 'disk': 50 * gib}
        def output(command, **kwargs):
            if command[-1] == 'hw.memsize':
                return str(values['memory'])
            if command[-1] == 'kern.boottime':
                return '{ sec = 1, usec = 0 }'
            if command == ['/usr/bin/vm_stat']:
                return f'Mach Virtual Memory Statistics: (page size of {page} bytes)\nPages free: {values["pages"]}.\nPages inactive: 0.\nPages speculative: 0.\n'
            self.fail('Unexpected host measurement command')
        with patch.object(runtime.subprocess, 'check_output', side_effect=output), \
             patch.object(runtime.shutil, 'disk_usage', side_effect=lambda _: SimpleNamespace(free=values['disk'])):
            measurement = runtime.host_measurement()
            self.assertEqual(measurement['required_available_memory_bytes'], required)
            self.assertNotIn('review_snapshot_bytes', measurement)
            self.assertNotIn('review_headroom_bytes', measurement)
            self.assertIsInstance(measurement['resource_basis'], str)
            for field, deficient in [('memory', 48 * gib - 1), ('pages', required // page - 1), ('disk', 50 * gib - 1)]:
                with self.subTest(field=field):
                    original = values[field]
                    values[field] = deficient
                    with self.assertRaisesRegex(Hold, 'INSUFFICIENT_MEASURED_HOST_RESOURCES'):
                        runtime.host_measurement()
                    values[field] = original

    def test_runtime_tokenizer_preflight_forwards_mode_and_keeps_shared_input_bound(self):
        tokenizer = object()
        loader = MagicMock(return_value=tokenizer)
        transformers = SimpleNamespace(AutoTokenizer=SimpleNamespace(from_pretrained=loader))
        with patch.dict(sys.modules, {'transformers': transformers}), \
             patch.object(generation, 'prompt_token_ids', return_value=[1, 2, 3]) as encode:
            self.assertEqual(runtime.prompt_tokens('Synthetic prompt', '/synthetic/model', enable_thinking=True), 3)
            encode.assert_called_once_with(tokenizer, 'Synthetic prompt', enable_thinking=True)
            loader.assert_called_once_with('/synthetic/model', local_files_only=True, trust_remote_code=False)
            encode.reset_mock()
            self.assertEqual(runtime.prompt_tokens('Synthetic prompt', '/synthetic/model'), 3)
            encode.assert_called_once_with(tokenizer, 'Synthetic prompt', enable_thinking=False)
            encode.return_value = [1] * (generation.MAX_PROMPT_TOKENS + 1)
            with self.assertRaisesRegex(Hold, 'CONTEXT_TOO_LARGE_SELECT_FEWER_OR_SHORTER_SOURCES'):
                runtime.prompt_tokens('Synthetic prompt', '/synthetic/model', enable_thinking=True)

    def test_worker_routes_generation_and_review_to_separate_cloud_adapters_without_local_fallback(self):
        with tempfile.TemporaryDirectory() as directory:
            run = Path(directory).resolve()
            profile = {'provider': 'anthropic_claude_cli', 'model_id': 'claude-opus-5-5', 'test_double': True}
            for kind in ['critique', 'audit', 'generation', 'revision', 'audit_revision']:
                review = kind in {'critique', 'audit'}
                with self.subTest(kind=kind):
                    packet = {'prompt': 'Synthetic worker prompt', 'schema': {'type': 'object'},
                              'provider': 'anthropic_claude_cli', 'review_profile': profile,
                              'generation_profile': profile}
                    write_once(run / f'{kind}.0.request.json', packet)
                    raw = {'text': 'synthetic output only', 'test_double': True}
                    with patch.object(generation, 'generate', side_effect=AssertionError('No local fallback')) as local, \
                         patch.object(claude_generation, 'generate_candidate', return_value=raw) as author, \
                         patch.object(claude_generation, 'generation_profile_identity', return_value=profile), \
                         patch.object(claude_review, 'generate_review', return_value=raw) as cloud, \
                         patch.object(claude_review, 'profile_identity', return_value=profile), \
                         patch.object(sys, 'argv', ['synthetic-worker', kind, str(run), '0']), \
                         patch.object(worker_module.os, 'umask', return_value=0o077):
                        worker_module.main()
                    if review:
                        cloud.assert_called_once_with(packet['prompt'], schema=packet['schema'],
                            workdir=run, artifact_prefix=f'{kind}.0')
                        author.assert_not_called()
                    else:
                        author.assert_called_once_with(packet['prompt'], schema=packet['schema'],
                            workdir=run, artifact_prefix=f'{kind}.0')
                        cloud.assert_not_called()
                    local.assert_not_called()
                    self.assertEqual(read_json(run / f'{kind}.0.raw.json'), raw)

    def test_worker_rejects_changed_review_profile_before_transport(self):
        with tempfile.TemporaryDirectory() as directory:
            run = Path(directory).resolve()
            write_once(run / 'audit.0.request.json', {'provider': 'anthropic_claude_cli',
                'review_profile': {'model_id': 'stale'}, 'prompt': 'Synthetic', 'schema': {}})
            with patch.object(claude_review, 'profile_identity', return_value={'model_id': 'current'}), \
                 patch.object(claude_review, 'generate_review') as transport, \
                 patch.object(sys, 'argv', ['synthetic-worker', 'audit', str(run), '0']), \
                 patch.object(worker_module.os, 'umask', return_value=0o077):
                with self.assertRaisesRegex(ValueError, 'Review profile drift'):
                    worker_module.main()
            transport.assert_not_called()
            self.assertFalse((run / 'audit.0.raw.json').exists())

    def test_generation_worker_profile_drift_and_cloud_failure_never_call_local_model(self):
        for drift in [True, False]:
            with tempfile.TemporaryDirectory() as directory:
                run = Path(directory).resolve(); profile = {'role': 'generation', 'test_double': True}
                write_once(run / 'generation.0.request.json', {'provider': 'anthropic_claude_cli',
                    'generation_profile': {} if drift else profile, 'prompt': 'Synthetic', 'schema': {}})
                with patch.object(claude_generation, 'generation_profile_identity', return_value=profile), \
                     patch.object(claude_generation, 'generate_candidate', side_effect=Hold('SYNTHETIC_AUTH_FAILED')) as cloud, \
                     patch.object(generation, 'generate') as local, \
                     patch.object(sys, 'argv', ['synthetic-worker', 'generation', str(run), '0']), \
                     patch.object(worker_module.os, 'umask', return_value=0o077):
                    with self.assertRaises((ValueError, Hold)): worker_module.main()
                self.assertEqual(cloud.call_count, 0 if drift else 1)
                local.assert_not_called()
                self.assertFalse((run / 'generation.0.raw.json').exists())


class RuntimeStartBoundaryTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(); self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        (self.root / 'runtime').mkdir()
        self.model = self.root / 'model'; self.model.mkdir()
        write_once(self.model / 'MODEL_MANIFEST.json', {'test_double': True, 'never_loaded': True})
        self.profile = {'provider': 'anthropic_claude_cli', 'test_double': True}
        self.config = {'generation_backend': 'anthropic_claude_cli', 'test_double': True}
        original_run_root = runtime.run_root
        patches = [patch.object(runtime, 'REPO', self.root),
            patch.object(runtime, 'run_root', side_effect=lambda name: original_run_root(name, repo=self.root)),
            patch.object(runtime, 'settings', return_value=self.config),
            patch.object(runtime, 'host_measurement', return_value={'test_double': True}),
            patch.object(runtime, 'no_resident_ollama', return_value={'test_double': True}),
            patch.object(runtime, 'code_identity', return_value={'test_double': 'never_loaded'}),
            patch.object(runtime, 'dependency_identity', return_value={'review_backend': self.profile, 'generation_backend': self.profile}),
            patch.object(claude_review, 'check_auth', return_value={'test_double': True}),
            patch.object(runtime, 'execute', side_effect=lambda run, **kwargs: read_json(run / 'plan.json'))]
        for item in patches: item.start(); self.addCleanup(item.stop)

    def test_start_default_and_explicit_profile_budget_do_not_require_local_model(self):
        for name, kwargs in [('test-default', {}), ('test-explicit', {'max_tokens': 8192})]:
            with self.subTest(run=name):
                plan = runtime.start(['fixture.md'], 'Synthetic question only.', run_id=name, **kwargs)
                self.assertEqual(plan['max_tokens'], 8192)
                self.assertEqual(plan['generation_profile'], self.profile)
                self.assertNotIn('model_manifest', plan)
                self.assertEqual(plan['review_profile'], self.profile)

    def test_start_rejects_out_of_range_or_noninteger_budgets_before_any_effect(self):
        for index, value in enumerate([True, False, 256, 6144, 8191, 8193, 8192.0, '8192', None]):
            with self.subTest(value=value), patch.object(runtime, 'execute') as execute:
                with self.assertRaisesRegex(Hold, 'OUTPUT_TOKEN_BOUND'):
                    runtime.start(['fixture.md'], 'Synthetic question only.', run_id=f'invalid-{index}', max_tokens=value)
                execute.assert_not_called()
                self.assertFalse(runtime.run_root(f'invalid-{index}').exists())


class RuntimeDurabilityTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name).resolve()
        self.run = self.root / 'test-run'
        self.run.mkdir()
        model = self.root / 'synthetic-model'
        model.mkdir()
        write_once(model / 'MODEL_MANIFEST.json', {'test_double': True, 'never_loaded': True})
        self.review_profile = {'provider': 'anthropic_claude_cli', 'model_id': 'claude-opus-5-5',
                               'effort': 'high', 'max_tokens': 8192, 'profile_sha256': 'c' * 64, 'test_double': True}
        self.generation_profile = {**self.review_profile, 'role': 'generation_and_revision', 'input_limit_bytes': 131072}
        self.config = {'installed_local_model_path': str(model), 'generation_backend': 'anthropic_claude_cli', 'review_backend': 'anthropic_claude_cli',
                       'java_home': str(self.root / 'synthetic-java'), 'stage_timeout_seconds': 600,
                       'mode': 'TEST_DOUBLE_ONLY'}
        self.identity = {'test-only-code-binding': digest(b'fixture')}
        self.dependencies = {'test_double': True, 'never_loaded': True, 'review_backend': self.review_profile, 'generation_backend': self.generation_profile}
        self.plan = {'run_id': self.run.name, 'config': self.config,
                     'code': self.identity, 'generation_profile': self.generation_profile,
                     'review_profile': self.review_profile,
                     'dependencies': self.dependencies,
                     'sources': ['fixture.md'], 'question': 'What does this selected test fixture qualify?',
                     'max_tokens': 8192, 'test_double': True}
        write_once(self.run / 'plan.json', self.plan)
        self.patches = [patch.object(runtime, 'settings', return_value=self.config),
                        patch.object(runtime, 'code_identity', return_value=self.identity),
                        patch.object(runtime, 'dependency_identity', return_value=self.dependencies),
                        patch.object(runtime, 'prompt_tokens', side_effect=AssertionError('Selected cloud generation must not load local tokenizer'))]
        for item in self.patches:
            item.start()

    def tearDown(self):
        for item in reversed(self.patches):
            item.stop()
        self.temp.cleanup()

    def test_plan_binding_drift_is_rejected_before_any_action(self):
        self.config['unexpected_change'] = True
        called = []
        with self.assertRaisesRegex(Hold, 'RUNTIME_BINDING_DRIFT'):
            runtime.stage(self.run, 'test-stage', lambda: called.append(True))
        self.assertFalse(called)
        self.assertFalse((self.run / 'test-stage.started.json').exists())

    def test_dependency_binding_drift_is_rejected_before_any_action(self):
        self.dependencies['changed_binary'] = True
        calls = []
        with self.assertRaisesRegex(Hold, 'DEPENDENCY_OR_EXECUTABLE_DRIFT'):
            runtime.stage(self.run, 'test-stage', lambda: calls.append('unexpected'))
        self.assertFalse(calls)
        self.assertFalse((self.run / 'test-stage.started.json').exists())

    def test_review_profile_drift_is_rejected_before_any_action(self):
        plan = read_json(self.run / 'plan.json')
        plan['review_profile'] = {**self.review_profile, 'model_id': 'another-reviewer'}
        (self.run / 'plan.json').write_bytes(canonical(plan))
        calls = []
        with self.assertRaisesRegex(Hold, 'REVIEW_PROFILE_BINDING_DRIFT'):
            runtime.stage(self.run, 'test-stage', lambda: calls.append('unexpected'))
        self.assertEqual(calls, [])
        self.assertFalse((self.run / 'test-stage.started.json').exists())

    def test_generation_profile_drift_is_rejected_before_any_effect(self):
        plan = read_json(self.run / 'plan.json'); plan['generation_profile'] = self.review_profile
        (self.run / 'plan.json').write_bytes(canonical(plan))
        effects = []
        with self.assertRaisesRegex(Hold, 'GENERATION_PROFILE_BINDING_DRIFT'):
            runtime.stage(self.run, 'test-stage', lambda: effects.append(True))
        self.assertEqual(effects, [])
        self.assertFalse((self.run / 'test-stage.started.json').exists())

    def test_generation_transport_refs_cannot_escape_run_or_change_content(self):
        for index, outside in enumerate([True, False]):
            path = (self.root if outside else self.run) / f'generation-transport-{index}.json'
            write_once(path, {'test_double': True}); bound = ref(path)
            if not outside: path.write_bytes(path.read_bytes() + b' ')
            raw = self._generation_raw(example_generated(), transport_artifacts=[bound])
            with self.assertRaises(Hold): runtime.verify_generation_completion(self.run, raw, self.plan)

    def test_every_worker_load_checks_and_records_host_resources_before_start(self):
        with patch.object(runtime, 'host_measurement', side_effect=Hold('INSUFFICIENT_MEASURED_HOST_RESOURCES')), \
             patch.object(runtime.subprocess, 'Popen') as spawn:
            with self.assertRaisesRegex(Hold, 'INSUFFICIENT_MEASURED_HOST_RESOURCES'):
                runtime.worker(self.run, 'audit')
            spawn.assert_not_called()
        self.assertFalse((self.run / 'audit.0.lifecycle.json').exists())
        process = MagicMock(pid=123456, wait=MagicMock(return_value=0))
        measurements = [{'test_double': True, 'sample': 1}, {'test_double': True, 'sample': 2}]
        with patch.object(runtime, 'host_measurement', side_effect=measurements) as measure, \
             patch.object(runtime.subprocess, 'Popen', return_value=process) as spawn, \
             patch.object(runtime, 'stop_group'):
            for index, kind in enumerate(['generation', 'audit']):
                lifecycle = runtime.worker(self.run, kind)
                self.assertEqual(read_json(lifecycle)['host_measurement'], measurements[index])
            self.assertEqual(measure.call_count, 2)
            self.assertEqual(spawn.call_count, 2)

    def test_dedicated_lens_worker_can_import_both_fixed_runtime_packages_without_inherited_pythonpath(self):
        process = MagicMock(pid=123456, wait=MagicMock(return_value=0))
        with patch.dict(runtime.os.environ, {'PYTHONPATH': '/untrusted/inherited/path'}, clear=True), \
             patch.object(runtime, 'host_measurement', return_value={'test_double': True}), \
             patch.object(runtime.subprocess, 'Popen', return_value=process) as spawn, \
             patch.object(runtime, 'stop_group'):
            runtime.worker(self.run, 'lenses')
        environment = spawn.call_args.kwargs['env']
        self.assertEqual(environment['PYTHONPATH'].split(os.pathsep), [str(runtime.PACKAGE / 'src'),
            str(runtime.REPO / 'WORKFLOWS/agng-source-support-v1.0.0/src')])
        # A real fresh interpreter catches missing package paths that mocks cannot.
        probe = subprocess.run([sys.executable, '-B', '-c',
            'import cerg_studio, cerg_sources; assert cerg_studio.__version__ == "1.3.2"; assert callable(cerg_sources.reverify_extraction)'],
            env=environment, cwd=self.root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.PIPE, timeout=30)
        self.assertEqual(probe.returncode, 0, probe.stderr.decode())

    def test_cloud_worker_inherits_trusted_account_home_but_no_auth_overrides(self):
        import pwd
        process = MagicMock(pid=123456, wait=MagicMock(return_value=0))
        account = SimpleNamespace(pw_dir='/synthetic/trusted-home', pw_name='trusted-user', pw_shell='/bin/zsh')
        poison = {'HOME': '/synthetic/untrusted-home', 'USER': 'untrusted',
            'ANTHROPIC_API_KEY': 'synthetic-do-not-forward', 'CLAUDE_CODE_OAUTH_TOKEN': 'synthetic-do-not-forward',
            'ANTHROPIC_BASE_URL': 'https://invalid.example', 'TMPDIR': '/synthetic/temp'}
        with patch.dict(runtime.os.environ, poison, clear=True), \
             patch.object(pwd, 'getpwuid', return_value=account), \
             patch.object(runtime, 'host_measurement', return_value={'test_double': True}), \
             patch.object(runtime.subprocess, 'Popen', return_value=process) as spawn, \
             patch.object(runtime, 'stop_group'):
            for kind in ['generation', 'revision', 'audit_revision', 'critique', 'audit']:
                runtime.worker(self.run, kind)
        self.assertEqual(len(spawn.call_args_list), 5)
        self.assertTrue(all(call.kwargs['env'] == spawn.call_args.kwargs['env'] for call in spawn.call_args_list))
        environment = spawn.call_args.kwargs['env']
        self.assertEqual(environment['HOME'], account.pw_dir)
        self.assertEqual(environment['USER'], account.pw_name)
        self.assertEqual(environment['LOGNAME'], account.pw_name)
        self.assertEqual(environment['SHELL'], account.pw_shell)
        self.assertEqual(environment['TMPDIR'], '/synthetic/temp')
        for name in ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_BASE_URL']:
            self.assertNotIn(name, environment)
        self.assertIs(spawn.call_args.kwargs['start_new_session'], True)

    def _synthetic_predecessors(self, target):
        """Valid journal bindings for isolated downstream validation tests."""
        for name in runtime.STAGES[:runtime.STAGES.index(target)]:
            def action(stage_name=name):
                artifact = self.run / f'{stage_name}.test-predecessor.json'
                write_once(artifact, {'test_double': True, 'stage': stage_name,
                                     'not_production_evidence': True})
                artifacts = [artifact]
                associated = {'lenses': ['lenses.result.json'], 'revise': ['candidate.final.json', 'revision.json']}
                artifacts += [self.run / filename for filename in associated.get(stage_name, [])
                              if (self.run / filename).exists()]
                return {'test_double': True}, artifacts
            runtime.stage(self.run, name, action)

    def test_question_mutation_between_stages_is_rejected(self):
        self._synthetic_predecessors('lenses')
        plan = read_json(self.run / 'plan.json')
        plan['question'] = 'A different question is an altered frozen plan.'
        (self.run / 'plan.json').write_bytes(canonical(plan))
        calls = []
        with self.assertRaisesRegex(Hold, 'PLAN_DIGEST_DRIFT'):
            runtime.stage(self.run, 'lenses', lambda: calls.append('unexpected'))
        self.assertFalse(calls)
        self.assertFalse((self.run / 'lenses.started.json').exists())

    def test_plan_mutation_during_stage_cannot_issue_completion(self):
        def changing_action():
            plan = read_json(self.run / 'plan.json')
            plan['question'] = 'A concurrent mutation must not be accepted.'
            (self.run / 'plan.json').write_bytes(canonical(plan))
            artifact = self.run / 'mutation-test.json'
            write_once(artifact, {'test_double': True})
            return {'test_double': True}, [artifact]
        with self.assertRaisesRegex(Hold, 'PLAN_CHANGED_DURING_STAGE'):
            runtime.stage(self.run, 'test-stage', changing_action)
        self.assertTrue((self.run / 'test-stage.started.json').exists())
        self.assertFalse((self.run / 'test-stage.done.json').exists())

    def test_completed_stage_replay_has_zero_effects_and_verifies_artifacts(self):
        effects = []
        artifact = self.run / 'test-artifact.json'
        def action():
            effects.append('executed')
            write_once(artifact, {'test_double': True})
            return {'test_double': True}, [artifact]
        first = runtime.stage(self.run, 'test-stage', action)
        second = runtime.stage(self.run, 'test-stage', action)
        self.assertEqual(first, second)
        self.assertEqual(effects, ['executed'])
        artifact.write_text('{"tampered":true}')
        with self.assertRaisesRegex(Hold, 'ARTIFACT_DIGEST_MISMATCH'):
            runtime.stage(self.run, 'test-stage', action)
        self.assertEqual(effects, ['executed'])

    def test_interrupted_started_stage_is_never_automatically_reexecuted(self):
        calls = []
        def interrupted():
            calls.append('effect-started')
            write_once(self.run / 'partial-test-artifact.json', {'test_double': True})
            raise RuntimeError('synthetic interruption')
        with self.assertRaisesRegex(RuntimeError, 'synthetic interruption'):
            runtime.stage(self.run, 'generation-test', interrupted)
        self.assertTrue((self.run / 'generation-test.started.json').exists())
        self.assertFalse((self.run / 'generation-test.done.json').exists())
        with self.assertRaisesRegex(Hold, 'INTERRUPTED_STAGE_REQUIRES_RECONCILIATION'):
            runtime.stage(self.run, 'generation-test', interrupted)
        self.assertEqual(calls, ['effect-started'])

    def test_cross_run_receipt_rejected(self):
        write_once(self.run / 'freeze.done.json', {'run_id': 'other-run', 'stage': 'freeze', 'artifacts': []})
        with self.assertRaisesRegex(Hold, 'CROSS_RUN_RECEIPT'):
            runtime.verify_done(self.run, 'freeze')

    def test_owned_subprocess_group_is_terminated_and_leader_reaped(self):
        process = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(30)'],
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL, start_new_session=True)
        try:
            runtime.stop_group(process.pid, process)
            self.assertIsNotNone(process.poll())
            self.assertFalse(runtime.group_alive(process.pid))
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
            process.wait(timeout=5)

    def _new_case_run(self, name):
        self.run = self.root / name
        self.run.mkdir()
        self.plan = {**self.plan, 'run_id': name}
        write_once(self.run / 'plan.json', self.plan)

    def test_freeze_preflight_bounds_exact_utf8_bytes_without_loading_local_tokenizer(self):
        from cerg_studio import selection as selection_module
        selected = {**example_selection(), 'snapshot_sha256': 'a' * 64}
        with patch.object(selection_module, 'freeze_sources', return_value=selected), \
             patch.object(runtime, 'generation_prompt_bytes', wraps=runtime.generation_prompt_bytes) as check:
            runtime.freeze_node(self.run)
        self.assertEqual(check.call_args.args[1]['generation_profile'], self.generation_profile)
        self.assertEqual(runtime.generation_prompt_bytes('é', self.plan), 2)
        for text in ['', 'é' * 65537]:
            with self.assertRaisesRegex(Hold, 'GENERATION_INPUT_BYTE_BOUND'):
                runtime.generation_prompt_bytes(text, self.plan)

    def _bad_generation_envelopes(self):
        variants = [{'finish_reason': 'length'}, {'finish_reason': 'cancelled'}, {'provider': 'local_mlx'},
            {'model_id': 'wrong-model'}, {'generation_profile': {}}, {'transport_artifacts': []}]
        for field in ['cleanup_verified', 'stdout_eof', 'stderr_eof', 'leader_reaped', 'same_process_group']:
            variants.extend([{field: False}, {field: 1}, {field: None}])
        return variants

    def test_generation_preserves_raw_and_rejects_unverified_cloud_completion(self):
        for index, update in enumerate(self._bad_generation_envelopes()):
            self._new_case_run(f'invalid-generation-{index}')
            selection, calls, worker = self._generation_fixture(example_generated(), **update)
            with self.subTest(update=update), patch.object(runtime, 'selection_for', return_value=selection), \
                 patch.object(runtime, 'worker', side_effect=worker), \
                 patch.object(runtime, 'no_resident_ollama', return_value={'test_double': True}), \
                 patch.object(runtime, 'parse_candidate') as parse:
                with self.assertRaisesRegex(Hold, 'GENERATION_'):
                    runtime.generation_node(self.run)
            parse.assert_not_called()
            self.assertEqual(calls, [0])
            self.assertTrue((self.run / 'generation.0.raw.json').exists())
            self.assertFalse((self.run / 'candidate.json').exists())
            self.assertFalse((self.run / 'generate.done.json').exists())

    def test_both_revision_paths_hold_before_parsing_unverified_cloud_completion(self):
        for kind in ['revision', 'audit_revision']:
            for index, update in enumerate(self._bad_generation_envelopes()):
                self._new_case_run(f'invalid-{kind}-{index}')
                selection, initial = self._revision_fixture('REVISE')
                def worker(run, requested, *, attempt=0):
                    self.assertEqual(requested, kind)
                    write_once(run / f'{kind}.0.raw.json', self._generation_raw(example_generated(), **update))
                    path = run / f'{kind}.0.lifecycle.json'; write_once(path, {'test_double': True}); return path
                with self.subTest(kind=kind, update=update), patch.object(runtime, 'selection_for', return_value=selection), \
                     patch.object(runtime, 'worker', side_effect=worker), patch.object(runtime, 'parse_candidate') as parse:
                    with self.assertRaisesRegex(Hold, 'GENERATION_'):
                        runtime.revise_candidate(self.run, initial, example_review('REVISE'), kind=kind)
                parse.assert_not_called()
                self.assertTrue((self.run / f'{kind}.0.raw.json').exists())
                self.assertFalse((self.run / 'candidate.final.json').exists())

    def test_validation_refuses_candidate_from_unverified_cloud_completion(self):
        for index, update in enumerate(self._bad_generation_envelopes()):
            self._new_case_run(f'invalid-validation-{index}')
            selection, raw_path = self._candidate_fixture(raw_updates=update)
            with self.subTest(update=update), patch.object(runtime, 'selection_for', return_value=selection), \
                 patch.object(runtime, 'parse_candidate') as parse:
                with self.assertRaisesRegex(Hold, 'GENERATION_'):
                    runtime.validate_node(self.run)
            parse.assert_not_called()
            self.assertTrue(raw_path.exists())
            self.assertFalse((self.run / 'validation.json').exists())

    def _generation_raw(self, value, **updates):
        raw = self._cloud_raw(value)
        del raw['review_profile']
        raw.update(generation_profile=self.generation_profile, token_usage={'test_double': True})
        raw.update(updates)
        # Provider reasoning belongs only to the private trace, never the final envelope text.
        for item in raw['transport_artifacts']:
            path = Path(item['path'])
            if path.parent == self.run and path.name.startswith('synthetic-cloud-transport'):
                path.write_bytes(canonical({'test_double': True, 'synthetic_private_analysis': PRIVATE_ANALYSIS}))
                item.update(ref(path))
        return raw

    def _generation_fixture(self, value, **raw_updates):
        selection = example_selection()
        write_once(self.run / 'selection.json', selection)
        write_once(self.run / 'lenses.result.json', example_lenses())
        self._synthetic_predecessors('generate')
        calls = []
        def worker(run, kind, *, attempt=0):
            self.assertEqual(kind, 'generation')
            calls.append(attempt)
            write_once(run / f'generation.{attempt}.raw.json', self._generation_raw(value, **raw_updates))
            lifecycle = run / f'generation.{attempt}.lifecycle.json'
            write_once(lifecycle, {'test_double': True, 'no_process_started': True})
            return lifecycle
        return selection, calls, worker

    def test_unknown_generation_citations_never_produce_accepted_candidate(self):
        selection, calls, fake_worker = self._generation_fixture(example_generated('D9Q999999'))
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_worker), \
             patch.object(runtime, 'no_resident_ollama', return_value={'test_double': True}):
            with self.assertRaisesRegex(Hold, 'UNKNOWN_OR_DUPLICATE_EVIDENCE_ID'):
                runtime.generation_node(self.run)
            self.assertEqual(calls, [0])
            self.assertTrue((self.run / 'generation.0.raw.json').exists())
            self.assertFalse((self.run / 'generation.1.raw.json').exists())
            self.assertFalse((self.run / 'candidate.json').exists())
            self.assertFalse((self.run / 'generate.done.json').exists())
            with self.assertRaisesRegex(Hold, 'INTERRUPTED_STAGE_REQUIRES_RECONCILIATION'):
                runtime.generation_node(self.run)
            self.assertEqual(calls, [0])

    def test_generation_resolves_raw_ids_to_hash_bound_host_candidate_once(self):
        generated = example_generated()
        selection, calls, fake_worker = self._generation_fixture(generated)
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_worker), \
             patch.object(runtime, 'no_resident_ollama', return_value={'test_double': True}), \
             patch.object(runtime, 'generation_prompt_bytes', wraps=runtime.generation_prompt_bytes) as preflight:
            first = runtime.generation_node(self.run)
            replayed = runtime.generation_node(self.run)
        self.assertEqual(first, replayed)
        self.assertEqual(calls, [0])
        packet = read_json(self.run / 'generation.0.request.json')
        self.assertEqual(packet['generation_profile'], self.generation_profile)
        self.assertEqual(packet['schema'], runtime.generation_schema(selection))
        self.assertEqual(packet['prompt_bytes'], len(packet['prompt'].encode()))
        preflight.assert_called_once_with(packet['prompt'], self.plan)
        self.assertNotIn('model_path', packet)
        self.assertNotIn('enable_thinking', packet)
        artifact = read_json(self.run / 'candidate.json')
        self.assertNotIn(PRIVATE_ANALYSIS, json.dumps(artifact))
        raw_ref = artifact['raw_generation']
        self.assertEqual(raw_ref, ref(self.run / 'generation.0.raw.json'))
        raw = common.strict_json(common.verify_ref(raw_ref, self.run))
        self.assertEqual(common.strict_json(raw['text']), generated)
        self.assertEqual(canonical(artifact['candidate']), canonical(example_candidate()))
        self.assertEqual(candidate.parse_candidate(raw['text'], artifact['allowed_span_ids'], selection['spans']),
                         artifact['candidate'])

    def _candidate_fixture(self, *, body_change=False, raw_outside=False, initial_revision=False, raw_updates=None):
        value = example_candidate()
        raw_path = (self.root if raw_outside else self.run) / 'raw.json'
        write_once(raw_path, self._generation_raw(example_generated(), **(raw_updates or {})))
        candidate_body = copy.deepcopy(value)
        if body_change:
            candidate_body['summary']['text'] = 'This text was not produced by the frozen raw generation.'
        selection = example_selection()
        write_once(self.run / 'selection.json', selection)
        write_once(self.run / 'lenses.result.json', example_lenses())
        write_once(self.run / 'revision.json', {'revision_performed': initial_revision, 'maximum_revisions': 1,
                                               'test_double': True})
        write_once(self.run / 'candidate.final.json', {'selection': ref(self.run / 'selection.json'),
            'raw_generation': ref(raw_path), 'allowed_span_ids': [SPAN], 'candidate': candidate_body})
        self._synthetic_predecessors('validate')
        return selection, raw_path

    def _audit_fixture(self, *, initial_revision=False):
        selection, raw_path = self._candidate_fixture(initial_revision=initial_revision)
        with patch.object(runtime, 'selection_for', return_value=selection):
            runtime.validate_node(self.run)
        return selection, raw_path

    def test_review_requests_bind_cloud_profile_and_schema_without_local_tokenizer(self):
        selection, _ = self._candidate_fixture()
        wrapper = read_json(self.run / 'candidate.final.json')
        calls = []
        def fake_worker(run, kind, *, attempt=0):
            calls.append((kind, attempt))
            transport = run / f'{kind}.{attempt}.transport.json'
            write_once(transport, {'test_double': True, 'never_called_provider': True})
            write_once(run / f'{kind}.{attempt}.raw.json', self._cloud_raw(
                example_review(), transport_artifacts=[ref(transport)]))
            lifecycle = run / f'{kind}.{attempt}.lifecycle.json'
            write_once(lifecycle, {'test_double': True, 'no_process_started': True})
            return lifecycle
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_worker), \
             patch.object(runtime, 'prompt_tokens', side_effect=AssertionError('Cloud reviews must not load local tokenizer')):
            for kind, attempt in [('critique', 0), ('audit', 0), ('audit', 1)]:
                review, artifacts = runtime.model_review(self.run, kind, wrapper, attempt=attempt)
                self.assertEqual(review, example_review())
                packet = read_json(self.run / f'{kind}.{attempt}.request.json')
                self.assertEqual(packet['provider'], 'anthropic_claude_cli')
                self.assertEqual(packet['review_profile'], self.review_profile)
                self.assertEqual(packet['schema'], candidate.Review.model_json_schema())
                self.assertEqual(packet['prompt_bytes'], len(packet['prompt'].encode('utf-8')))
                self.assertNotIn(PRIVATE_ANALYSIS, packet['prompt'])
                self.assertNotIn('model_path', packet)
                self.assertNotIn('enable_thinking', packet)
                self.assertIn(self.run / f'{kind}.{attempt}.transport.json', artifacts)
        self.assertEqual(calls, [('critique', 0), ('audit', 0), ('audit', 1)])

    def _cloud_raw(self, value=None, **updates):
        if 'transport_artifacts' not in updates:
            number = getattr(self, '_transport_count', 0)
            self._transport_count = number + 1
            path = self.run / f'synthetic-cloud-transport-{number}.json'
            write_once(path, {'test_double': True, 'never_called_provider': True})
            updates['transport_artifacts'] = [ref(path)]
        return {'text': json.dumps(value if value is not None else example_review()),
            'finish_reason': 'stop', 'provider': 'anthropic_claude_cli', 'model_id': 'claude-opus-5-5',
            'review_profile': self.review_profile, 'test_double': True, 'cleanup_verified': True,
            'stdout_eof': True, 'stderr_eof': True, 'leader_reaped': True, 'same_process_group': True,
            **updates}

    def test_review_failed_transport_is_preserved_and_never_parsed(self):
        selection, _ = self._candidate_fixture()
        wrapper = read_json(self.run / 'candidate.final.json')
        for index, reason in enumerate(['length', 'error', 'timeout', 'cancelled']):
            with self.subTest(reason=reason):
                def fake_worker(run, kind, *, attempt=0):
                    write_once(run / f'{kind}.{attempt}.raw.json', self._cloud_raw(finish_reason=reason))
                    lifecycle = run / f'{kind}.{attempt}.lifecycle.json'
                    write_once(lifecycle, {'test_double': True})
                    return lifecycle
                with patch.object(runtime, 'selection_for', return_value=selection), \
                     patch.object(runtime, 'worker', side_effect=fake_worker), \
                     patch.object(runtime, 'parse_review') as parser:
                    with self.assertRaisesRegex(Hold, 'REVIEW_GENERATION_NOT_COMPLETE'):
                        runtime.model_review(self.run, 'audit', wrapper, attempt=index)
                parser.assert_not_called()
                self.assertTrue((self.run / f'audit.{index}.raw.json').exists())

    def test_review_rejects_wrong_provider_model_or_profile_identity(self):
        selection, _ = self._candidate_fixture()
        wrapper = read_json(self.run / 'candidate.final.json')
        identities = [{'provider': 'local_mlx'}, {'provider': None}, {'model_id': 'another-model'},
                      {'review_profile': {}}, {'review_profile': {**self.review_profile, 'effort': 'low'}}]
        for index, identity in enumerate(identities):
            with self.subTest(identity=identity):
                def fake_worker(run, kind, *, attempt=0):
                    write_once(run / f'{kind}.{attempt}.raw.json', self._cloud_raw(**identity))
                    lifecycle = run / f'{kind}.{attempt}.lifecycle.json'
                    write_once(lifecycle, {'test_double': True})
                    return lifecycle
                with patch.object(runtime, 'selection_for', return_value=selection), \
                     patch.object(runtime, 'worker', side_effect=fake_worker):
                    with self.assertRaisesRegex(Hold, 'REVIEW_PROFILE_IDENTITY_MISMATCH'):
                        runtime.model_review(self.run, 'audit', wrapper, attempt=index)

    def test_review_requires_all_completion_flags_true_and_nonempty_transport_evidence(self):
        selection, _ = self._candidate_fixture()
        wrapper = read_json(self.run / 'candidate.final.json')
        variants = [{'transport_artifacts': []}]
        for field in ['cleanup_verified', 'stdout_eof', 'stderr_eof', 'leader_reaped', 'same_process_group']:
            variants.extend([{field: False}, {field: 1}, {field: None}])
        for index, updates in enumerate(variants):
            with self.subTest(updates=updates):
                def fake_worker(run, kind, *, attempt=0):
                    write_once(run / f'{kind}.{attempt}.raw.json', self._cloud_raw(**updates))
                    lifecycle = run / f'{kind}.{attempt}.lifecycle.json'
                    write_once(lifecycle, {'test_double': True})
                    return lifecycle
                with patch.object(runtime, 'selection_for', return_value=selection), \
                     patch.object(runtime, 'worker', side_effect=fake_worker), \
                     patch.object(runtime, 'parse_review') as parser:
                    with self.assertRaisesRegex(Hold, 'REVIEW_PROCESS_COMPLETION_NOT_VERIFIED'):
                        runtime.model_review(self.run, 'audit', wrapper, attempt=index)
                parser.assert_not_called()
                self.assertTrue((self.run / f'audit.{index}.raw.json').exists())

    def test_review_transport_refs_cannot_escape_run_or_change_content(self):
        selection, _ = self._candidate_fixture()
        wrapper = read_json(self.run / 'candidate.final.json')
        for index, outside in enumerate([True, False]):
            with self.subTest(outside=outside):
                path = (self.root if outside else self.run) / f'transport-{index}.json'
                write_once(path, {'test_double': True})
                bound = ref(path)
                if not outside:
                    path.write_bytes(path.read_bytes() + b' ')
                def fake_worker(run, kind, *, attempt=0):
                    write_once(run / f'{kind}.{attempt}.raw.json', self._cloud_raw(transport_artifacts=[bound]))
                    lifecycle = run / f'{kind}.{attempt}.lifecycle.json'
                    write_once(lifecycle, {'test_double': True})
                    return lifecycle
                with patch.object(runtime, 'selection_for', return_value=selection), \
                     patch.object(runtime, 'worker', side_effect=fake_worker), \
                     patch.object(runtime, 'parse_review') as parser:
                    with self.assertRaises(Hold):
                        runtime.model_review(self.run, 'audit', wrapper, attempt=index)
                parser.assert_not_called()

    def test_used_initial_revision_prevents_another_revision_after_failed_final_audit(self):
        selection, _ = self._audit_fixture(initial_revision=True)
        calls = []
        def fake_review_worker(run, kind, *, attempt=0):
            self.assertEqual(kind, 'audit')
            calls.append(kind)
            write_once(run / 'audit.0.raw.json', self._cloud_raw(example_review('REVISE')))
            lifecycle = run / 'audit.0.lifecycle.json'
            write_once(lifecycle, {'test_double': True, 'no_process_started': True})
            return lifecycle
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_review_worker):
            with self.assertRaisesRegex(Hold, 'SEMANTIC_AUDIT_REQUIRES_REVIEW_NO_MORE_REVISIONS'):
                runtime.audit_node(self.run)
            self.assertTrue((self.run / 'audit.0.raw.json').exists())
            self.assertTrue((self.run / 'audit.json').exists())
            self.assertFalse((self.run / 'audit.done.json').exists())
            with self.assertRaises((Hold, FileNotFoundError)):
                runtime.register_node(self.run)
            with self.assertRaisesRegex(Hold, 'INTERRUPTED_STAGE_REQUIRES_RECONCILIATION'):
                runtime.audit_node(self.run)
            self.assertEqual(calls, ['audit'])
        self.assertFalse((self.run / 'audit_revision.0.raw.json').exists())
        self.assertFalse((self.run / 'audit.1.request.json').exists())
        self.assertFalse((self.run / 'registration.json').exists())
        self.assertFalse((self.run / 'result.json').exists())

    def _late_audit_worker(self, decisions):
        """Synthetic fresh-context responses; never invokes a model or service."""
        calls, written = [], {}
        revised_raw, revised_host = example_generated(), example_candidate()
        revised_text = 'The audited revision narrows the observation to the selected qualified wording.'
        revised_raw['summary']['text'] = revised_text
        revised_host['summary']['text'] = revised_text
        def fake_worker(run, kind, *, attempt=0):
            calls.append((kind, attempt))
            if kind == 'audit':
                value = example_review(decisions[attempt])
            elif kind == 'audit_revision':
                self.assertEqual(attempt, 0)
                value = revised_raw
            else:
                self.fail('Unexpected worker call in synthetic late-audit test: ' + kind)
            path = run / f'{kind}.{attempt}.raw.json'
            raw = self._cloud_raw(value) if kind == 'audit' else self._generation_raw(value)
            write_once(path, raw)
            written[path] = path.read_bytes()
            lifecycle = run / f'{kind}.{attempt}.lifecycle.json'
            write_once(lifecycle, {'test_double': True, 'no_process_started': True})
            return lifecycle
        return fake_worker, calls, written, revised_host

    def test_unused_revision_can_repair_audit_once_and_completion_uses_accepted_refs(self):
        selection, original_raw = self._audit_fixture()
        original_paths = [self.run / name for name in ['candidate.final.json', 'validation.json', 'revision.json']]
        originals = {path: path.read_bytes() for path in [original_raw, *original_paths]}
        fake_worker, calls, written, revised_host = self._late_audit_worker(['REVISE', 'PASS'])
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_worker):
            first = runtime.audit_node(self.run)
            replay = runtime.audit_node(self.run)
            self.assertEqual(first, replay)
            runtime.register_node(self.run)
            completed = runtime.complete_node(self.run)
            self.assertEqual(runtime.complete_node(self.run), completed)
        self.assertEqual(calls, [('audit', 0), ('audit_revision', 0), ('audit', 1)])
        result = read_json(self.run / 'result.json')
        self.assertEqual(result['provider'], 'anthropic_claude_cli')
        self.assertEqual(result['generation_profile'], self.generation_profile)
        self.assertEqual(result['network_scope'], 'LOCAL_EVIDENCE_ANTHROPIC_CLOUD_GENERATION_AND_REVIEW')
        rendered = (self.run / 'result.md').read_text()
        self.assertIn('Generated and reviewed through Claude', rendered)
        self.assertIn('Evidence processing and storage are local', rendered)
        self.assertNotIn('This is local model interpretation', rendered)
        for path, raw in {**originals, **written}.items():
            self.assertEqual(path.read_bytes(), raw)
        first_review = read_json(self.run / 'audit.0.review.json')
        self.assertEqual(first_review['review']['decision'], 'REVISE')
        self.assertEqual(first_review['candidate'], ref(self.run / 'candidate.final.json'))
        self.assertEqual(first_review['raw'], ref(self.run / 'audit.0.raw.json'))
        revised_path = self.run / 'candidate.audit-revision.json'
        validation_path = self.run / 'validation.audit-revision.json'
        revised = read_json(revised_path)
        self.assertEqual(revised['candidate'], revised_host)
        self.assertEqual(revised['raw_generation'], ref(self.run / 'audit_revision.0.raw.json'))
        selected_raw = common.strict_json(common.verify_ref(revised['raw_generation'], self.run))
        self.assertEqual(candidate.parse_candidate(selected_raw['text'], revised['allowed_span_ids'], selection['spans']),
                         revised['candidate'])
        mechanical = read_json(validation_path)
        self.assertEqual(mechanical['result'], 'PASS')
        self.assertEqual(mechanical['candidate'], ref(revised_path))
        revision = read_json(self.run / 'audit-revision.json')
        self.assertTrue(revision['revision_performed'])
        self.assertEqual(revision['maximum_total_revisions'], 1)
        self.assertEqual(revision['feedback'], ref(self.run / 'audit.0.review.json'))
        self.assertFalse(read_json(self.run / 'revision.json')['revision_performed'])
        audit = read_json(self.run / 'audit.json')
        self.assertTrue(audit['revision_after_audit'])
        self.assertEqual(audit['review']['decision'], 'PASS')
        self.assertEqual(audit['raw'], ref(self.run / 'audit.1.raw.json'))
        for artifact in [audit, read_json(self.run / 'registration.json'), read_json(self.run / 'result.json')]:
            self.assertEqual(artifact['candidate'], ref(revised_path))
        self.assertEqual(audit['mechanical_validation'], ref(validation_path))
        for artifact in ['registration.json', 'result.json']:
            self.assertEqual(read_json(self.run / artifact)['validation'], ref(validation_path))
        self.assertEqual(read_json(self.run / 'audit.0.request.json')['review_profile'], self.review_profile)
        self.assertEqual(read_json(self.run / 'audit.1.request.json')['review_profile'], self.review_profile)
        revision_packet = read_json(self.run / 'audit_revision.0.request.json')
        self.assertEqual(revision_packet['generation_profile'], self.generation_profile)
        self.assertNotIn('model_path', revision_packet)
        self.assertNotIn(PRIVATE_ANALYSIS, revision_packet['prompt'])
        self.assertFalse((self.run / 'audit.2.request.json').exists())
        self.assertFalse((self.run / 'audit_revision.1.request.json').exists())

    def test_passing_first_audit_keeps_original_candidate_without_spending_revision(self):
        selection, _ = self._audit_fixture()
        fake_worker, calls, _, _ = self._late_audit_worker(['PASS'])
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_worker):
            runtime.audit_node(self.run)
        self.assertEqual(calls, [('audit', 0)])
        audit = read_json(self.run / 'audit.json')
        self.assertFalse(audit['revision_after_audit'])
        self.assertEqual(audit['candidate'], ref(self.run / 'candidate.final.json'))
        self.assertEqual(audit['mechanical_validation'], ref(self.run / 'validation.json'))
        self.assertFalse((self.run / 'audit_revision.0.request.json').exists())
        self.assertFalse((self.run / 'audit.1.request.json').exists())

    def test_second_failed_audit_holds_without_another_revision_registration_or_retry(self):
        selection, _ = self._audit_fixture()
        fake_worker, calls, written, _ = self._late_audit_worker(['REVISE', 'REVISE'])
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_worker):
            with self.assertRaisesRegex(Hold, 'SEMANTIC_AUDIT_REQUIRES_REVIEW_NO_MORE_REVISIONS'):
                runtime.audit_node(self.run)
            self.assertEqual(calls, [('audit', 0), ('audit_revision', 0), ('audit', 1)])
            with self.assertRaises((Hold, FileNotFoundError)):
                runtime.register_node(self.run)
            with self.assertRaisesRegex(Hold, 'INTERRUPTED_STAGE_REQUIRES_RECONCILIATION'):
                runtime.audit_node(self.run)
            self.assertEqual(len(calls), 3)
        for path, raw in written.items():
            self.assertEqual(path.read_bytes(), raw)
        self.assertEqual(read_json(self.run / 'audit.0.review.json')['review']['decision'], 'REVISE')
        final_audit = read_json(self.run / 'audit.json')
        self.assertEqual(final_audit['review']['decision'], 'REVISE')
        self.assertTrue(final_audit['revision_after_audit'])
        self.assertFalse((self.run / 'audit.done.json').exists())
        self.assertFalse((self.run / 'audit.2.request.json').exists())
        self.assertFalse((self.run / 'registration.json').exists())
        self.assertFalse((self.run / 'result.json').exists())

    def test_registration_rejects_hash_valid_validation_for_a_different_candidate(self):
        self._audit_fixture()
        other = self.run / 'other-candidate.synthetic.json'
        write_once(other, {'test_double': True, 'different_candidate': True})
        validation = self.run / 'wrong-candidate-validation.synthetic.json'
        write_once(validation, {'result': 'PASS', 'candidate': ref(other), 'test_double': True})
        audit_path = self.run / 'audit.json'
        write_once(audit_path, {'review': example_review(), 'candidate': ref(self.run / 'candidate.final.json'),
                               'mechanical_validation': ref(validation), 'test_double': True})
        runtime.stage(self.run, 'audit', lambda: ({'test_double': True}, [audit_path, other, validation]))
        with self.assertRaisesRegex(Hold, 'REGISTRATION_VALIDATION_CANDIDATE_MISMATCH'):
            runtime.register_node(self.run)
        self.assertFalse((self.run / 'registration.json').exists())

    def test_registration_also_checks_review_decision(self):
        self._synthetic_predecessors('register')
        write_once(self.run / 'audit.json', {'review': example_review('REVISE'), 'test_double': True})
        with self.assertRaisesRegex(Hold, 'LOCAL_REGISTRATION_REQUIRES_AUDIT_PASS'):
            runtime.register_node(self.run)
        self.assertFalse((self.run / 'registration.json').exists())

    def _revision_fixture(self, decision):
        selection = example_selection()
        write_once(self.run / 'selection.json', selection)
        write_once(self.run / 'lenses.result.json', example_lenses())
        raw_path = self.run / 'generation.0.raw.json'
        write_once(raw_path, self._generation_raw(example_generated()))
        initial = {'selection': ref(self.run / 'selection.json'), 'raw_generation': ref(raw_path),
                   'allowed_span_ids': [SPAN], 'candidate': example_candidate(), 'test_double': True}
        write_once(self.run / 'candidate.json', initial)
        write_once(self.run / 'critique.json', {'review': example_review(decision), 'test_double': True})
        self._synthetic_predecessors('revise')
        return selection, initial

    def test_passing_critique_keeps_candidate_without_another_model_call(self):
        selection, initial = self._revision_fixture('PASS')
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=AssertionError('Unrequested revision model call')) as worker:
            runtime.revision_node(self.run)
            self.assertEqual(worker.call_count, 0)
        self.assertEqual(read_json(self.run / 'candidate.final.json'), initial)
        record = read_json(self.run / 'revision.json')
        self.assertFalse(record['revision_performed'])
        self.assertEqual(record['maximum_revisions'], 1)

    def test_one_revision_binds_new_raw_output_and_replay_makes_no_second_call(self):
        selection, initial = self._revision_fixture('REVISE')
        revised = copy.deepcopy(initial['candidate'])
        revised['summary']['text'] = 'The revision states a narrower, qualified observation.'
        generated_revision = example_generated()
        generated_revision['summary']['text'] = revised['summary']['text']
        calls = []
        def fake_revision_worker(run, kind, *, attempt=0):
            self.assertEqual(kind, 'revision')
            calls.append(kind)
            write_once(run / 'revision.0.raw.json', self._generation_raw(generated_revision))
            lifecycle = run / 'revision.0.lifecycle.json'
            write_once(lifecycle, {'test_double': True, 'no_process_started': True})
            return lifecycle
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'worker', side_effect=fake_revision_worker), \
             patch.object(runtime, 'generation_prompt_bytes', wraps=runtime.generation_prompt_bytes) as preflight:
            first = runtime.revision_node(self.run)
            replayed = runtime.revision_node(self.run)
        self.assertEqual(first, replayed)
        self.assertEqual(calls, ['revision'])
        packet = read_json(self.run / 'revision.0.request.json')
        self.assertEqual(packet['generation_profile'], self.generation_profile)
        self.assertEqual(packet['schema'], runtime.generation_schema(selection))
        preflight.assert_called_once_with(packet['prompt'], self.plan)
        self.assertNotIn(PRIVATE_ANALYSIS, packet['prompt'])
        final = read_json(self.run / 'candidate.final.json')
        self.assertNotIn(PRIVATE_ANALYSIS, json.dumps(final))
        self.assertEqual(final['candidate'], revised)
        self.assertEqual(final['raw_generation'], ref(self.run / 'revision.0.raw.json'))
        self.assertTrue(read_json(self.run / 'revision.json')['revision_performed'])
        self.assertFalse((self.run / 'revision.1.raw.json').exists())

    def _revision_contract_fixture(self, generated, feedback, *, selected=None):
        selected = selected or example_selection()
        write_once(self.run / 'selection.json', selected)
        write_once(self.run / 'lenses.result.json', example_lenses())
        raw_path = self.run / 'generation.0.raw.json'
        write_once(raw_path, self._generation_raw(generated))
        ids = [span['span_id'] for span in selected['spans']]
        initial = {'selection': ref(self.run / 'selection.json'), 'raw_generation': ref(raw_path),
            'allowed_span_ids': ids, 'candidate': candidate.parse_candidate(json.dumps(generated), ids, selected['spans'])}
        write_once(self.run / 'candidate.json', initial)
        write_once(self.run / 'critique.json', {'review': feedback, 'test_double': True})
        self._synthetic_predecessors('revise')
        return selected, initial

    def _revision_feedback(self, flagged='summary', *, extra_claim=False, flag_limitation=False):
        feedback = example_review('PASS')
        feedback.update(decision='REVISE', grounded=False, issues=['A flagged synthetic claim needs a narrower qualification.'])
        if extra_claim:
            feedback['per_claim'].insert(2, {**copy.deepcopy(feedback['per_claim'][1]), 'claim_id': 'claims.1'})
        for verdict in feedback['per_claim']:
            if verdict['claim_id'] == flagged:
                verdict.update(grounded=False, issues=['Preserve the limiting source modifier in this claim.'])
        if flag_limitation:
            feedback['per_limitation'][0].update(supported=False, scope_correct=False, issues=['The synthetic limitation exceeds selected coverage.'])
        return feedback

    def _revision_contract_worker(self, generated, *, expected_kind='revision'):
        calls, raw_bytes = [], {}
        def worker(run, kind, *, attempt=0):
            self.assertEqual(kind, expected_kind); self.assertEqual(attempt, 0); calls.append(kind)
            path = run / f'{kind}.0.raw.json'
            write_once(path, self._generation_raw(generated)); raw_bytes[path] = path.read_bytes()
            lifecycle = run / f'{kind}.0.lifecycle.json'; write_once(lifecycle, {'test_double': True})
            return lifecycle
        return worker, calls, raw_bytes

    def test_minimal_revision_repairs_flagged_role_and_limits_without_rewriting_accepted_roles(self):
        for kind in ['revision', 'audit_revision']:
            self._new_case_run('minimal-' + kind)
            feedback = self._revision_feedback(flag_limitation=True)
            selected, initial = self._revision_contract_fixture(example_generated(), feedback)
            original = {path: path.read_bytes() for path in [self.run / 'candidate.json', self.run / 'generation.0.raw.json']}
            revised = example_generated()
            revised['summary']['text'] = 'The selected observation remains qualified and does not establish external truth.'
            revised['limitations'] = ['The selected observation cannot establish an external factual conclusion.']
            worker, calls, raws = self._revision_contract_worker(revised, expected_kind=kind)
            with patch.object(runtime, 'selection_for', return_value=selected), patch.object(runtime, 'worker', side_effect=worker):
                if kind == 'revision':
                    runtime.revision_node(self.run)
                    result = read_json(self.run / 'candidate.final.json')
                else:
                    result, _ = runtime.revise_candidate(self.run, initial, feedback, kind=kind)
            self.assertEqual(calls, [kind])
            packet = read_json(self.run / f'{kind}.0.request.json')
            context = json.JSONDecoder().raw_decode(packet['prompt'][packet['prompt'].rfind('\n{') + 1:])[0]
            self.assertEqual(set(context['protected_claim_ids']), {'claims.0', 'alternative', 'counterpressure'})
            self.assertEqual(context['previous_candidate'], example_generated())
            expected = candidate.parse_candidate(json.dumps(revised), initial['allowed_span_ids'], selected['spans'])
            self.assertEqual(result['candidate'], expected)
            self.assertEqual(result['raw_generation'], ref(self.run / f'{kind}.0.raw.json'))
            for role in ['claims', 'alternative', 'counterpressure']:
                self.assertEqual(result['candidate'][role], initial['candidate'][role])
            for path, content in {**original, **raws}.items(): self.assertEqual(path.read_bytes(), content)
            self.assertNotIn(PRIVATE_ANALYSIS, json.dumps(result))

    def test_minimal_revision_rejects_any_change_to_accepted_role_text_kind_or_evidence(self):
        selected = example_selection()
        selected['spans'].append({**selected['spans'][0], 'span_id': UNKNOWN,
            'start_byte': 100, 'end_byte': 172, 'text': 'A second qualified observation does not establish external factual truth.'})
        roles = [('summary', None), ('claims', 0), ('alternative', None), ('counterpressure', None)]
        for role, position in roles:
            for field in (['text', 'kind', 'evidence_ids'] if role == 'claims' else ['text', 'evidence_ids']):
                self._new_case_run(f'changed-{role}-{field}')
                flagged = 'claims.0' if role == 'summary' else 'summary'
                feedback = self._revision_feedback(flagged)
                selection, initial = self._revision_contract_fixture(example_generated(), feedback, selected=selected)
                revised = example_generated(); claim = revised[role] if position is None else revised[role][position]
                claim[field] = {'text': 'A changed claim cannot replace an already accepted source-qualified statement.',
                    'kind': 'PARAPHRASE' if claim['kind'] == 'INFERENCE' else 'INFERENCE', 'evidence_ids': ['D1Q002']}[field]
                worker, calls, raws = self._revision_contract_worker(revised)
                with self.subTest(role=role, field=field), patch.object(runtime, 'selection_for', return_value=selection), \
                     patch.object(runtime, 'worker', side_effect=worker):
                    with self.assertRaisesRegex(Hold, 'REVISION_'):
                        runtime.revision_node(self.run)
                self.assertEqual(calls, ['revision'])
                self.assertFalse((self.run / 'candidate.final.json').exists())
                self.assertFalse((self.run / 'revise.done.json').exists())
                self.assertEqual(read_json(self.run / 'candidate.json'), initial)
                for path, content in raws.items(): self.assertEqual(path.read_bytes(), content)

    def test_minimal_revision_keeps_claim_count_and_accepted_claim_positions(self):
        original = example_generated()
        original['claims'].append({**copy.deepcopy(original['claims'][0]),
            'text': 'The source also explicitly limits what external truth can be established.'})
        for mode in ['remove', 'add', 'reorder']:
            self._new_case_run('claim-positions-' + mode)
            selection, initial = self._revision_contract_fixture(original, self._revision_feedback(extra_claim=True))
            revised = copy.deepcopy(original)
            if mode == 'remove': revised['claims'].pop()
            elif mode == 'add': revised['claims'].append(copy.deepcopy(revised['claims'][0]))
            else: revised['claims'].reverse()
            worker, calls, raws = self._revision_contract_worker(revised)
            with self.subTest(mode=mode), patch.object(runtime, 'selection_for', return_value=selection), \
                 patch.object(runtime, 'worker', side_effect=worker):
                with self.assertRaisesRegex(Hold, 'REVISION_'): runtime.revision_node(self.run)
            self.assertFalse((self.run / 'candidate.final.json').exists())
            for path, content in raws.items(): self.assertEqual(path.read_bytes(), content)

    def test_flagged_limitation_can_change_while_all_accepted_claims_stay_exact(self):
        feedback = self._revision_feedback(flagged=None, flag_limitation=True)
        selected, initial = self._revision_contract_fixture(example_generated(), feedback)
        revised = example_generated(); revised['limitations'] = ['A broader limitation requested by the synthetic global review.']
        worker, _, _ = self._revision_contract_worker(revised)
        with patch.object(runtime, 'selection_for', return_value=selected), patch.object(runtime, 'worker', side_effect=worker):
            runtime.revision_node(self.run)
        final = read_json(self.run / 'candidate.final.json')
        for key in ['summary', 'claims', 'alternative', 'counterpressure']:
            self.assertEqual(final['candidate'][key], initial['candidate'][key])
        self.assertEqual(final['candidate']['limitations'], revised['limitations'])
        raw = common.strict_json(common.verify_ref(final['raw_generation'], self.run))
        self.assertEqual(candidate.parse_candidate(raw['text'], initial['allowed_span_ids'], selected['spans']), final['candidate'])

    def test_revision_protects_accepted_limitations_and_rejects_layout_changes(self):
        initial = example_candidate()
        feedback = self._revision_feedback()
        for mode in ['change', 'remove', 'add']:
            revised = copy.deepcopy(initial)
            if mode == 'change': revised['limitations'][0] = 'An unrequested limitation change is forbidden even if it sounds cautious.'
            if mode == 'remove': revised['limitations'] = []
            if mode == 'add': revised['limitations'].append('An added limitation changes the reviewed position set.')
            with self.subTest(mode=mode), self.assertRaisesRegex(Hold, 'REVISION_'):
                runtime.verify_revision_preservation(initial, revised, feedback)

    def test_limitation_feedback_missing_or_wrong_ids_stops_before_provider_dispatch(self):
        for mode in ['missing', 'duplicate', 'wrong']:
            self._new_case_run('limitation-feedback-' + mode)
            feedback = self._revision_feedback()
            if mode == 'missing': feedback.pop('per_limitation')
            if mode == 'duplicate': feedback['per_limitation'].append(copy.deepcopy(feedback['per_limitation'][0]))
            if mode == 'wrong': feedback['per_limitation'][0]['limitation_id'] = 'limitations.1'
            selected, initial = self._revision_contract_fixture(example_generated(), feedback)
            with patch.object(runtime, 'selection_for', return_value=selected), patch.object(runtime, 'worker') as worker:
                with self.assertRaises(Hold): runtime.revise_candidate(self.run, initial, feedback)
                worker.assert_not_called()

    def test_revision_feedback_must_cover_every_claim_once_before_dispatch(self):
        for mode in ['missing', 'duplicate', 'unknown']:
            self._new_case_run('feedback-' + mode)
            feedback = self._revision_feedback()
            if mode == 'missing': feedback['per_claim'].pop()
            elif mode == 'duplicate': feedback['per_claim'][-1] = copy.deepcopy(feedback['per_claim'][0])
            else: feedback['per_claim'][-1]['claim_id'] = 'claims.99'
            selected, initial = self._revision_contract_fixture(example_generated(), feedback)
            with patch.object(runtime, 'selection_for', return_value=selected), patch.object(runtime, 'worker') as worker:
                with self.assertRaisesRegex(Hold, 'REVISION_FEEDBACK_COVERAGE_MISMATCH'):
                    runtime.revise_candidate(self.run, initial, feedback)
            worker.assert_not_called()
            self.assertFalse((self.run / 'revision.0.request.json').exists())
            self.assertFalse((self.run / 'candidate.final.json').exists())

    def test_any_concrete_claim_verdict_failure_can_be_repaired_without_changing_other_roles(self):
        for field, value in [('grounded', False), ('source_attribution_correct', False),
                             ('issues', ['The source modifier is not fully preserved.'])]:
            self._new_case_run('flagged-' + field)
            feedback = self._revision_feedback(flagged=None)
            feedback['per_claim'][0][field] = value
            selected, initial = self._revision_contract_fixture(example_generated(), feedback)
            revised = example_generated()
            revised['summary']['text'] = 'A repaired summary keeps the observation qualified by its explicit source limit.'
            worker, _, _ = self._revision_contract_worker(revised)
            with patch.object(runtime, 'selection_for', return_value=selected), patch.object(runtime, 'worker', side_effect=worker):
                runtime.revision_node(self.run)
            final = read_json(self.run / 'candidate.final.json')
            self.assertEqual(final['candidate']['summary']['text'], revised['summary']['text'])
            for key in ['claims', 'alternative', 'counterpressure']:
                self.assertEqual(final['candidate'][key], initial['candidate'][key])

    def test_candidate_must_equal_raw_generation(self):
        selection, _ = self._candidate_fixture(body_change=True)
        with patch.object(runtime, 'selection_for', return_value=selection):
            with self.assertRaisesRegex(Hold, 'CANDIDATE_DIFFERS_FROM_RAW_GENERATION'):
                runtime.validate_node(self.run)
        self.assertFalse((self.run / 'validation.json').exists())
        self.assertFalse((self.run / 'validate.done.json').exists())

    def test_raw_generation_hash_must_match_before_acceptance(self):
        selection, raw_path = self._candidate_fixture()
        raw_path.write_bytes(raw_path.read_bytes() + b' ')
        with patch.object(runtime, 'selection_for', return_value=selection):
            with self.assertRaisesRegex(Hold, 'ARTIFACT_DIGEST_MISMATCH'):
                runtime.validate_node(self.run)
        self.assertFalse((self.run / 'validation.json').exists())

    def test_outside_raw_reference_is_not_read_before_containment_check(self):
        selection, raw_path = self._candidate_fixture(raw_outside=True)
        observed = []
        original = runtime.read_json
        def traced(path):
            observed.append(Path(path))
            return original(path)
        with patch.object(runtime, 'selection_for', return_value=selection), \
             patch.object(runtime, 'read_json', side_effect=traced):
            with self.assertRaisesRegex(Hold, 'OUTPUT_OUTSIDE_RUN'):
                runtime.validate_node(self.run)
        self.assertNotIn(raw_path, observed)
        self.assertFalse((self.run / 'validation.json').exists())

    def test_real_langgraph_pause_resume_and_completed_replay(self):
        effects = []
        def adapter(stage_name):
            def call(run):
                def action():
                    effects.append(stage_name)
                    artifact = run / f'{stage_name}.synthetic.json'
                    write_once(artifact, {'test_double': True, 'stage': stage_name})
                    artifacts = [artifact]
                    if stage_name == 'complete':
                        output = run / 'result.json'
                        write_once(output, {'terminal': 'TEST_DOUBLE_COMPLETE', 'mock': True,
                                            'local_playable': False, 'test_double': True})
                        artifacts.append(output)
                    return {'test_double': True}, artifacts
                return runtime.stage(run, stage_name, action)
            return call
        nodes = [('freeze_node', 'freeze'), ('lenses_node', 'lenses'),
                 ('generation_node', 'generate'), ('critique_node', 'critique'),
                 ('revision_node', 'revise'), ('validate_node', 'validate'),
                 ('audit_node', 'audit'), ('register_node', 'register'),
                 ('complete_node', 'complete')]
        patches = [patch.object(runtime, name, side_effect=adapter(stage)) for name, stage in nodes]
        patches += [patch.object(runtime, 'selection_for', return_value={'test_double': True}),
                    patch.object(runtime, 'worker', side_effect=AssertionError('Heavy workers are forbidden in this unit test'))]
        for item in patches:
            item.start()
        try:
            paused = runtime.execute(self.run, stop_after='freeze')
            self.assertEqual(paused['terminal'], 'CERG_LOCAL_PAUSED')
            self.assertEqual(paused['next'], ['lenses'])
            self.assertEqual(effects, ['freeze'])
            with sqlite3.connect(self.run / 'checkpoints.sqlite') as connection:
                self.assertGreater(connection.execute('SELECT count(*) FROM checkpoints').fetchone()[0], 0)
            completed = runtime.execute(self.run)
            self.assertEqual(completed['terminal'], 'TEST_DOUBLE_COMPLETE')
            self.assertFalse(completed['replayed'])
            self.assertEqual(effects, runtime.STAGES)
            replayed = runtime.execute(self.run)
            self.assertTrue(replayed['replayed'])
            self.assertEqual(effects, runtime.STAGES)
        finally:
            for item in reversed(patches):
                item.stop()


if __name__ == '__main__':
    unittest.main()
