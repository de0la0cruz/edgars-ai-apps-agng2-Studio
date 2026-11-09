"""Boundary tests use isolated synthetic files, never the user's corpus."""
import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from cerg_studio.selection import (
    ARCHIVE, REGISTRY, MAX_FILE_BYTES, SelectionError, canonical,
    freeze_sources, list_sources, reverify_selection, validate_selection,
)


class SourceSelectionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.repo = Path(self.temp.name).resolve()
        self.archive = self.repo / ARCHIVE
        self.archive.mkdir()
        registry = self.repo / REGISTRY
        registry.parent.mkdir(parents=True)
        registry.write_text(json.dumps({'registry_id': 'agng-comprehensive-edgar-regex-registry', 'registry_version': '2.0.0'}))
        self.registry_pin = patch('cerg_studio.selection.REGISTRY_SHA256', hashlib.sha256(registry.read_bytes()).hexdigest())
        self.registry_pin.start()
        self.raw = ('An exact café 😀 observation.\nHowever this is not a verified claim.\n' * 60).encode()
        (self.archive / 'sample.md').write_bytes(self.raw)

    def tearDown(self):
        self.registry_pin.stop()
        self.temp.cleanup()

    def freeze(self):
        return freeze_sources(self.repo, ['sample.md'], 'What is the observation and qualification?', 'test-run-1')

    def rehash(self, value):
        value['snapshot_sha256'] = hashlib.sha256(canonical({k: v for k, v in value.items() if k != 'snapshot_sha256'})).hexdigest()

    def test_unicode_citations_schema_and_unchanged_source(self):
        selection = self.freeze()
        self.assertEqual(selection, self.freeze())
        self.assertEqual((self.archive / 'sample.md').read_bytes(), self.raw)
        self.assertEqual(selection['validation']['methods'], ['LINKML_GENERATED_JSON_SCHEMA', 'PYDANTIC_V2_STRICT'])
        for span in selection['spans']:
            self.assertEqual(self.raw[span['start_byte']:span['end_byte']], span['text'].encode())
            self.assertEqual(span['line_start'], self.raw[:span['start_byte']].count(b'\n') + 1)
            self.assertEqual(span['line_end'], self.raw[:span['end_byte'] - 1].count(b'\n') + 1)
        self.assertEqual(reverify_selection(selection, self.repo), selection)

    def test_revision_drift_rejected(self):
        selection = self.freeze()
        (self.archive / 'sample.md').write_bytes(self.raw + b'changed')
        with self.assertRaisesRegex(SelectionError, 'SOURCE_REVISION_DRIFT'):
            reverify_selection(selection, self.repo)

    def test_forged_citation_rejected_even_with_new_snapshot_hash(self):
        selection = self.freeze()
        selection['spans'][0]['text'] = 'Fabricated source content.'
        self.rehash(selection)
        with self.assertRaisesRegex(SelectionError, 'CITATION_BYTE_OR_LINE_MISMATCH'):
            reverify_selection(selection, self.repo)

    def test_forged_line_range_rejected(self):
        selection = self.freeze()
        selection['spans'][0]['line_end'] += 1
        self.rehash(selection)
        with self.assertRaisesRegex(SelectionError, 'CITATION_BYTE_OR_LINE_MISMATCH'):
            reverify_selection(selection, self.repo)

    def test_registry_drift_rejected(self):
        selection = self.freeze()
        path = self.repo / REGISTRY
        path.write_bytes(path.read_bytes() + b' ')
        with self.assertRaisesRegex(SelectionError, 'REGISTRY_REVISION_DRIFT'):
            reverify_selection(selection, self.repo)

    def test_unsupported_and_oversized_files_remain_in_inventory(self):
        (self.archive / 'scan.pdf').write_bytes(b'%PDF synthetic')
        (self.archive / 'large.txt').write_bytes(b'x' * (MAX_FILE_BYTES + 1))
        inventory = {item['relative_path']: item for item in list_sources(self.repo)}
        self.assertEqual(inventory['scan.pdf']['reason'], 'UNSUPPORTED_FORMAT')
        self.assertEqual(inventory['large.txt']['reason'], 'OVERSIZED_OR_EMPTY')
        with self.assertRaisesRegex(SelectionError, 'UNSUPPORTED_SOURCE_FORMAT_PENDING'):
            freeze_sources(self.repo, ['scan.pdf'], 'question', 'run')
        with self.assertRaisesRegex(SelectionError, 'UNSUPPORTED_OR_OVERSIZED_SOURCE'):
            freeze_sources(self.repo, ['large.txt'], 'question', 'run')

    def test_path_escape_and_symlinks_rejected(self):
        with self.assertRaisesRegex(SelectionError, 'INVALID_SOURCE_PATH'):
            freeze_sources(self.repo, ['../sample.md'], 'question', 'run')
        (self.archive / 'linked.md').symlink_to(self.archive / 'sample.md')
        with self.assertRaisesRegex(SelectionError, 'UNREADABLE_OR_SYMLINK_SOURCE'):
            freeze_sources(self.repo, ['linked.md'], 'question', 'run')
        (self.archive / 'linked-dir').symlink_to(self.archive, target_is_directory=True)
        with self.assertRaisesRegex(SelectionError, 'UNREADABLE_OR_SYMLINK_SOURCE'):
            freeze_sources(self.repo, ['linked-dir/sample.md'], 'question', 'run')

    def test_invalid_utf8_and_unknown_fields_rejected(self):
        (self.archive / 'invalid.txt').write_bytes(b'\xff\xfe')
        with self.assertRaisesRegex(SelectionError, 'SOURCE_NOT_UTF8'):
            freeze_sources(self.repo, ['invalid.txt'], 'question', 'run')
        selection = self.freeze()
        selection['provider_authorized'] = True
        with self.assertRaisesRegex(SelectionError, 'PYDANTIC_SELECTION_INVALID'):
            validate_selection(selection)

    def test_bounded_selection_reports_omissions(self):
        (self.archive / 'long.md').write_text(('observation and details\n' * 200) + ('However not established; qualified evidence.\n' * 2500))
        value = freeze_sources(self.repo, ['long.md'], 'observation details', 'long-run')
        self.assertLessEqual(len(value['spans']), 48)
        self.assertLessEqual(sum(len(s['text']) for s in value['spans']), 12000)
        self.assertGreater(value['coverage']['files'][0]['omitted_bytes'], 0)
        self.assertTrue(any('However' in s['text'] for s in value['spans']))
        self.assertEqual(reverify_selection(value, self.repo), value)

    def test_selection_count_and_duplicate_constraints(self):
        for names in [[], ['sample.md'] * 2, ['a.md', 'b.md', 'c.md', 'd.md', 'e.md']]:
            with self.assertRaisesRegex(SelectionError, 'SELECT_ONE_TO_FOUR_DISTINCT_SOURCES'):
                freeze_sources(self.repo, names, 'question', 'run')


if __name__ == '__main__':
    unittest.main()
