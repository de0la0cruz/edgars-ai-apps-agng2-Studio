"""Synthetic retrieval regressions; no provider calls or real source mutation."""
import copy
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch

from cerg_studio import selection as s
from cerg_studio.common import ref
from test_selection import Support, REPO


QUESTION = 'What does the “AGNG2 owner questionnaire” request as the next deliverable, and how does “not a monograph” limit that request?'


def padded(value):
    return (value + ' ordinary context' * 150)[:1400]


def locator(record, segment=1, pointer='/payload/content/0/text'):
    return {'kind': 'jsonl_record', 'record': record, 'source_line': record,
            'pointer': pointer, 'segment': 1, 'value_segment': segment}


class QuotedSelection(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.repo = Path(self.temp.name).resolve()
        registry = self.repo / s.REGISTRY; registry.parent.mkdir(parents=True)
        registry.write_bytes((REPO / s.REGISTRY).read_bytes())
        self.support = Support(self.repo)

    def tearDown(self):
        self.temp.cleanup()

    def install(self, records):
        env = self.support.envelopes[self.support.sid]
        receipt = env['receipt']
        raw, rows, line = b'', [], 1
        for text, native in records:
            start = len(raw); raw += text.encode()
            rows.append({'block_id': s.sha256(s.canonical([len(rows), text, native])),
                         'start_byte': start, 'end_byte': len(raw), 'line_start': line,
                         'line_end': line + text.count('\n'), 'native_locator': native,
                         'quality': 'TEXT_EXTRACTED'})
            raw += b'\n'; line += text.count('\n') + 1
        textpath, mappath = Path(receipt['text']['path']), Path(receipt['locators']['path'])
        textpath.write_bytes(raw); mappath.write_text(''.join(json.dumps(row)+'\n' for row in rows))
        receipt['text'], receipt['locators'] = ref(textpath), ref(mappath)
        receipt['coverage'].update(blocks=len(rows), characters=sum(len(t) for t, _ in records), lines=line-1)
        receiptpath = Path(env['receipt_ref']['path'])
        receiptpath.write_bytes(s.canonical(receipt))
        env['receipt_ref'] = ref(receiptpath)
        return s._source(copy.deepcopy(env), self.repo)

    def freeze(self, question=QUESTION):
        with patch.object(s, '_support', return_value=self.support):
            return s.freeze_sources(self.repo, [self.support.sid], question, 'quoted-test')

    def fixture(self):
        generic = padded('request ' * 5 + 'not ' * 7 + 'limit ' * 4)
        records = [(generic, locator(i, 6, '/payload/input')) for i in range(1, 8)]
        records += [(padded(f'variation {i} request request request request request not not not not not limit limit limit limit'), locator(i)) for i in range(20, 30)]
        records += [('unrelated metadata', locator(81433, pointer='/payload/role')),
                    (padded('AGNG2 OWNER QUESTIONNAIRE. Final deliverable is a series. This is not to be written as a monograph.'), locator(81433)),
                    (padded('The individual forms retain their distinct character and bounded qualifications.'), locator(81433, 2)),
                    (padded('Unrelated next record must not acquire adjacency.'), locator(81434))]
        return records

    def test_quoted_anchor_and_native_continuation_survive_generic_word_repetition(self):
        self.install(self.fixture())
        value = self.freeze()
        locs = [json.loads(x['native_locator_json']) for x in value['spans']]
        self.assertTrue(any(x['record'] == 81433 and x['pointer'] == '/payload/content/0/text' and x['value_segment'] == 1 for x in locs))
        self.assertTrue(any(x['record'] == 81433 and x['pointer'] == '/payload/content/0/text' and x['value_segment'] == 2 for x in locs))
        self.assertEqual(value['coverage']['candidate_windows'], len(self.fixture()))
        self.assertLessEqual(value['coverage']['selected_characters'], 12000)
        self.assertEqual(len({s._content_key(x) for x in value['spans']}), len(value['spans']))
        # Frozen text and locators still pass the unchanged authority checks.
        with patch.object(s, '_support', return_value=self.support):
            self.assertEqual(s.reverify_selection(value, self.repo), value)

    def test_duplicate_records_keep_one_real_locator_and_do_not_consume_heap(self):
        source = self.install(self.fixture())
        with patch.object(s, '_support', return_value=self.support):
            best, neighbors, strongest, top, count, _ = s._quoted_candidates(source, s._tokens(QUESTION), s._quoted_phrases(QUESTION))
        self.assertEqual(json.loads(best['native_locator_json'])['record'], 81433)
        self.assertEqual(len(top), len(self.fixture()) - 6)
        self.assertEqual(count, len(self.fixture()))
        generic = [item[2] for item in top if item[2]['text'] == self.fixture()[0][0]]
        self.assertEqual(len(generic), 1)
        self.assertEqual(json.loads(generic[0]['native_locator_json'])['record'], 1)
        self.assertEqual([json.loads(x['native_locator_json'])['value_segment'] for x in neighbors], [2])

    def test_unmatched_quotes_are_soft_cues_and_matching_is_not_source_rewriting(self):
        source = self.install([(padded('AGNG2\nOWNER QUESTIONNAIRE. Explicit prose.'), locator(1))])
        value = self.freeze('Explain “AGNG2 owner questionnaire” and “absent exact words”.')
        self.assertEqual(value['spans'][0]['text'], padded('AGNG2\nOWNER QUESTIONNAIRE. Explicit prose.'))
        self.assertNotEqual(value['spans'][0]['text'], value['spans'][0]['text'].casefold())
        self.assertEqual(s._quoted_phrases('A "two words" and “TWO   WORDS” but author\'s prose.'), ['two words'])
        missing = self.freeze('Explain “missing quoted phrase” with context.')
        self.assertEqual(len(missing['spans']), 1)

    def test_native_adjacency_rejects_record_pointer_order_gap_and_quality_changes(self):
        source = self.install([(padded('anchor'), locator(1)), (padded('continuation'), locator(1, 2))])
        with patch.object(s, '_support', return_value=self.support):
            left, right = list(s._blocks(source))
        self.assertTrue(s._native_adjacent(left, right))
        for change in ({'record': 2}, {'pointer': '/other'}, {'value_segment': 3}):
            bad = copy.deepcopy(right); native = json.loads(bad['native_locator_json']); native.update(change)
            bad['native_locator_json'] = s.canonical(native).decode()
            self.assertFalse(s._native_adjacent(left, bad))
        for field, value in [('start_byte', right['start_byte']+1), ('quality', 'OCR_DERIVED'), ('source_id', 'b'*64)]:
            bad = {**right, field: value}; self.assertFalse(s._native_adjacent(left, bad))
        a, b = dict(left), dict(right)
        a['native_locator_json'] = '{"kind":"pdf_page","page":1,"segment":1}'
        b['native_locator_json'] = '{"kind":"pdf_page","page":1,"segment":2}'
        self.assertTrue(s._native_adjacent(a, b))
        b['native_locator_json'] = '{"kind":"pdf_page","page":2,"segment":2}'
        self.assertFalse(s._native_adjacent(a, b))

    def test_unquoted_selection_matches_frozen_130_byte_for_byte(self):
        self.install(self.fixture())
        legacy_path = Path(s.__file__).parents[3] / 'agng-sector26-cerg-studio-runtime-v1.3.0/src/cerg_studio/selection.py'
        spec = importlib.util.spec_from_file_location('cerg_studio.frozen_130_selection_test', legacy_path)
        legacy = importlib.util.module_from_spec(spec); sys.modules[spec.name] = legacy; spec.loader.exec_module(legacy)
        question = 'What does the qualified source request and limit?'
        with patch.object(legacy, '_support', return_value=self.support):
            previous = legacy.freeze_sources(self.repo, [self.support.sid], question, 'quoted-test')
        self.assertEqual(s.canonical(self.freeze(question)), s.canonical(previous))

    def test_unique_heap_stays_bounded_across_large_synthetic_stream(self):
        source = self.install([(padded('AGNG2 owner questionnaire'), locator(1))])
        with patch.object(s, '_support', return_value=self.support):
            base = next(s._blocks(source))
        def many(_source):
            for index in range(20000):
                text = f'AGNG2 owner questionnaire unique context {index}'
                yield {**base, 'span_id': 'S'+f'{index:024x}', 'text': text,
                       'start_byte': index*1500, 'end_byte': index*1500+len(text.encode())}
        with patch.object(s, '_blocks', side_effect=many):
            _, _, _, top, count, _ = s._quoted_candidates(source, s._tokens(QUESTION), s._quoted_phrases(QUESTION))
        self.assertEqual(count, 20000); self.assertEqual(len(top), s.MAX_SPANS)

    def test_four_sources_reserve_anchor_and_counter_before_optional_context(self):
        records = [(padded('AGNG2 owner questionnaire. Named subject.'), locator(1)),
                   (padded('Same native value continuation.'), locator(1, 2)),
                   (padded('however although but uncertain contradiction instead except without disagree neither unknown limitation'), locator(2))]
        self.install(records)
        base = copy.deepcopy(self.support.envelopes[self.support.sid])
        for letter in ('b', 'c', 'd'):
            env = copy.deepcopy(base); receipt = env['receipt']; sid = letter*64
            receipt['source_id'] = sid; receipt['display_name'] = f'fixture-{letter}.pdf'
            receipt['original']['relative_path'] = receipt['display_name']
            original = self.repo/s.ARCHIVE/receipt['display_name']
            original.write_bytes((self.repo/s.ARCHIVE/'fixture.pdf').read_bytes())
            path = Path(env['receipt_ref']['path']).with_name(f'receipt-{letter}.json')
            path.write_bytes(s.canonical(receipt)); env['receipt_ref'] = ref(path)
            self.support.envelopes[sid] = env
        with patch.object(s, '_support', return_value=self.support):
            value = s.freeze_sources(self.repo, sorted(self.support.envelopes), QUESTION, 'four-quoted')
        self.assertEqual(value['coverage']['selected_characters'], 11200)
        for sid in self.support.envelopes:
            spans = [x for x in value['spans'] if x['source_id'] == sid]
            self.assertEqual(len(spans), 2)
            self.assertEqual({(json.loads(x['native_locator_json'])['record'], json.loads(x['native_locator_json'])['value_segment']) for x in spans}, {(1, 1), (2, 1)})


if __name__ == '__main__':
    unittest.main()
