// Offline candidate. Only a separately admitted executor may invoke the transport.
import fs from 'node:fs';
import crypto from 'node:crypto';
import {RUN,sha,canonical,need,load,verified,physical} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
export {RUN,sha,canonical,need};
export const MIN_RESERVE=6*1024**3, MAX_SWAP_DELTA=512*1024**2;
export function profileCandidate(p){
 need(p.documentClass==='SECTOR12_EMBEDDING_PROFILE'&&p.schemaVersion==='1.0'&&p.provider==='OLLAMA_LOOPBACK','PROFILE_SCHEMA');
 need(p.status==='BOUND_NOT_EVALUATED'&&p.productionEligibleAfterEvaluation===false&&!Object.hasOwn(p,'productionEligible'),'PROFILE_PREMATURE_ELIGIBILITY');
 need(p.endpoint==='http://127.0.0.1:11434'&&/^[a-z0-9_.-]+(?::[a-z0-9_.-]+)?$/.test(p.model)&&!p.model.includes('cloud'),'LOCAL_MODEL_ONLY');
 need(/^[a-f0-9]{64}$/.test(p.modelDigest)&&Number.isSafeInteger(p.dimensions)&&p.dimensions>=32&&p.dimensions<=8192&&p.normalization==='L2'&&p.truncate===false,'PROFILE_IDENTITY');return p;
}
export function qualifyProfile(candidate,evaluation,acceptance,refs){
 profileCandidate(candidate);
 for(const k of ['candidate','evaluation','vectors'])need(/^[a-f0-9]{64}$/.test(refs[k]),'QUALIFICATION_PINS');
 need(evaluation.proof_class==='ACTUAL_LOCAL_EMBEDDINGS'&&evaluation.fixture===false&&evaluation.decision==='PASS'&&evaluation.candidate_profile_sha256===sha(canonical(candidate)),'MEASURED_EVALUATION_REQUIRED');
 need(acceptance.issued_by==='G0'&&acceptance.run_id===RUN&&acceptance.decision==='ACCEPT_EXACT_EVALUATED_LOCAL_VECTORS'&&acceptance.candidate_profile_sha256===refs.candidate&&acceptance.evaluation_sha256===refs.evaluation&&acceptance.vectors_sha256===refs.vectors,'G0_QUALIFICATION_REQUIRED');
 // Explicit derived schema, never add an unknown key to the S12 closed schema.
 return {schema:'agng3z.qualified-sse-profile.v1',provider:candidate.provider,status:'ACTIVE',productionEligible:true,model:candidate.model,modelDigest:candidate.modelDigest,dimensions:candidate.dimensions,normalization:'L2',truncate:false,endpoint:candidate.endpoint,qualification:refs};
}
export function qualificationBridge(candidate,measured,vectors,acceptance,refs){
 const profile=qualifyProfile(candidate,measured,acceptance,refs);
 need(vectors.run_id===RUN&&vectors.proof_class==='ACTUAL_LOCAL_EMBEDDINGS'&&vectors.fixture===false&&vectors.modelDigest===candidate.modelDigest&&vectors.candidate_profile_sha256===sha(canonical(candidate)),'QUALIFICATION_VECTOR_IDENTITY');
 const profile_sha256=sha(canonical(profile));
 return {profile,vectors:{...vectors,profile_sha256,qualification:refs},evaluation:{...measured,profile_sha256,qualification:refs},terminal:'DERIVED_QUALIFICATION_CANDIDATE_REQUIRES_G0_EXACT_OUTPUT_BIND',resultSseProduced:false};
}
export function checkAdmission(a,bindings,now=Date.now(),starting=true){
 need(a.schema==='agng3z.local-sse-admission.v1'&&a.issued_by==='G0'&&a.decision==='ADMIT_LOCAL_EMBEDDING_QUALIFICATION'&&a.run_id===RUN,'ADMISSION_REQUIRED');
 for(const k of ['runtime_manifest_sha256','selection_sha256','engine_sha256','profile_sha256','evaluation_spec_sha256','audit_sha256'])need(/^[a-f0-9]{64}$/.test(a[k])&&a[k]===bindings[k],'ADMISSION_BINDING');
 need(a.phase==='MLX_DENSE'&&a.engine==='OLLAMA_LOOPBACK_EMBEDDINGS'&&a.exclusive_phase===true&&a.provider_calls===0&&a.automatic_retry===false,'PHASE_SCOPE');
 need(Number.isSafeInteger(a.timeout_seconds)&&a.timeout_seconds>0&&a.timeout_seconds<=600,'TIMEOUT_BOUND');
 const ts=['observed_at','last_start_at','expires_at'].map(k=>Date.parse(a[k]));need(ts.every(Number.isFinite)&&ts[0]<=now&&now<ts[2]&&ts[1]<=ts[2]-a.timeout_seconds*1000,'M06_TIME');
 if(starting)need(now<ts[1]&&ts[2]-now>=a.timeout_seconds*1000,'FULL_WINDOW_ABSENT');
 need(a.pressure===1&&Number.isSafeInteger(a.min_reserve_bytes)&&a.min_reserve_bytes>=MIN_RESERVE&&Number.isSafeInteger(a.max_swap_delta_bytes)&&a.max_swap_delta_bytes>=0&&a.max_swap_delta_bytes<=MAX_SWAP_DELTA&&a.exclusive_phase===true,'RESOURCE_FLOOR');
 need(Number.isSafeInteger(a.swap_used_bytes)&&a.swap_used_bytes>=0&&Number.isSafeInteger(a.disk_reserve_bytes)&&a.disk_reserve_bytes>0,'RESOURCE_BASELINE');
 need(Number.isSafeInteger(a.max_batch)&&a.max_batch>=1&&a.max_batch<=8&&Number.isSafeInteger(a.max_input_bytes)&&a.max_input_bytes>0&&a.max_input_bytes<=8192,'INPUT_BOUNDS');return a;
}
export function checkHost(a,h,ownedGroup=null){
 need(h.boot_uuid===a.boot_uuid&&h.chip===a.chip&&h.pressure===1,'HOST_BOOT_CHIP_PRESSURE_MISMATCH');
 for(const k of ['reserve_bytes','swap_used_bytes','free_disk_bytes'])need(Number.isSafeInteger(h[k])&&h[k]>=0,'TELEMETRY_REQUIRED');
 need(h.reserve_bytes>=a.min_reserve_bytes&&h.swap_used_bytes-a.swap_used_bytes<=a.max_swap_delta_bytes&&h.free_disk_bytes>=a.disk_reserve_bytes,'RESOURCE_HOLD');
 need(Array.isArray(h.engines)&&h.engines.every(x=>ownedGroup!==null&&x.pgid===ownedGroup&&x.uid===process.getuid()),'UNOWNED_ENGINE_RESIDENT');return h;
}
export function l2(v,dimensions){need(Array.isArray(v)&&v.length===dimensions&&v.every(Number.isFinite),'VECTOR_INVALID');const n=Math.sqrt(v.reduce((a,x)=>a+x*x,0));need(n>0&&Number.isFinite(n),'VECTOR_NORM');return v.map(x=>x/n);}
export function cosine(a,b){need(a.length===b.length,'DIMENSION_MISMATCH');return a.reduce((s,x,i)=>s+x*b[i],0);}
export function validateSpec(spec,s){
 need(spec.schema==='agng3z.semantic-evaluation-spec.v1'&&spec.run_id===RUN&&spec.source_sha256===s.document.source.sha256&&spec.frozen_before_execution===true,'EVAL_SPEC_BINDING');
 need(spec.model_tuning===false&&spec.probes.length>=12&&spec.probes.length<=64,'EVAL_MINIMUM');
 const ids=new Set(s.document.passages.map(x=>x.span.span_id)),used=new Set(),queries=new Set();
 for(const p of spec.probes){need(p.query.trim().length>=16&&p.query.length<=1024&&!queries.has(p.query),'EVAL_QUERY');queries.add(p.query);need(['calibration','holdout'].includes(p.split)&&p.relevant.length>0&&p.negative.length>0&&p.rationale.trim(),'EVAL_LABELS');
  for(const id of [...p.relevant,...p.negative]){need(ids.has(id)&&!used.has(id),'EVAL_NOT_DISJOINT');used.add(id);}
 }
 need(spec.probes.filter(p=>p.split==='holdout').length>=8,'HOLDOUT_MINIMUM');
 need(spec.thresholds.holdout_pairwise_accuracy>=0.875&&spec.thresholds.holdout_recall_at_10>=0.75&&spec.thresholds.max_structural_failures===0,'EVAL_THRESHOLD_WEAKENED');return spec;
}
export function evaluate(spec,vectors,candidate){
 profileCandidate(candidate);need(vectors.proof_class==='ACTUAL_LOCAL_EMBEDDINGS'&&vectors.fixture===false&&vectors.candidate_profile_sha256===sha(canonical(candidate)),'ACTUAL_VECTORS_REQUIRED');
 need(vectors.run_id===RUN&&vectors.source_sha256===spec.source_sha256&&Array.isArray(vectors.probe_vectors)&&vectors.probe_vectors.length===spec.probes.length,'EVAL_VECTOR_BINDING');
 const rows=new Map(vectors.rows.map(r=>[r.span_id,l2(r.vector,candidate.dimensions)]));need(rows.size===vectors.rows.length,'DUPLICATE_VECTOR');
 let pairwise=0,recall=0,n=0;const probes=[];
 for(const [i,p] of spec.probes.entries()){const q=l2(vectors.probe_vectors[i],candidate.dimensions);need([...p.relevant,...p.negative].every(x=>rows.has(x)),'EVAL_VECTOR_COVERAGE');const score=id=>cosine(q,rows.get(id));const positive=Math.max(...p.relevant.map(score)),negative=Math.max(...p.negative.map(score));const top=[...rows].map(([id,v])=>({id,score:cosine(q,v)})).sort((a,b)=>b.score-a.score||a.id.localeCompare(b.id)).slice(0,10);const hit=top.some(x=>p.relevant.includes(x.id));
  probes.push({index:i,split:p.split,positive,negative,pairwise:positive>negative,recall_at_10:hit});if(p.split==='holdout'){n++;pairwise+=positive>negative?1:0;recall+=hit?1:0;}}
 need(n>=8,'HOLDOUT_MINIMUM');const metrics={holdout_pairwise_accuracy:pairwise/n,holdout_recall_at_10:recall/n,structural_failures:0};return {schema:'agng3z.measured-embedding-evaluation.v1',run_id:RUN,proof_class:'ACTUAL_LOCAL_EMBEDDINGS',fixture:false,candidate_profile_sha256:sha(canonical(candidate)),evaluation_set_sha256:sha(canonical(spec)),metrics,probes,decision:metrics.holdout_pairwise_accuracy>=spec.thresholds.holdout_pairwise_accuracy&&metrics.holdout_recall_at_10>=spec.thresholds.holdout_recall_at_10?'PASS':'FAIL',semanticAuditPassClaimed:false,productionEligible:false};
}
export function verifyEngine(e){
 need(e.schema==='agng3z.local-engine-closure.v1'&&e.issued_by==='G0'&&e.cached_model_only===true&&e.no_cloud===true,'ENGINE_CLOSURE');
 need(e.automatic_key_creation===false&&e.automatic_download===false,'ENGINE_UNADMITTED_SIDE_EFFECTS');
 need(e.model_manifest&&Array.isArray(e.files)&&e.files.length>0,'ENGINE_FILES');for(const r of e.files)pinnedFile(r);pinnedFile(e.ollama);verified(e.model_manifest);const m=load(e.model_manifest);
 need(sha(verified(e.model_manifest))===e.modelDigest,'MODEL_MANIFEST_DRIFT');
 for(const r of [m.config,...m.layers])need(r&&/^sha256:[a-f0-9]{64}$/.test(r.digest)&&e.files.some(x=>x.sha256===r.digest.slice(7)&&x.bytes===r.size),'MODEL_BLOB_UNBOUND');
 need(e.startup_side_effects_verified===true&&e.startup_evidence&&e.existing_key&&e.ollama_home,'STARTUP_SIDE_EFFECT_EVIDENCE_REQUIRED');verified(e.startup_evidence);
 physical(e.ollama_home);const key=e.existing_key;need(key.path===e.ollama_home+'/.ollama/id_ed25519','EXISTING_KEY_LOCATION');physical(key.path);const k=fs.statSync(key.path);
 need(k.isFile()&&k.size>0&&k.size===key.bytes&&k.ino===key.inode&&k.uid===process.getuid()&&k.uid===key.uid&&(k.mode&0o077)===0,'EXISTING_KEY_METADATA_CHANGED');
 // Private key bytes are never read, hashed, copied, generated or logged here.
 return e;
}
export function pinnedFile(r){
 need(r&&/^[a-f0-9]{64}$/.test(r.sha256)&&Number.isSafeInteger(r.bytes)&&r.bytes>=0&&r.bytes<=16*1024**3,'FILE_REFERENCE');physical(r.path);const s=fs.statSync(r.path);need(s.isFile()&&s.size===r.bytes,'FILE_SIZE');const h=crypto.createHash('sha256'),buf=Buffer.alloc(65536),fd=fs.openSync(r.path,'r');try{for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}const t=fs.statSync(r.path);need(s.ino===t.ino&&s.mtimeMs===t.mtimeMs&&s.size===t.size&&h.digest('hex')===r.sha256,'FILE_DRIFT');return r;
}
