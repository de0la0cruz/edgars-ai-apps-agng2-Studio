"""Synthetic limitation-contract tests. No Claude, source scan, or model calls."""
import copy
import json
import unittest

from cerg_studio import candidate, claude_review, runtime
from cerg_studio.common import Hold, canonical, strict_json
from test_claude_review import trace_messages, repaired_trace_messages, encode_trace

CLAIMS = ['summary', 'claims.0', 'claims.1', 'alternative', 'counterpressure']
LIMITS = ['limitations.0', 'limitations.1', 'limitations.2']


def fixtures():
    spans = [
        {'span_id': 'S'+'a'*24, 'source_relative_path': 'Cycle4.md', 'start_byte': 0, 'end_byte': 180,
         'text': 'The first selected source describes a bounded synthetic method and expressly leaves external effectiveness unverified.'},
        {'span_id': 'S'+'b'*24, 'source_relative_path': 'SPARK06.md', 'start_byte': 0, 'end_byte': 180,
         'text': 'SPARK06 body: This selected section states a concrete conditional method. It applies only when the stated comparison condition holds.'},
    ]
    catalog = candidate.evidence_catalog(spans)
    by_source = {row['source_relative_path']: row for row in catalog}
    def claim(ids, kind='INFERENCE'):
        evidence = [{k: row[k] for k in ('quote_id', 'span_id', 'quote')} for row in ids]
        return {'text': 'These synthetic passages describe a bounded method and retain explicit source qualifications.',
                'kind': kind, 'span_ids': [row['span_id'] for row in ids], 'evidence': evidence}
    first, second = by_source['Cycle4.md'], by_source['SPARK06.md']
    value = {'summary': claim([first, second]), 'claims': [claim([first], 'PARAPHRASE'), claim([second], 'PARAPHRASE')],
             'alternative': claim([first]), 'counterpressure': claim([second]),
             'limitations': [
                 'The selected evidence does not establish external effectiveness beyond this synthetic sample.',
                 'SPARK02 through SPARK10 have no selected body text, so their content is unknown.',
                 'Extraction failure prevented access to the remainder because some extracted bytes were not selected.']}
    selection = {'sources': [{'relative_path': 'Cycle4.md'}, {'relative_path': 'SPARK06.md'}], 'spans': spans,
                 'coverage': {'scope': 'EXPLICIT_SELECTED_DOCUMENTS_ONLY', 'selected_windows': 2,
                     'files': [{'source_relative_path': 'SPARK06.md', 'selected_windows': 1,
                         'selected_bytes': 180, 'omitted_bytes': 820, 'extracted_bytes': 1000,
                         'extraction_coverage_json': json.dumps({'complete_text_extraction': True, 'omissions': [], 'blocks': 6})}]}}
    lenses = {'results': {'REGISTRY': {'evidence_class': 'LEXICAL_OCCURRENCE', 'items': []}}}
    return value, selection, lenses


def review(revise=False):
    value = {'decision': 'REVISE' if revise else 'PASS', 'grounded': True,
             'preserves_qualifications': True, 'avoids_truth_promotion': True,
             'issues': ['Two limitations contradict selected text or confuse coverage scopes.'] if revise else [],
             'rationale': 'This synthetic review checks each claim and each limitation against the selected evidence.',
             'per_claim': [{'claim_id': key, 'grounded': True, 'source_attribution_correct': True, 'issues': [],
                 'rationale': 'The selected exact quotation preserves this synthetic claim and its qualified scope.'} for key in CLAIMS],
             'per_limitation': [{'limitation_id': key, 'supported': True, 'scope_correct': True, 'issues': [],
                 'rationale': 'The selected text and separate coverage axes support this bounded synthetic limitation.'} for key in LIMITS]}
    if revise:
        value['per_limitation'][1].update(supported=False,
            issues=['SPARK06 body is selected, contradicting the blanket SPARK02 through SPARK10 absence claim.'],
            rationale='The selected SPARK06 body supplies a counterexample to the claimed unavailable range; its presence is explicit in the supplied passage.')
        value['per_limitation'][2].update(scope_correct=False,
            issues=['Omitted selection bytes are not an extraction failure; extraction coverage records completion.'],
            rationale='The coverage records completed text extraction and no parser omissions, while 820 bytes were not selected. The limitation incorrectly attributes selection omission to extraction failure.')
    return value


