"""Public provenance API. Parser dependencies remain in a separate sandboxed process."""
from __future__ import annotations
import fcntl, hashlib, os, re, shutil, signal, stat, subprocess, sys, tempfile, time
from pathlib import Path
from .common import *
from .catalog import list_sources, materialize, make_row

WALL_SECONDS=960
LOG_LIMIT=1024*1024
MAX_GROUP_RSS_BYTES=3*1024**3
MAX_STAGE_BYTES=8*1024**3

@bounded_errors('TOOLCHAIN')
def toolchain(repo,verify=True):
    path=Path(repo)/'runtime/studio-source-support/toolchain.json'
    value=read_json(path)
    if value.get('schema')!='cerg-source-toolchain-v1' or value.get('networkDuringExtraction')!='DENIED':raise SourceError('TOOLCHAIN_INVALID')
    if verify:
        verify_ref(value['native_dependencies'])
        for item in read_json(value['native_dependencies']['path'])['files']:verify_ref(item)
        verify_ref(value['python']['binary'])
        verify_ref(value['python']['requirements_lock'])
        verify_ref(value['python']['installation_files'])
        installed=read_json(value['python']['installation_files']['path'])
        if installed.get('schema')!='cerg-parser-files-v1' or installed.get('packages')!=value['python']['packages']:raise SourceError('PARSER_INSTALLATION_INVALID')
        for item in installed['files']:verify_ref(item,Path(value['python']['path']).parent.parent)
        for item in value.get('sandbox_profiles',[]):verify_ref(item)
        for item in value['tools'].values():verify_ref({k:item[k] for k in ('path','sha256','bytes')})
        for item in value['ocr']['data']:verify_ref(item)
        verify_ref(value['speech']['manifest'])
        speech=read_json(value['speech']['manifest']['path'])
        for item in speech['files']:
            rel=item.get('relative_path',item.get('name',item.get('path')))
            if not isinstance(rel,str) or Path(rel).is_absolute() or '..' in Path(rel).parts:raise SourceError('ASR_MODEL_PATH_INVALID')
            verify_ref({'path':str(Path(value['speech']['path'])/rel),'sha256':item['sha256'],'bytes':item['bytes']},Path(value['speech']['path']))
    return value

def profile_identity(repo=None):
    repo=Path(repo) if repo is not None else repo_default()
    record=repo/'runtime/studio-source-support/toolchain.json'
    code={p.name:digest(p)['sha256'] for p in sorted(Path(__file__).parent.glob('*.py'))}
    identity={'id':'cerg-local-source-extraction','version':'1.0.0','code':code,'toolchain':digest(record),'bounds':{'max_file_bytes':MAX_FILE,'max_expanded_bytes':MAX_EXPANDED,'max_zip_entries':MAX_ENTRIES,'max_zip_depth':MAX_DEPTH,'max_zip_ratio':MAX_RATIO,'max_block_characters':MAX_BLOCK,'max_output_bytes':MAX_OUTPUT,'worker_wall_seconds':WALL_SECONDS,'worker_group_rss_bytes':MAX_GROUP_RSS_BYTES,'worker_stage_bytes':MAX_STAGE_BYTES},'network':'DENIED','originals':'READ_ONLY','ocr_languages':['eng'],'speech':'LOCAL_OFFLINE_BASE','native_semantics':'format locators; derived text and OCR/ASR uncertainty explicit'}
    return {**identity,'sha256':sha(canonical(identity).encode())}

def group_members(pgid):
    result=subprocess.run(['/bin/ps','-axo','pid=,pgid='],capture_output=True,text=True,timeout=10,check=True)
    return [int(parts[0]) for line in result.stdout.splitlines() if len(parts:=line.split())==2 and int(parts[1])==pgid]

def stop_group(process):
    for sig in (signal.SIGTERM,signal.SIGKILL):
        members=group_members(process.pid)
        if not members:break
        try:os.killpg(process.pid,sig)
        except ProcessLookupError:pass
        except PermissionError:
            if group_members(process.pid):raise SourceError('WORKER_CLEANUP_DENIED')
        deadline=time.monotonic()+3
        while time.monotonic()<deadline:
            process.poll()
            if not group_members(process.pid):break
            time.sleep(.05)
    try:process.wait(timeout=3)
    except subprocess.TimeoutExpired:raise SourceError('WORKER_LEADER_NOT_REAPED')
    if group_members(process.pid):raise SourceError('WORKER_GROUP_REMAINS')

