// No Python imports/execution. Read-only sampled provenance, not code attestation.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {REPO,need,sha,canonical,reference,load} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {command} from '../agng-sector26-agng3z-local-readiness-repair-20261004/probe.mjs';
import {parseTextMappings,textExecutableIdentity,verifyImageStat} from '../agng-sector26-agng3z-engine-identity-prestart-repair-20261005/probe.mjs';
import {DESCRIPTOR_SHA} from './descriptor-pin.mjs';
export const LIB='/Users/edgardelacruz/Desktop/GbotAR0/lib';
export const VENV=LIB+'/wf/.venv', BRIDGE_COMM=VENV+'/bin/python', BRIDGE_ARGS=BRIDGE_COMM+' -m bridge.stdio';
export const PYROOT='/Users/edgardelacruz/.local/share/uv/python/cpython-3.12.14-macos-aarch64-none';
const SITE=VENV+'/lib/python3.12/site-packages',STDLIB=PYROOT+'/lib/python3.12';
const ROOTS=[LIB+'/bridge',SITE,STDLIB];
const CODE=/\.(?:py|pyc|so|dylib|pth|cfg|zip|egg|egg-link)$/;
const HEAVY=/(?:^|\/)(?:mlx(?:[._/-]|$)|torch(?:[._/-]|$)|libtorch|llama|libllama|ggml|libggml|tensorflow|jaxlib|vllm|pyspark)/i;
export const LIMITS='Trusted same-UID, unchanged import-path and package bytes assumption. ps/lsof samples resolve candidate import provenance, not already-loaded pure-Python memory or arbitrary-code attestation. No proof against malicious same-UID mutation, renamed engines, runtime sys.path monkeypatching or subsequent dynamic imports. Unknown or unobserved provenance fails closed.';
function pin(file){
 const physical=fs.realpathSync(file),s=fs.lstatSync(physical);need(s.isFile(),'BRIDGE_NOT_REGULAR');
 const hash=crypto.createHash('sha256'),fd=fs.openSync(physical,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW),buf=Buffer.alloc(65536);
 try{const opened=fs.fstatSync(fd);need(opened.ino===s.ino&&opened.dev===s.dev,'BRIDGE_PIN_RACE');for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)hash.update(buf.subarray(0,n));const t=fs.fstatSync(fd);need(t.ino===s.ino&&t.size===s.size&&t.mtimeMs===s.mtimeMs,'BRIDGE_PIN_RACE');}finally{fs.closeSync(fd);}
 const end=fs.statSync(physical);need(end.ino===s.ino&&end.dev===s.dev&&end.size===s.size&&end.mtimeMs===s.mtimeMs,'BRIDGE_PIN_RACE');
 return {path:physical,bytes:s.size,sha256:hash.digest('hex')};
}
export function codeTree(root){
 need(fs.realpathSync(root)===root,'BRIDGE_ROOT_REDIRECT');const entries=[];
 function walk(dir){for(const e of fs.readdirSync(dir,{withFileTypes:true}).sort((a,b)=>a.name.localeCompare(b.name))){
  const p=path.join(dir,e.name),rel=path.relative(root,p),s=fs.lstatSync(p);
  need(!s.isSymbolicLink(),'BRIDGE_CODE_SYMLINK');
  if(s.isDirectory())walk(p);else {need(s.isFile(),'BRIDGE_CODE_SPECIAL_FILE');if(CODE.test(e.name))entries.push({...pin(p),relative:rel});}
 }}walk(root);return {root,entries,sha256:sha(canonical(entries))};
}
// Top-level import names are used to reject cwd/PYTHONPATH shadows before site/stdlib.
export function moduleNames(roots){const names=new Set(['bridge','sitecustomize','usercustomize']);
 for(const root of roots)for(const e of fs.readdirSync(root,{withFileTypes:true})){
  const n=e.name.replace(/\.(?:pyc?|.*\.so)$/,'');
  const regular=e.isDirectory()&&(fs.existsSync(path.join(root,e.name,'__init__.py'))||fs.existsSync(path.join(root,e.name,'__init__.pyc')));
  if(/^[A-Za-z_]\w*$/.test(n)&&(regular||e.isFile()&&CODE.test(e.name)))names.add(n);
 }return [...names].sort();
}
export function shadowCheck(cwd,lib,names,regularRoots=[SITE,STDLIB]){
 need(fs.realpathSync(cwd)===cwd&&fs.realpathSync(lib)===lib,'BRIDGE_SEARCH_ROOT_REDIRECT');
 const checked=[];for(const base of [cwd,lib])for(const name of names){
  if(base===lib&&name==='bridge')continue;
  for(const e of fs.readdirSync(base,{withFileTypes:true}))if(e.name===name||e.name===name+'.py'||e.name===name+'.pyc'||e.name.startsWith(name+'.')&&e.name.endsWith('.so')){
   const p=path.join(base,e.name),uninitialized=e.isDirectory()&&!fs.existsSync(p+'/__init__.py')&&!fs.existsSync(p+'/__init__.pyc')&&!fs.readdirSync(p).some(n=>/^__init__.*\.so$/.test(n));
   // PathFinder discards earlier namespace portions upon finding a regular package.
   // Do not allow a namespace collision without a concrete later regular package.
   const laterRegular=regularRoots.some(r=>fs.existsSync(path.join(r,name,'__init__.py'))||fs.existsSync(path.join(r,name,'__init__.pyc')));
   need(uninitialized&&laterRegular&&!fs.lstatSync(p).isSymbolicLink(),'BRIDGE_IMPORT_SHADOW');
  }
  checked.push(base+'/'+name);
 }return {checkedCandidates:checked.length,digest:sha(canonical(checked)),shadows:0};
}
export function buildDescriptor(){
 const trees=ROOTS.map(codeTree),interpreter=pin(BRIDGE_COMM),config=pin(VENV+'/pyvenv.cfg');
 need(interpreter.path===PYROOT+'/bin/python3.12','BRIDGE_INTERPRETER_TARGET');
 const cfg=fs.readFileSync(config.path,'utf8');need(/^include-system-site-packages = false$/m.test(cfg),'BRIDGE_SYSTEM_SITE_ENABLED');
 const pths=trees[1].entries.filter(e=>e.path.endsWith('.pth'));
 need(pths.length===1&&pths[0].path===SITE+'/_virtualenv.pth'&&fs.readFileSync(pths[0].path,'utf8').trim()==='import _virtualenv','BRIDGE_PATH_HOOK_NOT_BOUND');
 need(!trees.some(t=>t.entries.some(e=>e.path.endsWith('.egg-link'))),'BRIDGE_EDITABLE_IMPORT_PATH');
 for(const p of [LIB+'/bridge/__init__.py',LIB+'/bridge/stdio.py',LIB+'/bridge/mcp_http.py',SITE+'/fastmcp/__init__.py',SITE+'/starlette/__init__.py'])need(fs.realpathSync(p)===p,'BRIDGE_MODULE_RESOLUTION');
 need(trees[0].entries.find(e=>e.path===LIB+'/bridge/stdio.py')?.sha256==='72965e692f7e99860f82fd91f7c06b2c560b7486390bf3d6d90b565bb3da16e0','BRIDGE_STDIO_ENTRY_PIN');
 const names=moduleNames([SITE,STDLIB,STDLIB+'/lib-dynload']);
 const shadow=shadowCheck(REPO,LIB,names);
 return {schema:'agng3z.bridge-stdio-provenance.v1',uid:process.getuid(),comm:BRIDGE_COMM,args:BRIDGE_ARGS,cwd:REPO,pythonpath:LIB,interpreter,venvConfig:config,trees,names,shadow,module:'bridge.stdio',resolution:[LIB+'/bridge/__init__.py',LIB+'/bridge/stdio.py'],sitePackages:SITE,stdlib:STDLIB,limits:LIMITS,engineAuthority:false};
}
export function verifyDescriptor(d){
 need(d.schema==='agng3z.bridge-stdio-provenance.v1'&&d.uid===process.getuid()&&d.comm===BRIDGE_COMM&&d.args===BRIDGE_ARGS&&d.cwd===REPO&&d.pythonpath===LIB,'BRIDGE_DESCRIPTOR_CONTRACT');
 const now=buildDescriptor();need(canonical(now)===canonical(d),'BRIDGE_DEPENDENCY_DRIFT');return d;
}
// ps environment is transient only. Never return, log or hash unrelated values.
export function importEnvironment(raw,args){
 need(typeof raw==='string'&&raw.startsWith(args+' ')&&!/[\r\n\x00]/.test(raw),'BRIDGE_ENV_UNOBSERVED');
 const tail=raw.slice(args.length+1),matches=[...tail.matchAll(/(?:^| )([A-Za-z_][A-Za-z0-9_]*)=/g)],out={};
 need(matches.length>0,'BRIDGE_ENV_UNOBSERVED');
 for(let i=0;i<matches.length;i++){const m=matches[i],key=m[1];if(/^(?:PYTHON|DYLD_|LD_|VIRTUAL_ENV)/.test(key)){
  need(!Object.hasOwn(out,key),'BRIDGE_ENV_DUPLICATE');out[key]=tail.slice(m.index+m[0].length,i+1<matches.length?matches[i+1].index:tail.length).trimEnd();
 }}
 need(Object.keys(out).length===1&&out.PYTHONPATH===LIB,'BRIDGE_IMPORT_ENV_UNBOUND');return {PYTHONPATH:out.PYTHONPATH};
}
export function parseCwd(raw,pid){const lines=raw.trim().split('\n');need(lines[0]==='p'+pid&&lines.filter(x=>x.startsWith('p')).length===1,'BRIDGE_CWD_PID');const names=lines.filter(x=>x.startsWith('n'));need(names.length===1&&names[0].slice(1)===REPO,'BRIDGE_CWD_UNBOUND');return names[0].slice(1);}
export const OS_LOG_PLIST_CACHE=/^\/Library\/Preferences\/Logging\/\.plist-cache\.[A-Za-z0-9]+$/;
export const APPLE_ICU_DATA=/^(?:\/usr\/share\/icu\/icudt[0-9]+l\.dat|\/private\/var\/db\/timezone\/tz\/[0-9]{4}[a-z](?:\.[0-9]+)*\/icutz\/icutz[0-9]+l\.dat)$/;
// A deleted os_log plist cache stays mapped after Apple unlinks it. Record that absence.
// Root-owned Apple ICU and zoneinfo data are system mappings, not bridge code.
// Any other missing mapping, a planted cache, or a non-root or writable file at an ICU path fails closed.
function requireAppleIcuData(st){
 need(st&&typeof st.isFile==='function'&&st.isFile(),'BRIDGE_SYSTEM_DATA_NOT_FILE');
 const uid=st.uid;need(uid===0||uid===0n,'BRIDGE_SYSTEM_DATA_NOT_ROOT');
 need(typeof st.mode==='bigint'||typeof st.mode==='number','BRIDGE_SYSTEM_DATA_MODE');
 const mode=typeof st.mode==='bigint'?st.mode:BigInt(st.mode);need((mode&0o022n)===0n,'BRIDGE_SYSTEM_DATA_WRITABLE');
}
export function corroborateLoadedMapping(record,pid,statFile,realpathFile){
 const name=record.match(/^n(.+)$/m)?.[1];need(name,'BRIDGE_NATIVE_MAPPING_MISSING');
 if(name==='/usr/lib/dyld')return {path:name,disposition:'SYSTEM_DYLD'};
 let st;try{st=statFile(name);}catch(e){
  if(e&&e.code==='ENOENT'&&OS_LOG_PLIST_CACHE.test(name))return {path:name,disposition:'OS_LOG_PLIST_CACHE_ABSENT'};
  need(false,e&&e.code==='ENOENT'?'BRIDGE_NATIVE_MAPPING_ABSENT':'BRIDGE_NATIVE_MAPPING_STAT');
 }
 need(!OS_LOG_PLIST_CACHE.test(name),'BRIDGE_OS_LOG_CACHE_PLANTED');
 if(APPLE_ICU_DATA.test(name)){
  if(realpathFile){let resolved;try{resolved=realpathFile(name);}catch(e){need(false,e&&e.code==='ENOENT'?'BRIDGE_NATIVE_MAPPING_ABSENT':'BRIDGE_SYSTEM_DATA_REDIRECT');}need(resolved===name,'BRIDGE_SYSTEM_DATA_REDIRECT');}
  requireAppleIcuData(st);
  const image=verifyImageStat(textExecutableIdentity('p'+pid+'\nftxt\n'+record,pid),st);
  return {path:name,disposition:'APPLE_ICU_DATA',...image};
 }
 const image=verifyImageStat(textExecutableIdentity('p'+pid+'\nftxt\n'+record,pid),st);
 return {path:name,disposition:'CORROBORATED',...image};
}
export function retainedTextMappings(priorNames,secondText,pid,statFile,realpathFile){
 const absent=[],systemData=[];
 for(const record of secondText.split('\nftxt\n').slice(1)){const row=corroborateLoadedMapping(record,pid,statFile,realpathFile);if(row.disposition==='OS_LOG_PLIST_CACHE_ABSENT')absent.push(row.path);if(row.disposition==='APPLE_ICU_DATA')systemData.push(row.path);}
 for(const name of priorNames){if(absent.includes(name)||systemData.includes(name)||name==='/usr/lib/dyld'||!OS_LOG_PLIST_CACHE.test(name))continue;try{statFile(name);need(false,'BRIDGE_OS_LOG_CACHE_PLANTED');}catch(e){if(e&&e.code==='ENOENT')absent.push(name);else throw e;}}
 const drop=new Set([...absent,...systemData]),secondNames=secondText.trim().split('\n').filter(x=>x.startsWith('n')).map(x=>x.slice(1));
 return {mappings:priorNames.filter(p=>!drop.has(p)),mappingsAfter:secondNames.filter(p=>!drop.has(p)),absent_os_log_plist_caches:absent,apple_icu_data:systemData};
}
export function validateBridgeProof(d,o){
 need(o.row.uid===d.uid&&o.after.uid===d.uid,'BRIDGE_UID');
 need(['pid','ppid','pgid','uid','started','comm'].every(k=>o.row[k]===o.after[k])&&Number.isInteger(o.row.pid)&&o.row.pid>1&&typeof o.row.started==='string'&&o.row.started.length>10,'BRIDGE_PROCESS_RACE');
 need(o.row.comm===d.comm&&o.executable===d.interpreter.path&&o.mappings[0]===d.interpreter.path,'BRIDGE_EXECUTABLE');
 need(o.args===d.args&&o.argsAfter===d.args,'BRIDGE_ARGS');
 need(o.image?.image_inode&&o.image?.image_device,'BRIDGE_LOADED_IMAGE_REQUIRED');
 need(o.cwd===d.cwd&&o.cwdAfter===d.cwd,'BRIDGE_CWD_UNBOUND');
 need(canonical(o.environment)==='{"PYTHONPATH":'+JSON.stringify(d.pythonpath)+'}'&&canonical(o.environmentAfter)===canonical(o.environment),'BRIDGE_IMPORT_ENV_UNBOUND');
 need(Array.isArray(o.mappingsAfter)&&o.mappingsAfter[0]===d.interpreter.path,'BRIDGE_MAPPING_REOBSERVATION_REQUIRED');
 need(o.imageAfter?.image_inode===o.image.image_inode&&o.imageAfter?.image_device===o.image.image_device,'BRIDGE_IMAGE_CHANGED');
 need(![...o.mappings,...o.mappingsAfter].some(p=>HEAVY.test(p)),'BRIDGE_HEAVY_MAPPING');
 const boundMappings=new Set([d.interpreter.path,'/usr/lib/dyld',...d.trees.flatMap(t=>t.entries.map(e=>e.path))]);
 need([...o.mappings,...o.mappingsAfter].every(p=>boundMappings.has(p)),'BRIDGE_UNBOUND_NATIVE_MAPPING');
 return {descriptor_sha256:DESCRIPTOR_SHA,module:d.module,interpreter_sha256:d.interpreter.sha256,argv_sha256:sha(o.args),cwd:o.cwd,pythonpath:d.pythonpath,shadowCheck:d.shadow,provenance:'EXACT_DISK_RESOLUTION_AND_SAMPLED_PROCESS_IDENTITY',loadedPythonMemoryAttested:false,limits:LIMITS};
}
export function observeBridgeProof(o){
 const ref=reference(new URL('./BRIDGE_DESCRIPTOR.v1.json',import.meta.url).pathname);need(ref.sha256===DESCRIPTOR_SHA,'BRIDGE_DESCRIPTOR_PIN');const d=verifyDescriptor(load(ref));
 const cwd=()=>parseCwd(command('/usr/sbin/lsof',['-nP','-a','-p',String(o.row.pid),'-d','cwd','-Fpn']),o.row.pid);
 const environment=()=>{let raw;try{raw=command('/bin/ps',['eww','-p',String(o.row.pid),'-o','command=']);}catch{need(false,'BRIDGE_ENV_UNOBSERVED');}return importEnvironment(raw,d.args);};
 const obs={...o,cwd:cwd(),environment:environment()};
 obs.argsAfter=command('/bin/ps',['-ww','-p',String(o.row.pid),'-o','args=']);obs.cwdAfter=cwd();obs.environmentAfter=environment();
 const text=command('/usr/sbin/lsof',['-nP','-a','-p',String(o.row.pid),'-d','txt','-FpfDin']);
 obs.mappingsAfter=parseTextMappings(text,o.row.pid);obs.imageAfter=verifyImageStat(textExecutableIdentity(text,o.row.pid),fs.statSync(d.interpreter.path,{bigint:true}));
 const statFile=name=>fs.statSync(name,{bigint:true}),retained=retainedTextMappings(o.mappings,text,o.row.pid,statFile,name=>fs.realpathSync(name));
 obs.mappings=retained.mappings;obs.mappingsAfter=retained.mappingsAfter;
 const proof=validateBridgeProof(d,obs);
 return {...proof,absent_os_log_plist_caches:retained.absent_os_log_plist_caches,apple_icu_data:retained.apple_icu_data};
}
