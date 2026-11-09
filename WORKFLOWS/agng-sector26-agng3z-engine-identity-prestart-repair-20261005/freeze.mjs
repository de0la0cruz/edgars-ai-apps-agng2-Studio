// Explicit offline sealing only. No engine, loopback, provider, key read/stat or download.
import fs from 'node:fs';
import path from 'node:path';
import {REPO,RUN,create,reference,load,need,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {ROOT,OUT,RUNOUT,PREVIOUS,captureAll} from './prepare.mjs';
import {snapshot,listenerPids} from './probe.mjs';
import {pinnedFile,checkHost} from './contracts.mjs';
const node={path:'/Users/edgardelacruz/.local/bin/node',bytes:122129232,sha256:'e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b',version:'v24.21.0'};
pinnedFile(node);need(fs.realpathSync(process.execPath)===node.path&&process.version===node.version,'NODE_PIN');
need(!fs.existsSync(ROOT+'/MANIFEST.v1.json'),'ALREADY_FROZEN');
const inputRef=reference(OUT+'/INPUTS.v1.json'),input=load(inputRef),before=load(input.before),prior=load(input.predecessorInputs);
for(const pin of input.pins)pinnedFile(pin);
const testRef=reference(OUT+'/TEST_SUMMARY.attempt3.json'),testSummary=load(testRef);
need(testSummary.success&&testSummary.failed===0&&testSummary.total===testSummary.passed,'TESTS_REQUIRED');
for(const t of testSummary.tests){const raw=load(t.raw);need(raw.exitCode===0&&raw.fixtureOnly===true,'TEST_RAW_REQUIRED');for(const p of raw.codeInputs)pinnedFile(p);}
const g0=load(input.pins[2]),engine=g0.physicalBinaries.ollama;pinnedFile(engine);
const measurements=[];
for(let i=0;i<3;i++){
 const start=performance.now(),h=snapshot(ROOT,engine),snapshotMs=performance.now()-start;
 const ls=performance.now(),listeners=listenerPids(),listenerMs=performance.now()-ls;
 // Read-only diagnostic ceiling, NOT an M06 admission and never passed to a runner.
 const diagnostic={boot_uuid:h.boot_uuid,chip:h.chip,reserve_formula:h.reserve_formula,min_reserve_bytes:6*1024**3,swap_used_bytes:h.swap_used_bytes,max_swap_delta_bytes:512*1024**2,disk_reserve_bytes:1};
 let guardResult='SATISFIED_AT_READ_ONLY_SAMPLE_NOT_ADMISSION';try{checkHost(diagnostic,h,null,engine);}catch(e){guardResult=e.code??'READ_ONLY_GUARD_MISS';}
 measurements.push({at:h.observed_at,boot_uuid:h.boot_uuid,chip:h.chip,pressure:h.pressure,reserve_bytes:h.reserve_bytes,reserve_formula:h.reserve_formula,swap_used_bytes:h.swap_used_bytes,free_disk_bytes:h.free_disk_bytes,processCount:h.processes.length,identityMethod:h.method,engines:h.engines,nonEngineServices:h.nonEngineServices,listenerPids:listeners,snapshotMs,listenerMs,guardResult,limits:h.limits});
}
const smoke=create(OUT,'HOST_IDENTITY_SMOKE.v1.json',{schema:'agng3z.read-only-process-identity-smoke.v1',measurements,engine,engineStarts:0,providerCalls:0,keyMetadataStat:false,admission:false,scope:'PROCESS_CLASSIFICATION_AND_RESOURCE_SAMPLE_ONLY',timeoutFeasibility:'UNDETERMINED_NO_ENGINE_LATENCY_MEASUREMENT'});
need(measurements.every(m=>m.engines.length===0&&m.nonEngineServices.length===8),'HOST_IDENTITY_SMOKE_CHANGED_RECONCILE');
const after=create(OUT,'AFTER.v1.json',captureAll()),current=load(after);
const preserved=['source','registry','predecessor','priorLocalReadiness','priorRepair','acceptedCpu'];
for(const key of preserved)need(before[key].aggregate_sha256===current[key].aggregate_sha256,'PRESERVED_TREE_DRIFT');
need(fs.readdirSync(RUNOUT).length===0,'RUN_OUTPUT_NOT_EMPTY');const stat=fs.statSync(RUNOUT);need(stat.uid===process.getuid()&&(stat.mode&0o777)===0o700,'RUN_OUTPUT_PRIVATE');
const audit=load(input.pins[1]);
const dispositions=create(OUT,'FINDING_DISPOSITIONS.v1.json',{audit:input.pins[1],findings:audit.requiredMisses.map(f=>({id:f.id,status:f.id==='UNOWNED_ENGINE_RESIDENT_BLOCKS_BOTH_STAGES_ON_THIS_HOST'?'C0_REPAIR_TESTED_PENDING_INDEPENDENT_A0_AUDIT':f.id==='VERIFY_PRESTART_HAS_NO_CONFORMING_INSTANCE'?'CONTRACT_AND_VALIDATOR_DELIVERED_ACTUAL_G0_INSTANCE_STILL_OWED':'CARRIED_UNCHANGED_NOT_CLEARED',original:f})),notIndependentAudit:true,passClaimed:false});
const files=fs.readdirSync(ROOT,{withFileTypes:true}).filter(x=>x.isFile()).map(x=>reference(ROOT+'/'+x.name)).sort((a,b)=>a.path.localeCompare(b.path));
const predecessor=reference(PREVIOUS+'/MANIFEST.v1.json'),prev=load(predecessor),dependencies=new Map();
for(const r of [predecessor,...prev.files,...prev.dependencies,...input.pins,...fs.readdirSync(OUT).filter(x=>x.endsWith('.json')).map(x=>reference(OUT+'/'+x))]){pinnedFile(r);dependencies.set(r.path,r);}
const manifest=create(ROOT,'MANIFEST.v1.json',{schema:'agng3z.engine-identity-prestart-repair-manifest.v1',run_id:RUN,created_at:new Date().toISOString(),files,dependencies:[...dependencies.values()],node,predecessor,selection:prior.selection,profile:prior.profile,evaluation:prior.evaluation,engineInventoryPredecessor:input.pins[2],changedContractAudit:input.pins[1],excludedTestScratch:'.test-tmp: test fixtures only; never execution evidence',phase:'OFFLINE_CANDIDATE_ONLY',...FLAGS});
const receipt=create(OUT,'C0_ENGINE_IDENTITY_PRESTART_REPAIR.v1.json',{
 schema:'agng.c0.offline-identity-repair-receipt.v1',issued_by:'C0',createdAtUtc:new Date().toISOString(),run_id:RUN,
 workflow_id:'wf_23ff4090cf454900a784891baddba60f',task_id:'task_9ae72cfad0d940a890a8b556664d6228',
 ownerRequest:'req_80b043452bb64caea3a1444ec828cca0',authorization:'auth_68a184cb2c274c1cbf8f4c1eb9c97e78',authorizationDigest:'7a283cf9ab41d2f7828e228983084d7cdc6be28407d94749602cb61581f9c988',packageDigest:'35529472ea170125b38962f14939b8759ee77a5c3dcabca1b391c11be2da6418',authoritySeq:7475,c0AttestSeq:7471,claimSeq:7478,custodyAcceptSeq:7479,startSeq:7480,
 decision:'OFFLINE_IDENTITY_REPAIR_IMPLEMENTED_G0_INSTANCE_AND_A0_AUDIT_OWED',terminal:'C0_ENGINE_IDENTITY_PRESTART_REPAIR_COMPLETE_NOT_AUDIT_PASS',
 manifest,inputs:inputRef,dispositions,tests:testRef,testCounts:{total:testSummary.total,passed:testSummary.passed,failed:0},hostSmoke:smoke,before:input.before,after,
 preserved:preserved.map(key=>({tree:key,aggregate_sha256:current[key].aggregate_sha256,unchanged:true})),outputRoot:{path:RUNOUT,empty:true,mode:'0700'},
 repair1:'Full process identity, loaded file inode/device, exact executable pin, narrow tool-service classification, stable owned cleanup. No broad Python exemption.',
 repair2:'Strict flat inventory schema and no-start validator. Old nested inventory remains rejected. No actual G0 conforming instance fabricated by C0.',
 graphSearch:'GRAPHIFY_TRAVERSAL_MISS on exact module; no rebuild or graph ingestion. Known exact files read directly.',
 knownLimits:['Sampled metadata under trusted same-UID assumption, not arbitrary-code attestation','lstart seconds plus live unreaped child handle; no malicious same-UID race-proof claim','Actual startup/resident digest/embedding timing unmeasured','Prior source, evaluation, disclosure and runtime selection gates unchanged'],
 engineStarts:0,providerCalls:0,networkCalls:0,downloads:0,keyBytesRead:false,keyMetadataStatThisTask:false,sourceWrites:0,registryWrites:0,actualRunLensInvocations:0,
 passClaimed:false,semanticAuditPassClaimed:false,generationAuthorized:false,startupObserved:false,embeddingQualified:false,agng3zComplete:false,
 g0Task:'task_83e448b4879a42da8643eb46685b1516',a0Task:'task_a46783d7417c4610ae0c47ae16ebf0e0',
 remainingGates:['C0_PEACH_QUORUM_2','ACTUAL_G0_CONFORMING_PRESTART_INVENTORY','A0_CHANGED_CONTRACT_INDEPENDENT_AUDIT','SEPARATE_STARTUP_ADMISSION_AND_OBSERVATION','G0_STARTUP_ACCEPTANCE','SEPARATE_EMBEDDING_ADMISSION_AND_QUALIFICATION','SSE_SPARK_GENERATION_RESULT_AUDIT','SOURCE_LOCUS_DISCLOSURE_GATES_UNCHANGED'],
 runtimeSelectionStopPreserved:'STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED',nextExact:'G0_CONFORMING_PRESTART_INVENTORY_ONLY_AFTER_C0_QUORUM_THEN_A0_CHANGED_CONTRACT_AUDIT',...FLAGS
});
console.log(JSON.stringify({manifest,receipt,tests:testSummary.total,engineStarts:0,providerCalls:0}));
