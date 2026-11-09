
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
  const spans=input.selection.spans.filter(x=>x.source_path===source.source_path);
  for(const span of spans){
   // Coordinate padding is bounded by the compact selected-text projection. It
   // preserves offsets without presenting another block as adjacent source text.
   const prefix=Buffer.from(raw.subarray(0,span.start_byte));
   for(let i=0;i<prefix.length;i++)if(prefix[i]!==10)prefix[i]=32;
   const isolated=Buffer.concat([prefix,raw.subarray(span.start_byte,span.end_byte)]);
   const text=new TextDecoder('utf-8',{fatal:true}).decode(isolated);
   const blockDigest=crypto.createHash('sha256').update(isolated).digest('hex');
   const s={raw:isolated,text,document:{run_id:input.selection.run_id,source:{sha256:blockDigest},witness:{witness_id:blockDigest,revision_id:blockDigest,source_snapshot_sha256:input.selection.snapshot_sha256},passages:[{span:{span_id:span.span_id,start_byte:span.start_byte,end_byte:span.end_byte}}]}};
   results.REGISTRY.push(registry(s,r)); results.EXCHANGE.push(exchange(s,projection)); results.ASTSP.push(astsp(s));
  }
 }
 fs.writeFileSync(input.output,JSON.stringify({registry:r.identity,results}),{flag:'wx',mode:0o600});
 process.stdout.write(JSON.stringify({ok:true}));
}catch(e){process.stderr.write(JSON.stringify({code:'CPU_PRODUCER_FAILED',type:e?.name??'Error'}));process.exitCode=2;}
