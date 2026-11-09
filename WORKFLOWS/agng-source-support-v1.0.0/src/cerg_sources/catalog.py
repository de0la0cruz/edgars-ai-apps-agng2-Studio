"""Metadata catalog and guarded archive navigation; never OCR or interpret scripts."""
from __future__ import annotations
import codecs, io, os, stat, tempfile, unicodedata, zipfile
from pathlib import Path, PurePosixPath
from .common import *

TEXT_SUFFIXES={'.txt','.md','.markdown','.csv','.tsv','.ics','.mjs','.js','.py','.css','.yaml','.yml','.toml','.sql','.cypher','.swift','.log','.template','.diff','.patch','.sh','.bash','.zsh','.xml','.ini','.conf','.cfg','.rst','.tex'}
FORMATS={'utf8','json','jsonl','pdf','docx','html','svg','rtf','pages','image','audio','video','checksum'}

def guarded_infos(z):
    try: infos=z.infolist()
    except Exception: raise SourceError('ZIP_DIRECTORY_INVALID')
    if len(infos)>MAX_ENTRIES: raise SourceError('ZIP_ENTRY_LIMIT')
    seen=set(); total=0
    for i in infos:
        name=i.filename
        if not name or len(name.encode('utf8'))>MAX_NAME or '\x00' in name or '\\' in name or name.startswith('/') or (len(name)>1 and name[1]==':'):
            raise SourceError('ZIP_UNSAFE_NAME')
        parts=PurePosixPath(name).parts
        if '..' in parts or '.' in name.split('/') or any(not x for x in name.rstrip('/').split('/')):
            raise SourceError('ZIP_UNSAFE_NAME')
        key=unicodedata.normalize('NFC',name.rstrip('/')).casefold()
        if key in seen: raise SourceError('ZIP_AMBIGUOUS_NAME')
        seen.add(key)
        mode=(i.external_attr>>16)&0xffff
        kind=stat.S_IFMT(mode)
        if kind not in (0,stat.S_IFREG,stat.S_IFDIR): raise SourceError('ZIP_SPECIAL_ENTRY')
        if i.flag_bits&1: raise SourceError('ZIP_ENCRYPTED')
        if i.file_size>MAX_FILE: raise SourceError('ZIP_MEMBER_LIMIT')
        total+=i.file_size
        if total>MAX_EXPANDED: raise SourceError('ZIP_EXPANSION_LIMIT')
        if i.file_size and i.file_size/max(1,i.compress_size)>MAX_RATIO: raise SourceError('ZIP_RATIO_LIMIT')
    return infos

def detect(name, prefix, zip_source=None):
    suffix=Path(name).suffix.lower()
    if Path(name).name=='.DS_Store' or prefix.startswith((b'\x00\x00\x00\x01Bud1',b'\x00\x05\x16\x07')) or name.startswith('__MACOSX/'): return 'system_metadata'
    if prefix.startswith((b'\xcf\xfa\xed\xfe',b'\xfe\xed\xfa\xcf',b'\xce\xfa\xed\xfe',b'\xfe\xed\xfa\xce',b'\xca\xfe\xba\xbe',b'\x7fELF',b'MZ')): return 'binary_executable'
    if suffix=='.sha256' or '.sha256 ' in name: return 'checksum'
    if prefix.startswith(b'%PDF-'): return 'pdf'
    if prefix.startswith((b'PK\x03\x04',b'PK\x05\x06',b'PK\x07\x08')):
        if zip_source is not None:
            with zipfile.ZipFile(zip_source) as z:
                names={i.filename for i in guarded_infos(z)}
            if 'word/document.xml' in names: return 'docx'
            if any(n.endswith('.iwa') for n in names): return 'pages'
        if suffix=='.docx': return 'docx'
        if suffix=='.pages': return 'pages'
        return 'zip'
    if prefix.startswith((b'\xff\xd8\xff',b'\x89PNG\r\n\x1a\n',b'GIF87a',b'GIF89a',b'II*\x00',b'MM\x00*')): return 'image'
    if prefix.startswith(b'RIFF') and prefix[8:12]==b'WAVE' or prefix.startswith((b'fLaC',b'ID3')): return 'audio'
    if prefix[4:8]==b'ftyp': return 'video'
    lead=prefix.lstrip(b'\xef\xbb\xbf \r\n\t').lower()
    if lead.startswith(b'{\\rtf'): return 'rtf'
    if b'<svg' in lead[:512]: return 'svg'
    if lead.startswith((b'<!doctype html',b'<html')) or suffix in {'.html','.htm'}: return 'html'
    if suffix in {'.jsonl','.ndjson'}: return 'jsonl'
    if suffix=='.json': return 'json'
    if suffix in TEXT_SUFFIXES: return 'utf8'
    try:
        codecs.getincrementaldecoder('utf8')('strict').decode(prefix,final=False)
        if b'\x00' not in prefix: return 'utf8'
    except UnicodeDecodeError: pass
    return 'unsupported'

