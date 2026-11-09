import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {reference,load,need} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {pinnedFile} from './contracts.mjs';
export function verifyManifest(file,digest){
 const ref=reference(file);need(ref.sha256===digest,'MANIFEST_PIN');const m=load(ref);
 need(m.phase==='OFFLINE_CANDIDATE_ONLY'&&['admitted','integrated','green','live','productGreen','productLive','independentAudit','runtimeSelected'].every(k=>m[k]===false),'CANDIDATE_ONLY');
 const root=path.dirname(file),entries=fs.readdirSync(root,{withFileTypes:true});
 need(entries.every(e=>e.isFile()),'FLAT_PHYSICAL_PACKAGE_ONLY');
 const actual=entries.filter(e=>!['MANIFEST.v1.json','MANIFEST.v1.json.sha256'].includes(e.name)).map(e=>path.join(root,e.name)).sort();
 need(JSON.stringify(actual)===JSON.stringify(m.files.map(r=>r.path).sort()),'UNLISTED_OR_MISSING_FILE');
 for(const r of [...m.files,...m.dependencies])pinnedFile(r);pinnedFile(m.node);
 return {terminal:'OFFLINE_MANIFEST_CLOSURE_VERIFIED_NOT_ADMISSION',manifest:ref,files:m.files.length,dependencies:m.dependencies.length,green:false,live:false,engineStarts:0,providerCalls:0};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===4,'USAGE_PATH_SHA');console.log(JSON.stringify(verifyManifest(process.argv[2],process.argv[3])));}catch(e){console.log(JSON.stringify({terminal:'CANDIDATE_CLOSURE_BLOCKED',code:e.code??'UNVERIFIED',green:false,live:false}));process.exitCode=2;}}
