import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {need} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
export const RESERVE_FORMULA='DARWIN_FREE_PLUS_INACTIVE_PAGES_V1';
export function command(exe,args){return execFileSync(exe,args,{encoding:'utf8',timeout:5000,maxBuffer:2*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'},stdio:['ignore','pipe','pipe']}).trim();}
function integer(s,min,max,code){need(/^-?(?:0|[1-9][0-9]*)$/.test(s)&&s!=='-0',code);const n=Number(s);need(Number.isSafeInteger(n)&&n>=min&&n<=max,code);return n;}
export function parseProcesses(raw){
 need(typeof raw==='string'&&raw.trim().length>0,'PROCESS_TABLE_EMPTY');const seen=new Set();
 return raw.trim().split('\n').map(line=>{const m=line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(-?\d+)\s+([^\r\n\x00]+)$/);need(m,'PROCESS_PARSE');
  const pid=integer(m[1],1,2147483647,'PROCESS_PID'),ppid=integer(m[2],0,2147483647,'PROCESS_PPID'),pgid=integer(m[3],1,2147483647,'PROCESS_PGID');
  const signed=integer(m[4],-2147483648,4294967295,'PROCESS_UID');need(!seen.has(pid),'PROCESS_PID_DUPLICATE');seen.add(pid);
  return {pid,ppid,pgid,raw_uid:m[4],uid:signed<0?signed+4294967296:signed,name:path.basename(m[5])};
 });
}
export function processes(){return parseProcesses(command('/bin/ps',['-axo','pid=,ppid=,pgid=,uid=,comm=']));}
export function parseVm(raw){
 const matches=[...raw.matchAll(/page size of (\d+) bytes/g)];need(matches.length===1,'VM_PAGE_SIZE');const pageSize=integer(matches[0][1],1,1048576,'VM_PAGE_SIZE');
 const read=key=>{const ms=[...raw.matchAll(new RegExp('^'+key+':\\s+(\\d+)\\.\\s*$','gm'))];need(ms.length===1,'VM_FIELD');return integer(ms[0][1],0,Number.MAX_SAFE_INTEGER,'VM_COUNT');};
 const free=read('Pages free'),inactive=read('Pages inactive'),reserve=(free+inactive)*pageSize;need(Number.isSafeInteger(reserve),'VM_OVERFLOW');
 return {pageSize,pagesFree:free,pagesInactive:inactive,reserve_bytes:reserve,reserve_formula:RESERVE_FORMULA,speculativeCacheCounted:false,compressorPagesUsedAsPhysicalReserve:false};
}
export function snapshot(root){
 need(process.platform==='darwin'&&process.arch==='arm64','HOST_PLATFORM');const sys=k=>command('/usr/sbin/sysctl',['-n',k]),vm=parseVm(command('/usr/bin/vm_stat',[]));
 const sm=sys('vm.swapusage').match(/used = ([0-9]+(?:\.[0-9]+)?)M/);need(sm,'SWAP_PARSE');const swap=Math.trunc(Number(sm[1])*1024**2);need(Number.isSafeInteger(swap)&&swap>=0,'SWAP_PARSE');
 const ps=processes(),ancestors=new Set();let pid=process.pid;while(pid&&!ancestors.has(pid)){ancestors.add(pid);pid=ps.find(x=>x.pid===pid)?.ppid;}
 const disk=fs.statfsSync(root),pressure=integer(sys('kern.memorystatus_vm_pressure_level'),1,4,'PRESSURE_PARSE');
 return {observed_at:new Date().toISOString(),boot_uuid:sys('kern.bootsessionuuid'),chip:sys('machdep.cpu.brand_string'),pressure,...vm,swap_used_bytes:swap,free_disk_bytes:disk.bavail*disk.bsize,engines:ps.filter(p=>!ancestors.has(p.pid)&&/python|java|ollama|mlx|llama|spark/i.test(p.name)),processes:ps};
}
export function listenerPids(){try{return command('/usr/sbin/lsof',['-nP','-iTCP:11434','-sTCP:LISTEN','-Fp']).split('\n').filter(x=>/^p\d+$/.test(x)).map(x=>Number(x.slice(1)));}catch(e){if(e.status===1&&!e.stdout?.length)return [];throw e;}}
