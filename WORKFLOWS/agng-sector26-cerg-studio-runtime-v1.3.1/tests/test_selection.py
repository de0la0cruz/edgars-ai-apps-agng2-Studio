"""Synthetic extraction envelopes; no native parser, model, network, or original edits."""
import copy
import hashlib
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from cerg_studio import selection as s
from cerg_studio.common import ref, write_once, verify_ref

REPO = Path(__file__).resolve().parents[3]

class Support:
    def __init__(self, repo, blocks=5):
        self.repo, self.calls, self.envelopes = repo, 0, {}
        archive = repo / s.ARCHIVE; archive.mkdir()
        source = archive / 'fixture.pdf'; source.write_bytes(b'%PDF synthetic original ' + b'x' * (3 * 1024 * 1024))
        store = repo / 'runtime/extracted'; store.mkdir(parents=True)
        text, rows = b'', []
        for index in range(blocks):
            value = (f'Page {index+1}: café source assertion remains qualified; however it does not establish external truth.\n')
            start = len(text); text += value.encode()
            rows.append({'block_id': f'block-{index}', 'start_byte': start, 'end_byte': len(text),
                'line_start': index+1, 'line_end': index+1, 'native_locator': {'kind':'pdf_page','page':index+1},
                'quality':'TEXT_EXTRACTED'})
        (store/'text.utf8').write_bytes(text)
        (store/'locators.jsonl').write_text(''.join(json.dumps(row)+'\n' for row in rows))
        self.sid = 'a'*64
        receipt = {'schema':'cerg-source-extraction-v1','source_id':self.sid,'display_name':'fixture.pdf',
            'logical_key':'["fixture.pdf",[]]', 'original':{'relative_path':'fixture.pdf',**{k:v for k,v in ref(source).items() if k!='path'}},
            'chain':[], 'leaf':{'sha256':ref(source)['sha256'],'bytes':source.stat().st_size,'detected_format':'pdf'},
            'profile':{'id':'synthetic','version':'1','sha256':'b'*64},
            'text':ref(store/'text.utf8'),'locators':ref(store/'locators.jsonl'),
            'coverage':{'blocks':blocks,'characters':len(text.decode()),'lines':blocks,'processed_units':blocks,
                        'omitted_units':0,'complete_text_extraction':True,'methods':['synthetic'],'omissions':[]},'status':'complete'}
        reference=write_once(store/'receipt.json',receipt)
        self.envelopes[self.sid]={'receipt':receipt,'receipt_ref':reference}
    def ensure_extraction(self, repo, source_id):
        self.calls += 1
        return copy.deepcopy(self.envelopes[source_id])
    def reverify_extraction(self, env, repo):
        receipt=env['receipt']
        try:
            if json.loads(verify_ref(env['receipt_ref'],repo)) != receipt: raise ValueError()
            original=repo/s.ARCHIVE/receipt['original']['relative_path']
            if ref(original)['sha256']!=receipt['original']['sha256']: raise ValueError()
            verify_ref(receipt['text'],repo); verify_ref(receipt['locators'],repo)
        except Exception: raise s.SelectionError('EXTRACTION_REVISION_DRIFT') from None
        return env
    def iter_blocks(self, env):
        receipt=env['receipt']
        with open(receipt['text']['path'],'rb') as text, open(receipt['locators']['path']) as rows:
            for line in rows:
                row=json.loads(line); text.seek(row['start_byte'])
                row['text']=text.read(row['end_byte']-row['start_byte']).decode()
                yield row
    def list_sources(self,repo):
        return [{'source_id':self.sid,'status':'selectable'}]

