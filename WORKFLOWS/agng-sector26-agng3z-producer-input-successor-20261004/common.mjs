import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {parseStrictJson} from '../agng-sector12-regex-astsp-sse-v1.0.0/src/security.mjs';
export const ROOT=import.meta.dirname, REPO=path.resolve(ROOT,'../..');
export const RUN='agng3z-gothic-20261001T170600Z';
export const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
export function canonical(x){return JSON.stringify(sort(x));}
function sort(x){if(Array.isArray(x))return x.map(sort);if(x&&typeof x==='object')return Object.fromEntries(Object.keys(x).sort().map(k=>[k,sort(x[k])]));return x;}
export function need(ok,code){if(!ok)throw Object.assign(Error(code),{code});}
export function physical(p){p=path.resolve(p);need(fs.realpathSync(p)===p,'SYMLINK_FORBIDDEN');return p;}
export function contains(parent,child){const r=path.relative(parent,child);return r===''||(!path.isAbsolute(r)&&r.split(path.sep)[0]!=='..');}
export function bytes(p,max=64*1024*1024){physical(p);const s=fs.statSync(p);need(s.isFile()&&s.size<=max,'INPUT_BOUND');const b=fs.readFileSync(p),t=fs.statSync(p);need(s.size===t.size&&s.mtimeMs===t.mtimeMs&&s.ino===t.ino,'INPUT_CHANGED');return b;}
export function reference(p){const b=bytes(p);return {path:p,sha256:sha(b),bytes:b.length};}
export function verified(r){need(r&&/^[a-f0-9]{64}$/.test(r.sha256)&&Number.isSafeInteger(r.bytes),'REFERENCE_INVALID');const b=bytes(r.path);need(b.length===r.bytes&&sha(b)===r.sha256,'REFERENCE_DRIFT');return b;}
export function json(b){return parseStrictJson(b.toString('utf8'));}
export function load(r){return json(verified(r));}
export function create(root,name,value){physical(root);need(/^[A-Za-z0-9_.-]+$/.test(name),'OUTPUT_NAME');const p=path.join(root,name),raw=Buffer.from(JSON.stringify(value,null,2)+'\n');const fd=fs.openSync(p,fs.constants.O_WRONLY|fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_NOFOLLOW,0o600);try{fs.writeFileSync(fd,raw);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.writeFileSync(p+'.sha256',sha(raw)+'  '+name+'\n',{flag:'wx',mode:0o600});return reference(p);}
export function spanId(s){return sha(Buffer.concat([Buffer.from('agng.passage-span.v1\0'),Buffer.from(canonical({end_byte:s.end_byte,offset_unit:s.offset_unit,revision_id:s.revision_id,schema_version:'1.0.0',source_digest:s.source_sha256,source_snapshot_digest:s.source_snapshot_sha256,start_byte:s.start_byte,witness_id:s.witness_id}))]));}
export function selection(r){const x=load(r);need(x.run_id===RUN&&x.sourceWrites===0,'SELECTION_RUN');const raw=verified(x.source),w=x.witness;
  need(w.source_sha256===sha(raw)&&w.revision_id===x.source.sha256&&w.relative_path===path.basename(x.source.path),'WITNESS_BINDING');
  const ids=new Set();let end=-1;
  for(const p of x.passages){const s=p.span;need(s.offset_unit==='UTF8_BYTE'&&s.schema_version==='1.0.0','OFFSET_UNIT');need(Number.isSafeInteger(s.start_byte)&&Number.isSafeInteger(s.end_byte)&&s.start_byte>=end&&s.end_byte>s.start_byte&&s.end_byte<=raw.length,'SPAN_RANGE');end=s.end_byte;
    for(const k of ['source_sha256','revision_id','witness_id','source_snapshot_sha256'])need(s[k]===w[k],'SPAN_IDENTITY');
    need(s.span_id===spanId(s)&&!ids.has(s.span_id),'SPAN_ID');ids.add(s.span_id);
    const q=raw.subarray(s.start_byte,s.end_byte);new TextDecoder('utf-8',{fatal:true}).decode(q);need(sha(q)===p.raw_sha256,'QUOTE_DRIFT');
    const lineAt=n=>raw.subarray(0,n).toString('utf8').split('\n').length;
    need(w.citation_scheme==='MARKDOWN_UTF8_LINE_RANGE'&&p.locus===`L${lineAt(s.start_byte)}-L${lineAt(s.end_byte)}`,'LOCUS_WRONG_SOURCE_LINE');
    need(w.locators.some(l=>l.start_byte===s.start_byte&&l.end_byte===s.end_byte&&l.locus===p.locus&&l.offset_unit==='UTF8_BYTE'&&l.scheme===w.citation_scheme),'LOCUS_UNBOUND');
  }
  new TextDecoder('utf-8',{fatal:true}).decode(raw);return {document:x,raw,text:raw.toString('utf8')};
}
export const FLAGS={green:false,live:false,productGreen:false,productLive:false,integrated:false,admitted:false,path1Hold:true};