def classification(fmt):
    if fmt=='zip': return 'container',False,'CONTAINER',None
    if fmt=='system_metadata': return 'metadata',False,'NON_CONTENT','SYSTEM_METADATA_NOT_CONTENT'
    if fmt=='binary_executable': return 'metadata',False,'NON_CONTENT','EXECUTABLE_BINARY_NOT_TEXT_EVIDENCE'
    if fmt=='checksum': return 'metadata',True,'METADATA_ONLY','CHECKSUM_METADATA_ONLY'
    if fmt not in FORMATS: return 'pending',False,'NON_CONTENT','UNSUPPORTED_FORMAT'
    evidence='OCR_TEXT' if fmt=='image' else 'TRANSCRIPT' if fmt in {'audio','video'} else 'SOURCE_TEXT'
    return 'selectable',True,evidence,None

def make_row(original,chain,fmt,reason=None):
    members=[x['member_path'] for x in chain]; key=key_for(original['relative_path'],members)
    status,selectable,evidence,default=classification(fmt)
    if reason: status,selectable,default='pending',False,reason
    return {'source_id':id_for(key),'parent_source_id':id_for(key_for(original['relative_path'],members[:-1])) if members else None,'ancestor_source_ids':[id_for(key_for(original['relative_path'],members[:i])) for i in range(len(members))],'display_name':' › '.join([original['relative_path']]+members),'logical_key':key,'original':original,'detected_format':fmt,'status':status,'selectable':selectable,'reason':default,'evidence_class':evidence,'chain':chain}

def _nested_bytes(z,info):
    # Container inspection only: small nested ZIPs, never huge documents in memory.
    if info.file_size>64*1024*1024: raise SourceError('NESTED_CONTAINER_INSPECTION_LIMIT')
    with z.open(info) as f: data=f.read(64*1024*1024+1)
    if len(data)!=info.file_size: raise SourceError('ZIP_MEMBER_SIZE_MISMATCH')
    return data

def _walk_zip(source,original,chain,rows,budget):
    if len(chain)>=MAX_DEPTH: raise SourceError('ZIP_DEPTH_LIMIT')
    with zipfile.ZipFile(source) as z:
        infos=guarded_infos(z)
        for info in infos:
            if info.is_dir(): continue
            budget[0]+=1; budget[1]+=info.file_size
            if budget[0]>MAX_ENTRIES or budget[1]>MAX_EXPANDED: raise SourceError('ZIP_RECURSIVE_LIMIT')
            with z.open(info) as f: prefix=f.read(512)
            nested=None
            try:
                if prefix.startswith(b'PK'):
                    nested=_nested_bytes(z,info); fmt=detect(info.filename,prefix,io.BytesIO(nested))
                else: fmt=detect(info.filename,prefix)
                next_chain=chain+[{'member_path':info.filename,'sha256':None,'bytes':info.file_size,'detected_format':fmt}]
                row=make_row(original,next_chain,fmt); rows.append(row)
                if fmt=='zip':
                    try: _walk_zip(io.BytesIO(nested),original,next_chain,rows,budget)
                    except (SourceError,zipfile.BadZipFile) as e:
                        row.update(status='pending',selectable=False,reason=getattr(e,'code','ZIP_INVALID'))
            except (SourceError,zipfile.BadZipFile) as e:
                rows.append(make_row(original,chain+[{'member_path':info.filename,'sha256':None,'bytes':info.file_size,'detected_format':'unsupported'}],'unsupported',getattr(e,'code','ZIP_INVALID')))

