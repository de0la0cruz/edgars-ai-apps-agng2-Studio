import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {need} from './contracts.mjs';
export function command(exe,args){return execFileSync(exe,args,{encoding:'utf8',timeout:5000,maxBuffer:2*1024*1024,env:{PATH:'/usr/bin:/bin',LANG:'C'},stdio:['ignore','pipe','pipe']}).trim();}
export function processes(){return command('/bin/ps',['-axo','pid=,ppid=,pgid=,uid=,comm=']).split('\n').map(line=>{const m=line.match(/^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s+(.+)$/);need(m,'PROCESS_PARSE');return {pid:+m[1],ppid:+m[2],pgid:+m[3],uid:+m[4],name:path.basename(m[5])};});}
export function snapshot(root){
 need(process.platform==='darwin'&&process.arch==='arm64','HOST_PLATFORM');const sys=k=>command('/usr/sbin/sysctl',['-n',k]);const vm=command('/usr/bin/vm_stat',[]);const page=Number(vm.match(/page size of (\d+) bytes/)?.[1]);const pages=['Pages free','Pages inactive','Pages speculative'].map(k=>Number(vm.match(new RegExp('^'+k+':\\s+(\\d+)','m'))?.[1]));need(page>0&&pages.every(Number.isFinite),'VM_PARSE');
 const swap=Number(sys('vm.swapusage').match(/used = ([\d.]+)M/)?.[1]);need(Number.isFinite(swap),'SWAP_PARSE');const ps=processes(),ancestors=new Set();let pid=process.pid;while(pid&&!ancestors.has(pid)){ancestors.add(pid);pid=ps.find(x=>x.pid===pid)?.ppid;}const disk=fs.statfsSync(root);
 return {boot_uuid:sys('kern.bootsessionuuid'),chip:sys('machdep.cpu.brand_string'),pressure:Number(sys('kern.memorystatus_vm_pressure_level')),reserve_bytes:pages.reduce((a,b)=>a+b,0)*page,swap_used_bytes:Math.trunc(swap*1024**2),free_disk_bytes:disk.bavail*disk.bsize,engines:ps.filter(p=>!ancestors.has(p.pid)&&/python|java|ollama|mlx|llama|spark/i.test(p.name)),processes:ps};
}
export function listenerPids(){try{return command('/usr/sbin/lsof',['-nP','-iTCP:11434','-sTCP:LISTEN','-Fp']).split('\n').filter(x=>/^p\d+$/.test(x)).map(x=>+x.slice(1));}catch(e){if(e.status===1&&!e.stdout?.length)return [];throw e;}}
