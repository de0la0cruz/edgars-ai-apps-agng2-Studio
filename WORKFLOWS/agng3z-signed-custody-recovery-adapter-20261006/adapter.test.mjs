import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createPrivateKey,sign} from 'node:crypto';
import {fixture,NOW,appendFixtureEvent,snapshot} from './fixture.mjs';
import {openAuthenticatedLive,RecoveryMiss} from './recovery.mjs';
import {parseArgs} from './live-entry.mjs';
import {verifyProcessSnapshot} from './process-identity.mjs';
import {verifyAuditCapsule,verifySignedRequest,verifyExecutionTask,verifyLiveGates} from './live-gates.mjs';
import {canonicalJson as cj,sha256} from '../aen-triad-mcp-workflow/src/util.js';
import {P,HOME} from './policy.mjs';
const digest='a'.repeat(64), pubId='pub_'+'b'.repeat(32);
const code=c=>e=>e instanceof RecoveryMiss && e.code===c;
const validArgs=['--manifest-sha',digest,'--audit-publication',pubId];
test('default command is plan; apply requires separate exact plan digest',()=>{
  assert.equal(parseArgs(validArgs).apply,false);
  assert.throws(()=>parseArgs([...validArgs,'--apply']),code('EXPLICIT_APPLY_PLAN_REQUIRED'));
  assert.equal(parseArgs([...validArgs,'--apply','--expected-plan',digest]).apply,true);
});
for(const flag of ['--now','--root','--database','--private-key','--fixtureFault','--ttl','--receipt'])
  test('command rejects override '+flag,()=>assert.throws(()=>parseArgs([...validArgs,flag,'value']),code('UNRECOGNIZED_OR_MISSING_ARGUMENT')));
test('duplicate arguments rejected',()=>assert.throws(()=>parseArgs([...validArgs,'--manifest-sha',digest]),code('DUPLICATE_ARGUMENT')));
for(const k of ['now','root','database','ledger','clock','ownerPublicKey','fixtureDependencies'])
  test('live factory rejects caller '+k+' before any process/DB access',()=>assert.throws(()=>openAuthenticatedLive({[k]:'spoof'}),code('LIVE_ARGUMENT_NOT_ALLOWED')));
function processes() {
  const fields={AEN_ROOT_ID:'',AEN_CHILD_ID:'',AGENTASTIC_WORKSPACE_ID:P.workspace,AGENTASTIC_TERMINAL_ID:P.pane};
  return [{pid:1,ppid:0,uid:0,comm:'launchd'}, {pid:10,ppid:1,uid:501,comm:'Agentastic'},
    {pid:20,ppid:10,uid:501,comm:'grok',fields:{...fields}},
    {pid:30,ppid:20,uid:501,comm:'node',bridge:true,fields:{...fields,AEN_ROOT_ID:'G0'}},
    {pid:40,ppid:20,uid:501,comm:'zsh'}, {pid:50,ppid:40,uid:501,comm:'node'}];
}
test('own process plus sibling own-root bridge establishes bounded G0 identity',()=>{
  const p=verifyProcessSnapshot(processes(),50,501);assert.equal(p.root,'G0');assert.equal(p.bridgePid,30);
});
for(const [name,mutate,c] of [
  ['C0 session',r=>{r[2].comm='codex';},'AUTHENTICATED_G0_SESSION_ANCESTRY_REQUIRED'],
  ['borrowed G0 sibling',r=>{r[4].ppid=10;},'AUTHENTICATED_G0_SESSION_ANCESTRY_REQUIRED'],
  ['wrong pane',r=>{r[2].fields.AGENTASTIC_TERMINAL_ID='other';},'SESSION_PANE_IDENTITY_MISMATCH'],
  ['child bridge',r=>{r[3].fields.AEN_CHILD_ID='G1';},'EXACT_G0_BRIDGE_NOT_UNIQUE'],
  ['duplicate bridges',r=>{r.push({...r[3],pid:31});},'EXACT_G0_BRIDGE_NOT_UNIQUE'],
  ['foreign uid',r=>{r[4].uid=502;},'PROCESS_OWNER_MISMATCH'],
  ['wrong DB',r=>{r[3].fields.AEN_MESH_DB='/wrong';},'BRIDGE_DATABASE_OVERRIDE_MISMATCH'],
  ['endpoint override',r=>{r[3].fields.AEN_ENDPOINT_SUBJECT='agentastic://other/G0';},'BRIDGE_ENDPOINT_OVERRIDE_MISMATCH']
])test('identity fails closed: '+name,()=>{const r=processes();mutate(r);assert.throws(()=>verifyProcessSnapshot(r,50,501),code(c));});