@bounded_errors('CATALOG')
def list_sources(repo):
    repo=Path(repo).absolute(); root=repo/ARCHIVE
    if root.is_symlink() or not root.is_dir(): raise SourceError('ARCHIVE_UNAVAILABLE')
    paths=[]
    for directory,dirs,files in os.walk(root,followlinks=False):
        for d in list(dirs):
            if (Path(directory)/d).is_symlink(): raise SourceError('ARCHIVE_SYMLINK_DIRECTORY')
        paths.extend(Path(directory)/name for name in files)
    paths.sort(key=lambda p:str(p.relative_to(root)))
    fingerprint=[]
    for p in paths:
        s=p.lstat(); fingerprint.append([str(p.relative_to(root)),s.st_size,s.st_mtime_ns,s.st_ino,s.st_mode])
    sig=sha(canonical({'fingerprint':fingerprint,'catalog_code':digest(Path(__file__))['sha256'],'common_code':digest(Path(__file__).with_name('common.py'))['sha256']}).encode()); cache=private_dir(repo/'runtime/studio-source-support/catalog')/(sig+'.json')
    # The catalog is only discovery. Freeze and reverify always hash original bytes again.
    if cache.exists():
        saved=read_json(cache,max_bytes=64*1024*1024)
        if saved.get('fingerprint')==sig and saved.get('catalog_version')==2: return enrich_rows(repo,saved['rows'])
    rows=[]
    for p in paths:
        relative=str(p.relative_to(root))
        try:
            ref=digest(p,root,MAX_FILE); original={'relative_path':relative,'sha256':ref['sha256'],'bytes':ref['bytes']}
            with open_read(p,root) as f: prefix=f.read(512)
            fmt=detect(relative,prefix,p if prefix.startswith(b'PK') else None)
            row=make_row(original,[],fmt); rows.append(row)
            if fmt=='zip':
                try: _walk_zip(p,original,[],rows,[0,0])
                except (SourceError,zipfile.BadZipFile) as e: row.update(status='pending',selectable=False,reason=getattr(e,'code','ZIP_INVALID'))
        except (SourceError,zipfile.BadZipFile) as e:
            # A source that cannot safely be read is retained, not fabricated as readable.
            original={'relative_path':relative,'sha256':None,'bytes':p.lstat().st_size}
            rows.append(make_row(original,[],'unsupported',getattr(e,'code','ZIP_INVALID')))
    temporary=cache.parent/('.catalog-'+os.urandom(8).hex()+'.json')
    write_json(temporary,{'catalog_version':2,'fingerprint':sig,'rows':rows})
    try:
        try:os.link(temporary,cache)
        except FileExistsError:
            saved=read_json(cache,max_bytes=64*1024*1024)
            if saved.get('fingerprint')!=sig or saved.get('rows')!=rows:raise SourceError('CATALOG_CACHE_RACE')
    finally:temporary.unlink()
    return enrich_rows(repo,rows)

