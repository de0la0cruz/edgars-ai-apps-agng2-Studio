"""Isolated, local-only format parsers. Never imported by the orchestration runtime."""
from __future__ import annotations
import codecs, csv, hashlib, html.parser, io, json, os, re, resource, subprocess, sys, warnings
from pathlib import Path
from .common import *

class Writer:
    def __init__(self,directory):
        self.directory=Path(directory); self.text=open(self.directory/'text.utf8','xb'); self.maps=open(self.directory/'locators.jsonl','x',encoding='utf8')
        os.chmod(self.directory/'text.utf8',0o600); os.chmod(self.directory/'locators.jsonl',0o600)
        self.offset=0; self.line=1; self.blocks=0; self.characters=0; self.methods=set(); self.omissions=[]
    def omit(self,reason,**fields):
        if len(self.omissions)<1000:self.omissions.append({'reason':reason,**fields})
        elif not any(x['reason']=='ADDITIONAL_OMISSIONS' for x in self.omissions): self.omissions.append({'reason':'ADDITIONAL_OMISSIONS'})
    def emit(self,text,locator,quality='TEXT_EXTRACTED'):
        text=text.replace('\r\n','\n').replace('\r','\n').replace('\x00','')
        for part in range(0,len(text),MAX_BLOCK):
            piece=text[part:part+MAX_BLOCK]
            if not piece.strip(): continue
            data=piece.encode('utf8')
            if self.offset+len(data)+1>MAX_OUTPUT: raise SourceError('NORMALIZED_OUTPUT_LIMIT')
            native={**locator,'segment':part//MAX_BLOCK+1}
            row={'block_id':hashlib.sha256(canonical([self.blocks,self.offset,piece,native,quality]).encode()).hexdigest(),'start_byte':self.offset,'end_byte':self.offset+len(data),'line_start':self.line,'line_end':self.line+piece.count('\n'),'native_locator':native,'quality':quality}
            self.text.write(data+b'\n'); self.maps.write(canonical(row)+'\n')
            self.offset+=len(data)+1; self.line+=piece.count('\n')+1; self.characters+=len(piece); self.blocks+=1
    def close(self):
        for f in (self.text,self.maps): f.flush(); os.fsync(f.fileno()); f.close()
        return {'blocks':self.blocks,'characters':self.characters,'lines':self.line-1,'methods':sorted(self.methods),'omissions':self.omissions,'complete_text_extraction':not self.omissions}

def run_tool(args,stage,timeout=120):
    # stdout/stderr stay private and bounded on disk; never expose source-dependent errors.
    out=Path(stage)/('tool-'+os.urandom(8).hex()+'.out'); err=out.with_suffix('.err')
    with open(out,'xb') as stdout,open(err,'xb') as stderr:
        process=subprocess.Popen(args,cwd=stage,stdin=subprocess.DEVNULL,stdout=stdout,stderr=stderr,env=os.environ.copy(),start_new_session=False)
        try: code=process.wait(timeout=timeout)
        except subprocess.TimeoutExpired:
            process.kill(); process.wait(); raise SourceError('CONVERTER_TIMEOUT')
    if out.stat().st_size>16*1024*1024 or err.stat().st_size>1024*1024: raise SourceError('CONVERTER_OUTPUT_LIMIT')
    if code: raise SourceError('CONVERTER_FAILED')
    return out

def text_lines(path,w,kind='source_lines',quality='TEXT_EXTRACTED'):
    decoder=codecs.getincrementaldecoder('utf8')('strict'); line=1; column=0; pending=''
    with open(path,'rb') as f:
        while data:=f.read(65536):
            pending+=decoder.decode(data)
            while pending:
                end=pending.find('\n'); take=min(len(pending),MAX_BLOCK) if end<0 else min(end+1,MAX_BLOCK)
                if end<0 and len(pending)<MAX_BLOCK: break
                piece=pending[:take]; pending=pending[take:]
                w.emit(piece,{'kind':kind,'line_start':line,'line_end':line+piece.count('\n')-int(piece.endswith('\n')),'character_start':column+1},quality)
                line+=piece.count('\n'); column=0 if '\n' in piece else column+len(piece)
        pending+=decoder.decode(b'',final=True)
        if pending:w.emit(pending,{'kind':kind,'line_start':line,'line_end':line+pending.count('\n')-int(pending.endswith('\n')),'character_start':column+1},quality)

class JSONStream:
    """A strict streaming JSON reader; even a gigabyte string is emitted in small pieces."""
    def __init__(self,path,w,jsonl=False):
        self.f=open(path,'r',encoding='utf-8-sig',newline='');self.buf='';self.pos=0;self.eof=False;self.line=1;self.w=w;self.jsonl=jsonl;self.record=1
    def peek(self):
        if self.pos==len(self.buf):
            self.buf=self.f.read(65536);self.pos=0
            if not self.buf:self.eof=True;return ''
        return self.buf[self.pos]
    def get(self):
        c=self.peek()
        if c:self.pos+=1;self.line+=c=='\n'
        return c
    def ws(self):
        while self.peek() and self.peek() in ' \r\n\t':self.get()
    def expect(self,c):
        if self.get()!=c:raise SourceError('JSON_SYNTAX')
    def string(self,pointer=None,key=False):
        self.expect('"');buf=[];part=0;start=self.line
        while True:
            c=self.get()
            if not c:raise SourceError('JSON_TRUNCATED')
            if c=='"':break
            if ord(c)<32:raise SourceError('JSON_CONTROL_CHARACTER')
            if c=='\\':
                c=self.get();simple={'"':'"','\\':'\\','/':'/','b':'\b','f':'\f','n':'\n','r':'\r','t':'\t'}
                if c=='u':
                    token=''.join(self.get() for _ in range(4))
                    if not re.fullmatch('[0-9a-fA-F]{4}',token):raise SourceError('JSON_ESCAPE')
                    code=int(token,16)
                    if 0xd800<=code<=0xdbff:
                        if self.get()!='\\' or self.get()!='u':raise SourceError('JSON_SURROGATE')
                        low=''.join(self.get() for _ in range(4))
                        if not re.fullmatch('[0-9a-fA-F]{4}',low) or not 0xdc00<=int(low,16)<=0xdfff:raise SourceError('JSON_SURROGATE')
                        code=0x10000+((code-0xd800)<<10)+(int(low,16)-0xdc00)
                    elif 0xdc00<=code<=0xdfff:raise SourceError('JSON_SURROGATE')
                    c=chr(code)
                elif c in simple:c=simple[c]
                else:raise SourceError('JSON_ESCAPE')
            buf.append(c)
            if key and len(buf)>4096:raise SourceError('JSON_KEY_LIMIT')
            if not key and len(buf)>=MAX_BLOCK:
                self.emit(''.join(buf),pointer,start,part);buf=[];part+=1
        if key:return ''.join(buf)
        if buf:self.emit(''.join(buf),pointer,start,part)
    def emit(self,text,pointer,start,part):
        loc={'kind':'jsonl_record' if self.jsonl else 'json_pointer','pointer':pointer,'value_segment':part+1,'source_line':start}
        if self.jsonl:loc['record']=self.record
        self.w.emit(text,loc)
    def value(self,pointer='',depth=0):
        if depth>128:raise SourceError('JSON_DEPTH_LIMIT')
        self.ws();c=self.peek()
        if c=='"':self.string(pointer);return
        if c=='{':
            self.get();self.ws();seen=set()
            if self.peek()=='}':self.get();return
            while True:
                k=self.string(key=True)
                if k in seen:raise SourceError('JSON_DUPLICATE_KEY')
                seen.add(k)
                if len(seen)>100000:raise SourceError('JSON_OBJECT_KEYS_LIMIT')
                self.ws();self.expect(':');self.value(pointer+'/'+k.replace('~','~0').replace('/','~1'),depth+1);self.ws();c=self.get()
                if c=='}':break
                if c!=',':raise SourceError('JSON_SYNTAX')
                self.ws()
            return
        if c=='[':
            self.get();self.ws();index=0
            if self.peek()==']':self.get();return
            while True:
                self.value(pointer+'/'+str(index),depth+1);index+=1;self.ws();c=self.get()
                if c==']':break
                if c!=',':raise SourceError('JSON_SYNTAX')
            return
        token='';start=self.line
        while self.peek() and self.peek() not in ' \t\r\n,]}':
            token+=self.get()
            if len(token)>256:raise SourceError('JSON_TOKEN_LIMIT')
        if token not in ('true','false','null') and not re.fullmatch(r'-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?',token):raise SourceError('JSON_SYNTAX')
        self.emit(token,pointer,start,0)
    def parse(self):
        try:
            self.ws()
            if not self.peek():raise SourceError('EMPTY_JSON')
            while self.peek():
                self.value();self.ws()
                if not self.jsonl and self.peek():raise SourceError('JSON_TRAILING_DATA')
                self.record+=1
        finally:self.f.close()

class InertHTML(html.parser.HTMLParser):
    def __init__(self,w):super().__init__(convert_charrefs=True);self.w=w;self.hidden=0;self.index=0
    def handle_starttag(self,tag,attrs):
        if tag in ('script','style','template','noscript','iframe','object'):self.hidden+=1
    def handle_endtag(self,tag):
        if tag in ('script','style','template','noscript','iframe','object'):self.hidden=max(0,self.hidden-1)
    def handle_data(self,data):
        if not self.hidden and data.strip():self.index+=1;self.w.emit(data,{'kind':'html_block','block':self.index,'source_line':self.getpos()[0]})

def docx_parse(path,w):
    import zipfile
    from lxml import etree
    from .catalog import guarded_infos
    ns={'w':'http://schemas.openxmlformats.org/wordprocessingml/2006/main'}
    with zipfile.ZipFile(path) as z:
        names={i.filename for i in guarded_infos(z)}
        parts=sorted(n for n in names if re.fullmatch(r'word/(document|header[0-9]+|footer[0-9]+|footnotes|endnotes|comments)\.xml',n))
        if 'word/document.xml' not in parts:raise SourceError('DOCX_BODY_MISSING')
        for part in parts:
            parser=etree.XMLParser(resolve_entities=False,no_network=True,load_dtd=False,huge_tree=False)
            with z.open(part) as f:tree=etree.parse(f,parser)
            if tree.docinfo.doctype:raise SourceError('DOCX_DOCTYPE_FORBIDDEN')
            tables=tree.findall('.//w:tbl',ns)
            removed=tree.xpath('//w:del | //w:moveFrom | //w:delText',namespaces=ns)
            if removed:w.omit('DOCX_DELETED_OR_MOVED_FROM_TEXT_EXCLUDED',part=part,revision_nodes=len(removed))
            deleted_tags={'{'+ns['w']+'}del','{'+ns['w']+'}moveFrom'}
            for index,p in enumerate(tree.findall('.//w:p',ns),1):
                if any(a.tag in deleted_tags for a in p.iterancestors()):continue
                pieces=[]
                for e in p.iter():
                    if any(a.tag in deleted_tags for a in e.iterancestors()):continue
                    if e is not p and next((a for a in e.iterancestors() if a.tag=='{'+ns['w']+'}p'),None) is not p:continue
                    if not isinstance(e.tag,str):continue
                    tag=etree.QName(e).localname
                    if tag=='t' and e.text:pieces.append(e.text)
                    elif tag=='tab':pieces.append('\t')
                    elif tag in ('br','cr'):pieces.append('\n')
                loc={'kind':'docx_paragraph','part':part,'paragraph':index}
                tc=next((a for a in p.iterancestors() if a.tag=='{'+ns['w']+'}tc'),None)
                if tc is not None:
                    tr=tc.getparent();tbl=tr.getparent()
                    if tbl in tables:
                        loc.update(kind='docx_table_cell',table=tables.index(tbl)+1,row=list(tbl.findall('w:tr',ns)).index(tr)+1,column=list(tr.findall('w:tc',ns)).index(tc)+1)
                w.emit(''.join(pieces),loc)
            if tree.findall('.//w:drawing',ns) or tree.findall('.//w:object',ns):w.omit('DOCX_EMBEDDED_VISUALS_NOT_INTERPRETED',part=part)
    w.omit('DOCX_TEXT_SCOPE',scope='OOXML body/header/footer/footnote/endnote/comment text; embedded objects and visual semantics excluded')

def ocr(image,w,tools,stage,locator):
    from PIL import Image
    Image.MAX_IMAGE_PIXELS=40_000_000
    with Image.open(image) as im:
        if im.width*im.height>40_000_000:raise SourceError('IMAGE_PIXEL_LIMIT')
        size=[im.width,im.height]
        clean=Path(stage)/('ocr-'+os.urandom(6).hex()+'.png');im.convert('RGB').save(clean)
    out=run_tool([tools['tesseract']['path'],str(clean),'stdout','-l','eng','tsv'],stage)
    with out.open(encoding='utf8') as f:
        reader=csv.DictReader(f,delimiter='\t'); groups={}
        for row in reader:
            text=row.get('text','')
            if not text.strip():continue
            key=(row['block_num'],row['par_num'],row['line_num'])
            groups.setdefault(key,[]).append(row)
            if len(groups)>100000:raise SourceError('OCR_BLOCK_LIMIT')
        for index,rows in enumerate(groups.values(),1):
            x=min(int(r['left']) for r in rows);y=min(int(r['top']) for r in rows);right=max(int(r['left'])+int(r['width']) for r in rows);bottom=max(int(r['top'])+int(r['height']) for r in rows)
            w.emit(' '.join(r['text'] for r in rows),{**locator,'ocr_line':index,'bbox':[x,y,right-x,bottom-y],'bbox_units':'pixels','image_size':size,'language':'eng','confidence_mean':round(sum(float(r['conf']) for r in rows)/len(rows),3)},'OCR_DERIVED')
    w.methods.add('tesseract-eng-ocr');w.omit('OCR_IS_LOSSY_VISUAL_MEANING_NOT_EXTRACTED',**{k:v for k,v in locator.items() if k in ('page','timestamp_seconds')})

def pdf_parse(path,w,tools,stage):
    from pypdf import PdfReader
    reader=PdfReader(path,strict=False)
    if reader.is_encrypted:raise SourceError('PDF_ENCRYPTED')
    pages=len(reader.pages)
    for index,page in enumerate(reader.pages):
        if index>=2000:w.omit('PDF_PAGE_LIMIT',remaining=pages-index);break
        text=page.extract_text() or ''
        if len(text)>16*1024*1024:raise SourceError('PDF_PAGE_TEXT_LIMIT')
        if text.strip():w.emit(text,{'kind':'pdf_page','page':index+1});w.methods.add('pypdf-page-text')
        else:
            base=Path(stage)/f'pdf-page-{index+1}'
            run_tool([tools['pdftoppm']['path'],'-f',str(index+1),'-l',str(index+1),'-singlefile','-scale-to','4000','-png',str(path),str(base)],stage)
            ocr(base.with_suffix('.png'),w,tools,stage,{'kind':'pdf_page','page':index+1})
    w.omit('PDF_VISUAL_LAYOUT_NOT_FULLY_INTERPRETED',pages=pages)

def speech_parse(path,w,toolchain,stage,video=False):
    from faster_whisper import WhisperModel
    probe=run_tool([toolchain['tools']['ffprobe']['path'],'-v','error','-show_entries','format=duration:stream=codec_type','-of','json',str(path)],stage)
    info=json.loads(probe.read_text());duration=float(info.get('format',{}).get('duration',0));limit=min(duration,1800.)
    if not 0<duration<=86400:raise SourceError('MEDIA_DURATION_INVALID')
    streams={s.get('codec_type') for s in info.get('streams',[])}
    if 'audio' in streams:
        wav=Path(stage)/'audio.wav'
        run_tool([toolchain['tools']['ffmpeg']['path'],'-v','error','-nostdin','-protocol_whitelist','file,pipe','-i',str(path),'-t',str(limit),'-vn','-ac','1','-ar','16000','-acodec','pcm_s16le',str(wav)],stage)
        model=WhisperModel(toolchain['speech']['path'],device='cpu',compute_type='int8',local_files_only=True,cpu_threads=4)
        import wave
        import numpy as np
        with wave.open(str(wav),'rb') as pcm:
            if pcm.getnchannels()!=1 or pcm.getsampwidth()!=2 or pcm.getframerate()!=16000 or pcm.getnframes()>1800*16000:raise SourceError('AUDIO_PCM_FORMAT_INVALID')
            samples=np.frombuffer(pcm.readframes(pcm.getnframes()),dtype='<i2').astype(np.float32)/32768.0
        segments,meta=model.transcribe(samples,beam_size=5,vad_filter=True,condition_on_previous_text=False)
        for index,s in enumerate(segments,1):w.emit(s.text,{'kind':'audio_segment','segment_index':index,'start_seconds':float(s.start),'end_seconds':float(s.end),'language':meta.language},'ASR_DERIVED')
        w.methods.add('faster-whisper-base-local-asr');w.omit('ASR_IS_LOSSY_NOT_VERBATIM_VERIFIED')
        if duration>limit:w.omit('AUDIO_DURATION_LIMIT',from_seconds=limit,to_seconds=duration)
    else:w.omit('NO_AUDIO_STREAM')
    if video and 'video' in streams:
        count=min(60,max(1,int(duration/5)+1))
        for i in range(count):
            timestamp=min(i*5.,max(0.,duration-.01));frame=Path(stage)/f'frame-{i}.png'
            run_tool([toolchain['tools']['ffmpeg']['path'],'-v','error','-nostdin','-protocol_whitelist','file,pipe','-ss',str(timestamp),'-i',str(path),'-frames:v','1','-vf','scale=1920:1920:force_original_aspect_ratio=decrease',str(frame)],stage)
            ocr(frame,w,toolchain['tools'],stage,{'kind':'video_frame','frame':i+1,'timestamp_seconds':timestamp})
        w.omit('VIDEO_SAMPLED_FRAMES_ONLY',sample_interval_seconds=5,frames=count,duration_seconds=duration)

def parse(packet):
    stage=Path(packet['stage']);path=Path(packet['input']);fmt=packet['format'];toolchain=packet['toolchain'];w=Writer(stage)
    if fmt in ('utf8','checksum'):text_lines(path,w,'metadata_line' if fmt=='checksum' else 'source_lines','METADATA_ONLY' if fmt=='checksum' else 'TEXT_EXTRACTED');w.methods.add('strict-utf8-lines')
    elif fmt in ('json','jsonl'):JSONStream(path,w,fmt=='jsonl').parse();w.methods.add('streaming-json-scalar-values');w.omit('JSON_STRUCTURE_REPRESENTED_BY_LOCATORS_NOT_PROSE')
    elif fmt=='html':
        parser=InertHTML(w)
        with open(path,encoding='utf-8-sig') as f:
            while chunk:=f.read(65536):parser.feed(chunk)
        parser.close();w.methods.add('inert-html-text');w.omit('HTML_SCRIPTS_STYLES_AND_EMBEDDED_RESOURCES_EXCLUDED')
    elif fmt=='svg':
        from lxml import etree
        parser=etree.XMLParser(resolve_entities=False,no_network=True,load_dtd=False,huge_tree=False)
        tree=etree.parse(str(path),parser)
        if tree.docinfo.doctype:raise SourceError('SVG_DOCTYPE_FORBIDDEN')
        def inert_svg_text(element):
            pieces=[]
            def walk(node):
                if not isinstance(node.tag,str) or etree.QName(node).localname in ('script','style'):return
                if node.text:pieces.append(node.text)
                for child in node:
                    walk(child)
                    if child.tail:pieces.append(child.tail)
            walk(element)
            return ''.join(pieces)
        index=0
        for element in tree.iter():
            if not isinstance(element.tag,str):continue
            if etree.QName(element).localname in ('text','title','desc'):
                index+=1;w.emit(inert_svg_text(element),{'kind':'svg_element','element':index})
        w.methods.add('inert-svg-text');w.omit('SVG_NON_TEXT_VISUAL_MEANING_NOT_EXTRACTED')
    elif fmt=='docx':docx_parse(path,w);w.methods.add('inert-ooxml-text-parts')
    elif fmt=='pdf':pdf_parse(path,w,toolchain['tools'],stage)
    elif fmt=='rtf':
        from striprtf.striprtf import rtf_to_text
        if path.stat().st_size>32*1024*1024:raise SourceError('RTF_SIZE_LIMIT')
        text=rtf_to_text(path.read_text(encoding='utf8',errors='strict'))
        for i,p in enumerate(text.split('\n'),1):w.emit(p,{'kind':'rtf_paragraph','paragraph':i,'locator_basis':'decoded_paragraph'})
        w.methods.add('striprtf');w.omit('RTF_NON_TEXT_OBJECTS_NOT_EXTRACTED')
    elif fmt=='pages':
        converted=run_tool([toolchain['tools']['pages2text']['path'],str(path)],stage,180)
        with converted.open(encoding='utf8') as f:
            for index,paragraph in enumerate(f,1):w.emit(paragraph.rstrip('\n'),{'kind':'pages_paragraph','paragraph':index,'locator_basis':'converted_document_paragraph'})
        w.methods.add('libetonyek-pages-iwa-to-text');w.omit('PAGES_LOCATORS_REFER_TO_CONVERTED_PARAGRAPHS_NOT_IWA_COORDINATES')
        w.omit('PAGES_NON_TEXT_VISUALS_NOT_INTERPRETED')
    elif fmt=='image':ocr(path,w,toolchain['tools'],stage,{'kind':'image_ocr','image':1})
    elif fmt in ('audio','video'):speech_parse(path,w,toolchain,stage,fmt=='video')
    else:raise SourceError('UNSUPPORTED_FORMAT')
    coverage=w.close();write_json(stage/'worker-result.json',{'coverage':coverage,'status':'empty' if not coverage['blocks'] else 'partial' if coverage['omissions'] else 'complete'})

def main():
    os.umask(0o077)
    resource.setrlimit(resource.RLIMIT_CORE,(0,0));resource.setrlimit(resource.RLIMIT_CPU,(900,900));resource.setrlimit(resource.RLIMIT_FSIZE,(MAX_OUTPUT,MAX_OUTPUT));resource.setrlimit(resource.RLIMIT_NOFILE,(128,128))
    warnings.filterwarnings('ignore')
    try:parse(read_json(sys.argv[1]))
    except BaseException as error:
        code=error.code if isinstance(error,SourceError) else 'PARSER_'+type(error).__name__.upper()
        # No exception text, tracebacks, or source bodies in public diagnostics.
        print(code,file=sys.stderr);return 1
    return 0
if __name__=='__main__':sys.exit(main())
