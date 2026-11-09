// G0 may run this read-only observer under its own admitted task/custody.
import {pathToFileURL} from 'node:url';
import {reference,load,need,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {snapshot,listenerPids} from './probe.mjs';
import {verifyPrestart} from './contracts.mjs';
import {DESCRIPTOR_SHA} from './descriptor-pin.mjs';
export function readOnlyProbe(file,digest){
 const ref=reference(file);need(ref.sha256===digest,'INVENTORY_PIN');const e=verifyPrestart(load(ref));
 const h=snapshot(import.meta.dirname,e.ollama),listeners=listenerPids();
 return {terminal:'READ_ONLY_BRIDGE_AND_HOST_OBSERVATION_NOT_ADMISSION',bridge_descriptor_sha256:DESCRIPTOR_SHA,inventory:ref,observed_at:h.observed_at,boot_uuid:h.boot_uuid,chip:h.chip,pressure:h.pressure,reserve_bytes:h.reserve_bytes,reserve_formula:h.reserve_formula,swap_used_bytes:h.swap_used_bytes,free_disk_bytes:h.free_disk_bytes,identity_method:h.method,engines:h.engines,nonEngineServices:h.nonEngineServices,listenerPids:listeners,limits:h.limits,engineStarts:0,providerCalls:0,keyBytesRead:false,keyMetadataStat:false,...FLAGS};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){try{need(process.argv.length===4,'USAGE_INVENTORY_PATH_SHA');console.log(JSON.stringify(readOnlyProbe(process.argv[2],process.argv[3])));}catch(e){console.log(JSON.stringify({terminal:'READ_ONLY_PROBE_TYPED_MISS',firstMiss:e.code??'OBSERVATION_UNAVAILABLE',engineStarts:0,providerCalls:0,...FLAGS}));process.exitCode=2;}}
