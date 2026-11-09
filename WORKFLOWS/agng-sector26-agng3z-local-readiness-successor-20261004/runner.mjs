import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {RUN,sha,canonical,need,profileCandidate,checkAdmission,checkHost,l2,validateSpec,evaluate,verifyEngine,pinnedFile} from './contracts.mjs';
import {load,bytes,json,verified,reference,selection,physical,contains,create,REPO,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {snapshot,processes,listenerPids} from './probe.mjs';
import {localRequest} from './transport.mjs';
const ROOT=import.meta.dirname;
const EXPECTED_OUTPUT=path.join(REPO,'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic',RUN,'local-readiness-20261004');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
export function inputRows(s,maxBytes){return s.document.passages.map(p=>{const b=s.raw.subarray(p.span.start_byte,p.span.end_byte);need(b.length<=maxBytes,'WHOLE_SPAN_EXCEEDS_BOUND_NO_TRUNCATION');return {span_id:p.span.span_id,sha256:sha(b),text:new TextDecoder('utf8',{fatal:true}).decode(b)};});}
export function readResume(root,admissionSha){
 const done=path.join(root,'SSE_QUALIFICATION.COMPLETE.json');if(fs.existsSync(done)){const d=json(bytes(done));need(d.admission_sha256===admissionSha,'CONFLICTING_REPLAY');for(const k of ['vectors','evaluation','release'])verified(d[k]);const release=load(d.release);need(release.observed_gone===true&&release.heavyPhaseReleased===true&&Array.isArray(release.listener_pids)&&release.listener_pids.length===0,'RELEASE_NOT_CONFIRMED');return {terminal:'NO_OP_RESUME',receipt:reference(done),...FLAGS};}
 need(!fs.existsSync(path.join(root,'SSE_QUALIFICATION.INTENT.json')),'UNCERTAIN_START_NO_AUTOMATIC_RETRY');return null;
}
export async function run(admissionRef){
 const a=load(admissionRef),manifestRef=reference(path.join(ROOT,'MANIFEST.v1.json')),manifest=load(manifestRef);
 need(a.runtime_manifest_sha256===manifestRef.sha256,'MANIFEST_BINDING');for(const r of [...manifest.files,...manifest.dependencies])pinnedFile(r);pinnedFile(manifest.node);need(fs.realpathSync(process.execPath)===manifest.node.path&&process.version===manifest.node.version,'NODE_BINDING');
 const audit=load(a.audit);need(audit.issued_by==='A0'&&audit.decision==='PASS'&&audit.runtime_manifest_sha256===manifestRef.sha256,'DESIGNATED_AUDIT_REQUIRED');for(const [key,ref] of Object.entries({selection:a.selection,engine:a.engine_ref,profile:a.profile,evaluation_spec:a.evaluation_spec}))need(audit[key+'_sha256']===ref.sha256,'AUDIT_INPUT_CLOSURE');
 const engine=verifyEngine(load(a.engine_ref)),p=profileCandidate(load(a.profile)),s=selection(a.selection),spec=validateSpec(load(a.evaluation_spec),s);
 need(p.modelDigest===engine.modelDigest&&p.model===engine.model,'MODEL_BINDING');
 const bindings={runtime_manifest_sha256:manifestRef.sha256,selection_sha256:a.selection.sha256,engine_sha256:a.engine_ref.sha256,profile_sha256:a.profile.sha256,evaluation_spec_sha256:a.evaluation_spec.sha256,audit_sha256:a.audit.sha256};
 const root=physical(a.output_root);need(root===EXPECTED_OUTPUT&&contains(root,a.phase_lock_path),'OUTPUT_OR_LOCK_SCOPE');
 physical(path.dirname(a.phase_lock_path));
 const resumed=readResume(root,admissionRef.sha256);if(resumed)return resumed;
 checkAdmission(a,bindings);
 const rows=inputRows(s,a.max_input_bytes);need(typeof a.query==='string'&&a.query.length>0&&Buffer.byteLength(a.query)<=a.max_input_bytes&&sha(a.query)===a.query_sha256,'QUERY_BINDING');
 const inputs=[{id:'RUN_QUERY',text:a.query},...spec.probes.map((x,i)=>({id:'PROBE_'+i,text:x.query})),...rows.map(x=>({id:x.span_id,text:x.text}))];
 need(listenerPids().length===0,'EXISTING_LISTENER_NOT_OWNED');checkHost(a,snapshot(root));checkAdmission(a,bindings);
 const lock=fs.openSync(a.phase_lock_path,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600);fs.closeSync(lock);
 create(root,'SSE_QUALIFICATION.INTENT.json',{run_id:RUN,admission:admissionRef,started_at:new Date().toISOString(),automatic_retry:false});
 let child=null,childClosed=false,group=null,failure=null,release=null;const all=[];
 const deadline=Math.min(Date.parse(a.expires_at),Date.now()+a.timeout_seconds*1000);
 const check=()=>{checkAdmission(a,bindings,Date.now(),false);need(Date.now()<deadline,'EXECUTION_TIMEOUT');return checkHost(a,snapshot(root),group);};
 try{
  // OLLAMA has no credentials, cloud features, model pull endpoint or remote fallback.
  child=spawn(engine.ollama.path,['serve'],{cwd:root,detached:true,stdio:'ignore',env:{PATH:'/usr/bin:/bin',LANG:'C',HOME:engine.ollama_home,OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_MODELS:physical(engine.model_root),OLLAMA_NO_CLOUD:'1',OLLAMA_MAX_LOADED_MODELS:'1',OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_QUEUE:'1',OLLAMA_KEEP_ALIVE:'10m',OLLAMA_DEBUG:'0'}});
  child.on('error',()=>{failure='ENGINE_START_FAILED';});child.on('close',()=>{childClosed=true;});group=child.pid;need(Number.isSafeInteger(group)&&group>1,'ENGINE_PID_REQUIRED');create(root,'SSE_QUALIFICATION.PROCESS.json',{pid:group,pgid:group,uid:process.getuid(),executable:engine.ollama,run_id:RUN});
  let listening=false;for(let i=0;i<40;i++){check();need(!childClosed&&!failure,'ENGINE_EXITED');const owners=listenerPids();if(owners.length){need(owners.length===1&&owners[0]===group,'LISTENER_CUSTODY_MISMATCH');listening=true;break;}await delay(250);}need(listening,'ENGINE_NOT_LISTENING');
  const version=await localRequest(p.endpoint,'/api/version',null,Math.min(5000,deadline-Date.now()));need(version.status===200&&json(version.bytes).version===engine.ollama_version,'ENGINE_VERSION');
  for(let offset=0;offset<inputs.length;offset+=a.max_batch){
   check();need(listenerPids().every(pid=>pid===group)&&listenerPids().length===1,'LISTENER_CHANGED');
   const resident=await localRequest(p.endpoint,'/api/ps',null,Math.min(5000,deadline-Date.now()));const ps=json(resident.bytes);need(resident.status===200&&Array.isArray(ps.models)&&ps.models.every(x=>x.digest===p.modelDigest),'UNEXPECTED_MODEL_RESIDENT');
   const batch=inputs.slice(offset,offset+a.max_batch),name='BATCH.'+String(offset).padStart(5,'0');
   create(root,name+'.INTENT.json',{input_ids:batch.map(x=>x.id),input_sha256:sha(canonical(batch)),modelDigest:p.modelDigest,truncate:false,created_at:new Date().toISOString()});
   const response=await localRequest(p.endpoint,'/api/embed',{model:p.model,input:batch.map(x=>x.text),truncate:false,dimensions:p.dimensions,keep_alive:'10m'},Math.min(30000,deadline-Date.now()));
   // Response vectors preserved before parsing/postchecks. Input corpus text is never logged.
   const rawPath=path.join(root,name+'.RAW.json');fs.writeFileSync(rawPath,response.bytes,{flag:'wx',mode:0o600});
   create(root,name+'.RAW_META.json',{status:response.status,raw:reference(rawPath),at:new Date().toISOString()});
   need(response.status===200,'EMBEDDING_HTTP_FAILURE');const answer=json(response.bytes);need(answer.model===p.model&&Array.isArray(answer.embeddings)&&answer.embeddings.length===batch.length,'EMBEDDING_RESPONSE');
   all.push(...answer.embeddings.map(v=>l2(v,p.dimensions)));check();create(root,name+'.CHECKPOINT.json',{offset,count:batch.length,raw:reference(rawPath),complete:true});
  }
 }catch(e){failure=e.code??'LOCAL_EMBEDDING_EXECUTION_FAILED';}
 finally{
  // Never signal an arbitrary or re-used pid. Only the still-owned child process group.
  let observedGone=false;try{if(child&&group){const own=processes().find(x=>x.pid===group);if(own){need(own.pgid===group&&own.uid===process.getuid()&&!childClosed,'PROCESS_IDENTITY_CHANGED');process.kill(-group,'SIGTERM');}for(let i=0;i<40;i++){if(!processes().some(x=>x.pgid===group)){observedGone=true;break;}await delay(100);}}else observedGone=true;
   release=create(root,'SSE_QUALIFICATION.RELEASE.json',{run_id:RUN,pgid:group,observed_gone:observedGone,observed_at:new Date().toISOString(),listener_pids:listenerPids(),heavyPhaseReleased:observedGone,productGreen:false});
   need(observedGone&&listenerPids().length===0,'ENGINE_RELEASE_UNCONFIRMED');
  }catch(e){failure=e.code??'RELEASE_OBSERVATION_FAILED';}
 }
 if(failure){create(root,'SSE_QUALIFICATION.FAIL.json',{terminal:'FAIL_CLOSED',code:failure,admission:admissionRef,release,automatic_retry:false,...FLAGS});throw Object.assign(Error(failure),{code:failure});}
 checkAdmission(a,bindings,Date.now(),false);checkHost(a,snapshot(root));
 const vectors={schema:'agng3z.local-embedding-candidate.v1',run_id:RUN,source_sha256:s.document.source.sha256,source_snapshot_sha256:s.document.witness.source_snapshot_sha256,candidate_profile_sha256:sha(canonical(p)),modelDigest:p.modelDigest,proof_class:'ACTUAL_LOCAL_EMBEDDINGS',fixture:false,query:a.query,query_sha256:a.query_sha256,query_vector:all[0],probe_vectors:all.slice(1,1+spec.probes.length),rows:rows.map((r,i)=>({span_id:r.span_id,input_sha256:r.sha256,vector:all[1+spec.probes.length+i]}))};
 const vectorRef=create(root,'SSE_QUALIFICATION.VECTORS.json',vectors),evaluation=create(root,'SSE_QUALIFICATION.EVALUATION.json',evaluate(spec,vectors,p));
 const done=create(root,'SSE_QUALIFICATION.COMPLETE.json',{terminal:'LOCAL_VECTORS_MEASURED_G0_QUALIFICATION_OWED',admission_sha256:admissionRef.sha256,vectors:vectorRef,evaluation,release,providerCalls:0,productionEligible:false,...FLAGS});return {receipt:done,...FLAGS};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===4,'USAGE_ADMISSION_PATH_SHA');const ref=reference(process.argv[2]);need(ref.sha256===process.argv[3],'ADMISSION_PIN');console.log(JSON.stringify(await run(ref)));}catch(e){console.log(JSON.stringify({terminal:'FAIL_CLOSED',code:e.code??'RUNNER_VALIDATION_FAILED',...FLAGS}));process.exitCode=2;}}