def _sandbox(stage,repo,tc):
    if sys.platform!='darwin':raise SourceError('SANDBOX_PLATFORM_UNSUPPORTED')
    # Source parsers can read their staged source/toolchain and public OS libraries only.
    # They cannot read the original archive, other home data, or network resources.
    reads={str(stage),str(Path(__file__).parent.parent),str(Path(tc['python']['path']).parent.parent),str(Path(tc['python']['binary']['path']).parent.parent),tc['speech']['path'],'/System','/usr','/Library','/opt/homebrew','/private/var/db/dyld','/dev/null','/dev/random','/dev/urandom'}
    for item in tc['tools'].values():
        p=Path(item['path'])
        if '/.cache/codex-runtimes/' in str(p):
            marker=str(p).split('/dependencies/')[0]+'/dependencies'
            reads.add(marker)
    lines=['(version 1)','(deny default)','(import "dyld-support.sb")','(allow process*)','(allow signal)','(allow sysctl-read)','(allow mach-lookup)','(allow ipc-posix-shm)','(allow file-read-metadata)','(deny network*)']
    lines+=['(allow file-read* file-map-executable (subpath '+canonical(p)+'))' for p in sorted(reads)]
    lines+=['(allow file-write* (subpath '+canonical(str(stage))+'))','(allow file-write-data (literal "/dev/null"))']
    return '\n'.join(lines)+'\n'

def _run_worker(repo,path,fmt,stage,tc):
    packet={'input':str(path),'format':fmt,'stage':str(stage),'toolchain':tc}
    request=stage/'worker-request.json';write_json(request,packet)
    policy=stage/'sandbox.sb';write_once(policy,_sandbox(stage,repo,tc).encode())
    env={'PATH':'/usr/bin:/bin','HOME':str(stage),'TMPDIR':str(stage),'LANG':'en_US.UTF-8','LC_ALL':'en_US.UTF-8','PYTHONPATH':str(Path(__file__).parent.parent),'PYTHONDONTWRITEBYTECODE':'1','PYTHONPYCACHEPREFIX':str(stage/'pycache'),'PYTHONNOUSERSITE':'1','HF_HUB_OFFLINE':'1','TRANSFORMERS_OFFLINE':'1','TOKENIZERS_PARALLELISM':'false','OMP_NUM_THREADS':'4','TESSDATA_PREFIX':str(Path(tc['ocr']['data'][0]['path']).parent)}
    args=[tc['tools']['sandbox']['path'],'-f',str(policy),tc['python']['path'],'-m','cerg_sources.worker',str(request)]
    start=time.monotonic();reason=None;peak_rss=0;peak_stage=0;last_resources=0
    stdout=stage/'worker.stdout';stderr=stage/'worker.stderr'
    with open(stdout,'xb') as out,open(stderr,'xb') as err:
        process=subprocess.Popen(args,cwd=stage,env=env,stdin=subprocess.DEVNULL,stdout=out,stderr=err,start_new_session=True)
        try:
            while process.poll() is None:
                if time.monotonic()-start>WALL_SECONDS:reason='PARSER_TIMEOUT';break
                if stdout.stat().st_size+stderr.stat().st_size>LOG_LIMIT:reason='PARSER_LOG_LIMIT';break
                if time.monotonic()-last_resources>=.5:
                    last_resources=time.monotonic()
                    stats=subprocess.run(['/bin/ps','-axo','pgid=,rss='],capture_output=True,text=True,check=True,timeout=10)
                    rss=sum(int(v[1])*1024 for line in stats.stdout.splitlines() if len(v:=line.split())==2 and int(v[0])==process.pid)
                    stage_bytes=0
                    for p in stage.rglob('*'):
                        try:
                            st=p.lstat()
                            if stat.S_ISLNK(st.st_mode):raise SourceError('PARSER_STAGE_SYMLINK')
                            if stat.S_ISREG(st.st_mode):stage_bytes+=st.st_size
                        except FileNotFoundError:continue
                    peak_rss=max(peak_rss,rss);peak_stage=max(peak_stage,stage_bytes)
                    if rss>MAX_GROUP_RSS_BYTES:reason='PARSER_MEMORY_LIMIT';break
                    if stage_bytes>MAX_STAGE_BYTES:reason='PARSER_STAGE_LIMIT';break
                time.sleep(.1)
        finally:stop_group(process)
    if reason:raise SourceError(reason)
    if process.returncode:
        # Only our fixed error-code syntax may leave the private worker log.
        tail=stderr.read_bytes()[-256:].decode('ascii','ignore').strip().splitlines()
        code=tail[-1] if tail else ''
        raise SourceError(code if re.fullmatch('[A-Z][A-Z0-9_]{0,79}',code) else 'PARSER_EXIT_'+str(process.returncode))
    if not (stage/'worker-result.json').is_file():raise SourceError('PARSER_NO_RESULT')
    return read_json(stage/'worker-result.json'),{'sandbox':'macOS sandbox-exec','network':'DENIED','wall_seconds':round(time.monotonic()-start,3),'exit_code':process.returncode,'leader_reaped':process.poll() is not None,'process_group_gone':not group_members(process.pid),'peak_group_rss_bytes':peak_rss,'group_rss_limit_bytes':MAX_GROUP_RSS_BYTES,'peak_stage_bytes':peak_stage,'stage_limit_bytes':MAX_STAGE_BYTES,'stdout_bytes':stdout.stat().st_size,'stderr_bytes':stderr.stat().st_size}

