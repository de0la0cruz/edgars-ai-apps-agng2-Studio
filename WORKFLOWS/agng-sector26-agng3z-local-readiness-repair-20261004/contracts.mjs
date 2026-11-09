import fs from 'node:fs';
import path from 'node:path';
import {RUN,sha,canonical,need,load,physical} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import * as prior from '../agng-sector26-agng3z-local-readiness-successor-20261004/contracts.mjs';
import {RESERVE_FORMULA} from './probe.mjs';
export {RUN,sha,canonical,need,RESERVE_FORMULA};
export const {l2,validateSpec}=prior;
export function profileCandidate(p){
 prior.profileCandidate(p);const required=['schemaVersion','documentClass','status','profileId','provider','endpoint','model','modelDigest','dimensions','normalization','truncate','productionEligibleAfterEvaluation'];
 need(required.every(k=>Object.hasOwn(p,k))&&Object.keys(p).every(k=>required.includes(k)||k==='notes')&&typeof p.profileId==='string'&&/^[A-Za-z0-9._-]{3,128}$/.test(p.profileId)&&(!Object.hasOwn(p,'notes')||typeof p.notes==='string'),'S12_PROFILE_CLOSED_SCHEMA');return p;
}
export function qualifyProfile(p,...args){profileCandidate(p);return prior.qualifyProfile(p,...args);}
export function qualificationBridge(p,...args){profileCandidate(p);return prior.qualificationBridge(p,...args);}
export const MIN_RESERVE=6*1024**3,MAX_SWAP_DELTA=512*1024**2,MAX_INPUT_BYTES=1024;
export function pinnedFile(r){need(r&&typeof r.path==='string'&&!/(?:^|\/)(?:id_ed25519(?:\.pub)?|id_rsa|priv_validator_key\.json|\.env(?:\..*)?)$/.test(r.path),'KEY_OR_SECRET_NOT_HASHABLE');return prior.pinnedFile(r);}
export function checkKeyMetadata(e,{remeasure=false}={}){
 const k=e.existing_key;need(k&&k.path===e.ollama_home+'/.ollama/id_ed25519'&&k.bytesRead===false&&k.hashed===false&&k.generated===false&&k.copied===false,'KEY_METADATA_ONLY');
 need(Number.isSafeInteger(k.bytes)&&k.bytes>0&&Number.isSafeInteger(k.inode)&&k.inode>0&&k.uid===process.getuid()&&k.mode==='0600','KEY_METADATA_INVALID');
 if(remeasure){physical(e.ollama_home);physical(k.path);const s=fs.statSync(k.path);need(s.isFile()&&s.size===k.bytes&&s.ino===k.inode&&s.uid===k.uid&&(s.mode&0o777)===0o600,'KEY_METADATA_CHANGED');}
 return k; // Metadata only, never read/hash key bytes. Live stat requires later custody.
}
export function verifyPrestart(e){
 need(e.schema==='agng3z.prestart-engine-inventory.v2'&&e.issued_by==='G0'&&e.run_id===RUN&&e.decision==='PRESTART_INVENTORY_ONLY','PRESTART_INVENTORY_REQUIRED');
 need(e.startupObserved===false&&e.embeddingQualified===false&&e.admitted===false&&e.cached_model_only===true&&e.no_cloud===true&&e.runtime_automatic_download===false&&e.runtime_automatic_key_creation===false,'PRESTART_NONCLAIMS');
 checkKeyMetadata(e);need(Array.isArray(e.files)&&e.files.length>0,'ENGINE_FILES');
 for(const r of [...e.files,e.ollama,e.model_manifest]){need(r.path!==e.existing_key.path,'PRIVATE_KEY_NOT_A_PINNED_FILE');pinnedFile(r);}
 physical(e.model_root);need(e.model_manifest.path===path.join(e.model_root,'manifests/registry.ollama.ai/library/embeddinggemma/latest')&&e.model==='embeddinggemma:latest','MODEL_CACHE_TAG');
 const m=load(e.model_manifest);need(e.modelDigest===e.model_manifest.sha256,'MODEL_MANIFEST_DRIFT');
 const blobs=[m.config,...m.layers];need(new Set(blobs.map(x=>x.digest)).size===blobs.length&&e.files.length===blobs.length,'SELECTED_BLOB_SET_ONLY');
 for(const b of blobs)need(/^sha256:[a-f0-9]{64}$/.test(b.digest)&&e.files.some(x=>x.path===path.join(e.model_root,'blobs',b.digest.replace(':','-'))&&x.sha256===b.digest.slice(7)&&x.bytes===b.size),'MODEL_BLOB_UNBOUND');
 need(Array.isArray(e.admittedDownloads)&&e.admittedDownloads.length>0&&e.admittedDownloads.every(x=>x.request_id&&x.authorization_id&&x.scope&&x.receipt),'HISTORICAL_DOWNLOAD_PROVENANCE');
 for(const x of e.admittedDownloads)load(x.receipt);return e;
}
export function checkAdmission(a,b,now=Date.now(),starting=true,kind='EMBEDDING'){
 const bootstrap=kind==='STARTUP';need(bootstrap||kind==='EMBEDDING','PHASE_KIND');
 need(a.schema==='agng3z.local-resource-admission.v2'&&a.issued_by==='G0'&&a.run_id===RUN&&a.decision===(bootstrap?'ADMIT_SERVE_ONLY_STARTUP_OBSERVATION':'ADMIT_LOCAL_EMBEDDING_QUALIFICATION'),'ADMISSION_REQUIRED');
 for(const k of ['runtime_manifest_sha256','selection_sha256','engine_sha256','profile_sha256','evaluation_spec_sha256','audit_sha256'])need(/^[a-f0-9]{64}$/.test(a[k])&&a[k]===b[k],'ADMISSION_BINDING');
 if(!bootstrap)need(/^[a-f0-9]{64}$/.test(a.startup_acceptance_sha256)&&a.startup_acceptance_sha256===b.startup_acceptance_sha256,'STARTUP_ACCEPTANCE_REQUIRED');
 need(a.phase===(bootstrap?'OLLAMA_SERVE_ONLY_OBSERVATION':'MLX_DENSE')&&a.engine==='OLLAMA_LOOPBACK_EMBEDDINGS'&&a.exclusive_phase===true&&a.provider_calls===0&&a.automatic_retry===false,'PHASE_SCOPE');
 need(a.reserve_formula===RESERVE_FORMULA&&a.pressure_source==='kern.memorystatus_vm_pressure_level'&&a.pressure===1,'RESOURCE_METRIC_MISMATCH');
 need(Number.isSafeInteger(a.timeout_seconds)&&a.timeout_seconds>0&&a.timeout_seconds<=(bootstrap?60:600),'TIMEOUT_BOUND');
 const [observed,last,expires]=['observed_at','last_start_at','expires_at'].map(k=>Date.parse(a[k]));need([observed,last,expires,now].every(Number.isFinite)&&observed<=now&&now<expires&&last>=observed&&last<=expires-a.timeout_seconds*1000,'M06_TIME');
 if(starting)need(now<last&&expires-now>=a.timeout_seconds*1000&&now-observed<=300000,'FULL_WINDOW_OR_FRESHNESS_ABSENT');
 need(Number.isSafeInteger(a.min_reserve_bytes)&&a.min_reserve_bytes>=MIN_RESERVE&&Number.isSafeInteger(a.max_swap_delta_bytes)&&a.max_swap_delta_bytes>=0&&a.max_swap_delta_bytes<=MAX_SWAP_DELTA,'RESOURCE_FLOOR');
 for(const k of ['swap_used_bytes','disk_reserve_bytes'])need(Number.isSafeInteger(a[k])&&a[k]>=0,'RESOURCE_BASELINE');need(a.disk_reserve_bytes>0,'DISK_FLOOR');
 need(typeof a.boot_uuid==='string'&&a.boot_uuid.length>0&&typeof a.chip==='string'&&a.chip.length>0,'HOST_IDENTITY');
 need(a.key_metadata_stat_authorized===true&&a.owned_process_cleanup_authorized===true,'LIFECYCLE_CUSTODY_REQUIRED');
 if(bootstrap)need(a.model_calls===0&&a.corpus_inputs===0,'SERVE_ONLY_SCOPE');
 else need(a.token_budget_basis==='UTF8_BYTE_CEILING_1024_PLUS_32_SPECIAL_FAIL_ON_OVERFLOW'&&a.context_tokens===2048&&a.max_input_bytes<=MAX_INPUT_BYTES&&a.max_input_bytes>0&&Number.isSafeInteger(a.max_input_bytes)&&Number.isSafeInteger(a.max_batch)&&a.max_batch>=1&&a.max_batch<=8,'INPUT_CONTEXT_BOUND');return a;
}
export function checkHost(a,h,ownedGroup=null){
 need(a.reserve_formula===RESERVE_FORMULA&&h.reserve_formula===RESERVE_FORMULA&&h.speculativeCacheCounted===false&&h.compressorPagesUsedAsPhysicalReserve===false,'RESOURCE_METRIC_MISMATCH');
 return prior.checkHost(a,h,ownedGroup);
}
export function checkResident(models,p){need(Array.isArray(models)&&models.length<=1&&models.every(x=>x.name===p.model&&x.digest===p.modelDigest),'UNEXPECTED_MODEL_RESIDENT');return models;}
export function checkInput(text,max=MAX_INPUT_BYTES){need(typeof text==='string'&&text.length>0&&Buffer.byteLength(text)<=max&&max<=MAX_INPUT_BYTES,'WHOLE_INPUT_EXCEEDS_CONTEXT_BUDGET_NO_TRUNCATION');return text;}
export function verifyStartupAcceptance(accept,e,bindings){
 need(accept.schema==='agng3z.startup-observation-acceptance.v1'&&accept.issued_by==='G0'&&accept.run_id===RUN&&accept.decision==='ACCEPT_EXACT_SERVE_ONLY_OBSERVATION','STARTUP_ACCEPTANCE_REQUIRED');
 for(const k of ['runtime_manifest_sha256','engine_sha256','profile_sha256','audit_sha256'])need(accept[k]===bindings[k],'STARTUP_ACCEPTANCE_BINDING');
 const o=load(accept.observation);need(o.schema==='agng3z.serve-only-observation.v1'&&o.run_id===RUN&&o.terminal==='SERVE_ONLY_OBSERVED_RELEASED_NOT_EMBEDDING_QUALIFIED'&&o.engine_sha256===bindings.engine_sha256&&o.runtime_manifest_sha256===bindings.runtime_manifest_sha256&&o.profile_sha256===bindings.profile_sha256&&o.audit_sha256===bindings.audit_sha256,'STARTUP_OBSERVATION_BINDING');
 need(o.boot_uuid===accept.boot_uuid&&o.boot_uuid===bindings.boot_uuid&&o.chip===bindings.chip&&o.modelCalls===0&&o.providerCalls===0&&o.corpusInputs===0&&o.existingKeyMetadataUnchanged===true&&o.selectedModelPinsUnchanged===true,'STARTUP_OBSERVATION_SCOPE');
 const version=load(o.version_response),resident=load(o.resident_response),release=load(o.release);need(version.version===e.ollama_version&&Array.isArray(resident.models)&&resident.models.length===0,'STARTUP_VERSION_OR_RESIDENCY');
 need(release.observed_gone===true&&release.heavyPhaseReleased===true&&release.listener_pids.length===0&&release.admission_sha256===o.admission_sha256,'STARTUP_RELEASE_REQUIRED');return o;
}
export function evaluate(spec,vectors,p,selectedIds){
 need(Array.isArray(selectedIds)&&selectedIds.length>0&&new Set(selectedIds).size===selectedIds.length,'EXPECTED_SPANS_REQUIRED');
 need(vectors.modelDigest===p.modelDigest&&vectors.rows.length===selectedIds.length&&vectors.rows.every(r=>selectedIds.includes(r.span_id)),'STRUCTURAL_SELECTED_COVERAGE');
 need(spec.thresholds.max_structural_failures===0,'STRUCTURAL_THRESHOLD');
 const result=prior.evaluate(spec,vectors,p);
 result.structuralValidation={performed:true,expectedSpanCount:selectedIds.length,actualSpanCount:vectors.rows.length,uniqueSpanCount:new Set(vectors.rows.map(x=>x.span_id)).size,checks:['exact_selected_ids','unique_ids','all_dimensions_finite_nonzero','probe_count','label_coverage','run_source_profile_model_binding'],failureCount:0,onFailure:'THROWS_NO_EVALUATION_PASS'};
 result.scope='EIGHT_HOLDOUT_PARAPHRASE_QUERIES_ONE_PINNED_WITNESS';result.nonregression='UNDETERMINED_NO_QUALIFIED_BASELINE';result.wholeArchiveSemanticAdequacy=false;return result;
}
