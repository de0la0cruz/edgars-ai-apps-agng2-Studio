"""Adversarial parser/provenance tests. Fixtures are synthetic and outside originals."""
import io,json,os,signal,stat,subprocess,tempfile,time,unittest,zipfile
from pathlib import Path
from unittest.mock import patch
from cerg_sources import SourceError,ensure_extraction,iter_blocks,list_sources,reverify_extraction
from cerg_sources.common import ARCHIVE,canonical,digest,write_json
from cerg_sources.catalog import detect,guarded_infos,make_row,materialize
from cerg_sources.core import _sandbox,_run_worker,stop_group,toolchain
from cerg_sources.worker import Writer,JSONStream,text_lines,parse
REPO=Path(__file__).resolve().parents[3]
WORK=REPO/'runtime/studio-source-support/test-work'
WORK.mkdir(exist_ok=True,mode=0o700)

class Sources(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(dir=WORK);self.root=Path(self.temp.name);self.tc=toolchain(REPO)
    def tearDown(self):self.temp.cleanup()
    def blocks(self,stage):
        raw=(stage/'text.utf8').read_bytes();rows=[]
        for line in (stage/'locators.jsonl').read_text().splitlines():
            row=json.loads(line);rows.append({**row,'text':raw[row['start_byte']:row['end_byte']].decode()})
        return rows
    def fake_repo(self):
        repo=self.root/'repo';(repo/ARCHIVE).mkdir(parents=True);(repo/'runtime/studio-source-support').mkdir(parents=True)
        (repo/'runtime/studio-source-support/toolchain.json').write_text((REPO/'runtime/studio-source-support/toolchain.json').read_text())
        return repo
    def test_utf8_prefix_and_metadata_signature(self):
        self.assertEqual(detect('attachment.dat',('a'*511+'é').encode()[:512]),'utf8')
        self.assertEqual(detect('attachment.dat',b'\x00\x05\x16\x07'),'system_metadata')
        self.assertEqual(detect('tool',b'\xcf\xfa\xed\xfe'),'binary_executable')
    def test_streaming_late_jsonl_record_and_scalar_segment(self):
        source=self.root/'long.jsonl';stage=self.root/'out';stage.mkdir()
        with source.open('w') as f:
            for i in range(25000):f.write(json.dumps({'record':i,'text':'café \\n '+('z'*40)})+'\n')
            f.write(json.dumps({'tail':'end-locator-proof','large':'x'*9000})+'\n')
        w=Writer(stage);JSONStream(source,w,True).parse();w.close();rows=self.blocks(stage)
        proof=next(r for r in rows if r['text']=='end-locator-proof')
        self.assertEqual(proof['native_locator']['record'],25001);self.assertEqual(proof['native_locator']['source_line'],25001)
        self.assertTrue(all(len(r['text'])<=1400 for r in rows));self.assertEqual(sum(len(r['text']) for r in rows if r['native_locator']['pointer']=='/large'),9000)
    def test_duplicate_json_and_trailing_data_fail_closed(self):
        for index,body in enumerate(['{"a":1,"a":2}','[1] [2]','"\\uD800"']):
            stage=self.root/f'out{index}';stage.mkdir();source=stage/'source.json';source.write_text(body);w=Writer(stage)
            with self.assertRaises(SourceError):JSONStream(source,w).parse()
            w.close()
    def test_native_text_lines_no_next_line_claim(self):
        source=self.root/'source';source.write_text('First line\nSecond café\n');stage=self.root/'out';stage.mkdir();w=Writer(stage);text_lines(source,w);w.close();rows=self.blocks(stage)
        self.assertEqual([(r['native_locator']['line_start'],r['native_locator']['line_end']) for r in rows],[(1,1),(2,2)])
    def test_zip_traversal_collision_symlink_and_ratio(self):
        cases=[['../escape'],['same.txt','SAME.TXT']]
        for names in cases:
            data=io.BytesIO()
            with zipfile.ZipFile(data,'w') as z:
                for name in names:z.writestr(name,'x')
            with zipfile.ZipFile(io.BytesIO(data.getvalue())) as z:
                with self.assertRaises(SourceError):guarded_infos(z)
        for mode in ('symlink','ratio'):
            data=io.BytesIO()
            with zipfile.ZipFile(data,'w',compression=zipfile.ZIP_DEFLATED) as z:
                i=zipfile.ZipInfo('item');i.create_system=3;i.external_attr=(stat.S_IFLNK|0o777)<<16
                if mode=='symlink':z.writestr(i,'destination')
                else:z.writestr('huge','a'*100000)
            with zipfile.ZipFile(io.BytesIO(data.getvalue())) as z:
                with self.assertRaises(SourceError):guarded_infos(z)
    def test_cumulative_nested_budget(self):
        repo=self.fake_repo();inner=io.BytesIO()
        with zipfile.ZipFile(inner,'w') as z:z.writestr('leaf.txt','evidence')
        root=repo/ARCHIVE/'root.zip'
        with zipfile.ZipFile(root,'w') as z:z.writestr('inner.zip',inner.getvalue())
        row=next(r for r in list_sources(repo) if len(r['chain'])==2)
        directory=self.root/'stage';directory.mkdir()
        with patch('cerg_sources.catalog.MAX_EXPANDED',len(inner.getvalue())+4):
            with self.assertRaisesRegex(SourceError,'ZIP_RECURSIVE_LIMIT'):materialize(repo,row,directory)
    def test_sandbox_denies_network_original_read_and_external_write(self):
        stage=self.root/'stage';stage.mkdir();outside=self.root/'private-original.txt';outside.write_text('private fixture')
        code="""import json,socket,sys
from pathlib import Path
answers=[]
for task in (lambda:Path(sys.argv[1]).read_bytes(),lambda:Path(sys.argv[1]).write_text('bad'),lambda:socket.create_connection(('127.0.0.1',9),timeout=.3)):
 try:task();answers.append('ALLOWED')
 except PermissionError:answers.append('DENIED')
 except OSError as e:answers.append('DENIED' if e.errno in (1,13) else 'OTHER')
Path('inside').write_text('ok')
print(json.dumps(answers))
"""
        r=subprocess.run([self.tc['tools']['sandbox']['path'],'-p',_sandbox(stage,REPO,self.tc),self.tc['python']['path'],'-c',code,str(outside)],cwd=stage,capture_output=True,text=True,timeout=10)
        self.assertEqual(r.returncode,0,r.stderr);self.assertEqual(json.loads(r.stdout),['DENIED']*3);self.assertEqual(outside.read_text(),'private fixture')
    def test_memory_watch_terminates_group(self):
        stage=self.root/'stage';stage.mkdir();source=stage/'input';source.write_text('x'*2000000)
        with patch('cerg_sources.core.MAX_GROUP_RSS_BYTES',1):
            with self.assertRaisesRegex(SourceError,'PARSER_MEMORY_LIMIT'):_run_worker(REPO,source,'utf8',stage,self.tc)
    def test_freeze_replay_tamper_and_catalog_empty(self):
        repo=self.fake_repo();source=repo/ARCHIVE/'fixture.txt';source.write_text('Exact fixture evidence.\nAnother line.\n');empty=repo/ARCHIVE/'empty.txt';empty.write_text(' \n')
        row=next(r for r in list_sources(repo) if r['original']['relative_path']=='fixture.txt');before=digest(source)
        env=ensure_extraction(repo,row['source_id']);self.assertEqual(len(list(iter_blocks(env))),2);self.assertEqual(digest(source),before)
        self.assertEqual(reverify_extraction(env,repo),env)
        emptyrow=next(r for r in list_sources(repo) if r['original']['relative_path']=='empty.txt');ensure_extraction(repo,emptyrow['source_id'])
        status=next(r for r in list_sources(repo) if r['source_id']==emptyrow['source_id']);self.assertEqual(status['extraction_status'],'empty');self.assertFalse(status['selectable'])
        Path(env['receipt']['text']['path']).write_text('tampered')
        with self.assertRaisesRegex(SourceError,'ARTIFACT_HASH_MISMATCH'):reverify_extraction(env,repo)
    def test_inert_html_and_svg(self):
        for fmt,body in [('html','<h1>safe</h1><script>private-script</script><iframe>remote</iframe><p>end</p>'),('svg','<svg xmlns="http://www.w3.org/2000/svg"><!-- comment --><text>safe<script>bad()</script> tail</text><script>bad()</script></svg>')]:
            stage=self.root/fmt;stage.mkdir();source=stage/'input';source.write_text(body)
            result,_=_run_worker(REPO,source,fmt,stage,self.tc);text=(stage/'text.utf8').read_text();self.assertIn('safe',text);self.assertNotIn('private-script',text);self.assertNotIn('bad()',text)
    def test_docx_parts_and_native_table(self):
        from docx import Document
        stage=self.root/'docx';stage.mkdir();source=stage/'source.docx';doc=Document();doc.add_paragraph('body');doc.sections[0].header.paragraphs[0].text='header';doc.add_table(rows=1,cols=1).cell(0,0).text='table';doc.save(source)
        _run_worker(REPO,source,'docx',stage,self.tc);rows=self.blocks(stage)
        self.assertEqual({r['text'] for r in rows},{'body','header','table'});table=next(r for r in rows if r['text']=='table');self.assertEqual(table['native_locator']['kind'],'docx_table_cell');self.assertEqual(table['native_locator']['part'],'word/document.xml')

    def test_docx_tracked_changes_never_blend_deleted_text(self):
        stage=self.root/'tracked';stage.mkdir();source=stage/'source.docx'
        xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>start </w:t></w:r><w:del><w:r><w:delText>old </w:delText></w:r></w:del><w:ins><w:r><w:t>new </w:t></w:r></w:ins><w:moveFrom><w:r><w:t>moved-away </w:t></w:r></w:moveFrom><w:r><w:t>end</w:t></w:r></w:p><w:del><w:p><w:r><w:t>removed paragraph</w:t></w:r></w:p></w:del></w:body></w:document>'
        with zipfile.ZipFile(source,'w') as z:z.writestr('word/document.xml',xml)
        result,_=_run_worker(REPO,source,'docx',stage,self.tc);rows=self.blocks(stage)
        self.assertEqual([r['text'] for r in rows],['start new end'])
        self.assertIn('DOCX_DELETED_OR_MOVED_FROM_TEXT_EXCLUDED',[o['reason'] for o in result['coverage']['omissions']])

if __name__=='__main__':unittest.main(verbosity=2)
