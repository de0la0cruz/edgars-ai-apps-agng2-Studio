import fs from 'node:fs';
import path from 'node:path';
import {REPO,need,sha,canonical} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {command,parseProcesses as priorParse,parseVm,RESERVE_FORMULA,listenerPids} from '../agng-sector26-agng3z-local-readiness-repair-20261004/probe.mjs';
export {command,parseVm,RESERVE_FORMULA,listenerPids};
import {BRIDGE_COMM,BRIDGE_ARGS,observeBridgeProof} from './bridge-provenance.mjs';
export const IDENTITY_METHOD='PS_WW_LSTART_COMM_LSOF_TEXT_V1';
const PYTHON=/^python(?:\d+(?:\.\d+)*)?$/i;
const HEAVY=/^(?:java|ollama|mlx(?:[-_.].*)?|llama(?:[-_.].*)?|spark(?:[-_.].*)?|pyspark|vllm(?:[-_.].*)?)$/i;
const HEAVY_MAPPING=/(?:^|\/)(?:mlx(?:[._/-]|$)|torch(?:[._/-]|$)|libtorch|llama|libllama|ggml|libggml|tensorflow|jaxlib|vllm|pyspark)/i;
const TOOL_SERVICES=[
 {role:'GRAPHIFY_MCP',comm:'/Users/edgardelacruz/.local/share/uv/tools/graphifyy/bin/python',args:'/Users/edgardelacruz/.local/share/uv/tools/graphifyy/bin/python /Users/edgardelacruz/.local/bin/graphify-mcp --graph '+REPO+'/graphify-out/graph.json'},
 {role:'GBOT_WORKFLOW_MCP',comm:'/Users/edgardelacruz/Desktop/GbotAR0/lib/wf/.venv/bin/python',args:'/Users/edgardelacruz/Desktop/GbotAR0/lib/wf/.venv/bin/python /Users/edgardelacruz/Desktop/GbotAR0/lib/wf/mcp_http.py'}
];
export function parseProcesses(raw){
 need(typeof raw==='string'&&raw.trim(),'PROCESS_TABLE_EMPTY');
 const seen=new Set();return raw.trim().split('\n').map(line=>{
  const m=line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+((?:Mon|Tue|Wed|Thu|Fri|Sat|Sun) [A-Z][a-z]{2} [ \d]\d \d\d:\d\d:\d\d \d{4})\s+([^\r\n\x00]+)$/);
  need(m,'PROCESS_IDENTITY_PARSE');const p=priorParse(m.slice(1,5).join(' ')+' '+m[6])[0];
  need(!seen.has(p.pid),'PROCESS_PID_DUPLICATE');seen.add(p.pid);
  return {...p,started:m[5],comm:m[6]};
 });
}
export function processes(){return parseProcesses(command('/bin/ps',['-ww','-axo','pid=,ppid=,pgid=,uid=,lstart=,comm=']));}
export function parseTextMappings(raw,pid){
 const lines=raw.trim().split('\n');need(lines[0]==='p'+pid&&lines.filter(x=>/^p/.test(x)).length===1,'TEXT_MAPPING_PID');
 const names=lines.filter(x=>x.startsWith('n')).map(x=>x.slice(1));
 need(names.length>0&&names.every(p=>path.isAbsolute(p)&&!/[\r\n\x00]/.test(p)),'TEXT_MAPPING_MISSING');return names;
}
export function textExecutableIdentity(raw,pid){
 parseTextMappings(raw,pid);const first=raw.split('\nftxt\n')[1]?.split('\nftxt\n')[0];need(first,'TEXT_EXECUTABLE_RECORD');
 const ino=first.match(/^i([0-9]+)$/m)?.[1],dev=first.match(/^D(0x[0-9a-fA-F]+)$/m)?.[1];
 need(ino&&dev&&BigInt(ino)>0n,'TEXT_EXECUTABLE_INODE');return {ino,dev:BigInt(dev).toString()};
}
export function verifyImageStat(image,s){
 need(image.ino===s.ino.toString()&&image.dev===s.dev.toString()&&s.isFile(),'LOADED_EXECUTABLE_FILE_IDENTITY_CHANGED');
 return {image_inode:image.ino,image_device:image.dev};
}
function rowFor(pid){let raw;try{raw=command('/bin/ps',['-ww','-p',String(pid),'-o','pid=,ppid=,pgid=,uid=,lstart=,comm=']);}catch{need(false,'PROCESS_EXITED_DURING_IDENTITY');}const ps=parseProcesses(raw);need(ps.length===1&&ps[0].pid===pid,'PROCESS_IDENTITY_PID');return ps[0];}
export function sameProcess(a,b){return !!a&&!!b&&['pid','ppid','pgid','uid','started','comm'].every(k=>a[k]===b[k]);}
export function corroborate(row,after,physicalExecutable,mappings,args){
 need(sameProcess(row,after),'PROCESS_CHANGED_DURING_IDENTITY');
 need(path.isAbsolute(row.comm)&&path.isAbsolute(physicalExecutable)&&mappings[0]===physicalExecutable,'PROCESS_EXECUTABLE_UNCORROBORATED');
 const service=TOOL_SERVICES.find(s=>s.comm===row.comm&&s.args===args);
 return {...row,executable:physicalExecutable,identity_method:IDENTITY_METHOD,argv_sha256:sha(args),text_mapping_sha256:sha(canonical(mappings)),
  service:service?.role??null,heavy_mapping:mappings.some(p=>HEAVY_MAPPING.test(p))};
}
// Command arguments remain in memory only; evidence retains their digest, not bodies.
export function inspectProcess(row){
 need(path.isAbsolute(row.comm),'AMBIGUOUS_PROCESS_COMM');
 let exe,mappings,args,image;try{
  exe=fs.realpathSync(row.comm);
  const text=command('/usr/sbin/lsof',['-nP','-a','-p',String(row.pid),'-d','txt','-FpfDin']);
  mappings=parseTextMappings(text,row.pid);image=verifyImageStat(textExecutableIdentity(text,row.pid),fs.statSync(exe,{bigint:true}));
  args=command('/bin/ps',['-ww','-p',String(row.pid),'-o','args=']);
 }catch{need(false,'PROCESS_IDENTITY_OBSERVATION_UNAVAILABLE');}
 const after=rowFor(row.pid),again=command('/bin/ps',['-ww','-p',String(row.pid),'-o','args=']);
 need(args===again,'PROCESS_ARGS_CHANGED');
 const base={...corroborate(row,after,exe,mappings,args),...image};
 if(row.comm===BRIDGE_COMM&&args===BRIDGE_ARGS){
  const proof=observeBridgeProof({row,after,executable:exe,mappings,args,image});
  need(sameProcess(row,rowFor(row.pid)),'PROCESS_CHANGED_DURING_BRIDGE_PROOF');
  return {...base,service:'GBOT_BRIDGE_STDIO_PINNED',bridge_provenance:proof};
 }
 return base;
}
export function classifyProcess(p,enginePath){
 need(p.identity_method===IDENTITY_METHOD&&typeof p.executable==='string','PROCESS_IDENTITY_REQUIRED');
 if(p.executable===enginePath)return 'SELECTED_ENGINE';
 if(HEAVY.test(p.name)||p.heavy_mapping)return 'UNOWNED_OR_AMBIGUOUS_ENGINE';
 if(PYTHON.test(p.name))return p.service&&p.uid===process.getuid()?'IDENTIFIED_NON_ENGINE_TOOL_SERVICE':'UNCLASSIFIED_INTERPRETER';
 return 'UNCLASSIFIED_PROCESS';
}
export function observeIdentity(engine){
 need(engine&&path.isAbsolute(engine.path),'ENGINE_IDENTITY_REQUIRED');const ps=processes();
 const relevant=ps.filter(p=>p.comm===engine.path||PYTHON.test(p.name)||HEAVY.test(p.name));
 const observations=relevant.map(inspectProcess).map(p=>({...p,classification:classifyProcess(p,engine.path)}));
 return {method:IDENTITY_METHOD,processes:ps,engines:observations.filter(p=>p.classification!=='IDENTIFIED_NON_ENGINE_TOOL_SERVICE'),
  nonEngineServices:observations.filter(p=>p.classification==='IDENTIFIED_NON_ENGINE_TOOL_SERVICE'),
  limits:'Sampled process metadata under trusted same-UID host assumption. Not arbitrary-code attestation or proof against a malicious owner, renamed executable or later dynamic import. Unknown interpreters are not excluded.'};
}
export function snapshot(root,engine){
 need(process.platform==='darwin'&&process.arch==='arm64','HOST_PLATFORM');
 const sys=k=>command('/usr/sbin/sysctl',['-n',k]),vm=parseVm(command('/usr/bin/vm_stat',[]));
 const sm=sys('vm.swapusage').match(/used = ([0-9]+(?:\.[0-9]+)?)M/);need(sm,'SWAP_PARSE');const swap=Math.trunc(Number(sm[1])*1024**2);need(Number.isSafeInteger(swap)&&swap>=0,'SWAP_PARSE');
 const pressure=Number(sys('kern.memorystatus_vm_pressure_level'));need(Number.isInteger(pressure)&&pressure>=1&&pressure<=4,'PRESSURE_PARSE');
 const disk=fs.statfsSync(root),identity=observeIdentity(engine);
 return {observed_at:new Date().toISOString(),boot_uuid:sys('kern.bootsessionuuid'),chip:sys('machdep.cpu.brand_string'),pressure,...vm,swap_used_bytes:swap,free_disk_bytes:disk.bavail*disk.bsize,...identity};
}
export function bindOwned(identity,pid,engine,launcherPid){
 const p=identity.engines.find(x=>x.pid===pid);
 need(p&&p.classification==='SELECTED_ENGINE'&&p.executable===engine.path&&p.uid===process.getuid()&&p.pgid===pid&&p.ppid===launcherPid,'OWNED_ENGINE_IDENTITY_REQUIRED');return p;
}
export function assertOwnedGroup(identity,owned,engine){
 need(owned&&owned.identity_method===IDENTITY_METHOD,'OWNED_IDENTITY_REQUIRED');
 const root=identity.engines.find(p=>p.pid===owned.pid);need(sameProcess(root,owned)&&root.executable===engine.path&&root.image_inode===owned.image_inode&&root.image_device===owned.image_device,'OWNED_PROCESS_CHANGED');
 const group=identity.processes.filter(p=>p.pgid===owned.pgid),known=new Set([owned.pid]);
 for(let i=0;i<group.length;i++)for(const p of group)if(known.has(p.ppid))known.add(p.pid);
 for(const p of group){const q=identity.engines.find(x=>x.pid===p.pid);need(known.has(p.pid)&&q&&q.classification==='SELECTED_ENGINE'&&q.executable===engine.path&&q.uid===owned.uid,'UNOWNED_GROUP_MEMBER');}
 return true;
}
