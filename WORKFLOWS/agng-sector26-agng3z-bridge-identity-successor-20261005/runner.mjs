// Candidate entrypoints ONLY. This package's Owner approval does NOT permit invocation.
import fs from 'node:fs';
import path from 'node:path';
import {spawn} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {RUN,need,sha,canonical,pinnedFile,profileCandidate,verifyPrestart,checkKeyMetadata,checkAdmission,checkHost,checkResident,checkInput,verifyStartupAcceptance,l2,validateSpec,evaluate} from './contracts.mjs';
import {REPO,reference,load,create,physical,selection,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {snapshot,processes,listenerPids,observeIdentity,bindOwned,assertOwnedGroup} from './probe.mjs';
import {localRequest} from '../agng-sector26-agng3z-local-readiness-successor-20261004/transport.mjs';
import {ROOT,RUNOUT} from './prepare.mjs';
import {DESCRIPTOR_SHA} from './descriptor-pin.mjs';
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
export function inputRows(s,max){return s.document.passages.map(p=>{const b=s.raw.subarray(p.span.start_byte,p.span.end_byte),text=new TextDecoder('utf8',{fatal:true}).decode(b);checkInput(text,max);return {span_id:p.span.span_id,sha256:sha(b),text};});}
export function readResume(root,digest,kind){
 const done=path.join(root,'COMPLETE.json');if(fs.existsSync(done)){const d=load(reference(done));need(d.admission_sha256===digest&&d.kind===kind,'CONFLICTING_REPLAY');for(const r of d.outputs)load(r);const release=load(d.release);need(release.observed_gone&&release.heavyPhaseReleased&&release.listener_pids.length===0,'RELEASE_NOT_CONFIRMED');return {terminal:'NO_OP_RESUME',receipt:reference(done),...FLAGS};}
 need(!fs.existsSync(path.join(root,'INTENT.json')),'UNCERTAIN_START_NO_AUTOMATIC_RETRY');return null;
}
export function validateAudit(a,manifestSha,refs){
 need(a.issued_by==='A0'&&a.decision==='PASS_OFFLINE_BRIDGE_IDENTITY_CONTRACT'&&a.scope==='OFFLINE_BRIDGE_IDENTITY_TWO_STAGE_STARTUP'&&a.runtime_manifest_sha256===manifestSha,'DESIGNATED_CHANGED_CONTRACT_AUDIT_REQUIRED');
 need(a.bridge_descriptor_sha256===DESCRIPTOR_SHA&&a.g0_evidence,'BRIDGE_AUDIT_PROVENANCE_REQUIRED');
 const g=load(a.g0_evidence);
 need(g.issued_by==='G0'&&g.decision==='BRIDGE_PROVENANCE_VERIFIED_PRESTART_ONLY'&&g.runtime_manifest_sha256===manifestSha&&g.bridge_descriptor_sha256===DESCRIPTOR_SHA&&g.engineStarts===0,'G0_BRIDGE_PROVENANCE_REQUIRED');
 for(const [key,ref]of Object.entries(refs))need(a[key+'_sha256']===ref.sha256,'AUDIT_INPUT_CLOSURE');return a;
}
function validateExecution(admissionRef,kind){
 const a=load(admissionRef),mr=reference(path.join(ROOT,'MANIFEST.v1.json')),m=load(mr);
 need(a.runtime_manifest_sha256===mr.sha256&&m.run_id===RUN,'MANIFEST_BINDING');for(const r of [...m.files,...m.dependencies])pinnedFile(r);pinnedFile(m.node);need(fs.realpathSync(process.execPath)===m.node.path&&process.version===m.node.version,'NODE_BINDING');
 const refs={selection:a.selection,engine:a.engine_ref,profile:a.profile,evaluation_spec:a.evaluation_spec};validateAudit(load(a.audit),mr.sha256,refs);
 const engine=verifyPrestart(load(a.engine_ref)),profile=profileCandidate(load(a.profile));need(profile.model===engine.model&&profile.modelDigest===engine.modelDigest,'MODEL_BINDING');
 const bindings={runtime_manifest_sha256:mr.sha256,selection_sha256:a.selection.sha256,engine_sha256:a.engine_ref.sha256,profile_sha256:a.profile.sha256,evaluation_spec_sha256:a.evaluation_spec.sha256,audit_sha256:a.audit.sha256,boot_uuid:a.boot_uuid,chip:a.chip};
 if(kind==='EMBEDDING'){need(a.startup_acceptance,'STARTUP_ACCEPTANCE_REQUIRED');bindings.startup_acceptance_sha256=a.startup_acceptance.sha256;verifyStartupAcceptance(load(a.startup_acceptance),engine,bindings);}
 need(physical(a.output_root)===RUNOUT,'OUTPUT_SCOPE');const outstat=fs.statSync(RUNOUT);need(outstat.uid===process.getuid()&&(outstat.mode&0o777)===0o700,'OUTPUT_PRIVATE');
 return {a,bindings,engine,profile,kind};
}
export async function run(admissionRef,kind){
 need(['STARTUP','EMBEDDING'].includes(kind),'PHASE_KIND');const {a,bindings,engine,profile}=validateExecution(admissionRef,kind),bootstrap=kind==='STARTUP';
 const phaseRoot=path.join(RUNOUT,kind.toLowerCase()+'-'+admissionRef.sha256.slice(0,16));
 if(fs.existsSync(phaseRoot)){physical(phaseRoot);const resumed=readResume(phaseRoot,admissionRef.sha256,kind);if(resumed)return resumed;}
 let s,spec,rows=[],inputs=[];if(!bootstrap){s=selection(a.selection);spec=validateSpec(load(a.evaluation_spec),s);rows=inputRows(s,a.max_input_bytes);checkInput(a.query,a.max_input_bytes);need(sha(a.query)===a.query_sha256,'QUERY_BINDING');
  inputs=[{id:'RUN_QUERY',text:a.query},...spec.probes.map((p,i)=>({id:'PROBE_'+i,text:checkInput(p.query,a.max_input_bytes)})),...rows.map(p=>({id:p.span_id,text:p.text}))];}
 checkKeyMetadata(engine,{remeasure:true});need(listenerPids().length===0,'EXISTING_LISTENER_NOT_OWNED');checkHost(a,snapshot(RUNOUT,engine.ollama),null,engine.ollama);checkAdmission(a,bindings,Date.now(),true,kind);
 const lockPath=path.join(RUNOUT,'HEAVY_PHASE.lock'),lockFd=fs.openSync(lockPath,fs.constants.O_CREAT|fs.constants.O_EXCL|fs.constants.O_WRONLY|fs.constants.O_NOFOLLOW,0o600),lockStat=fs.fstatSync(lockFd);
 let child=null,closed=false,group=null,owned=null,failure=null,release=null,versionRef=null,residentRef=null;const all=[],outputs=[];const deadline=Math.min(Date.parse(a.expires_at),Date.now()+a.timeout_seconds*1000);
 const check=()=>{checkAdmission(a,bindings,Date.now(),false,kind);need(Date.now()<deadline,'EXECUTION_TIMEOUT');return checkHost(a,snapshot(RUNOUT,engine.ollama),owned,engine.ollama);};
 try{
  if(!fs.existsSync(phaseRoot))fs.mkdirSync(phaseRoot,{mode:0o700});physical(phaseRoot);
  create(phaseRoot,'INTENT.json',{run_id:RUN,kind,admission:admissionRef,started_at:new Date().toISOString(),automatic_retry:false});
  child=spawn(engine.ollama.path,['serve'],{cwd:phaseRoot,detached:true,stdio:'ignore',env:{PATH:'/usr/bin:/bin',LANG:'C',HOME:engine.ollama_home,OLLAMA_HOST:'127.0.0.1:11434',OLLAMA_MODELS:physical(engine.model_root),OLLAMA_NO_CLOUD:'1',OLLAMA_MAX_LOADED_MODELS:'1',OLLAMA_NUM_PARALLEL:'1',OLLAMA_MAX_QUEUE:'1',OLLAMA_KEEP_ALIVE:'10m',OLLAMA_DEBUG:'0'}});
  child.on('error',()=>{failure='ENGINE_START_FAILED';});child.on('close',()=>{closed=true;});group=child.pid;need(Number.isSafeInteger(group)&&group>1,'ENGINE_PID_REQUIRED');
  await new Promise((resolve,reject)=>{child.once('spawn',resolve);child.once('error',reject);});
  owned=bindOwned(observeIdentity(engine.ollama),group,engine.ollama,process.pid);
  create(phaseRoot,'PROCESS.json',{...owned,executablePin:engine.ollama,run_id:RUN});
  let listening=false;for(let i=0;i<40;i++){check();need(!closed&&!failure,'ENGINE_EXITED');const pids=listenerPids();if(pids.length){need(pids.length===1&&pids[0]===group,'LISTENER_CUSTODY_MISMATCH');listening=true;break;}await delay(250);}need(listening,'ENGINE_NOT_LISTENING');
  async function request(route,body,name){check();const owners=listenerPids();need(owners.length===1&&owners[0]===group,'LISTENER_CHANGED');const r=await localRequest(profile.endpoint,route,body,Math.min(bootstrap?5000:30000,deadline-Date.now()));
   // Inputs are never logged. Responses here contain metadata or vectors, not source bodies.
   const rawPath=path.join(phaseRoot,name+'.RAW.json');fs.writeFileSync(rawPath,r.bytes,{flag:'wx',mode:0o600});const ref=reference(rawPath);create(phaseRoot,name+'.META.json',{status:r.status,response:ref,at:new Date().toISOString()});need(r.status===200,'LOCAL_HTTP_FAILURE');return {ref,value:load(ref)};}
  const version=await request('/api/version',null,'VERSION');versionRef=version.ref;need(version.value.version===engine.ollama_version,'ENGINE_VERSION');
  const resident=await request('/api/ps',null,'RESIDENT_PRE');residentRef=resident.ref;need(Array.isArray(resident.value.models)&&resident.value.models.length===0,'STARTUP_NOT_EMPTY');
  if(!bootstrap)for(let off=0;off<inputs.length;off+=a.max_batch){const batch=inputs.slice(off,off+a.max_batch),name='BATCH.'+String(off).padStart(5,'0');
   create(phaseRoot,name+'.INTENT.json',{input_ids:batch.map(x=>x.id),input_sha256:sha(canonical(batch)),modelDigest:profile.modelDigest,truncate:false});
   const r=await request('/api/embed',{model:profile.model,input:batch.map(x=>x.text),truncate:false,dimensions:profile.dimensions,keep_alive:'10m'},name);
   need(r.value.model===profile.model&&Array.isArray(r.value.embeddings)&&r.value.embeddings.length===batch.length,'EMBEDDING_RESPONSE');all.push(...r.value.embeddings.map(v=>l2(v,profile.dimensions)));
   const after=await request('/api/ps',null,name+'.RESIDENT');checkResident(after.value.models,profile);need(after.value.models.length===1,'EXPECTED_MODEL_NOT_OBSERVED');check();create(phaseRoot,name+'.CHECKPOINT.json',{offset:off,count:batch.length,raw:r.ref,residency:after.ref,complete:true});
  }
  checkKeyMetadata(engine,{remeasure:true});verifyPrestart(engine);check();
 }catch(e){failure=e.code??'LOCAL_PHASE_FAILED';}
 finally{
  let gone=false;try{if(group){const own=processes().find(x=>x.pid===group);if(own){
    need(!closed&&child.exitCode===null&&child.signalCode===null,'PROCESS_IDENTITY_CHANGED');
    pinnedFile(engine.ollama);const identity=observeIdentity(engine.ollama);
    if(!owned)owned=bindOwned(identity,group,engine.ollama,process.pid);
    assertOwnedGroup(identity,owned,engine.ollama);process.kill(-group,'SIGTERM');
   }
   for(let i=0;i<40;i++){if(!processes().some(x=>x.pgid===group)){gone=true;break;}await delay(100);}}
   else gone=true;
   const listeners=listenerPids();release=create(phaseRoot,'RELEASE.json',{run_id:RUN,admission_sha256:admissionRef.sha256,pgid:group,observed_at:new Date().toISOString(),observed_gone:gone,listener_pids:listeners,heavyPhaseReleased:gone&&listeners.length===0});
   need(gone&&listeners.length===0,'ENGINE_RELEASE_UNCONFIRMED');const current=fs.lstatSync(lockPath);need(current.ino===lockStat.ino&&current.dev===lockStat.dev&&!current.isSymbolicLink(),'LOCK_IDENTITY_CHANGED');fs.unlinkSync(lockPath);
  }catch(e){failure=e.code??'RELEASE_OBSERVATION_FAILED';}finally{fs.closeSync(lockFd);}
 }
 if(failure){create(phaseRoot,'FAIL.json',{terminal:'FAIL_CLOSED',code:failure,release,admission:admissionRef,automatic_retry:false,...FLAGS});throw Object.assign(Error(failure),{code:failure});}
 if(bootstrap){const observation=create(phaseRoot,'STARTUP_OBSERVATION.json',{schema:'agng3z.serve-only-observation.v1',run_id:RUN,terminal:'SERVE_ONLY_OBSERVED_RELEASED_NOT_EMBEDDING_QUALIFIED',...bindings,admission_sha256:admissionRef.sha256,version_response:versionRef,resident_response:residentRef,release,modelCalls:0,providerCalls:0,corpusInputs:0,existingKeyMetadataUnchanged:true,selectedModelPinsUnchanged:true,observationLimits:'Version, empty residency, key stat and selected blobs only; not a whole-filesystem or network side-effect proof.',embeddingQualified:false,...FLAGS});outputs.push(observation);}
 else{const vectors={schema:'agng3z.local-embedding-candidate.v1',run_id:RUN,source_sha256:s.document.source.sha256,source_snapshot_sha256:s.document.witness.source_snapshot_sha256,candidate_profile_sha256:sha(canonical(profile)),modelDigest:profile.modelDigest,proof_class:'ACTUAL_LOCAL_EMBEDDINGS',fixture:false,query:a.query,query_sha256:a.query_sha256,query_vector:all[0],probe_vectors:all.slice(1,1+spec.probes.length),rows:rows.map((r,i)=>({span_id:r.span_id,input_sha256:r.sha256,vector:all[1+spec.probes.length+i]}))};
  outputs.push(create(phaseRoot,'VECTORS.json',vectors));outputs.push(create(phaseRoot,'EVALUATION.json',evaluate(spec,vectors,profile,rows.map(r=>r.span_id))));}
 const receipt=create(phaseRoot,'COMPLETE.json',{terminal:bootstrap?'STARTUP_OBSERVATION_G0_ACCEPTANCE_OWED':'LOCAL_VECTORS_MEASURED_G0_QUALIFICATION_OWED',kind,admission_sha256:admissionRef.sha256,outputs,release,...FLAGS});return {receipt,...FLAGS};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===5,'USAGE_KIND_ADMISSION_PATH_SHA');const r=reference(process.argv[3]);need(r.sha256===process.argv[4],'ADMISSION_PIN');console.log(JSON.stringify(await run(r,process.argv[2])));}catch(e){console.log(JSON.stringify({terminal:'FAIL_CLOSED',code:e.code??'RUNNER_VALIDATION_FAILED',...FLAGS}));process.exitCode=2;}}