class LimitationContractTests(unittest.TestCase):
    def test_review_requires_exact_ordered_limitation_coverage(self):
        self.assertEqual(candidate.parse_review(json.dumps(review()), CLAIMS, LIMITS), review())
        for mutation in ('missing_field', 'empty', 'missing_row', 'duplicate', 'extra', 'reordered', 'wrong_id'):
            value = review()
            if mutation == 'missing_field': del value['per_limitation']
            elif mutation == 'empty': value['per_limitation'] = []
            elif mutation == 'missing_row': value['per_limitation'].pop()
            elif mutation == 'duplicate': value['per_limitation'][1] = copy.deepcopy(value['per_limitation'][0])
            elif mutation == 'extra': value['per_limitation'].append({**value['per_limitation'][0], 'limitation_id': 'limitations.3'})
            elif mutation == 'reordered': value['per_limitation'].reverse()
            else: value['per_limitation'][1]['limitation_id'] = 'limitations.5'
            with self.subTest(mutation=mutation), self.assertRaises((ValueError, Hold)):
                candidate.parse_review(json.dumps(value), CLAIMS, LIMITS)

    def test_global_pass_rejects_negative_limitation_even_when_all_five_claims_pass(self):
        for field, bad in [('supported', False), ('scope_correct', False), ('issues', ['The selected body contradicts this limitation.'])]:
            value = review(); value['per_limitation'][1][field] = bad
            self.assertTrue(all(row['grounded'] for row in value['per_claim']))
            with self.subTest(field=field), self.assertRaisesRegex(Hold, 'INCONSISTENT_REVIEW'):
                candidate.parse_review(json.dumps(value), CLAIMS, LIMITS)
        self.assertEqual(candidate.parse_review(json.dumps(review(True)), CLAIMS, LIMITS)['decision'], 'REVISE')

    def test_review_packet_exposes_selected_range_counterexample_and_separate_coverage(self):
        value, selection, lenses = fixtures()
        prompt = candidate.review_prompt('Compare bounded synthetic evidence.', selection, lenses, value, audit=True)
        packet = strict_json(prompt.split('\n', 1)[1])
        self.assertEqual(packet['expected_claim_ids'], CLAIMS)
        self.assertEqual(packet['expected_limitation_ids'], LIMITS)
        self.assertEqual(packet['limitation_checks'], candidate.limitation_records(value))
        passages = packet['all_source_passages_for_qualification_check_only']
        self.assertTrue(any('SPARK06 body:' in row['text'] for row in passages))
        scope = packet['limitation_coverage']; file = scope['files'][0]
        self.assertTrue(scope['selection_omission_is_not_extraction_failure'])
        self.assertEqual(file['omitted_bytes'], 820)
        self.assertEqual(file['extraction_coverage'], {'complete_text_extraction': True, 'omissions': [], 'blocks': 6})
        self.assertIn('Check ranges and enumerations element by element', prompt)
        self.assertIn('Never infer extraction failure', prompt)
        self.assertIn('ALL selected passages', prompt)
        negative = review(True)
        for index in (1, 2):
            pretended_pass = copy.deepcopy(negative); pretended_pass.update(decision='PASS', issues=[])
            with self.subTest(index=index), self.assertRaisesRegex(Hold, 'INCONSISTENT_REVIEW'):
                candidate.parse_review(json.dumps(pretended_pass), CLAIMS, LIMITS)

    def test_generation_prompt_requires_scope_faithfulness_without_sample_answer(self):
        _, selection, lenses = fixtures()
        prompt, ids = candidate.prompt_for('Compare bounded synthetic evidence.', selection, lenses)
        packet = strict_json(prompt.split('\n', 1)[1])
        self.assertEqual(len(ids), 2)
        self.assertIn('Limitations are factual scope claims', prompt)
        self.assertIn('omitted selection bytes do not imply failed extraction', prompt)
        self.assertIn('limitation_coverage', packet)
        self.assertNotIn('per_limitation', packet)

    def test_protected_limitations_are_exact_and_bad_feedback_fails_closed(self):
        value, _, _ = fixtures(); feedback = review(True)
        self.assertEqual(candidate.protected_limitation_ids(value, feedback), ['limitations.0'])
        for bad in ({}, {'per_limitation': None}, {'per_limitation': [None]}):
            with self.assertRaises(Hold): candidate.protected_limitation_ids(value, bad)
        for transform in ('missing', 'duplicate', 'reordered'):
            bad = copy.deepcopy(feedback)
            if transform == 'missing': bad['per_limitation'].pop()
            elif transform == 'duplicate': bad['per_limitation'][1] = copy.deepcopy(bad['per_limitation'][0])
            else: bad['per_limitation'].reverse()
            with self.assertRaises(Hold): candidate.protected_limitation_ids(value, bad)

    def test_limitation_only_revision_preserves_all_claims_and_accepted_limitations(self):
        previous, _, _ = fixtures(); feedback = review(True); revised = copy.deepcopy(previous)
        revised['limitations'][1] = 'The selected SPARK06 body does not establish the content of other unselected series members.'
        revised['limitations'][2] = 'The analysis covers selected windows only; 820 extracted bytes are outside the supplied selection.'
        self.assertEqual(runtime.protected_revision_roles(previous, feedback), CLAIMS)
        runtime.verify_revision_preservation(previous, revised, feedback)
        altered = copy.deepcopy(revised); altered['limitations'][0] += ' Changed accepted text.'
        with self.assertRaisesRegex(Hold, 'REVISION_CHANGED_ACCEPTED_LIMITATION'):
            runtime.verify_revision_preservation(previous, altered, feedback)
        altered = copy.deepcopy(revised); altered['claims'][0]['text'] += ' Changed accepted claim.'
        with self.assertRaisesRegex(Hold, 'REVISION_CHANGED_ACCEPTED_ROLE'):
            runtime.verify_revision_preservation(previous, altered, feedback)
        for operation in ('drop', 'append', 'swap_accepted'):
            altered = copy.deepcopy(revised)
            if operation == 'drop': altered['limitations'].pop()
            elif operation == 'append': altered['limitations'].append('An extra limitation is not authorized.')
            else: altered['limitations'][0], altered['limitations'][1] = altered['limitations'][1], altered['limitations'][0]
            with self.subTest(operation=operation), self.assertRaises(Hold):
                runtime.verify_revision_preservation(previous, altered, feedback)


