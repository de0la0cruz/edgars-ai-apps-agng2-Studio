// Explicit create-once candidate packaging, never a runtime or authority action.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {REPO,reference,verified,load,create,need,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {pinnedFile} from './contracts.mjs';
import {ROOT,OUT} from './prepare.mjs';
import {verifyDescriptor} from './bridge-provenance.mjs';
import {DESCRIPTOR_SHA} from './descriptor-pin.mjs';
import {LEDGER,ledgerContinuity} from './append-only-ledger.mjs';
export function freeze(summaryPath,summarySha){
 need(!fs.existsSync(ROOT+'/MANIFEST.v1.json'),'ALREADY_FROZEN');
 const before=load(reference(OUT+'/BEFORE.json'));for(const r of before.predecessorFiles)pinnedFile(r);
 const predecessor=before.predecessorManifest;need(predecessor.sha256==='a131e8e444b7e30ada6d1ce0d49031c0deafaa3a535755ad53c9e9233365d80a','PREDECESSOR_MANIFEST');
 const old=load(predecessor),testRef=reference(summaryPath);need(testRef.sha256===summarySha,'TEST_SUMMARY_PIN');const summary=load(testRef);
 need(summary.success&&summary.failed===0&&summary.total===summary.passed,'TESTS_REQUIRED');
 need(JSON.stringify(summary.tests.map(t=>t.name))===JSON.stringify(['bridge','identity','prior-repair','prior-local','producers','packaging']),'ALL_SUITES_REQUIRED');
 for(const t of summary.tests){const raw=load(t.raw);need(raw.exitCode===0&&raw.fixtureOnly===true&&raw.engineStarts===0&&raw.providerCalls===0,'TEST_RAW_REQUIRED');for(const r of raw.codeInputs)pinnedFile(r);}
 const bridge=reference(ROOT+'/BRIDGE_DESCRIPTOR.v1.json');need(bridge.sha256===DESCRIPTOR_SHA,'BRIDGE_DESCRIPTOR_PIN');verifyDescriptor(load(bridge));
 const files=fs.readdirSync(ROOT,{withFileTypes:true}).filter(e=>e.isFile()).map(e=>reference(path.join(ROOT,e.name))).sort((a,b)=>a.path.localeCompare(b.path));
 // Old manifest is historical evidence; do not claim its drifted files pass it.
 const deps=new Map(old.dependencies.map(r=>[r.path,r]));
 // Only the canon's append-only run ledger may receive a successor full-file pin.
 // Its historical prefix must still match. Other drift remains a hard failure.
 const priorLedger=deps.get(LEDGER);need(priorLedger,'HISTORICAL_LEDGER_REQUIRED');
 const currentLedger=reference(LEDGER),ledgerEvidence=ledgerContinuity(priorLedger,currentLedger,verified(currentLedger));
 deps.set(LEDGER,currentLedger);
 for(const r of [predecessor,reference(OUT+'/BEFORE.json'),testRef,...summary.tests.map(t=>t.raw)])deps.set(r.path,r);
 for(const r of deps.values())pinnedFile(r);pinnedFile(old.node);
 return create(ROOT,'MANIFEST.v1.json',{...old,schema:'agng3z.bridge-recovery-candidate-manifest.v1',created_at:new Date().toISOString(),files,dependencies:[...deps.values()],predecessor,bridgeDescriptor:bridge,phase:'OFFLINE_CANDIDATE_ONLY',recoveryTests:testRef,ledgerEvidence,issuer:'Capp0',authority:'OWNER_REQUEST_LOCAL_RECOVERY_ONLY',independentAudit:false,runtimeSelected:false,...FLAGS});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===4,'USAGE_TEST_SUMMARY_PATH_SHA');console.log(JSON.stringify(freeze(process.argv[2],process.argv[3])));}catch(e){console.log(JSON.stringify({terminal:'CANDIDATE_FREEZE_BLOCKED',code:e.code??'UNVERIFIED',green:false,live:false}));process.exitCode=2;}}