class ExtractedSelection(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory(); self.repo=Path(self.tmp.name).resolve()
        target=self.repo/s.REGISTRY; target.parent.mkdir(parents=True)
        target.write_bytes((REPO/s.REGISTRY).read_bytes())
        self.support=Support(self.repo)
        self.patch=patch.object(s,'_support',return_value=self.support);self.patch.start()
    def tearDown(self):self.patch.stop();self.tmp.cleanup()
    def freeze(self):return s.freeze_sources(self.repo,[self.support.sid],'What does the qualified source assert?', 'test-native')
    def rehash(self,v):v['snapshot_sha256']=s._snapshot(v)
    def test_original_and_extracted_identity_are_separate_and_large_original_is_supported(self):
        value=self.freeze();source=value['sources'][0]
        self.assertGreater(source['bytes'],s.MAX_FILE_BYTES)
        self.assertNotEqual(source['sha256'],source['text_sha256'])
        for span in value['spans']:
            self.assertEqual(span['coordinate_basis'],'EXTRACTED_UTF8')
            self.assertEqual(json.loads(span['native_locator_json'])['kind'],'pdf_page')
            self.assertEqual(span['end_byte']-span['start_byte'],len(span['text'].encode()))
        coverage=value['coverage']['files'][0]
        self.assertEqual(coverage['selected_bytes']+coverage['omitted_bytes'],source['text_bytes'])
        self.assertEqual(coverage['original_bytes'],source['bytes'])
        calls=self.support.calls;s.reverify_selection(value,self.repo)
        self.assertEqual(self.support.calls,calls,'Replay must never extract again')
    def test_pinned_original_text_map_or_receipt_drift_fails_closed(self):
        for key in ('original','text','locators','receipt_ref'):
            with self.subTest(key=key):
                value=self.freeze();env=self.support.envelopes[self.support.sid]
                p=self.repo/s.ARCHIVE/'fixture.pdf' if key=='original' else Path(env[key]['path'] if key=='receipt_ref' else env['receipt'][key]['path'])
                old=p.read_bytes();p.write_bytes(old+b' ')
                with self.assertRaisesRegex(s.SelectionError,'EXTRACTION_REVISION_DRIFT'):s.reverify_selection(value,self.repo)
                p.write_bytes(old)
    def test_native_locator_text_and_ranges_cannot_be_forged_with_a_new_snapshot_digest(self):
        for field,value in [('native_locator_json','{"kind":"pdf_page","page":999}'),('text','fabricated content'),('line_end',999),('start_byte',1)]:
            with self.subTest(field=field):
                selected=self.freeze();selected['spans'][0][field]=value;self.rehash(selected)
                with self.assertRaises(s.SelectionError):s.reverify_selection(selected,self.repo)
    def test_locator_map_revision_changes_span_identity_even_for_same_text(self):
        value=self.freeze();source=value['sources'][0];block=next(self.support.iter_blocks(s._envelope(source)))
        first=s._extracted_span(source,block)['span_id']
        receipt=json.loads(source['extraction_receipt_json']);receipt['locators']['sha256']='c'*64
        source['extraction_receipt_json']=s.canonical(receipt).decode()
        self.assertNotEqual(first,s._extracted_span(source,block)['span_id'])
    def test_selector_keeps_bounded_candidates_while_scanning_every_block(self):
        original=s._blocks
        def many(source):
            for i in range(20000):
                base=next(iter(original(source))).copy();base['span_id']='S'+f'{i:024x}';base['start_byte']=i*100
                base['text']='Synthetic qualified source observation; however not a complete document.';yield base
        heap_sizes=[];real=s._bounded_top
        def track(heap,item,limit=s.MAX_SPANS):
            real(heap,item,limit);heap_sizes.append(len(heap))
        with patch.object(s,'_blocks',side_effect=many),patch.object(s,'_bounded_top',side_effect=track),patch.object(s,'reverify_selection',side_effect=lambda v,r:v):
            value=self.freeze()
        self.assertLessEqual(max(heap_sizes),48)
        self.assertEqual(value['coverage']['candidate_windows'],20000)
        self.assertLessEqual(value['coverage']['selected_characters'],12000)
    def test_projection_preserves_ids_and_maps_only_exact_selected_text(self):
        value=self.freeze();run=self.repo/'run';run.mkdir(mode=0o700);write_once(run/'selection.json',value)
        projected,reference=s.processing_projection(run,value)
        self.assertEqual({x['span_id'] for x in projected['spans']},{x['span_id'] for x in value['spans']})
        self.assertEqual(s.verify_processing_projection(run,value),projected)
        for span in projected['spans']:
            raw=Path(span['source_path']).read_bytes()
            self.assertEqual(raw[span['start_byte']:span['end_byte']].decode(),span['text'])
        p=Path(projected['sources'][0]['source_path']);p.write_bytes(p.read_bytes()+b'change')
        with self.assertRaisesRegex(s.SelectionError,'PROCESSING_INPUT_DRIFT'):s.verify_processing_projection(run,value)
    def test_scope_schema_and_unknown_fields_are_closed(self):
        value=self.freeze();self.assertEqual(value['engine_evidence_scope'],'SELECTED_EXTRACTED_TEXT_ONLY')
        self.assertEqual(value['validation']['methods'],['LINKML_GENERATED_JSON_SCHEMA','PYDANTIC_V2_STRICT'])
        value['spans'][0]['execute']='do not execute'
        with self.assertRaisesRegex(s.SelectionError,'PYDANTIC_SELECTION_INVALID'):s.validate_selection(value)
    def test_only_opaque_source_ids_and_four_distinct_leaves_are_admitted(self):
        for ids in (['../escape'],['a'*64]*2,['a'*64,'b'*64,'c'*64,'d'*64,'e'*64],[]):
            with self.assertRaises(s.SelectionError):s.freeze_sources(self.repo,ids,'question','run')
    def test_registry_revision_remains_pinned(self):
        value=self.freeze();p=self.repo/s.REGISTRY;p.write_bytes(p.read_bytes()+b' ')
        with self.assertRaisesRegex(s.SelectionError,'REGISTRY_REVISION_DRIFT'):s.reverify_selection(value,self.repo)

if __name__=='__main__':unittest.main()

class SplitOriginalHeaderTests(unittest.TestCase):
    def blocks(self, values):
        offset=0
        for index,(line,text) in enumerate(values):
            yield {'block_id':str(index),'start_byte':offset,'end_byte':offset+len(text.encode()),
                'line_start':index+1,'line_end':index+1,'text':text,
                'native_locator':{'kind':'source_lines','line_start':line,'line_end':line+text.count('\n'),'character_start':1},
                'quality':'TEXT_EXTRACTED'}
            offset+=len(text.encode())+1
    def classified(self, values):
        support=type('Support',(),{'iter_blocks':lambda _,envelope:self.blocks(values)})()
        with patch.object(s,'_support',return_value=support):
            return list(s._metadata_blocks({'extraction_receipt_json':'{}','extraction_ref':{}}))
    def test_split_header_drops_identity_only_ranges_and_retains_authored_note_and_body(self):
        from cerg_studio.candidate import evidence_catalog
        values=[(1,'Title\n'),(2,'status: proposed\n'),(3,'source_wave: synthetic\n'),(4,'series: fixture\n'),
            (5,'notes: The author records a bounded and qualified observation.\n'),
            (7,'This substantive body retains its original source qualification.\n')]
        classified=self.classified(values)
        self.assertEqual([b.get('support_ranges') for b in classified[:4]], [[],[],[],[]])
        self.assertEqual(classified[4]['support_ranges'][0][2],'CONTENT_NOTE')
        self.assertEqual(classified[5]['support_ranges'][0][2],'CONTENT_TEXT')
        spans=[{'span_id':'S'+f'{i:024x}','source_relative_path':'fixture.txt','text':b['text'],
            'support_ranges_json':s.canonical(b['support_ranges']).decode()} for i,b in enumerate(classified)]
        catalog=evidence_catalog(spans)
        self.assertEqual({x['span_id'] for x in catalog},{spans[4]['span_id'],spans[5]['span_id']})
        self.assertTrue(any(x['support_class']=='CONTENT_NOTE' for x in catalog))
    def test_unclosed_recognizable_header_over_8k_is_an_explicit_hold(self):
        values=[(1,'status: proposed\n'),(2,'source_wave: synthetic\n'),(3,'series: fixture\n')]
        values += [(i+4,'notes: '+('qualified '*135)+'\n') for i in range(8)]
        with self.assertRaisesRegex(s.SelectionError,'LEADING_METADATA_HEADER_EXCEEDS_BOUND'):
            self.classified(values)
    def test_one_initial_blank_line_preserves_the_original_header_guard(self):
        values=[(2,'status: proposed\n'),(3,'source_wave: synthetic\n'),(4,'series: fixture\n'),
            (6,'This substantive body retains its original source qualification.\n')]
        classified=self.classified(values)
        self.assertEqual([b.get('support_ranges') for b in classified[:3]], [[],[],[]])
        self.assertEqual(classified[3]['support_ranges'][0][2],'CONTENT_TEXT')
    def test_ordinary_authored_key_value_prose_is_not_mislabeled(self):
        values=[(1,'The authored passage qualifies this observation.\n'),(2,'purpose: retain this content\n')]
        self.assertTrue(all('support_ranges' not in block for block in self.classified(values)))
