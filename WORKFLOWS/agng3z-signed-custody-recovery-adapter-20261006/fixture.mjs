// Public deterministic TEST signing seed. Never an Owner key; never written to disk.
import {createPrivateKey,createPublicKey,sign} from 'node:crypto';
import {createFixtureStore,recover} from './recovery.mjs';
import {canonicalJson as cj,sha256} from '../aen-triad-mcp-workflow/src/util.js';
const key = createPrivateKey({key:Buffer.from('302e020100300506032b657004220420'+'11'.repeat(32),'hex'),format:'der',type:'pkcs8'});
const pub = createPublicKey(key).export({type:'spki',format:'pem'}).toString();
export const NOW = '2026-10-06T04:00:00.000Z';
const issued = '2026-10-06T00:00:00.000Z';
const accepted = '2026-10-06T00:00:01.000Z';
const expired = '2026-10-06T01:00:00.000Z';
const approved = '2026-10-06T03:00:00.000Z';
const endpoint = 'agentastic://11111111-1111-1111-1111-111111111111/22222222-2222-2222-2222-222222222222/G0';

export function appendFixtureEvent(l,{actor='G0',eventType,subjectType='task',subjectId='task_fixture',payload={},at=issued}) {
  const head=l.head(); const seq=Number(head.seq)+1;
  const p=cj(payload); const fields={seq,event_id:`evt_fixture_${seq}`,previous_hash:head.event_hash,
    occurred_at:at,actor,event_type:eventType,subject_type:subjectType,subject_id:subjectId,payload_digest:sha256(p)};
  const hash=sha256(cj(fields));
  l.db.prepare(`INSERT INTO ledger_events(seq,event_id,previous_hash,event_hash,occurred_at,actor,event_type,subject_type,subject_id,payload_json,payload_digest)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(seq,fields.event_id,fields.previous_hash,hash,at,actor,eventType,subjectType,subjectId,p,fields.payload_digest);
  return {seq,event_hash:hash};
}

export function fixture(options={}) {
  const f=createFixtureStore(options); const l=f.ledger; const db=l.db;
  const insert=(table,obj)=>db.prepare(`INSERT INTO ${table}(${Object.keys(obj).join(',')}) VALUES(${Object.keys(obj).map(()=>'?').join(',')})`).run(...Object.values(obj));
  insert('epochs',{epoch_id:'epoch_fixture',fence:1,status:'CURRENT',created_at:issued});
  insert('roots',{root_id:'G0',display_name:'Fixture G0',status:'ATTESTED',endpoint_subject:endpoint,
    current_epoch_id:'epoch_fixture',last_attested_at:'2026-10-06T03:59:00.000Z'});
  insert('workflows',{workflow_id:'wf_fixture',title:'Fixture only',intent:'No runtime effect',status:'ACTIVE',proposed_by:'C0',created_at:issued,updated_at:issued});
  insert('work_orders',{work_order_id:'wo_fixture',workflow_id:'wf_fixture',title:'Fixture',status:'ACTIVE',created_at:issued,updated_at:issued});
  insert('waves',{wave_id:'wave_fixture',work_order_id:'wo_fixture',ordinal:1,title:'Fixture',status:'ACTIVE',created_at:issued,updated_at:issued});
  insert('lanes',{lane_id:'lane_fixture',wave_id:'wave_fixture',lane_key:'G0',title:'Fixture',status:'ACTIVE',updated_at:issued});
  insert('tasks',{task_id:'task_fixture',wave_id:'wave_fixture',lane_id:'lane_fixture',client_task_key:'fixture',title:'Fixture task',description:'Never live',
    preferred_root:'G0',status:'CLAIMED',created_at:issued,updated_at:accepted});
  const tokens=[];
  for(let i=0;i<55;i++) {
    const scope={resource:`fs:/fixture-only/resource-${i}`,mode:i%3===0?'READ':i%3===1?'WRITE':'EXECUTE'};
    insert('task_scopes',{task_id:'task_fixture',...scope});
    const t={token_id:`ct_fixture_${i}`,task_id:'task_fixture',holder_root:'G0',...scope,state:'ACCEPTED',epoch_id:'epoch_fixture',fence:1001+i,
      issued_at:issued,accepted_at:accepted,expires_at:expired,acceptance_subject:'fixture-accept-exact'};
    insert('custody_tokens',t); tokens.push(t);
  }
  l.setMeta('next_fence','1055',issued);
  appendFixtureEvent(l,{eventType:'CUSTODY_OFFERED',at:'2026-10-06T00:00:00.004Z',payload:{tokens:tokens.map(t=>({token_id:t.token_id,resource:t.resource,mode:t.mode,fence:t.fence,state:'OFFERED'})),epoch_id:'epoch_fixture',expires_at:expired}});
  appendFixtureEvent(l,{eventType:'CUSTODY_ACCEPTED',subjectType:'custody_batch',subjectId:sha256(tokens.map(t=>t.token_id).sort().join('|')),
    at:'2026-10-06T00:00:01.004Z',payload:{accepted:tokens.map(t=>({token_id:t.token_id,resource:t.resource,mode:t.mode,fence:t.fence})),acceptance_subject:'fixture-accept-exact'}});
  const head=l.head();
  const payload={schemaVersion:'1.0.0',task_id:'task_fixture',workflow_id:'wf_fixture',requested_holder:'G0',
    decisionRequested:'RECOVER_EXISTING_G0_M06_ADMISSION_TASK_ONLY',
    observedLedgerHead:{valid:true,head_seq:Number(head.seq),head_hash:head.event_hash},
    rca:{expiredTokenIds:tokens.map(t=>t.token_id),custodyTokenCount:55},
    preserve:{path1Hold:true,engineStartAuthorized:false,providerStartAuthorized:false,generationAuthorized:false,
      runtimeStop:'STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED'}};
  insert('owner_requests',{request_id:'req_fixture',request_type:'CUSTODY_RECOVERY',subject_type:'task',subject_id:'task_fixture',requested_by:'C0',status:'APPROVED',
    payload_json:cj(payload),payload_digest:sha256(cj(payload)),created_at:'2026-10-06T02:59:00.000Z',decided_at:approved});
  const seal={request_id:'req_fixture',decision:'APPROVE',scope:'owner_cli',reason:'Fixture approval',request_digest:sha256(cj(payload)),created_at:approved,expires_at:null};
  insert('owner_authorizations',{authorization_id:'auth_fixture',request_id:'req_fixture',decision:'APPROVE',scope:seal.scope,reason:seal.reason,
    authorization_digest:sha256(cj(seal)),authorization_payload_json:cj(seal),signature_b64:sign(null,Buffer.from(cj(seal)),key).toString('base64'),
    key_id:sha256(pub),created_at:approved,expires_at:null});
  appendFixtureEvent(l,{actor:'OWNER',eventType:'OWNER_APPROVED',at:approved,payload:{request_id:'req_fixture',request_type:'CUSTODY_RECOVERY',authorization_id:'auth_fixture',authorization_digest:sha256(cj(seal)),scope:seal.scope}});
  Object.assign(f.context,{root:'G0',endpoint,epochId:'epoch_fixture',epochFence:1});
  Object.assign(f.policy,{ownerPublicKey:pub,expectedEndpoint:endpoint});
  f.args={requestId:'req_fixture',authorizationId:'auth_fixture',now:NOW};
  f.plan=()=>recover(f.handle,f.args);
  f.apply=(extra={})=>{const p=f.plan();return recover(f.handle,{...f.args,mode:'apply-fixture',expectedPlanDigest:p.planDigest,...extra});};
  f.payload=payload; f.seal=seal; f.tokens=tokens;
  // Used only to model a DIFFERENT signed request in adversarial tests, not to
  // make an unchanged signature authorize altered bytes.
  f.resign=(changePayload=()=>{},changeSeal=()=>{})=>{
    changePayload(payload); const bytes=cj(payload);
    db.prepare('UPDATE owner_requests SET payload_json=?,payload_digest=? WHERE request_id=?').run(bytes,sha256(bytes),'req_fixture');
    seal.request_digest=sha256(bytes);changeSeal(seal);const ab=cj(seal);
    db.prepare('UPDATE owner_authorizations SET authorization_payload_json=?,authorization_digest=?,signature_b64=?,expires_at=? WHERE authorization_id=?')
      .run(ab,sha256(ab),sign(null,Buffer.from(ab),key).toString('base64'),seal.expires_at,'auth_fixture');
    appendFixtureEvent(l,{actor:'OWNER',eventType:'OWNER_APPROVED',at:approved,payload:{request_id:'req_fixture',request_type:'CUSTODY_RECOVERY',authorization_id:'auth_fixture',authorization_digest:sha256(ab),scope:seal.scope}});
  };
  return f;
}

export function snapshot(f) {
  const names=['custody_tokens','tasks','owner_requests','owner_authorizations','recovery_consumptions','ledger_events','protocol_meta'];
  return cj(Object.fromEntries(names.map(n=>[n,f.ledger.rows(`SELECT * FROM ${n} ORDER BY rowid`)])));
}