def enrich_rows(repo,rows):
    # This discovery overlay is never the authority for a run: freeze re-verifies bytes.
    from .core import profile_identity
    profile=profile_identity(repo)
    for row in rows:
        row['extraction_status']='not_prepared'
        row['extraction_receipt_sha256']=None
        row['extraction_warnings']=[]
        if not row['original']['sha256']:continue
        final=Path(repo)/'runtime/studio-extractions'/row['source_id']/row['original']['sha256']/profile['sha256']
        if not (final/'receipt.json').exists():
            failure=final.parent/(profile['sha256']+'.failure.json')
            if failure.exists():
                try:
                    issue=read_json(failure)
                    if issue.get('source_id')==row['source_id'] and issue.get('original')==row['original'] and issue.get('profile_sha256')==profile['sha256']:
                        row.update(selectable=False,status='pending',reason=issue['reason'],extraction_status='failed')
                except (SourceError,KeyError,ValueError,TypeError):pass
            continue
        try:
            receipt=read_json(final/'receipt.json')
            if receipt.get('profile')!=profile or receipt.get('source_id')!=row['source_id'] or receipt.get('original')!=row['original']:raise SourceError('CACHE_IDENTITY_MISMATCH')
            row['extraction_status']=receipt['status']
            row['extraction_receipt_sha256']=digest(final/'receipt.json')['sha256']
            row['extraction_warnings']=[str(x['reason']) for x in receipt['coverage']['omissions'][:20]]
            if receipt['status'] in ('empty','unsupported'):
                row.update(selectable=False,status='pending',reason='EXTRACTION_'+receipt['status'].upper())
        except (SourceError,KeyError,ValueError,TypeError):
            row.update(selectable=False,status='pending',reason='EXTRACTION_CACHE_INVALID',extraction_status='failed')
    return rows

@bounded_errors('MATERIALIZE')
def materialize(repo,row,directory):
    """Copy exact root then selected members to private files, verifying every layer."""
    root=Path(repo)/ARCHIVE; original=row['original']; source=root/original['relative_path']
    if digest(source,root,MAX_FILE)['sha256']!=original['sha256']: raise SourceError('ORIGINAL_REVISION_CHANGED')
    current=Path(directory)/'root.input'
    _copy(source,current,original['bytes'],original['sha256'])
    pinned=[];budget_entries=0;budget_expanded=0
    for depth,member in enumerate(row['chain']):
        if depth>=MAX_DEPTH: raise SourceError('ZIP_DEPTH_LIMIT')
        with zipfile.ZipFile(current) as z:
            all_infos=guarded_infos(z)
            budget_entries+=len(all_infos);budget_expanded+=sum(x.file_size for x in all_infos)
            if budget_entries>MAX_ENTRIES or budget_expanded>MAX_EXPANDED:raise SourceError('ZIP_RECURSIVE_LIMIT')
            infos={x.filename:x for x in all_infos}
            info=infos.get(member['member_path'])
            if info is None or info.is_dir() or info.file_size!=member['bytes']: raise SourceError('MEMBER_IDENTITY_MISMATCH')
            target=Path(directory)/f'layer-{depth}.input'
            with z.open(info) as reader: ref=_copy_stream(reader,target,info.file_size)
        if member.get('sha256') is not None and member['sha256']!=ref['sha256']: raise SourceError('MEMBER_HASH_MISMATCH')
        with open_read(target) as f: prefix=f.read(512)
        fmt=detect(member['member_path'],prefix,target if prefix.startswith(b'PK') else None)
        if fmt!=member['detected_format']: raise SourceError('MEMBER_FORMAT_CHANGED')
        pinned.append({**member,'sha256':ref['sha256']}); current=target
    if digest(source,root,MAX_FILE)['sha256']!=original['sha256']: raise SourceError('ORIGINAL_REVISION_CHANGED')
    leaf=digest(current,limit=MAX_FILE); leaf.pop('path'); leaf['detected_format']=row['detected_format']
    return current,pinned,leaf

def _copy(source,target,size,expected):
    with open_read(source) as f: result=_copy_stream(f,target,size)
    if result['sha256']!=expected: raise SourceError('COPY_REVISION_CHANGED')

def _copy_stream(reader,target,size):
    h=__import__('hashlib').sha256(); count=0
    with os.fdopen(os.open(target,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'wb') as f:
        while chunk:=reader.read(1024*1024):
            count+=len(chunk)
            if count>size or count>MAX_FILE: raise SourceError('DECOMPRESSION_SIZE_LIMIT')
            h.update(chunk); f.write(chunk)
        f.flush(); os.fsync(f.fileno())
    if count!=size: raise SourceError('DECOMPRESSION_SIZE_MISMATCH')
    return {'path':str(target),'sha256':h.hexdigest(),'bytes':count}
