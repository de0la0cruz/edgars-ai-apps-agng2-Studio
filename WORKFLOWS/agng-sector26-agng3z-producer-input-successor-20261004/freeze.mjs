// Administrative create-once closure freeze, no execution admission or model call.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {ROOT,REPO,RUN,FLAGS,reference,bytes,sha,create,need} from './common.mjs';
const refs=new Map(),packages=[],unavailableOptional=[];
function add(p){const r=reference(fs.realpathSync(p));refs.set(r.path,r);}
function tree(p){for(const e of fs.readdirSync(p,{withFileTypes:true})){if(e.name==='node_modules')continue;const q=path.join(p,e.name);if(e.isDirectory())tree(q);else if(e.isFile())add(q);else throw Error('UNEXPECTED_DEPENDENCY_SYMLINK');}}
function packageRoot(name,from){const req=createRequire(from);let p;try{p=req.resolve(name+'/package.json');}catch{p=req.resolve(name);}p=fs.realpathSync(p);if(!fs.statSync(p).isDirectory())p=path.dirname(p);while(p!==path.dirname(p)){const f=path.join(p,'package.json');if(fs.existsSync(f)&&JSON.parse(fs.readFileSync(f,'utf8')).name===name)return p;p=path.dirname(p);}throw Error('PACKAGE_ROOT_UNRESOLVED');}
const seen=new Set();function dependency(name,from,optional=false){let root;try{root=packageRoot(name,from);}catch(e){if(optional){unavailableOptional.push({name,from});return;}throw e;}if(seen.has(root))return;seen.add(root);const file=path.join(root,'package.json'),p=JSON.parse(fs.readFileSync(file,'utf8'));packages.push({name:p.name,version:p.version,root});tree(root);for(const n of Object.keys(p.dependencies??{}))dependency(n,file);for(const n of Object.keys(p.optionalDependencies??{}))dependency(n,file,true);}
tree(path.join(REPO,'packages/regex-ontology/src'));
for(const n of ['registry','markdown-ast','embedding','security','canonical'])add(path.join(REPO,'WORKFLOWS/agng-sector12-regex-astsp-sse-v1.0.0/src',n+'.mjs'));
tree(path.join(REPO,'knowledge/regex'));
add(path.join(REPO,'knowledge/corpus/source-archive.v1.json'));
for(const p of ['package.json','pnpm-lock.yaml','tsconfig.base.json','packages/regex-ontology/package.json','packages/regex-ontology/tsconfig.json'])add(path.join(REPO,p));
dependency('tsx',path.join(REPO,'package.json'));dependency('zod',path.join(REPO,'packages/regex-ontology/package.json'));
const files=fs.readdirSync(ROOT).filter(n=>n!=='MANIFEST.v1.json'&&!n.endsWith('.sha256')).sort().map(n=>{need(fs.statSync(path.join(ROOT,n)).isFile(),'UNEXPECTED_SUCCESSOR_DIRECTORY');return reference(path.join(ROOT,n));});
const nodePath=fs.realpathSync(process.execPath),nodeRaw=bytes(nodePath,256*1024*1024);
const manifest={schema:'agng3z.producer-input-closure.v1',run_id:RUN,createdAtUtc:new Date().toISOString(),status:'OFFLINE_IMPLEMENTATION_NOT_ADMITTED',files,dependencies:[...refs.values()].sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path))),packages,unavailableOptional,node:{path:nodePath,sha256:sha(nodeRaw),bytes:nodeRaw.length,version:process.version},environmentLimit:'Same-uid filesystem and Node preloads trusted. Required installed package bytes frozen. Unavailable optional packages are not installed or imported.',...FLAGS};
console.log(JSON.stringify(create(ROOT,'MANIFEST.v1.json',manifest)));