@bounded_errors('PREPARE')
def ensure_extraction(repo,source_id):
    repo=Path(repo).absolute()
    if not HEX.fullmatch(str(source_id)):raise SourceError('SOURCE_ID_INVALID')
    rows=list_sources(repo);row=next((r for r in rows if r['source_id']==source_id),None)
    if row is None:raise SourceError('SOURCE_ID_UNKNOWN')
    if not row['selectable'] and row.get('extraction_status')!='failed':raise SourceError(row.get('reason') or 'SOURCE_NOT_SELECTABLE')
    profile=profile_identity(repo)
    base=private_dir(repo/'runtime/studio-extractions'/source_id/row['original']['sha256'])
    final=base/profile['sha256'];lock=base/'extraction.lock'
    with os.fdopen(os.open(lock,os.O_CREAT|os.O_RDWR|os.O_NOFOLLOW,0o600),'r+') as locked:
        fcntl.flock(locked,fcntl.LOCK_EX)
        if final.exists():
            envelope={'receipt':read_json(final/'receipt.json'),'receipt_ref':digest(final/'receipt.json')}
            return reverify_extraction(envelope,repo)
        tc=toolchain(repo,verify=True)
        stage=Path(tempfile.mkdtemp(prefix='.prepare-',dir=base));os.chmod(stage,0o700)
        failure=base/(profile['sha256']+'.failure.json')
        try:
            source,chain,leaf=materialize(repo,row,stage)
            result,lifecycle=_run_worker(repo,source,row['detected_format'],stage,tc)
            if digest(repo/ARCHIVE/row['original']['relative_path'],repo/ARCHIVE,MAX_FILE)['sha256']!=row['original']['sha256']:raise SourceError('ORIGINAL_REVISION_CHANGED')
            if profile_identity(repo)!=profile:raise SourceError('EXTRACTOR_PROFILE_CHANGED')
            publish=private_dir(stage/'publish')
            for name in ('text.utf8','locators.jsonl'):os.rename(stage/name,publish/name)
            text_ref=digest(publish/'text.utf8');text_ref['path']=str(final/'text.utf8')
            loc_ref=digest(publish/'locators.jsonl');loc_ref['path']=str(final/'locators.jsonl')
            coverage={**result['coverage'],'original_bytes':row['original']['bytes'],'leaf_bytes':leaf['bytes']}
            receipt={'schema':'cerg-source-extraction-v1','source_id':source_id,'display_name':row['display_name'],'logical_key':row['logical_key'],'original':row['original'],'chain':chain,'leaf':leaf,'profile':profile,'evidence_class':row['evidence_class'],'text':text_ref,'locators':loc_ref,'coverage':coverage,'status':result['status'],'lifecycle':lifecycle}
            write_json(publish/'receipt.json',receipt)
            os.rename(publish,final)
            # Copies and converter scratch are private transient data, not archive originals.
            envelope={'receipt':receipt,'receipt_ref':digest(final/'receipt.json')}
            return reverify_extraction(envelope,repo)
        except Exception as issue:
            error=issue if isinstance(issue,SourceError) else SourceError('PREPARE_'+type(issue).__name__.upper())
            # A failed attempt is discoverable without leaking parser diagnostics or source text.
            metadata={'schema':'cerg-source-extraction-failure-v1','source_id':source_id,'original':row['original'],'profile_sha256':profile['sha256'],'reason':error.code}
            temp_failure=base/(profile['sha256']+'.failure-'+os.urandom(6).hex()+'.json')
            write_json(temp_failure,metadata);os.replace(temp_failure,failure)
            raise error from None
        finally:
            if stage.exists():shutil.rmtree(stage)

