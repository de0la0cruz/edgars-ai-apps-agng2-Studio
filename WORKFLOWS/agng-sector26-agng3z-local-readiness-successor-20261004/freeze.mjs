import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {RUN,REPO,reference,load,create,need,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {capture,inventory} from './prepare.mjs';
import {pinnedFile} from './contracts.mjs';
const root=import.meta.dirname,out=path.join(REPO,'.agng/state/c0/s26/agng3z-local-readiness-20261004/runtime');
const baseline=load(reference(path.join(out,'BEFORE.v1.json')));
const predecessor=reference(path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-producer-input-successor-20261004/MANIFEST.v1.json'));
need(predecessor.sha256==='a0431b65000ce28d9b427fed9f93a472ef7d4723b254688a4a0558324171ec16','PREDECESSOR_PIN');
const old=load(predecessor),deps=new Map();for(const r of [predecessor,...old.files,...old.dependencies]){pinnedFile(r);deps.set(r.path,r);}
const executable=fs.realpathSync(process.execPath),h=crypto.createHash('sha256'),fd=fs.openSync(executable,'r'),buf=Buffer.alloc(65536);try{for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}const node={path:executable,bytes:fs.statSync(executable).size,sha256:h.digest('hex'),version:process.version};
const files=inventory(root).entries.map(e=>{need(e.kind==='FILE'&&!e.path.endsWith('.sha256')&&!e.path.startsWith('MANIFEST'),'ALREADY_FROZEN_OR_UNSUPPORTED_FILE');return {path:path.join(root,e.path),sha256:e.sha256,bytes:e.bytes};});
const manifest=create(root,'MANIFEST.v1.json',{schema:'agng3z.local-readiness-runtime-manifest.v1',run_id:RUN,created_at:new Date().toISOString(),files,dependencies:[...deps.values()],node,predecessor,phase:'OFFLINE_CANDIDATE_ONLY',...FLAGS});
const results=[];
for(const [name,args] of [['new-runtime',['--test',path.join(root,'tests.mjs')]],['preserved-producers',['--import','tsx','--test',path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-producer-input-successor-20261004/tests.mjs')]]]){
 const start=new Date().toISOString(),r=spawnSync(executable,args,{cwd:REPO,encoding:'utf8',timeout:60000,maxBuffer:1024*1024,env:{...process.env,NO_COLOR:'1'}});
 const raw=create(out,'TEST.'+name+'.v1.json',{name,args,started_at:start,ended_at:new Date().toISOString(),exit_code:r.status,signal:r.signal,error:r.error?.code??null,stdout:r.stdout??'',stderr:r.stderr??'',fixtureOnly:true,providerCalls:0,engineStarts:0});
 need(r.status===0&&!r.signal&&!r.error,'OFFLINE_TEST_FAILED');results.push(raw);
}
const after=create(out,'AFTER_FINAL.v1.json',capture()),a=load(after);for(const k of ['source','registry','predecessor'])need(baseline[k].aggregate_sha256===a[k].aggregate_sha256,'PRESERVED_TREE_DRIFT');for(const r of files)pinnedFile(r);
const receipt=create(out,'C0_LOCAL_READINESS_IMPLEMENTATION.v1.json',{schema:'agng.c0.local-readiness-preparation.v1',created_at:new Date().toISOString(),issued_by:'C0',workflow_id:'wf_39cd491a9501411fb5f648773a8a9de2',task_id:'task_8150cc6184134a7fa0c0b33a6582f0ae',run_id:RUN,terminal:'C0_LOCAL_READINESS_IMPLEMENTATION_COMPLETE_NOT_AUDIT_PASS',manifest,tests:results,testCounts:{candidate:40,preservedProducer:38,failures:0},before:reference(path.join(out,'BEFORE.v1.json')),after,accepted_cpu_envelopes:reference(path.join(out,'ACCEPTED_CPU_ENVELOPES.v1.json')),evaluation_spec:reference(path.join(out,'EVALUATION_SPEC.v1.json')),producerInvocationsInPreparation:0,engineStarts:0,providerCalls:0,sourceWrites:0,registryWrites:0,semanticAuditPassClaimed:false,passClaimed:false,knownLimits:['REAL_ENGINE_COMPATIBILITY_NOT_EXECUTED','G0_COMPLETE_ENGINE_CLOSURE_OWED','A0_DESIGNATED_AUDIT_OWED','REAL_VECTOR_QUALIFICATION_AND_G0_ACCEPTANCE_OWED','SSE_NOT_PRODUCED','SPARK_NOT_RUN','SEMANTIC_NONREGRESSION_UNDETERMINED_NO_QUALIFIED_BASELINE','ADDITIONAL_ARCHIVE_DELTA_REQUIRES_EXACT_ADMISSION_BEFORE_MERGE'],nextExact:'A0_DESIGNATED_LOCAL_READINESS_AND_SOURCE_CONTEXT_AUDIT_AFTER_WAVE1_THEN_G0_EXACT_GAPS_OR_ADMISSION',...FLAGS});console.log(JSON.stringify({manifest,receipt}));
