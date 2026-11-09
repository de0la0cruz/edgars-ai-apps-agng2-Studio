import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {RUN,REPO,create,reference,load,sha} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {parseProcesses,parseTextMappings,textExecutableIdentity,verifyImageStat,corroborate,classifyProcess,sameProcess,bindOwned,assertOwnedGroup,IDENTITY_METHOD,RESERVE_FORMULA} from './probe.mjs';
import {checkHost,verifyPrestart} from './contracts.mjs';
import {readResume,validateAudit} from './runner.mjs';
import {verifyFile} from './verify-prestart.mjs';
const start='Mon Oct  5 11:00:00 2026',uid=process.getuid(),H='a'.repeat(64);
const row=(comm='/fixture/ollama')=>({pid:200,ppid:100,pgid:200,uid,raw_uid:String(uid),started:start,comm,name:path.basename(comm)});
const identified=(comm='/fixture/ollama')=>({...row(comm),executable:comm,identity_method:IDENTITY_METHOD,classification:'SELECTED_ENGINE',service:null,heavy_mapping:false});
function temp(fn){const base=process.env.AGNG_TEST_TMP;assert.ok(base&&path.isAbsolute(base),'AGNG_TEST_TMP required');fs.mkdirSync(base,{recursive:true,mode:0o700});const d=fs.realpathSync(fs.mkdtempSync(base+'/identity-'));return fn(d);}
test('full path with spaces and birth identity retained',()=>{const p=parseProcesses('200 100 200 501 '+start+' /Applications/a b/ollama')[0];assert.equal(p.comm,'/Applications/a b/ollama');assert.equal(p.started,start);assert.equal(p.name,'ollama');});
test('signed UID retained and normalized',()=>assert.equal(parseProcesses('201 1 201 -2 '+start+' /usr/sbin/distnoted')[0].uid,4294967294));
for(const value of ['', '200 1 200 501 ollama','0 1 1 501 '+start+' /x','200 1 0 501 '+start+' /x','200 1 200 4294967296 '+start+' /x','200 1 200 501 '+start+' /x\n200 1 200 501 '+start+' /y'])test('identity parser rejects malformed '+sha(value).slice(0,6),()=>assert.throws(()=>parseProcesses(value)));
test('text mappings require exact PID and physical path',()=>{assert.deepEqual(parseTextMappings('p200\nftxt\nn/fixture/ollama\n',200),['/fixture/ollama']);assert.throws(()=>parseTextMappings('p201\nn/fixture/ollama',200));assert.throws(()=>parseTextMappings('p200\nnollama',200));assert.throws(()=>parseTextMappings('p200\nftxt',200));});
test('loaded image inode/device cannot silently follow an on-disk replacement',()=>{const image=textExecutableIdentity('p200\nftxt\nD0x12\ni9007199254740994\nn/fixture/ollama',200);assert.deepEqual(verifyImageStat(image,{ino:9007199254740994n,dev:18n,isFile:()=>true}),{image_inode:'9007199254740994',image_device:'18'});assert.throws(()=>verifyImageStat(image,{ino:9007199254740993n,dev:18n,isFile:()=>true}));assert.throws(()=>verifyImageStat(image,{ino:9007199254740994n,dev:19n,isFile:()=>true}));});
test('missing text inode fails closed',()=>assert.throws(()=>textExecutableIdentity('p200\nftxt\nn/fixture/ollama',200)));
test('executable corroboration is not a basename assertion',()=>{const p=row();assert.equal(corroborate(p,p,p.comm,[p.comm],p.comm).executable,p.comm);assert.throws(()=>corroborate(p,p,p.comm,['/other/ollama'],p.comm));});
for(const [field,value]of Object.entries({pid:201,ppid:999,pgid:201,uid:uid+1,started:'Tue Oct  6 11:00:00 2026',comm:'/other/ollama'}))test('process race rejected '+field,()=>{const p=row();assert.equal(sameProcess(p,{...p,[field]:value}),false);assert.throws(()=>corroborate(p,{...p,[field]:value},p.comm,[p.comm],''));});
test('truncated or spoofed comm is not an executable',()=>{const p=row('ollama');assert.throws(()=>corroborate(p,p,'/fixture/ollama',['/fixture/ollama'],''));});
test('wrong executable with same basename is unowned',()=>assert.equal(classifyProcess(identified('/other/ollama'),'/fixture/ollama'),'UNOWNED_OR_AMBIGUOUS_ENGINE'));
test('arbitrary Python remains blocked',()=>assert.equal(classifyProcess(identified('/other/python3.12'),'/fixture/ollama'),'UNCLASSIFIED_INTERPRETER'));
const serviceComm='/Users/edgardelacruz/.local/share/uv/tools/graphifyy/bin/python';
const serviceArgs=serviceComm+' /Users/edgardelacruz/.local/bin/graphify-mcp --graph '+REPO+'/graphify-out/graph.json';
function service(args=serviceArgs,maps=['/fixture/python']){const p=row(serviceComm);return corroborate(p,p,maps[0],maps,args);}
test('exact Graphify service is not an engine or generic Python exemption',()=>{assert.equal(classifyProcess(service(),'/fixture/ollama'),'IDENTIFIED_NON_ENGINE_TOOL_SERVICE');assert.equal(classifyProcess(service(serviceArgs+' --unbound'),'/fixture/ollama'),'UNCLASSIFIED_INTERPRETER');});
test('other UID cannot use tool-service exclusion',()=>{const p=service();p.uid=uid+1;assert.equal(classifyProcess(p,'/fixture/ollama'),'UNCLASSIFIED_INTERPRETER');});
test('heavy module in otherwise known service revokes exclusion',()=>assert.equal(classifyProcess(service(serviceArgs,['/fixture/python','/venv/site-packages/mlx/core.so']),'/fixture/ollama'),'UNOWNED_OR_AMBIGUOUS_ENGINE'));
for(const name of ['java','mlx','llama-server','spark-submit','pyspark','vllm'])test('other engine never admitted '+name,()=>assert.equal(classifyProcess(identified('/other/'+name),'/fixture/ollama'),'UNOWNED_OR_AMBIGUOUS_ENGINE'));
test('Sparkle substring is not Spark',()=>assert.equal(classifyProcess(identified('/Applications/Sparkle/Autoupdate'),'/fixture/ollama'),'UNCLASSIFIED_PROCESS'));
function identity(){const p=identified();return {method:IDENTITY_METHOD,engines:[p],processes:[p],nonEngineServices:[]};}
test('only exact launched root can be bound and cleaned',()=>{const h=identity(),p=bindOwned(h,200,{path:'/fixture/ollama'},100);assert.equal(assertOwnedGroup(h,p,{path:'/fixture/ollama'}),true);assert.throws(()=>bindOwned(h,200,{path:'/fixture/ollama'},101));});
test('owned selected executable descendants permitted',()=>{const h=identity(),owned=h.engines[0],child={...owned,pid:201,ppid:200};h.engines.push(child);h.processes.push(child);assert.ok(assertOwnedGroup(h,owned,{path:'/fixture/ollama'}));});
for(const kind of ['unrelatedGroupMember','unknownExecutable','pidReuse','orphan'])test('cleanup refuses '+kind,()=>{const h=identity(),owned=structuredClone(h.engines[0]);if(kind==='pidReuse'){h.engines[0].started='Tue Oct  6 11:00:00 2026';}else{const p={...owned,pid:201,ppid:kind==='orphan'?999:200};h.processes.push(p);if(kind!=='unrelatedGroupMember')h.engines.push({...p,executable:kind==='unknownExecutable'?'/other/ollama':p.executable});}assert.throws(()=>assertOwnedGroup(h,owned,{path:'/fixture/ollama'}));});
const admission=()=>({boot_uuid:'BOOT',chip:'CHIP',reserve_formula:RESERVE_FORMULA,min_reserve_bytes:6*1024**3,swap_used_bytes:0,max_swap_delta_bytes:512*1024**2,disk_reserve_bytes:100});
const host=()=>({method:IDENTITY_METHOD,boot_uuid:'BOOT',chip:'CHIP',reserve_formula:RESERVE_FORMULA,speculativeCacheCounted:false,compressorPagesUsedAsPhysicalReserve:false,pressure:1,reserve_bytes:8*1024**3,swap_used_bytes:0,free_disk_bytes:1000,engines:[],nonEngineServices:[],processes:[]});
test('quiet host does not require an engine to exist before startup',()=>temp(d=>{const pin=create(d,'ollama',{fixture:true});assert.equal(checkHost(admission(),host(),null,pin).engines.length,0);}));
for(const [field,value]of Object.entries({pressure:2,boot_uuid:'other',chip:'other',reserve_bytes:1,swap_used_bytes:1024**3,free_disk_bytes:0,method:'BASENAME_ONLY',reserve_formula:'OTHER'}))test('host guard remains strict '+field,()=>temp(d=>{const pin=create(d,'ollama',{fixture:true}),h=host();h[field]=value;assert.throws(()=>checkHost(admission(),h,null,pin));}));
test('engine outside owned group never admitted',()=>temp(d=>{const pin=create(d,'ollama',{fixture:true}),h=host();h.engines=[identified(pin.path)];assert.throws(()=>checkHost(admission(),h,null,pin));}));
test('bound group passes host guard, drifted binary does not',()=>temp(d=>{const pin=create(d,'ollama',{fixture:true}),p=identified(pin.path),h={...host(),engines:[p],processes:[p]};assert.equal(checkHost(admission(),h,p,pin),h);fs.appendFileSync(pin.path,' ');assert.throws(()=>checkHost(admission(),h,p,pin));}));
function inventory(d){
 const root=d+'/models';fs.mkdirSync(root+'/blobs',{recursive:true});fs.mkdirSync(root+'/manifests/registry.ollama.ai/library/embeddinggemma',{recursive:true});
 const b=Buffer.from('{}'),digest=sha(b),p=root+'/blobs/sha256-'+digest;fs.writeFileSync(p,b,{flag:'wx'});
 const m=create(root+'/manifests/registry.ollama.ai/library/embeddinggemma','latest',{config:{digest:'sha256:'+digest,size:2},layers:[]});
 return {schema:'agng3z.prestart-engine-inventory.v2',issued_by:'G0',run_id:RUN,decision:'PRESTART_INVENTORY_ONLY',startupObserved:false,embeddingQualified:false,admitted:false,cached_model_only:true,no_cloud:true,runtime_automatic_download:false,runtime_automatic_key_creation:false,files:[reference(p)],ollama:create(d,'executable.fixture',{fixture:true}),ollama_version:'0.33.0',model_manifest:m,modelDigest:m.sha256,model:'embeddinggemma:latest',model_root:root,ollama_home:d,existing_key:{path:d+'/.ollama/id_ed25519',bytes:387,inode:123,uid,mode:'0600',bytesRead:false,hashed:false,generated:false,copied:false},admittedDownloads:[{request_id:'fixture',authorization_id:'fixture',scope:'fixture',receipt:create(d,'history.fixture',{fixture:true})}]};
}
// Synthetic flat objects below exercise a contract only. No G0 result is published by C0.
test('flat conforming object validates with key path nonexistent',()=>temp(d=>{const e=inventory(d);assert.equal(verifyPrestart(e),e);assert.equal(fs.existsSync(e.existing_key.path),false);}));
const required=JSON.parse(fs.readFileSync(new URL('./PRESTART_INVENTORY.schema.json',import.meta.url),'utf8')).required;
for(const field of required)test('missing required inventory field '+field,()=>temp(d=>{const e=inventory(d);delete e[field];assert.throws(()=>verifyPrestart(e));}));
for(const [field,value]of Object.entries({fixture:true,issued_by:'C0',run_id:'other',startupObserved:true,admitted:true,runtime_automatic_download:true,runtime_automatic_key_creation:true,ollama_version:'',modelDigest:H}))test('inventory rejects '+field,()=>temp(d=>{const e=inventory(d);e[field]=value;assert.throws(()=>verifyPrestart(e));}));
test('strict exact validator never normalizes nested G0 predecessor into acceptance',()=>{const r=reference(REPO+'/.agng/state/g0/s26/agng3z-local-readiness-repair-20261004/G0_AGNG3Z_PRESTART_INVENTORY.20261005T141438Z.v1.json');assert.equal(r.sha256,'86388de1c5a1cd3a996a1e6cb1d5caded27da69db740e9c0462f973f50eb5761');assert.throws(()=>verifyFile(r.path,r.sha256));});
test('file validator binds exact digest before content',()=>temp(d=>{const r=create(d,'fixture.json',{fixture:true});assert.throws(()=>verifyFile(r.path,H),/INVENTORY_PIN/);assert.throws(()=>verifyFile(r.path,r.sha256),/FIXTURE/);}));
test('future runner refuses non-audit acceptance',()=>assert.throws(()=>validateAudit({issued_by:'C0',decision:'PASS'},H,{})));
test('future runner preserves uncertain start stop',()=>temp(d=>{create(d,'INTENT.json',{fixture:true});assert.throws(()=>readResume(d,H,'STARTUP'),/UNCERTAIN_START/);}));
