// Explicit offline create-once evidence closure. Never invokes an engine/provider.
import fs from 'node:fs';
import {REPO,RUN,create,reference,load,need,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {ROOT,OUT,RUNOUT,PREVIOUS,captureAll} from './prepare.mjs';
import {snapshot,listenerPids} from './probe.mjs';
import {pinnedFile,checkHost,verifyPrestart} from './contracts.mjs';
import {DESCRIPTOR_SHA} from './descriptor-pin.mjs';
import {verifyDescriptor} from './bridge-provenance.mjs';
const node={path:'/Users/edgardelacruz/.local/bin/node',bytes:122129232,sha256:'e4b5a3af0e05c75de2eae013904145f40fe7fc2a6e6f17510128bf45cca4e79b',version:'v24.21.0'};
pinnedFile(node);need(fs.realpathSync(process.execPath)===node.path&&process.version===node.version,'NODE_PIN');
need(process.argv.length===3&&/^[1-9][0-9]*$/.test(process.argv[2]),'TEST_ATTEMPT_REQUIRED');
need(!fs.existsSync(ROOT+'/MANIFEST.v1.json'),'ALREADY_FROZEN');
const inputRef=reference(OUT+'/INPUTS.v1.json'),input=load(inputRef),before=load(input.before);
for(const pin of input.pins)pinnedFile(pin);
need(input.bridge.sha256===DESCRIPTOR_SHA,'DESCRIPTOR_PIN');verifyDescriptor(load(input.bridge));
const authorityRef=reference(OUT+'/AUTHORITY_READBACK.v1.json'),authority=load(authorityRef);
need(authority.caller_root==='C0'&&authority.task.task_id==='task_c2b374862c434d93be8f8b4332345ccc'&&authority.task.status==='RUNNING'&&authority.requests.every(r=>r.status==='APPROVED'),'AUTHORITY_MISS');
need(authority.custody.length>0&&authority.custody.every(c=>c.holder_root==='C0'&&c.state==='ACCEPTED'&&Date.parse(c.expires_at)>Date.now()),'CUSTODY_MISS');
const testRef=reference(OUT+'/TEST_SUMMARY.attempt'+process.argv[2]+'.json'),testSummary=load(testRef);
need(testSummary.success&&testSummary.failed===0&&testSummary.total===testSummary.passed,'TESTS_REQUIRED');
for(const t of testSummary.tests){const raw=load(t.raw);need(raw.exitCode===0&&raw.fixtureOnly===true,'TEST_RAW_REQUIRED');for(const p of raw.codeInputs)pinnedFile(p);}
const prestart=verifyPrestart(load(input.pins[2])),engine=prestart.ollama;pinnedFile(engine);
const measurements=[];
for(let i=0;i<3;i++){
 const start=performance.now(),h=snapshot(ROOT,engine),listeners=listenerPids(),elapsedMs=performance.now()-start;
 const diagnostic={boot_uuid:h.boot_uuid,chip:h.chip,reserve_formula:h.reserve_formula,min_reserve_bytes:6*1024**3,swap_used_bytes:h.swap_used_bytes,max_swap_delta_bytes:512*1024**2,disk_reserve_bytes:1};
 let guardResult='SATISFIED_AT_READ_ONLY_SAMPLE_NOT_ADMISSION';try{checkHost(diagnostic,h,null,engine);}catch(e){guardResult=e.code??'READ_ONLY_GUARD_MISS';}
 measurements.push({at:h.observed_at,boot_uuid:h.boot_uuid,chip:h.chip,pressure:h.pressure,reserve_bytes:h.reserve_bytes,reserve_formula:h.reserve_formula,swap_used_bytes:h.swap_used_bytes,free_disk_bytes:h.free_disk_bytes,identityMethod:h.method,engines:h.engines,nonEngineServices:h.nonEngineServices,listenerPids:listeners,elapsedMs,guardResult,limits:h.limits});
}
const smoke=create(OUT,'HOST_BRIDGE_PROVENANCE_SMOKE.v1.json',{schema:'agng3z.read-only-bridge-provenance-smoke.v1',measurements,engine,bridgeDescriptor:input.bridge,engineStarts:0,providerCalls:0,keyMetadataStat:false,admission:false,scope:'PROCESS_PROVENANCE_AND_RESOURCE_SAMPLE_ONLY',timeoutFeasibility:'UNDETERMINED_NO_ENGINE_LATENCY_MEASUREMENT'});
need(measurements.every(m=>m.engines.length===0&&m.nonEngineServices.some(p=>p.service==='GBOT_BRIDGE_STDIO_PINNED')&&m.listenerPids.length===0),'HOST_IDENTITY_MISS_RECONCILE');
const after=create(OUT,'AFTER.v1.json',captureAll()),current=load(after);
const preserved=['source','registry','predecessor','priorLocalReadiness','priorRepair','priorIdentityRepair','acceptedCpu'];
for(const key of preserved)need(before[key].aggregate_sha256===current[key].aggregate_sha256,'PRESERVED_TREE_DRIFT');
need(fs.readdirSync(RUNOUT).length===0,'RUN_OUTPUT_NOT_EMPTY');const stat=fs.statSync(RUNOUT);need(stat.uid===process.getuid()&&(stat.mode&0o777)===0o700,'RUN_OUTPUT_PRIVATE');
const files=fs.readdirSync(ROOT,{withFileTypes:true}).filter(x=>x.isFile()).map(x=>reference(ROOT+'/'+x.name)).sort((a,b)=>a.path.localeCompare(b.path));
const predecessor=input.pins[0],prev=load(predecessor),dependencies=new Map();
for(const r of [predecessor,...prev.files,...prev.dependencies,...input.pins,...fs.readdirSync(OUT).filter(x=>x.endsWith('.json')).map(x=>reference(OUT+'/'+x))]){pinnedFile(r);dependencies.set(r.path,r);}
const manifest=create(ROOT,'MANIFEST.v1.json',{schema:'agng3z.bridge-identity-successor-manifest.v1',run_id:RUN,created_at:new Date().toISOString(),files,dependencies:[...dependencies.values()],node,predecessor,bridgeDescriptor:input.bridge,selection:prev.selection,profile:prev.profile,evaluation:prev.evaluation,engineInventory:input.pins[2],predecessorAuditNotReusable:input.pins[3],excludedTestScratch:OUT+'/.test-tmp: fixture-only; never execution evidence',phase:'OFFLINE_CANDIDATE_ONLY',...FLAGS});
const receipt=create(OUT,'C0_BRIDGE_IDENTITY_SUCCESSOR.v1.json',{
 schema:'agng.c0.offline-bridge-identity-successor-receipt.v1',issued_by:'C0',createdAtUtc:new Date().toISOString(),run_id:RUN,
 workflow_id:'wf_1e2e38041d6e49c19b04fbbe5a5a1b64',task_id:'task_c2b374862c434d93be8f8b4332345ccc',
 ownerRequest:'req_9b013c92f3dd4787a5220420e34285eb',authorization:'auth_5148d199853e4593a44c856217796193',authorizationDigest:'54a78c5bcc6c574d5ff9531c3db525c9ff4e0aa1766f1b475fb35972542a326f',packageDigest:'c152c58204e28951c1190e07f9b3a81521842a887af1c55b0c1b9a61845bf296',authoritySeq:7527,
 custodyRequest:'req_8f68b5d45c494dfa86339a6afbd43f41',custodyAuthorization:'auth_1783e0a71435432097e08894eb77154d',custodyAuthorizationDigest:'a0a35ebd7e367bb85dc8a2c0dcbd6d751bddbd5d3a0ea79d895a0c88b9f5368e',custodyAuthoritySeq:7531,c0AttestSeq:7529,claimSeq:7532,custodyAcceptSeq:7533,startSeq:7534,authorityReadback:authorityRef,
 decision:'OFFLINE_BRIDGE_PROVENANCE_SUCCESSOR_IMPLEMENTED_G0_REMEASUREMENT_AND_A0_AUDIT_OWED',terminal:'C0_BRIDGE_IDENTITY_SUCCESSOR_COMPLETE_NOT_AUDIT_PASS',
 manifest,inputs:inputRef,bridgeDescriptor:input.bridge,tests:testRef,testCounts:{total:testSummary.total,passed:testSummary.passed,failed:0},hostSmoke:smoke,before:input.before,after,
 preserved:preserved.map(key=>({tree:key,aggregate_sha256:current[key].aggregate_sha256,unchanged:true})),outputRoot:{path:RUNOUT,empty:true,mode:'0700'},
 repair:'Exact bridge.stdio physical interpreter/module/dependency provenance, import environment/cwd shadow checks, loaded native map pinning and identity reobservation. No broad Python exemption.',
 retained:'Owned-process cleanup, fresh resource/residency guards, strict flat prestart, no automatic retry, separate serve-only and embedding stages.',
 graphSearch:'Graphify explain exact predecessor traversal miss; broader query returned unrelated indexed nodes. Exact named predecessor and approval files read directly. No rebuild or graph ingestion.',
 knownLimits:[load(input.bridge).limits,'Previously admitted Graphify/script-style tool exclusions retained unchanged, not newly audited here','Actual serve latency, engine lifecycle, embedding, SSE, Spark and generation remain unmeasured','Historical source-locus, external reference, disclosure and runtime-selection gates unchanged'],
 engineStarts:0,providerCalls:0,networkCalls:0,downloads:0,keyBytesRead:false,keyMetadataStatThisTask:false,sourceWrites:0,registryWrites:0,actualRunLensInvocations:0,unrelatedProcessesStopped:0,
 passClaimed:false,semanticAuditPassClaimed:false,generationAuthorized:false,startupObserved:false,embeddingQualified:false,agng3zComplete:false,
 g0Task:'task_d1d99e54767b45c792f1a1cbda180f20',a0Task:'task_00b26e100a524e9183aa6b67ac8c0dfa',supersededObservationDoNotStart:'task_f87efad6500f41a49205021d0cbc17cb',
 remainingGates:['C0_PEACH_QUORUM_2','G0_FRESH_SPECIALIZED_BRIDGE_PROVENANCE','A0_CHANGED_CONTRACT_INDEPENDENT_AUDIT','SEPARATE_FRESH_M06_AND_SERVE_ONLY_OBSERVATION','G0_EXACT_STARTUP_RELEASE_ACCEPTANCE','SEPARATE_EMBEDDING_QUALIFICATION','SSE_SPARK_GENERATION_RESULT_AUDIT','SOURCE_LOCUS_DISCLOSURE_RUNTIME_SELECTION_GATES_UNCHANGED'],
 runtimeSelectionStopPreserved:'STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED',nextExact:'G0_READ_ONLY_BRIDGE_PROVENANCE_AND_PRESTART_READBACK_AFTER_C0_QUORUM_THEN_A0_CHANGED_CONTRACT_AUDIT',...FLAGS
});
const handoff=create(OUT,'HANDOFF.G0_BRIDGE_PROVENANCE_THEN_A0.v1.json',{
 schema:'agng.evidence-bound-handoff.v1',asOf:new Date().toISOString(),provenance:'VERIFIED_NOW',mode:'EXECUTE_EXACTLY_WITH_OWN_READY_TASK_AND_ACCEPTED_CUSTODY',target:'Mini G0 / legalRoot G0',
 host:{model:'Mac16,11',chip:measurements[0].chip,boot:measurements[0].boot_uuid},worktree:REPO,branch:'cursor/link-sector-packages-warehouse-stamps',gbotar0Tree:'/Users/edgardelacruz/Desktop/GbotAR0',
 workflow_id:'wf_1e2e38041d6e49c19b04fbbe5a5a1b64',receipt,manifest,bridgeDescriptor:input.bridge,prestart:input.pins[2],tests:testRef,
 completed:'C0 offline implementation/local tests/frozen evidence only; no engine start or independent semantic pass.',
 firstUnfinishedAction:'C0 task transport quorum 2; then G0 claim only task_d1d99e54767b45c792f1a1cbda180f20 when READY and remeasure non-engine bridge identities read-only.',
 returnContract:'Create-once G0 specialized provenance receipt or exact miss. If verified: issued_by=G0, decision=BRIDGE_PROVENANCE_VERIFIED_PRESTART_ONLY, runtime_manifest_sha256, bridge_descriptor_sha256, engineStarts=0, exact current observations and prestart reference. Publish quorum 2. A0 task_00b26e100a524e9183aa6b67ac8c0dfa audits later; do not repeat predecessor audit.',
 readOnlyCommands:[node.path+' '+ROOT+'/verify-prestart.mjs '+input.pins[2].path+' '+input.pins[2].sha256,node.path+' '+ROOT+'/probe-cli.mjs '+input.pins[2].path+' '+input.pins[2].sha256],
 stopIf:['Identity, digest, custody, task readiness or provenance differs','Any unknown engine/interpreter, missing telemetry, changed import/native mapping or resource predicate required by later M06','Prior miss never authorizes startup'],
 doNot:['No engine/provider/startup/embedding/Spark','Do not start superseded task_f87efad6500f41a49205021d0cbc17cb','No second pane or runtime-selection STOP rewrite','No Path-1/Cosmos/Netlify/P2 RFI/Graphify rebuild/source or Registry mutation'],
 receiverMustRemeasureOwnIdentity:true,delivery:'NOT_SENT_AT_FILE_CREATION',...FLAGS
});
console.log(JSON.stringify({manifest,receipt,handoff,tests:testSummary.total,engineStarts:0,providerCalls:0}));