class LimitationFormatterTests(unittest.TestCase):
    profile = {'budget_usd_list': 2, 'test_double': True}

    def test_transport_refuses_missing_duplicate_extra_or_reordered_limitation_ids(self):
        for mode in ('missing', 'duplicate', 'reordered', 'extra_id'):
            messages = trace_messages(); value = review()
            if mode == 'missing': del value['per_limitation']
            elif mode == 'duplicate': value['per_limitation'][1] = copy.deepcopy(value['per_limitation'][0])
            elif mode == 'reordered': value['per_limitation'].reverse()
            else: value['per_limitation'][-1]['limitation_id'] = 'limitations.5'
            messages[1]['message']['content'][-1]['input'] = value
            messages[-1]['structured_output'] = copy.deepcopy(value)
            with self.subTest(mode=mode), self.assertRaises((ValueError, Hold)):
                claude_review._validate_response(encode_trace(messages), self.profile)

    def test_formatter_cannot_change_typed_limitation_findings_positions_or_rationale(self):
        for field, changed in [('supported', False), ('scope_correct', False), ('issues', ['Typed limitation issue must survive.']),
                               ('rationale', 'A different typed rationale must not disappear in a formatter-only correction.'),
                               ('limitation_id', 'limitations.1')]:
            messages = repaired_trace_messages()
            messages[1]['message']['content'][-1]['input']['per_limitation'][0][field] = changed
            with self.subTest(field=field), self.assertRaisesRegex(Hold, 'CLAUDE_FORMAT_REPAIR_CHANGED_LIMITATION_VERDICT'):
                claude_review._validate_response(encode_trace(messages), self.profile)

    def test_structural_repair_preserves_negative_limitation_only_verdict(self):
        messages = repaired_trace_messages(); negative = review(True)
        messages[1]['message']['content'][-1]['input'] = copy.deepcopy(negative)
        messages[1]['message']['content'][-1]['input']['issues'] = 'Only this global field has the wrong type.'
        messages[3]['message']['content'][-1]['input'] = copy.deepcopy(negative)
        messages[-1]['structured_output'] = copy.deepcopy(negative)
        text, _, metadata = claude_review._validate_response(encode_trace(messages), self.profile)
        self.assertEqual(strict_json(text), negative)
        self.assertTrue(metadata['format_repair_performed'])
        self.assertEqual(len(strict_json(text)['per_claim']), 5)


if __name__ == '__main__':
    unittest.main()
