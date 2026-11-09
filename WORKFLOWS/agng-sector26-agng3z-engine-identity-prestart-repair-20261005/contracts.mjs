import fs from 'node:fs';
import {need,load} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import * as prior from '../agng-sector26-agng3z-local-readiness-repair-20261004/contracts.mjs';
import {IDENTITY_METHOD,assertOwnedGroup} from './probe.mjs';
export * from '../agng-sector26-agng3z-local-readiness-repair-20261004/contracts.mjs';
export function verifyPrestart(e){
 need(e&&e.fixture!==true&&e.documentClass!=='OFFLINE_FIXTURE','FIXTURE_NOT_G0_INVENTORY');
 const schema=JSON.parse(fs.readFileSync(new URL('./PRESTART_INVENTORY.schema.json',import.meta.url),'utf8'));
 need(schema.required.every(k=>Object.hasOwn(e,k)),'PRESTART_REQUIRED_FIELD');
 need(typeof e.ollama_home==='string'&&e.ollama_home.startsWith('/')&&typeof e.model_root==='string'&&e.model_root.startsWith('/'),'PRESTART_ABSOLUTE_ROOTS');
 need(typeof e.ollama_version==='string'&&/^\d+\.\d+\.\d+$/.test(e.ollama_version),'OLLAMA_VERSION_REQUIRED');
 // Existing strict flat contract is unchanged; nested predecessors do not qualify.
 prior.verifyPrestart(e);return e;
}
export function checkHost(a,h,owned=null,engine){
 need(h.method===IDENTITY_METHOD&&engine&&Array.isArray(h.engines)&&Array.isArray(h.nonEngineServices),'ENGINE_IDENTITY_TELEMETRY_REQUIRED');
 // Rehash selected executable before admitting its process identity. No private key access.
 prior.pinnedFile(engine);
 for(const p of h.engines)need(p.classification==='SELECTED_ENGINE'&&p.executable===engine.path&&owned&&p.pgid===owned.pgid&&p.uid===owned.uid,'UNOWNED_OR_AMBIGUOUS_ENGINE');
 if(owned)assertOwnedGroup(h,owned,engine);
 return prior.checkHost(a,h,owned?.pgid??null);
}
