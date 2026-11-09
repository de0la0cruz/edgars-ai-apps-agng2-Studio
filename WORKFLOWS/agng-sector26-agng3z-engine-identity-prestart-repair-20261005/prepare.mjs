// Offline only. Preserve predecessor trees before constructing the successor.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {REPO,RUN,create,reference,load,need,physical} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {captureAll as priorCapture} from '../agng-sector26-agng3z-local-readiness-repair-20261004/prepare.mjs';
import {inventory} from '../agng-sector26-agng3z-local-readiness-successor-20261004/prepare.mjs';
export const ROOT=import.meta.dirname, PREVIOUS=path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-local-readiness-repair-20261004');
export const OUT=path.join(REPO,'.agng/state/c0/s26/agng3z-engine-identity-prestart-repair-20261005');
export const RUNOUT=path.join(REPO,'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic',RUN,'engine-identity-prestart-repair-20261005');
export function captureAll(){return {...priorCapture(),priorRepair:inventory(PREVIOUS)};}
export function prepare(){
 fs.mkdirSync(OUT,{recursive:true,mode:0o700});physical(OUT);need(!fs.existsSync(OUT+'/BEFORE.v1.json'),'ALREADY_PREPARED');
 const pins=[
  [PREVIOUS+'/MANIFEST.v1.json','f8549e96f44466fb90f2ef76de369c1b8c9b78ed3c7f8ba97df7ea109b4a4d87'],
  [REPO+'/.agng/state/a0/s26/agng3z-local-readiness-repair-20261004/A0_AGNG3Z_CHANGED_REPAIR_AND_TWO_STAGE_STARTUP_CONTRACT_AUDIT.20261005T144420Z.v1.json','1c9d2e02a43cb4be35c59e48c63004a07e54ccef19ab1097aec9e61fd8c658d5'],
  [REPO+'/.agng/state/g0/s26/agng3z-local-readiness-repair-20261004/G0_AGNG3Z_PRESTART_INVENTORY.20261005T141438Z.v1.json','86388de1c5a1cd3a996a1e6cb1d5caded27da69db740e9c0462f973f50eb5761'],
  [REPO+'/.agng/state/c0/s26/agng3z-local-readiness-repair-20261004/OFFLINE_REPAIR_INPUTS.v2.json','f4561e033ad4ce153d7c6084fe5e3510f89bbafba01abf7587d77f080bdf9bb0']
 ].map(([p,h])=>{const r=reference(p);need(r.sha256===h,'PIN_MISS');return r;});
 const before=create(OUT,'BEFORE.v1.json',captureAll());
 need(!fs.existsSync(RUNOUT),'OUTPUT_EXISTS_RECONCILE');fs.mkdirSync(RUNOUT,{mode:0o700});physical(RUNOUT);
 return create(OUT,'INPUTS.v1.json',{pins,before,predecessorInputs:pins[3],engineStarts:0,providerCalls:0,keyBytesRead:false,keyMetadataStatThisTask:false});
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)console.log(JSON.stringify(prepare()));