def _validate_native(loc):
    if not isinstance(loc,dict):raise SourceError('NATIVE_LOCATOR_INVALID')
    kind=loc.get('kind')
    variants={
      'source_lines':({'line_start','line_end','character_start'},set()),
      'metadata_line':({'line_start','line_end','character_start'},set()),
      'pdf_page':({'page'},{'ocr_line','bbox','bbox_units','image_size','language','confidence_mean'}),
      'docx_paragraph':({'paragraph'},{'part'}),
      'docx_table_cell':({'table','row','column'},{'part','paragraph'}),
      'json_pointer':({'pointer','value_segment','source_line'},set()),
      'jsonl_record':({'pointer','value_segment','source_line','record'},set()),
      'html_block':({'block','source_line'},set()),
      'svg_element':({'element'},set()),
      'rtf_paragraph':({'paragraph','locator_basis'},set()),
      'pages_paragraph':({'paragraph','locator_basis'},set()),
      'image_ocr':({'image','ocr_line','bbox','bbox_units','image_size','language','confidence_mean'},set()),
      'audio_segment':({'segment_index','start_seconds','end_seconds','language'},set()),
      'video_frame':({'frame','timestamp_seconds','ocr_line','bbox','bbox_units','image_size','language','confidence_mean'},set()),
    }
    if kind not in variants:raise SourceError('NATIVE_LOCATOR_KIND')
    required,optional=variants[kind]
    if not required.issubset(loc) or set(loc)-required-optional-{'kind','segment'}:raise SourceError('NATIVE_LOCATOR_FIELDS')
    for key in set(loc)-{'kind','pointer','bbox','bbox_units','image_size','language','locator_basis','start_seconds','end_seconds','timestamp_seconds','confidence_mean','part'}:
        if type(loc[key]) is not int or not 1<=loc[key]<=10**12:raise SourceError('NATIVE_LOCATOR_INDEX')
    if 'pointer' in loc and (not isinstance(loc['pointer'],str) or len(loc['pointer'])>16384 or loc['pointer'] and not loc['pointer'].startswith('/')):raise SourceError('JSON_POINTER_INVALID')
    for key in ('start_seconds','end_seconds','timestamp_seconds'):
        if key in loc and (type(loc[key]) not in (int,float) or not 0<=loc[key]<=86400):raise SourceError('NATIVE_TIMESTAMP_INVALID')
    if 'end_seconds' in loc and loc['end_seconds']<loc['start_seconds']:raise SourceError('NATIVE_TIMESTAMP_ORDER')
    if 'line_end' in loc and loc['line_end']<loc['line_start']:raise SourceError('NATIVE_LINE_ORDER')
    if 'bbox' in loc:
        if loc.get('bbox_units')!='pixels' or not isinstance(loc['bbox'],list) or len(loc['bbox'])!=4 or not isinstance(loc.get('image_size'),list) or len(loc['image_size'])!=2:raise SourceError('NATIVE_BBOX_INVALID')
        if any(type(x)is not int or x<0 or x>40000000 for x in loc['bbox']+loc['image_size']):raise SourceError('NATIVE_BBOX_INVALID')
        x,y,width,height=loc['bbox'];iw,ih=loc['image_size']
        if not iw or not ih or x+width>iw or y+height>ih:raise SourceError('NATIVE_BBOX_OUTSIDE_IMAGE')
    if 'confidence_mean' in loc and (type(loc['confidence_mean']) not in (int,float) or not -1<=loc['confidence_mean']<=100):raise SourceError('OCR_CONFIDENCE_INVALID')
    if 'part' in loc and (not isinstance(loc['part'],str) or len(loc['part'])>1024 or not loc['part'].startswith('word/') or '..' in Path(loc['part']).parts):raise SourceError('DOCX_PART_INVALID')
    if 'language' in loc and (not isinstance(loc['language'],str) or not re.fullmatch('[A-Za-z-]{2,16}',loc['language'])):raise SourceError('NATIVE_LANGUAGE_INVALID')
    if 'locator_basis' in loc and loc['locator_basis'] not in ('decoded_paragraph','converted_document_paragraph'):raise SourceError('NATIVE_BASIS_INVALID')

