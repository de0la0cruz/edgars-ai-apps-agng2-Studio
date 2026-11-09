// Deterministic, public TEST key. No Owner private material is read or written.
import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {createFixtureStore,reconcile} from './reconcile.mjs';
import {verifyLiveGates} from './live-gates.mjs';
import {P,HOME} from './policy.mjs';
import {canonicalJson as cj,sha256} from '../aen-triad-mcp-workflow/src/util.js';
const key=createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+'22'.repeat(32),'hex'),format:'der',type:'pkcs8'});
const publicKey=createPublicKey(key).export({type:'spki',format:'pem'}).toString();
export const NOW='2026-10-06T18:00:00.000Z';
const issued='2026-10-06T17:00:00.000Z',accepted='2026-10-06T17:00:01.000Z';
export const DIGEST='a'.repeat(64),PUB='pub_'+'b'.repeat(32);
export function appendFixtureEvent(l,{actor='G0',eventType,subjectType='task',subjectId='task_original',payload={},at=NOW}){
 const head=l.head(),seq=Number(head.seq)+1,p=cj(payload);
 const fields={seq,event_id:'evt_fixture_'+seq,previous_hash:head.event_hash,occurred_at:at,actor,event_type:eventType,subject_type:subjectType,subject_id:subjectId,payload_digest:sha256(p)};
 const event_hash=sha256(cj(fields));
 l.db.prepare('INSERT INTO ledger_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(seq,fields.event_id,fields.previous_hash,event_hash,at,actor,eventType,subjectType,subjectId,p,fields.payload_digest);
 return {...fields,event_hash};
}
export function fixture({expired=false,fileBacked=false}={}){
 const f=createFixtureStore({fileBacked}),l=f.ledger,db=l.db;
 const insert=(table,obj)=>db.prepare('INSERT INTO '+table+'('+Object.keys(obj).join(',')+') VALUES('+Object.keys(obj).map(()=>'?').join(',')+')').run(...Object.values(obj));
 f.now=NOW;f.config.appendEvent=x=>appendFixtureEvent(l,{...x,at:f.now});
 const policy={...P,workRequest:'req_work',workflow:'wf_fixture',implementTask:'task_implement',auditTask:'task_audit',applyTask:'task_apply',
  originalTask:'task_original',originalWorkflow:'wf_fixture',outputHome:'/fixture-only/output'};
 insert('epochs',{epoch_id:'epoch_fixture',fence:1,status:'CURRENT',created_at:issued});
 insert('roots',{root_id:'G0',display_name:'Fixture G0',status:'ATTESTED',endpoint_subject:policy.endpoint,current_epoch_id:'epoch_fixture',last_attested_at:'2026-10-06T17:59:00.000Z'});
 insert('workflows',{workflow_id:'wf_fixture',title:'Fixture',intent:'No live effect',status:'ACTIVE',proposed_by:'C0',created_at:issued,updated_at:issued});
 insert('work_orders',{work_order_id:'wo_fixture',workflow_id:'wf_fixture',title:'Fixture',status:'ACTIVE',created_at:issued,updated_at:issued});
 insert('waves',{wave_id:'wave_fixture',work_order_id:'wo_fixture',ordinal:1,title:'Fixture',status:'ACTIVE',created_at:issued,updated_at:issued});
 insert('lanes',{lane_id:'lane_fixture',wave_id:'wave_fixture',lane_key:'G0',title:'Fixture',status:'ACTIVE',updated_at:issued});
 for(const [id,status,root] of [['task_original','CUSTODY_OFFERED','G0'],['task_apply','RUNNING','G0'],['task_audit','SUCCEEDED','A0']])
  insert('tasks',{task_id:id,wave_id:'wave_fixture',lane_id:'lane_fixture',client_task_key:id,title:id,description:'Fixture only',preferred_root:root,status,
   created_at:issued,updated_at:accepted,result_publication_id:id==='task_audit'?PUB:null});
 const expiry=expired?'2026-10-06T17:30:00.000Z':'2026-10-06T19:00:00.000Z';
 for(let i=0;i<55;i++){
  const scope={resource:'fs:/fixture-only/target-'+i,mode:i%2?'READ':'WRITE'};
  insert('task_scopes',{task_id:'task_original',...scope});
  insert('custody_tokens',{token_id:'ct_prior_'+i,task_id:'task_original',holder_root:'G0',...scope,state:'REVOKED',epoch_id:'epoch_fixture',fence:100+i,
   issued_at:'2026-10-06T15:00:00.000Z',accepted_at:'2026-10-06T15:00:01.000Z',expires_at:'2026-10-06T16:00:00.000Z',released_at:issued,acceptance_subject:'previous'});
  insert('custody_tokens',{token_id:'ct_initial_'+i,task_id:'task_original',holder_root:'G0',...scope,state:'ACCEPTED',epoch_id:'epoch_fixture',fence:1000+i,
   issued_at:issued,accepted_at:accepted,expires_at:expiry,acceptance_subject:'initial-explicit-G0'});
 }
 const initial=l.rows("SELECT * FROM custody_tokens WHERE state='ACCEPTED' ORDER BY token_id");
 const revoked=l.rows("SELECT * FROM custody_tokens WHERE state='REVOKED' ORDER BY token_id");
 const offer=appendFixtureEvent(l,{eventType:'CUSTODY_OFFERED',at:issued,payload:{tokens:initial.map(t=>({...t,state:'OFFERED'})),epoch_id:'epoch_fixture',expires_at:expiry}});
 const acceptance=appendFixtureEvent(l,{eventType:'CUSTODY_ACCEPTED',at:accepted,subjectType:'custody_batch',subjectId:sha256(initial.map(t=>t.token_id).sort().join('|')),
  payload:{accepted:initial.map(t=>({token_id:t.token_id,fence:t.fence,resource:t.resource,mode:t.mode})),acceptance_subject:'initial-explicit-G0'}});
 const baseline={initial,revoked,offerSeq:offer.seq,offerHash:offer.event_hash,acceptanceSeq:acceptance.seq,acceptanceEventId:acceptance.event_id,acceptanceSubject:'initial-explicit-G0',anchor:l.head()};
 const ss=[{resource:'process:'+HOME+'/authenticated-live-adapter',mode:'EXECUTE'},{resource:'fs:/fixture-only/output',mode:'WRITE'},{resource:'aen-task:task_original',mode:'CONTROL'}];
 const work={work_orders:[{waves:[{tasks:[{key:'task_apply',preferred_root:'G0',scopes:ss}]}]}]};
 function addSigned(requestId,type,subject,body){
  const at='2026-10-06T17:50:00.000Z',bytes=cj(body);
  insert('owner_requests',{request_id:requestId,request_type:type,subject_type:type==='WORK_PACKAGE'?'workflow':'task',subject_id:subject,requested_by:'C0',status:'APPROVED',payload_json:bytes,payload_digest:sha256(bytes),created_at:at,decided_at:at});
  const seal={request_id:requestId,decision:'APPROVE',scope:'owner_cli',reason:'PUBLIC FIXTURE ONLY',request_digest:sha256(bytes),created_at:at,expires_at:null};
  insert('owner_authorizations',{authorization_id:'auth_'+requestId,request_id:requestId,decision:'APPROVE',scope:seal.scope,reason:seal.reason,authorization_digest:sha256(cj(seal)),
   authorization_payload_json:cj(seal),signature_b64:sign(null,Buffer.from(cj(seal)),key).toString('base64'),key_id:sha256(publicKey),created_at:at,expires_at:null});
  appendFixtureEvent(l,{actor:'OWNER',eventType:'OWNER_APPROVED',subjectId:subject,at,payload:{request_id:requestId,request_type:type,authorization_id:'auth_'+requestId,authorization_digest:sha256(cj(seal)),scope:seal.scope}});
  return sha256(bytes);
 }
 policy.workDigest=addSigned('req_work','WORK_PACKAGE','wf_fixture',work);
 addSigned('req_allocation','CUSTODY_ALLOCATION','task_apply',{task_id:'task_apply',requested_holder:'G0'});
 insert('task_dependencies',{task_id:'task_apply',depends_on_task_id:'task_audit'});
 const applyAt='2026-10-06T17:59:00.000Z',applyExpiry='2026-10-06T21:00:00.000Z';
 for(const [i,scope] of ss.entries()){
  insert('task_scopes',{task_id:'task_apply',...scope});
  insert('custody_tokens',{token_id:'ct_apply_'+i,task_id:'task_apply',holder_root:'G0',...scope,state:'ACCEPTED',epoch_id:'epoch_fixture',fence:2000+i,
   issued_at:applyAt,accepted_at:applyAt,expires_at:applyExpiry,acceptance_subject:'apply-explicit'});
 }
 const tt=l.rows("SELECT * FROM custody_tokens WHERE task_id='task_apply'");
 appendFixtureEvent(l,{eventType:'CUSTODY_OFFERED',subjectId:'task_apply',at:applyAt,payload:{tokens:tt,epoch_id:'epoch_fixture',expires_at:applyExpiry}});
 appendFixtureEvent(l,{eventType:'CUSTODY_ACCEPTED',subjectId:sha256(tt.map(t=>t.token_id).sort().join('|')),at:applyAt,payload:{accepted:tt,acceptance_subject:'apply-explicit'}});
 appendFixtureEvent(l,{eventType:'TASK_START',subjectId:'task_apply',at:applyAt,payload:{from:'CLAIMED',to:'RUNNING'}});
 const receipt={decision:P.auditDecision,manifestSha256:DIGEST,taskId:'task_audit',workflowId:'wf_fixture',auditorRoot:'A0',blockingMissList:[],liveApplied:false,productGreen:false,productLive:false,path1Hold:true};
 const capsule={adapterAudit:{decision:P.auditDecision,manifestSha256:DIGEST,receiptPath:'/fixture/audit.json',receiptSha256:sha256(cj(receipt))}};
 const bytes=cj(capsule),pd=sha256(bytes);
 insert('publications',{publication_id:PUB,task_id:'task_audit',origin_root:'A0',kind:'TASK_RESULT',payload_bytes:bytes,payload_digest:pd,created_at:applyAt});
 appendFixtureEvent(l,{actor:'A0',eventType:'PEACH_PUBLISHED',subjectType:'publication',subjectId:PUB,at:applyAt,payload:{payload_digest:pd}});
 for(const root of ['C0','G0']){
  insert('peach_receipts',{receipt_id:'pr_'+root,publication_id:PUB,origin_root:'A0',recipient_root:root,stage:'VERIFIED_ACCEPTED',payload_digest:pd,endpoint_subject:'fixture/'+root,created_at:applyAt});
  appendFixtureEvent(l,{actor:root,eventType:'PEACH_VERIFIED_ACCEPTED',subjectType:'publication',subjectId:PUB,at:applyAt,payload:{payload_digest:pd}});
 }
 l.setMeta('next_fence','2002',issued);
 Object.assign(f.config,{policy,baseline,publicKey,context:{root:'G0',endpoint:P.endpoint,epochId:'epoch_fixture',epochFence:1},
  gate:now=>verifyLiveGates(l,{publicKey,now,manifestDigest:DIGEST,auditPublicationId:PUB},{policy,verifyManifest:()=>true,readAudit:()=>receipt})});
 f.plan=()=>reconcile(f.handle,{now:f.now});
 f.apply=(extra={})=>{const p=f.plan();return reconcile(f.handle,{now:f.now,mode:'apply-fixture',expectedPlanDigest:p.planDigest,...extra});};
 f.acceptReplacement=()=>{
  const rows=l.rows("SELECT * FROM custody_tokens WHERE task_id='task_original' AND state='OFFERED'");
  const at=f.now,subject='replacement-explicit-G0';
  for(const t of rows)db.prepare("UPDATE custody_tokens SET state='ACCEPTED',accepted_at=?,acceptance_subject=? WHERE token_id=?").run(at,subject,t.token_id);
  appendFixtureEvent(l,{eventType:'CUSTODY_ACCEPTED',subjectId:sha256(rows.map(t=>t.token_id).sort().join('|')),at,payload:{accepted:rows,acceptance_subject:subject}});
 };
 return Object.assign(f,{initial,revoked,policy,baseline,receipt,work,insert});
}
export function snapshot(f){
 const tables=f.ledger.rows("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").map(r=>r.name);
 return cj(Object.fromEntries(tables.map(n=>[n,f.ledger.rows('SELECT * FROM '+n+' ORDER BY rowid')])));
}
