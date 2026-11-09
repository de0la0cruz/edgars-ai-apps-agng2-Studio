// Read-only exact inventory validation, not startup or phase admission.
import {pathToFileURL} from 'node:url';
import {load,reference,need,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {verifyPrestart} from './contracts.mjs';
export function verifyFile(file,digest){const r=reference(file);need(r.sha256===digest,'INVENTORY_PIN');verifyPrestart(load(r));return {terminal:'PRESTART_SCHEMA_AND_PIN_VALID_ONLY',inventory:r,startupObserved:false,keyBytesRead:false,keyMetadataStat:false,passClaimed:false,...FLAGS};}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===4,'USAGE_PATH_SHA');console.log(JSON.stringify(verifyFile(process.argv[2],process.argv[3])));}catch(e){console.log(JSON.stringify({terminal:'PRESTART_TYPED_MISS',firstMiss:e.code??'PRESTART_VALIDATION_FAILED',...FLAGS}));process.exitCode=2;}}