def iter_blocks(envelope):
    receipt=envelope['receipt'];verify_ref(envelope['receipt_ref'])
    if read_json(envelope['receipt_ref']['path'])!=receipt:raise SourceError('RECEIPT_OBJECT_MISMATCH')
    verify_ref(receipt['text']);verify_ref(receipt['locators'])
    count=0;characters=0;offset=0;line=1
    with open_read(receipt['text']['path']) as text,open_read(receipt['locators']['path']) as mapping:
        while raw:=mapping.readline(256*1024+1):
            if len(raw)>256*1024 or not raw.endswith(b'\n'):raise SourceError('LOCATOR_RECORD_LIMIT')
            row=loads(raw)
            if set(row)!={'block_id','start_byte','end_byte','line_start','line_end','native_locator','quality'}:raise SourceError('LOCATOR_FIELDS_INVALID')
            if row['start_byte']!=offset or row['line_start']!=line or type(row['end_byte'])is not int or not offset<row['end_byte']<=offset+MAX_BLOCK*4:raise SourceError('LOCATOR_OFFSETS_INVALID')
            data=text.read(row['end_byte']-offset);piece=data.decode('utf8')
            if not 0<len(piece)<=MAX_BLOCK or text.read(1)!=b'\n':raise SourceError('LOCATOR_TEXT_INVALID')
            if row['line_end']!=line+piece.count('\n'):raise SourceError('LOCATOR_LINES_INVALID')
            _validate_native(row['native_locator'])
            if row['quality'] not in ('TEXT_EXTRACTED','OCR_DERIVED','ASR_DERIVED','METADATA_ONLY'):raise SourceError('LOCATOR_QUALITY_INVALID')
            expected=sha(canonical([count,offset,piece,row['native_locator'],row['quality']]).encode())
            if row['block_id']!=expected:raise SourceError('BLOCK_HASH_INVALID')
            offset=row['end_byte']+1;line=row['line_end']+1;count+=1;characters+=len(piece)
            yield {**row,'text':piece}
        if text.read(1) or offset!=receipt['text']['bytes']:raise SourceError('UNMAPPED_DERIVATIVE_TEXT')
    cov=receipt['coverage']
    if (count,characters,line-1)!=(cov['blocks'],cov['characters'],cov['lines']):raise SourceError('COVERAGE_MISMATCH')

@bounded_errors('REVERIFY')
def reverify_extraction(envelope,repo):
    repo=Path(repo).absolute();receipt=envelope.get('receipt',{})
    if receipt.get('schema')!='cerg-source-extraction-v1':raise SourceError('RECEIPT_SCHEMA_INVALID')
    key=key_for(receipt['original']['relative_path'],[m['member_path'] for m in receipt['chain']])
    if key!=receipt['logical_key'] or id_for(key)!=receipt['source_id']:raise SourceError('RECEIPT_SOURCE_ID_MISMATCH')
    if len(receipt['chain'])>MAX_DEPTH or any(not HEX.fullmatch(str(m.get('sha256',''))) for m in receipt['chain']):raise SourceError('UNPINNED_MEMBER_CHAIN')
    if receipt['profile']!=profile_identity(repo):raise SourceError('EXTRACTION_PROFILE_DRIFT')
    toolchain(repo,verify=True)
    base=repo/'runtime/studio-extractions'/receipt['source_id']/receipt['original']['sha256']/receipt['profile']['sha256']
    if envelope['receipt_ref']['path']!=str(base/'receipt.json') or receipt['text']['path']!=str(base/'text.utf8') or receipt['locators']['path']!=str(base/'locators.jsonl'):raise SourceError('EXTRACTION_PATH_MISMATCH')
    verify_ref(envelope['receipt_ref'],base)
    if read_json(base/'receipt.json')!=receipt:raise SourceError('RECEIPT_OBJECT_MISMATCH')
    row=make_row(receipt['original'],receipt['chain'],receipt['leaf']['detected_format'])
    with tempfile.TemporaryDirectory(prefix='.reverify-',dir=base.parent) as temp:
        _,chain,leaf=materialize(repo,row,Path(temp))
        if chain!=receipt['chain'] or leaf!=receipt['leaf']:raise SourceError('SOURCE_CHAIN_MISMATCH')
    for _ in iter_blocks(envelope):pass
    return envelope
