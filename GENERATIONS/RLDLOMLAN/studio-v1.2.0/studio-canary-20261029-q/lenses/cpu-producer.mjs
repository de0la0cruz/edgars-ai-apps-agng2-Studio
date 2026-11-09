
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {pathToFileURL} from 'node:url';
try {
 const input=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const {registry,exchange,astsp,liveRegistry,exchangeProjection}=await import(pathToFileURL(path.join(input.root,'WORKFLOWS/agng-sector26-agng3z-producer-input-successor-20261004/producers.mjs')).href);
 const r=liveRegistry(),projection=exchangeProjection(r),results={REGISTRY:[],EXCHANGE:[],ASTSP:[]};
 if(r.identity.loaded_sha256!==input.selection.registry.sha256)throw Error('REGISTRY_PIN');
 for(const source of input.selection.sources){
  const raw=fs.readFileSync(source.source_path),digest=crypto.createHash('sha256').update(raw).digest('hex');
  if(digest!==source.sha256||raw.length!==source.bytes)throw Error('SOURCE_DRIFT');
  const text=new TextDecoder('utf-8',{fatal:true}).decode(raw);
  const spans=input.selection.spans.filter(x=>x.source_path===source.source_path);
  const s={raw,text,document:{run_id:input.selection.run_id,source:{sha256:digest},witness:{witness_id:source.sha256,revision_id:source.sha256,source_snapshot_sha256:input.selection.snapshot_sha256},passages:spans.map(x=>({span:{span_id:x.span_id,start_byte:x.start_byte,end_byte:x.end_byte}}))}};
  results.REGISTRY.push(registry(s,r)); results.EXCHANGE.push(exchange(s,projection)); results.ASTSP.push(astsp(s));
 }
 fs.writeFileSync(input.output,JSON.stringify({registry:r.identity,results}),{flag:'wx',mode:0o600});
 process.stdout.write(JSON.stringify({ok:true}));
}catch(e){process.stderr.write(JSON.stringify({code:'CPU_PRODUCER_FAILED',type:e?.name??'Error'}));process.exitCode=2;}