function gateFixture() {
  const f=fixture();const l=f.ledger,db=l.db;
  const key=createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+'11'.repeat(32),'hex'),format:'der',type:'pkcs8'});
  const insert=(table,obj)=>db.prepare(`INSERT INTO ${table}(${Object.keys(obj).join(',')}) VALUES(${Object.keys(obj).map(()=>'?').join(',')})`).run(...Object.values(obj));
  const policy={...P,requestId:'req_fixture',authorizationId:'auth_fixture',recoveryDigest:sha256(cj(f.payload)),
    authorizationDigest:l.row('SELECT authorization_digest FROM owner_authorizations').authorization_digest,
    originalTask:'task_fixture',originalWorkflow:'wf_fixture',workflow:'wf_fixture',applyTask:'task_apply',auditTask:'task_audit',
    adapterRequest:'req_adapter',workRequest:'req_work',outputHome:'/fixture-only/apply-output'};
  const ss=[{resource:'process:'+HOME+'/authenticated-live-adapter',mode:'EXECUTE'},{resource:'fs:/fixture-only/apply-output',mode:'WRITE'}];
  const work={work_orders:[{waves:[{tasks:[{key:'apply',preferred_root:'G0',scopes:ss}]}]}]};
  function addSigned(requestId,type,body) {
    const requestDigest=sha256(cj(body)),at='2026-10-06T03:30:00.000Z';
    insert('owner_requests',{request_id:requestId,request_type:type,subject_type:'workflow',subject_id:'wf_fixture',requested_by:'G0',status:'APPROVED',payload_json:cj(body),payload_digest:requestDigest,created_at:at,decided_at:at});
    const seal={request_id:requestId,decision:'APPROVE',scope:'owner_cli',reason:'FIXTURE ONLY',request_digest:requestDigest,created_at:at,expires_at:null};
    insert('owner_authorizations',{authorization_id:'auth_'+requestId,request_id:requestId,decision:'APPROVE',scope:seal.scope,reason:seal.reason,
      authorization_digest:sha256(cj(seal)),authorization_payload_json:cj(seal),signature_b64:sign(null,Buffer.from(cj(seal)),key).toString('base64'),key_id:sha256(f.policy.ownerPublicKey),created_at:at,expires_at:null});
    appendFixtureEvent(l,{actor:'OWNER',eventType:'OWNER_APPROVED',subjectType:'workflow',subjectId:'wf_fixture',at,payload:{request_id:requestId,request_type:type,authorization_id:'auth_'+requestId,authorization_digest:sha256(cj(seal)),scope:seal.scope}});
    return requestDigest;
  }
  policy.adapterDigest=addSigned('req_adapter','LIVE_RECOVERY_ADAPTER_AUTHORITY',{execution_requested:false});
  policy.workDigest=addSigned('req_work','WORK_PACKAGE',work);
  for(const [id,status,root] of [['task_apply','RUNNING','G0'],['task_audit','SUCCEEDED','A0']])
    insert('tasks',{task_id:id,wave_id:'wave_fixture',lane_id:'lane_fixture',client_task_key:id==='task_apply'?'apply':'audit',title:id,description:id,preferred_root:root,status,created_at:NOW,updated_at:NOW,result_publication_id:id==='task_audit'?pubId:null});
  insert('task_dependencies',{task_id:'task_apply',depends_on_task_id:'task_audit'});
  for(const [i,s] of ss.entries()) {
    insert('task_scopes',{task_id:'task_apply',...s});
    insert('custody_tokens',{token_id:'ct_apply_'+i,task_id:'task_apply',holder_root:'G0',...s,state:'ACCEPTED',epoch_id:'epoch_fixture',fence:2000+i,
      issued_at:NOW,accepted_at:NOW,expires_at:'2026-10-06T06:00:00Z',acceptance_subject:'fixture-apply'});
  }
  const tt=l.rows("SELECT * FROM custody_tokens WHERE task_id='task_apply'");
  appendFixtureEvent(l,{actor:'G0',eventType:'CUSTODY_OFFERED',subjectId:'task_apply',at:NOW,payload:{tokens:tt,epoch_id:'epoch_fixture',expires_at:'2026-10-06T06:00:00Z'}});
  appendFixtureEvent(l,{actor:'G0',eventType:'CUSTODY_ACCEPTED',subjectType:'custody_batch',subjectId:'fixture-batch',at:NOW,payload:{accepted:tt,acceptance_subject:'fixture-apply'}});
  appendFixtureEvent(l,{actor:'G0',eventType:'TASK_START',subjectId:'task_apply',at:NOW,payload:{from:'CLAIMED',to:'RUNNING'}});
  const receipt={decision:P.auditDecision,manifestSha256:digest,taskId:'task_audit',workflowId:'wf_fixture',auditorRoot:'A0',blockingMissList:[],liveApplied:false,productGreen:false,productLive:false,path1Hold:true};
  const capsule={adapterAudit:{decision:P.auditDecision,manifestSha256:digest,receiptPath:'/fixture/audit.json',receiptSha256:sha256(cj(receipt))}};
  const bytes=cj(capsule),pd=sha256(bytes);
  insert('publications',{publication_id:pubId,task_id:'task_audit',origin_root:'A0',kind:'TASK_RESULT',payload_bytes:bytes,payload_digest:pd,created_at:NOW});
  appendFixtureEvent(l,{actor:'A0',eventType:'PEACH_PUBLISHED',subjectType:'publication',subjectId:pubId,at:NOW,payload:{payload_digest:pd}});
  for(const r of ['C0','G0']) {
    insert('peach_receipts',{receipt_id:'receipt_'+r,publication_id:pubId,origin_root:'A0',recipient_root:r,stage:'VERIFIED_ACCEPTED',payload_digest:pd,endpoint_subject:'fixture/'+r,created_at:NOW});
    appendFixtureEvent(l,{actor:r,eventType:'PEACH_VERIFIED_ACCEPTED',subjectType:'publication',subjectId:pubId,at:NOW,payload:{payload_digest:pd}});
  }
  f.gate=()=>verifyLiveGates(l,{publicKey:f.policy.ownerPublicKey,now:Date.parse(NOW),manifestDigest:digest,auditPublicationId:pubId},
    {policy,verifyManifest:()=>true,readAudit:()=>receipt});
  return Object.assign(f,{auditReceipt:receipt,work,gatePolicy:policy});
}
test('full fixture live-gate path accepts only signed package plus audited bytes and quorum',()=>{
  const f=gateFixture();try{const before=snapshot(f);const r=f.gate();assert.equal(r.auditPublicationId,pubId);assert.equal(snapshot(f),before);}finally{f.close();}
});
for(const [name,mutate,c] of [
  ['missing work approval',f=>f.ledger.db.exec("UPDATE owner_requests SET status='PENDING' WHERE request_id='req_work'"),'REQUIRED_OWNER_APPROVAL_ABSENT'],
  ['bad work signature',f=>f.ledger.db.exec("UPDATE owner_authorizations SET signature_b64='AAAA' WHERE request_id='req_work'"),'UNIQUE_VALID_OWNER_AUTHORIZATION_REQUIRED'],
  ['expired apply custody',f=>f.ledger.db.exec("UPDATE custody_tokens SET expires_at='2026-10-06T03:00:00Z' WHERE task_id='task_apply'"),'CURRENT_G0_APPLY_CUSTODY_REQUIRED'],
  ['apply task not STARTED',f=>f.ledger.db.exec("UPDATE tasks SET status='CLAIMED' WHERE task_id='task_apply'"),'APPLY_TASK_NOT_RUNNING_IN_APPROVED_WORKFLOW'],
  ['scope alteration',f=>f.ledger.db.exec("UPDATE task_scopes SET resource='fs:/changed' WHERE task_id='task_apply' AND mode='WRITE'"),'SIGNED_APPLY_SCOPES_DRIFT'],
  ['audit missing success',f=>f.ledger.db.exec("UPDATE tasks SET status='AWAITING_RECEIPTS' WHERE task_id='task_audit'"),'DESIGNATED_AUDIT_PUBLICATION_NOT_SUCCEEDED'],
  ['quorum missing G0',f=>f.ledger.db.exec("DELETE FROM peach_receipts WHERE recipient_root='G0'"),'AUDIT_EXACT_TRANSPORT_QUORUM_MISSING'],
  ['quorum wrong digest',f=>f.ledger.db.exec("UPDATE peach_receipts SET payload_digest='bad' WHERE recipient_root='C0'"),'AUDIT_EXACT_TRANSPORT_QUORUM_MISSING'],
  ['audit decision not PASS',f=>{f.auditReceipt.decision='NOT_PASS';},'AUDIT_RECEIPT_BINDING_MISMATCH'],
  ['old manifest',f=>{f.auditReceipt.manifestSha256='c'.repeat(64);},'AUDIT_RECEIPT_BINDING_MISMATCH'],
  ['remaining audit finding',f=>{f.auditReceipt.blockingMissList=['BLOCKED'];},'AUDIT_RECEIPT_BINDING_MISMATCH'],
  ['audit green assertion',f=>{f.auditReceipt.productGreen=true;},'AUDIT_RECEIPT_BINDING_MISMATCH']
])test('live-gate refusal: '+name,()=>{const f=gateFixture();try{mutate(f);const before=snapshot(f);assert.throws(f.gate,code(c));assert.equal(snapshot(f),before);}finally{f.close();}});
test('invalid resource normalization is typed, not plain thrown',()=>{
  const f=fixture();try{f.ledger.db.exec("UPDATE custody_tokens SET resource='' WHERE token_id='ct_fixture_0';UPDATE task_scopes SET resource='' WHERE resource='fs:/fixture-only/resource-0'");assert.throws(f.apply,code('RESOURCE_NOT_NORMALIZED'));}finally{f.close();}
});
test('malformed signed JSON is a typed failure',()=>{
  const f=fixture();try{f.ledger.db.exec("UPDATE owner_requests SET payload_json='{' ");assert.throws(f.apply,code('SIGNED_JSON_INVALID'));}finally{f.close();}
});
test('valid-hash malformed event JSON produces typed failure with no mutation',()=>{
  const f=fixture();try {
    const l=f.ledger;const h=l.head();const bytes='{',seq=Number(h.seq)+1;
    const fields={seq,event_id:'evt_invalid_json',previous_hash:h.event_hash,occurred_at:NOW,actor:'G0',event_type:'UNRELATED',subject_type:'task',subject_id:'other',payload_digest:sha256(bytes)};
    l.db.prepare('INSERT INTO ledger_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(seq,fields.event_id,fields.previous_hash,sha256(cj(fields)),NOW,'G0','UNRELATED','task','other',bytes,fields.payload_digest);
    assert.equal(l.verifyChain().valid,true);const before=snapshot(f);assert.throws(f.apply,code('EVENT_JSON_INVALID'));assert.equal(snapshot(f),before);
  } finally { f.close(); }
});
test('apply custody cannot be rebound to an invented acceptance subject',()=>{
  const f=gateFixture();try{f.ledger.db.exec("UPDATE custody_tokens SET acceptance_subject='invented' WHERE task_id='task_apply'");assert.throws(f.gate,code('APPLY_CUSTODY_EVENT_BINDING_MISSING'));}finally{f.close();}
});
test('signed contract without the exact output scope is rejected',()=>{
  const f=gateFixture();try{f.gatePolicy.outputHome='/another-output';assert.throws(f.gate,code('EXACT_ADAPTER_OUTPUT_SCOPE_REQUIRED'));}finally{f.close();}
});
test('live code binds trusted system time and 5000ms contention policy',()=>{
  const source=readFileSync(new URL('./recovery.mjs',import.meta.url),'utf8');
  assert.ok(source.includes('const wallNow = Date.now.bind(Date)'));
  assert.ok(source.includes('s.now=wallNow()'));
  assert.ok(source.includes("'LIVE_CALLER_CLOCK_OR_FAULT_FORBIDDEN'"));
  assert.ok(source.includes('PRAGMA busy_timeout=5000'));
  assert.ok(source.includes("'TRUSTED_CLOCK_OR_TRANSACTION_WINDOW_DRIFT'"));
});
