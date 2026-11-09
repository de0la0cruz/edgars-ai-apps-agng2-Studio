// Offline preparation only: code/data hashing, no engine/provider/key access.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {REPO,RUN,need,reference,load,create,physical} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {captureAll as priorCapture} from '../agng-sector26-agng3z-engine-identity-prestart-repair-20261005/prepare.mjs';
import {inventory} from '../agng-sector26-agng3z-local-readiness-successor-20261004/prepare.mjs';
import {buildDescriptor} from './bridge-provenance.mjs';
export const ROOT=import.meta.dirname,PREVIOUS=path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-engine-identity-prestart-repair-20261005');
export const OUT=path.join(REPO,'.agng/state/c0/s26/agng3z-bridge-identity-successor-20261005');
export const RUNOUT=path.join(REPO,'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic',RUN,'bridge-identity-successor-20261005');
export function captureAll(){return {...priorCapture(),priorIdentityRepair:inventory(PREVIOUS)};}
export function prepare(){
 const pins=[
  [PREVIOUS+'/MANIFEST.v1.json','8aa675bcac17c3c8902f12d89e696b4141ae85dd1aad44e77592fa95033d9254'],
  [REPO+'/.agng/state/g0/s26/agng3z-serve-only-startup-20261005/G0_AGNG3Z_SERVE_ONLY_STARTUP_MISS.20261005T164444Z.v1.json','ab96845d3ce297a6454ebd2a5110142d67f43656f361201bccc4b401d8c68a46'],
  [REPO+'/.agng/state/g0/s26/agng3z-engine-identity-prestart-repair-20261005/G0_AGNG3Z_PRESTART_INVENTORY.20261005T155331Z.v1.json','e06de12b39cad3a8c0ddc5d71b6365cd2fb0b328544c3e3c6ffe57dee2b68f98'],
  [REPO+'/.agng/state/a0/s26/agng3z-engine-identity-prestart-repair-20261005/A0_AGNG3Z_ENGINE_IDENTITY_PRESTART_CHANGED_CONTRACT_AUDIT.20261005T161749Z.v1.json','a71454f8ff91a97e80b01becbf612726b817fcd7b4f8687b54c09b3adbee49eb'],
  [REPO+'/WORKFLOWS/agng-sector26-cerg-rase-harness-membrane-v1.0.0/receipts/G0_RUNTIME_SELECTION_AUDIT_BIND.20260929T184022Z.v1.json','613de6dff4ca652c43b0ac1166c3b71b6776786fd9595e171c9a0d13b25e2efd']
 ].map(([p,h])=>{const r=reference(p);need(r.sha256===h,'PREPARATION_PIN');return r;});
 const descriptor=buildDescriptor();
 fs.mkdirSync(OUT,{recursive:true,mode:0o700});physical(OUT);need(!fs.existsSync(OUT+'/BEFORE.v1.json'),'ALREADY_PREPARED');
 const before=create(OUT,'BEFORE.v1.json',captureAll());
 need(!fs.existsSync(RUNOUT),'OUTPUT_EXISTS_RECONCILE');fs.mkdirSync(RUNOUT,{mode:0o700});physical(RUNOUT);
 const bridge=create(ROOT,'BRIDGE_DESCRIPTOR.v1.json',descriptor);
 const inputs=create(OUT,'INPUTS.v1.json',{pins,before,bridge,engineStarts:0,providerCalls:0,keyBytesRead:false,keyMetadataStat:false});
 return {inputs,bridge,codeFiles:descriptor.trees.reduce((n,t)=>n+t.entries.length,0)};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(prepare()));
