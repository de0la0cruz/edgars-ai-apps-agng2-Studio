import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {need,readExact,dependencies,verifyManifest,repoRoot} from '../agng-cerg-perimeter-obsidian-writer-v1.0.0/src/integrity.mjs';
try {
  need(Number(process.versions.node.split('.')[0])===24,'NODE_24_REQUIRED');
  dependencies();
  verifyManifest(path.join(repoRoot,'WORKFLOWS/agng-cerg-perimeter-obsidian-writer-v1.0.0'),'d6204da04899a39c4d13322288d6e3c56835428a269516ad6f49c74844976470');
  verifyManifest(path.dirname(fileURLToPath(import.meta.url)));
  const [command,...args]=process.argv.slice(2), options={};
  need(['plan','run'].includes(command),'COMMAND');
  for(let i=0;i<args.length;i++) { const k=args[i]; need(['--request','--sha256','--approval','--approval-sha256','--act'].includes(k)&&!(k in options),'ARGUMENT'); options[k]=k==='--act'?true:args[++i]; need(options[k]!==undefined,'ARGUMENT_VALUE'); }
  need(!options['--act']||command==='run','ACT_ONLY_RUN');
  need(command!=='plan'||(!options['--approval']&&!options['--approval-sha256']),'UNUSED_ARGUMENT');
  const ref=(p,h)=>{need(typeof p==='string'&&path.isAbsolute(p),'ABSOLUTE_REF_REQUIRED');return{path:p,sha256:h,bytes:fs.lstatSync(p).size};};
  const {parseStrict}=await import('../agng-cerg-perimeter-v1.0.0/src/canonical.mjs');
  const {prepare,execute}=await import('./writer.mjs');
  const request=parseStrict(readExact(ref(options['--request'],options['--sha256'])));
  const p=prepare(request),approval=options['--approval']?ref(options['--approval'],options['--approval-sha256']):undefined;
  process.stdout.write(JSON.stringify(execute(p,approval,options['--act']===true),null,2)+'\n');
} catch(e) {process.stdout.write(JSON.stringify({terminal:'REGISTERED_RECORD_HOLD',code:e.code??'VALIDATION_FAILED',green:false,live:false})+'\n');process.exitCode=e.exitCode??3;}
