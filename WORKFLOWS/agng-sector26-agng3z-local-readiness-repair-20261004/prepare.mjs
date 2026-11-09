import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {REPO,RUN,need,reference,load,create,physical,selection,FLAGS} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {capture,inventory} from '../agng-sector26-agng3z-local-readiness-successor-20261004/prepare.mjs';
import {pinnedFile,profileCandidate,checkInput} from './contracts.mjs';
import {command,parseProcesses,parseVm,snapshot} from './probe.mjs';
export const ROOT=import.meta.dirname,OUT=path.join(REPO,'.agng/state/c0/s26/agng3z-local-readiness-repair-20261004'),RUNOUT=path.join(REPO,'GENERATIONS_WAREHOUSE/02_PRESENT/RLDLOMLAN_S13/LIVE/agng3z-gothic',RUN,'local-readiness-repair-20261004');
export const PREVIOUS=path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-local-readiness-successor-20261004');
export function captureAll(){return {...capture(),priorLocalReadiness:inventory(PREVIOUS),acceptedCpu:inventory(path.join(path.dirname(RUNOUT),'precursors-20261004'))};}
function pin(p,digest){const r=reference(p);need(r.sha256===digest,'PREPARATION_PIN');return r;}
// Bounded metadata reader. Consumes every array element even when not retained.
export function ggufMetadata(file){
 const fd=fs.openSync(file,'r');let offset=0;const limit=32*1024*1024;
 const read=n=>{need(Number.isSafeInteger(n)&&n>=0&&offset+n<=limit,'GGUF_HEADER_BOUND');const b=Buffer.alloc(n);need(fs.readSync(fd,b,0,n,offset)===n,'GGUF_TRUNCATED');offset+=n;return b;};
 const u32=()=>read(4).readUInt32LE(),u64=()=>{const n=read(8).readBigUInt64LE();need(n<=BigInt(Number.MAX_SAFE_INTEGER),'GGUF_INTEGER');return Number(n);};
 const string=()=>{const n=u64();need(n<=1048576,'GGUF_STRING_BOUND');return new TextDecoder('utf8',{fatal:true}).decode(read(n));};
 const value=(type,keep=true,depth=0)=>{need(depth<4,'GGUF_DEPTH');switch(type){case 0:return read(1).readUInt8();case 1:return read(1).readInt8();case 2:return read(2).readUInt16LE();case 3:return read(2).readInt16LE();case 4:return u32();case 5:return read(4).readInt32LE();case 6:return read(4).readFloatLE();case 7:{const n=read(1)[0];need(n<=1,'GGUF_BOOL');return !!n;}case 8:return string();case 9:{const t=u32(),n=u64();need(n<=1000000,'GGUF_ARRAY');for(let i=0;i<n;i++)value(t,false,depth+1);return {type:t,count:n,valuesRetained:false};}case 10:return u64();case 11:{const n=read(8).readBigInt64LE();need(n>=BigInt(Number.MIN_SAFE_INTEGER)&&n<=BigInt(Number.MAX_SAFE_INTEGER),'GGUF_INTEGER');return Number(n);}case 12:return read(8).readDoubleLE();default:throw Error('GGUF_TYPE');}};
 try{need(read(4).toString()==='GGUF','GGUF_MAGIC');const version=u32(),tensors=u64(),count=u64();need(version===3&&count<=10000,'GGUF_VERSION_COUNT');const fields={},seen=new Set();for(let i=0;i<count;i++){const key=string();need(!seen.has(key),'GGUF_DUPLICATE_KEY');seen.add(key);const v=value(u32());if(/^(general\.(architecture|name|file_type)|gemma3\.(embedding_length|context_length|pooling_type|attention.causal))$/.test(key))fields[key]=v;}return {version,tensors,keyValueCount:count,headerBytesRead:offset,fields};}finally{fs.closeSync(fd);}
}
export function prepare(){
 for(const p of [ROOT,OUT]){fs.mkdirSync(p,{recursive:true,mode:0o700});physical(p);}need(!fs.existsSync(path.join(OUT,'BEFORE.v1.json')),'PREPARATION_ALREADY_STARTED');
 const before=create(OUT,'BEFORE.v1.json',captureAll());
 const original=pin(path.join(REPO,'.agng/state/a0/s26/agng3z-local-readiness-20261004/A0_AGNG3Z_LOCAL_READINESS_AND_SOURCE_CONTEXT_INDEPENDENT_AUDIT.20261004T203624Z.v1.json'),'f4d6cac20f568cb8fdcd4cf7428ff3d31e56279067ac826156aa65759ab7af80');
 const expanded=pin(path.join(REPO,'.agng/state/a0/s26/agng3z-expanded-closure-audit-20261004/A0_AGNG3Z_EXPANDED_CLOSURE_CONTRACT_AUDIT.20261004T224427Z.v1.json'),'72a76dca76bf1c2af4a91e12faab8932f6d80ccc2c08425c5d8a9b3d8c215f32');
 const engine=pin(path.join(REPO,'.agng/state/g0/s26/agng3z-local-readiness-20261004/engine/G0_AGNG3Z_ENGINE_CLOSURE.20261004T190812Z.v1.json'),'7389e5d741277bc1b84f07561c0b4ce2bf04ce9b709e0b13c3a6b36d490a78ea');
 const verifier=pin(path.join(REPO,'.agng/state/g0/s26/agng3z-openpgp-verification-20261004/G0_AGNG3Z_OPENPGP_SPARK_VERIFY.20261004T200616Z.v1.json'),'caba46ad6bbd8422b7ae8fdabe4bfc7bfe48c5703f505450313a467aa75abf85');
 const bundle=pin(path.join(REPO,'.agng/runtime/agng3z-openpgp-verification-20261004/openpgp-6.3.2/package/dist/node/openpgp.mjs'),'9274be7afb7fe902c39acb686066c379874e8a444b7d10fea3f5eab60596f95e');
 const modelRoot='/Users/edgardelacruz/.ollama/models',manifest=pin(path.join(modelRoot,'manifests/registry.ollama.ai/library/embeddinggemma/latest'),'85462619ee721b466c5927d109d4cb765861907d5417b9109caebc4e614679f1'),m=load(manifest);
 const files=[m.config,...m.layers].map(b=>pinnedFile({path:path.join(modelRoot,'blobs',b.digest.replace(':','-')),sha256:b.digest.slice(7),bytes:b.size}));
 const weight=files.find(x=>x.sha256==='0800cbac9c2064dde519420e75e512a83cb360de3ad5df176185dc69652fc515');need(weight,'GGUF_WEIGHT_PIN');const gguf=ggufMetadata(weight.path);
 const params=load(files.find(x=>m.layers.some(l=>l.digest==='sha256:'+x.sha256&&l.mediaType==='application/vnd.ollama.image.params')));
 need(gguf.fields['general.architecture']==='gemma3'&&gguf.fields['gemma3.embedding_length']===768&&gguf.fields['gemma3.context_length']===2048&&params.num_ctx===2048,'MODEL_METADATA_DISAGREEMENT');
 const profile=create(OUT,'EMBEDDING_PROFILE.BOUND_NOT_EVALUATED.v1.json',profileCandidate({schemaVersion:'1.0',documentClass:'SECTOR12_EMBEDDING_PROFILE',profileId:'AGNG3Z_EMBEDDINGGEMMA_85462619_768_CANDIDATE',provider:'OLLAMA_LOOPBACK',status:'BOUND_NOT_EVALUATED',productionEligibleAfterEvaluation:false,endpoint:'http://127.0.0.1:11434',model:'embeddinggemma:latest',modelDigest:manifest.sha256,dimensions:768,normalization:'L2',truncate:false}));
 const evidence=create(OUT,'PROFILE_METADATA.v1.json',{manifest,files,gguf,params,profile,derivedFromActualCachedBytes:true,modelCalled:false,tokenBudget:{contextTokens:2048,maxInputBytes:1024,specialTokenAllowance:32,basis:'UTF8_BYTE_CEILING_1024_PLUS_32_SPECIAL_FAIL_ON_OVERFLOW',notAQualifiedTokenizerProof:true,truncate:false,overflow:'FAIL_NO_TRUNCATION'},cacheIsNotResidency:true,existingKeyEvidence:load(engine).existingKey,keyMetadataNotRemeasuredOutsideCustody:true,keyBytesRead:false});
 const evalRef=pin(path.join(REPO,'.agng/state/c0/s26/agng3z-local-readiness-20261004/runtime/EVALUATION_SPEC.v1.json'),'02661850d180da4b7da9e588d29867b7e261d99763582ec42dd4026d215f2aa8'),spec=load(evalRef),s=selection(spec.selection);
 for(const p of s.document.passages)checkInput(new TextDecoder('utf8',{fatal:true}).decode(s.raw.subarray(p.span.start_byte,p.span.end_byte)));for(const p of spec.probes)checkInput(p.query);
 const ps=command('/bin/ps',['-axo','pid=,ppid=,pgid=,uid=,comm=']),vm=command('/usr/bin/vm_stat',[]),parsed=parseProcesses(ps),h=snapshot(ROOT);
 const smoke=create(OUT,'HOST_PROBE_SMOKE.v1.json',{observedAt:new Date().toISOString(),commands:['/bin/ps -axo pid=,ppid=,pgid=,uid=,comm=','/usr/bin/vm_stat','/usr/sbin/sysctl -n kern.bootsessionuuid','/usr/sbin/sysctl -n machdep.cpu.brand_string','/usr/sbin/sysctl -n kern.memorystatus_vm_pressure_level','/usr/sbin/sysctl -n vm.swapusage'],rawPsCommOnly:ps,rawVmStat:vm,parsedProcesses:parsed.length,negativeUidRows:parsed.filter(p=>p.raw_uid.startsWith('-')),vmParsed:parseVm(vm),snapshot:h,engineStarted:false,admission:false});
 need(!fs.existsSync(RUNOUT),'RUN_OUTPUT_ALREADY_EXISTS_RECONCILE');fs.mkdirSync(RUNOUT,{mode:0o700});physical(RUNOUT);const outStat=fs.statSync(RUNOUT);need(outStat.uid===process.getuid()&&(outStat.mode&0o777)===0o700&&fs.readdirSync(RUNOUT).length===0,'OUTPUT_ROOT_NOT_PRIVATE_EMPTY');
 const history=load(reference(path.join(REPO,'.agng/state/c0/s26/agng3z-local-readiness-20261004/inputs/HISTORICAL_REFERENCES.v3.json')));
 function quarantine(x){if(Array.isArray(x))return x.map(quarantine);if(x&&typeof x==='object')return Object.fromEntries(Object.entries(x).map(([k,v])=>[k,k==='eligibleForDisclosure'?false:quarantine(v)]));return x;}
 const external=create(OUT,'HISTORICAL_REFERENCES.QUARANTINED.v1.json',{schema:'agng3z.external-reference-quarantine.v1',predecessor:reference(path.join(REPO,'.agng/state/c0/s26/agng3z-local-readiness-20261004/inputs/HISTORICAL_REFERENCES.v3.json')),decision:'EXTERNAL_REFERENCE_UNBOUND',eligibleForDisclosure:false,content:quarantine(history),modelInputExpanded:false});
 const facts=create(OUT,'OFFLINE_REPAIR_INPUTS.v1.json',{run_id:RUN,originalAudit:original,expandedAudit:expanded,priorEngine:engine,verifier,verifierBundle:bundle,profile,metadata:evidence,evaluation:evalRef,selection:spec.selection,smoke,quarantinedReferences:external,outputRoot:{path:RUNOUT,uid:outStat.uid,mode:'0700',empty:true},before,holds:['NO_ENGINE_START','NO_PROVIDER','NO_DOWNLOAD','NO_KEY_READ','NO_EXPORT','PATH1','COSMOS','NETLIFY','P2RFI','GRAPHIFY_REBUILD'],...FLAGS});
 console.log(JSON.stringify({facts,profile,smoke,engineStarts:0,providerCalls:0}));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)prepare();
