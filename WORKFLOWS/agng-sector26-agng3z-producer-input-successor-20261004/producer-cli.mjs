// Future admitted precursor execution. No network/model starts; no G0 acceptance minted.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT,REPO,RUN,FLAGS,sha,bytes,json,load,verified,selection,physical,contains,create,need} from './common.mjs';
export function admit(a,manifestSha,bundleSha,now=new Date()){
 need(a.schema==='agng3z.precursor-admission.v1'&&a.issued_by==='G0'&&a.decision==='ADMIT_EXACT_OFFLINE_PRECURSOR'&&a.run_id===RUN,'PRECURSOR_ADMISSION_REQUIRED');
 need(a.runtime_manifest_sha256===manifestSha&&a.input_bundle_sha256===bundleSha,'ADMISSION_BINDING');
 need(Number.isFinite(Date.parse(a.last_start_at))&&Number.isFinite(Date.parse(a.expires_at))&&Number.isFinite(Date.parse(a.issued_at)),'TIME_INVALID');
 need(Date.parse(a.issued_at)<=+now&&+now<Date.parse(a.last_start_at)&&Date.parse(a.last_start_at)<=Date.parse(a.expires_at),'START_WINDOW_CLOSED');
 need(['REGISTRY','EXCHANGE','ASTSP','SSE'].includes(a.lens)&&a.provider_calls===0&&a.heavy_starts===0&&a.automatic_retry===false,'EFFECT_SCOPE');
 need(a.fixture===false&&a.source_writes===false&&typeof a.wave_set_id==='string'&&a.wave_set_id.length>0,'PROOF_SCOPE');return a;
}
export function verifyClosure(manifestSha){
 const raw=bytes(path.join(ROOT,'MANIFEST.v1.json'));need(sha(raw)===manifestSha,'MANIFEST_DRIFT');const m=json(raw);
 for(const f of [...m.files,...m.dependencies])verified(f);
 const executable=bytes(m.node.path,256*1024*1024);need(physical(process.execPath)===m.node.path&&executable.length===m.node.bytes&&sha(executable)===m.node.sha256&&process.version===m.node.version,'NODE_RUNTIME_DRIFT');
 need(m.status==='OFFLINE_IMPLEMENTATION_NOT_ADMITTED','MANIFEST_SCOPE');return m;
}
export function verifyAudit(audit,manifestSha,bundleSha,disclosureSha){need(audit.issued_by==='A0'&&audit.decision==='PASS'&&audit.runtimeManifestSha256===manifestSha&&audit.input_bundle_sha256===bundleSha&&audit.disclosureManifestSha256===disclosureSha,'EXACT_A0_INPUT_AUDIT');}
export function resumeReadback(root,name,admissionSha,manifestSha,bundleSha){
 const complete=path.join(root,name+'.json'),started=path.join(root,name+'.STARTED.json');
 if(fs.existsSync(complete)){const done=json(bytes(complete));need(done.admission_sha256===admissionSha&&done.runtime_manifest_sha256===manifestSha&&done.input_bundle_sha256===bundleSha,'CONFLICTING_REPLAY');verified(done.result);return {terminal:'NO_OP_RESUME',receipt:complete,result:done.result,...FLAGS};}
 need(!fs.existsSync(started),'STARTED_WITHOUT_COMPLETION_RECONCILIATION_REQUIRED');return null;
}
export async function run(admissionPath,admissionSha,manifestSha){
 verifyClosure(manifestSha);const raw=bytes(admissionPath);need(sha(raw)===admissionSha,'ADMISSION_DRIFT');const a=json(raw),bundle=load(a.bundle);admit(a,manifestSha,a.bundle.sha256);
 const audit=load(a.audit);load(bundle.disclosure_manifest);verifyAudit(audit,manifestSha,a.bundle.sha256,bundle.disclosure_manifest.sha256);
 const resource=load(a.resource);need(resource.issued_by==='G0'&&resource.run_id===RUN&&resource.decision==='ADMIT_BOUNDED_CPU_PRECURSOR'&&Date.parse(resource.expires_at)>Date.now()&&resource.pressure===1&&resource.reserveBytes>=6442450944,'CURRENT_RESOURCE_GUARD');
 need(bundle.schema==='agng3z.precursor-input.v1'&&bundle.run_id===RUN,'INPUT_SCHEMA');
 const s=selection(bundle.selection);const root=physical(a.output_root),source=physical(s.document.source.path);
 const archive=physical(path.join(REPO,'CERG-R(ASe)LDLOMLAN SOURCE'));
 need(!contains(root,source)&&!contains(archive,root)&&!contains(root,archive),'SOURCE_OUTPUT_OVERLAP');
 const approvedRoot=physical(bundle.precursor_output_root);need(root===approvedRoot,'OUTPUT_SCOPE');
 const name='PRODUCER.'+a.lens;const resumed=resumeReadback(root,name,admissionSha,manifestSha,a.bundle.sha256);if(resumed)return resumed;
 const engines=await import('./producers.mjs');
 // All inputs checked before committing START. The process may not extend its window.
 let extra=[];if(a.lens==='SSE'){need(a.vectors&&a.profile&&a.evaluation&&a.vector_acceptance,'SSE_BOUND_INPUTS_REQUIRED');extra=[load(a.vectors),load(a.profile),load(a.evaluation)];const acceptance=load(a.vector_acceptance);need(acceptance.issued_by==='G0'&&acceptance.run_id===RUN&&acceptance.decision==='ACCEPT_EXACT_EVALUATED_LOCAL_VECTORS'&&acceptance.vectors_sha256===a.vectors.sha256&&acceptance.profile_sha256===a.profile.sha256&&acceptance.evaluation_sha256===a.evaluation.sha256,'SSE_INPUT_ACCEPTANCE_REQUIRED');}
 admit(a,manifestSha,a.bundle.sha256);create(root,name+'.STARTED.json',{run_id:RUN,admission_sha256:admissionSha,at:new Date().toISOString(),automatic_retry:false});
 const r=engines[a.lens.toLowerCase()](s,...extra);need(Date.now()<Date.parse(a.expires_at),'EXECUTION_WINDOW_EXPIRED');
 const rr=create(root,name+'.RESULT.json',r);
 const producer=create(root,name+'.json',{schema:'agng3z.actual-cpu-producer.v1',run_id:RUN,lens:a.lens,proof_class:'ACTUAL_EXECUTION',fixture:false,result_sha256:rr.sha256,result:rr,runtime_manifest_sha256:manifestSha,input_bundle_sha256:a.bundle.sha256,admission_sha256:admissionSha,resource_sha256:a.resource.sha256,providerCalls:0,heavyStarts:0,acceptance:'G0_EXACT_RESULT_READBACK_OWED',...FLAGS});
 return {terminal:'PRODUCED_NOT_ACCEPTED',producer,result:rr,...FLAGS};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===5,'USAGE_ADMISSION_PATH_SHA_MANIFEST_SHA');console.log(JSON.stringify(await run(...process.argv.slice(2))));}catch(e){console.log(JSON.stringify({terminal:'FAIL_CLOSED',code:e.code??'VALIDATION_FAILED',...FLAGS}));process.exitCode=2;}}
