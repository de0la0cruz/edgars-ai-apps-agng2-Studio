import {mkdirSync,realpathSync,writeFileSync,statSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {openAuthenticatedLive,recover} from './recovery.mjs';
import {need,typed} from './common.mjs';
import {P} from './policy.mjs';
export function parseArgs(argv) {
  const out={apply:false};
  const names={'--manifest-sha':'manifestDigest','--audit-publication':'auditPublicationId','--expected-plan':'expectedPlanDigest'};
  const used=new Set();
  for(let i=0;i<argv.length;i++) {
    const k=argv[i];need(!used.has(k),'DUPLICATE_ARGUMENT');used.add(k);
    if(k==='--apply'){out.apply=true;continue;}
    need(names[k] && typeof argv[i+1]==='string' && !argv[i+1].startsWith('--'),'UNRECOGNIZED_OR_MISSING_ARGUMENT');
    out[names[k]]=argv[++i];
  }
  need(/^[a-f0-9]{64}$/.test(out.manifestDigest??'') && /^pub_[a-f0-9]{32}$/.test(out.auditPublicationId??''),'EXACT_MANIFEST_AND_AUDIT_REQUIRED');
  need(out.apply ? /^[a-f0-9]{64}$/.test(out.expectedPlanDigest??'') : out.expectedPlanDigest===undefined,'EXPLICIT_APPLY_PLAN_REQUIRED');
  return out;
}
// Command-line program only. Importing this module has no side effects.
export function main(argv) {
  let connection;
  try {
    const a=parseArgs(argv);
    connection=openAuthenticatedLive({apply:a.apply,manifestDigest:a.manifestDigest,auditPublicationId:a.auditPublicationId});
    // The authority includes this exact output WRITE scope. No arbitrary output argument.
    const result=recover(connection.handle,{requestId:P.requestId,authorizationId:P.authorizationId,
      mode:a.apply?'apply':'plan',expectedPlanDigest:a.expectedPlanDigest});
    connection.close();connection=null;
    mkdirSync(P.outputHome,{recursive:true,mode:0o700});
    const st=statSync(P.outputHome);
    need(realpathSync(P.outputHome)===P.outputHome && st.uid===process.getuid() && !(st.mode&0o022),'OUTPUT_OWNER_OR_PATH_DRIFT');
    const at=new Date().toISOString();
    const path=P.outputHome+'/G0_AUTHENTICATED_RECOVERY_'+at.replace(/[^0-9TZ]/g,'')+'.'+randomUUID()+'.json';
    const receipt={schemaVersion:'1.0.0',createdAtUtc:at,decision:result.state,result,
      workPackage:P.workflow,manifestSha256:a.manifestDigest,auditPublicationId:a.auditPublicationId,
      admissionPass:false,engineStarted:false,providerStarted:false,generationComplete:false,
      productGreen:false,productLive:false,path1Hold:true,runtimeStop:P.runtimeStop};
    const bytes=JSON.stringify(receipt,null,2)+'\n';
    const sha=createHash('sha256').update(bytes).digest('hex');
    writeFileSync(path,bytes,{flag:'wx',mode:0o600});writeFileSync(path+'.sha256',sha+'\n',{flag:'wx',mode:0o600});
    process.stdout.write(JSON.stringify({decision:result.state,path,sha256:sha,planDigest:result.planDigest,
      admissionPass:false,path1Hold:true})+'\n');
  } catch(e) {
    connection?.close();
    // Any recovery commit is independently reconciled in the append-only consumption
    // and ledger. An output failure MUST NOT be construed as permission to reapply.
    process.stderr.write(JSON.stringify({decision:'TYPED_MISS',firstMiss:typed(e).code,
      action:'RECONCILE_DURABLE_CONSUMPTION_BEFORE_ANY_NEW_EFFECT',admissionPass:false,path1Hold:true})+'\n');
    process.exitCode=1;
  }
}
