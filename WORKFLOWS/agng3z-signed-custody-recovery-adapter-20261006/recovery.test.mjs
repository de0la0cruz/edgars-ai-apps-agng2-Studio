import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {canonicalJson as cj,sha256} from '../aen-triad-mcp-workflow/src/util.js';
import {fixture,snapshot,appendFixtureEvent,NOW} from './fixture.mjs';
import {recover} from './recovery.mjs';

function check(name,fn,opts) { test(name,()=>{const f=fixture(opts);try{fn(f);}finally{f.close();}}); }
function miss(name,mutate,code) { check(name,f=>{mutate(f);const before=snapshot(f);assert.throws(()=>f.apply(),e=>e.code===code);assert.equal(snapshot(f),before);}); }

check('default plan changes zero bytes',f=>{const before=snapshot(f);const p=f.plan();assert.equal(p.state,'PLAN_ONLY');assert.equal(p.plan.tokens.length,55);assert.equal(snapshot(f),before);});
check('55 expired ACCEPTED tokens become revoked history plus 55 OFFERED only',f=>{
  const old=f.ledger.rows('SELECT * FROM custody_tokens ORDER BY fence');const out=f.apply();
  assert.equal(out.state,'FIXTURE_RECOVERED_NOT_ADMITTED');assert.equal(out.result.body.revoked.length,55);
  const rows=f.ledger.rows('SELECT * FROM custody_tokens ORDER BY fence');assert.equal(rows.length,110);
  for(let i=0;i<55;i++) {assert.deepEqual({...rows[i],state:old[i].state,released_at:old[i].released_at},{...old[i]});assert.equal(rows[i].state,'REVOKED');}
  for(const t of rows.slice(55)) {assert.equal(t.state,'OFFERED');assert.equal(t.holder_root,'G0');assert.equal(t.accepted_at,null);assert.equal(t.acceptance_subject,null);assert.ok(t.fence>1055);assert.equal(Date.parse(t.expires_at)-Date.parse(NOW),7200000);}
  assert.equal(f.ledger.row('SELECT status FROM tasks').status,'CUSTODY_OFFERED');
  assert.equal(f.ledger.verifyChain().valid,true);assert.equal(f.ledger.rows('SELECT * FROM recovery_consumptions').length,1);
  assert.equal(out.result.body.autoAccepted,false);assert.equal(out.result.body.engineStarted,false);
});
check('exact replay returns original evidence and no duplicate effect',f=>{
  const first=f.apply();const before=snapshot(f);const second=recover(f.handle,{...f.args,mode:'apply-fixture'});
  assert.equal(second.state,'ALREADY_CONSUMED');assert.deepEqual(second.result,JSON.parse(JSON.stringify(first.result)));assert.equal(snapshot(f),before);
});
check('interleaved plans compare-and-swap; second apply returns first evidence',f=>{
  const a=f.plan(),b=f.plan();const one=recover(f.handle,{...f.args,mode:'apply-fixture',expectedPlanDigest:a.planDigest});
  const two=recover(f.handle,{...f.args,mode:'apply-fixture',expectedPlanDigest:b.planDigest});
  assert.deepEqual(two.result,JSON.parse(JSON.stringify(one.result)));assert.equal(f.ledger.rows('SELECT * FROM custody_tokens').length,110);
});
check('real second SQLite connection holds writer lock; no partial recovery',f=>{
  const other=f.contentionConnection();other.exec('BEGIN IMMEDIATE');
  try{assert.throws(()=>f.apply(),e=>e.code==='SQLITE_BUSY_NO_RECOVERY_EFFECT');}finally{other.exec('ROLLBACK');}
  assert.equal(f.ledger.rows('SELECT * FROM custody_tokens').length,55);assert.equal(f.apply().state,'FIXTURE_RECOVERED_NOT_ADMITTED');
},{fileBacked:true});
for(const fault of ['after-revoke','before-commit']) check(`crash rollback at ${fault}`,f=>{
  const before=snapshot(f);assert.throws(()=>f.apply({fixtureFault:fault}),/FIXTURE_CRASH/);assert.equal(snapshot(f),before);assert.equal(f.apply().state,'FIXTURE_RECOVERED_NOT_ADMITTED');
});
check('CAS rejects changed ledger after planning',f=>{
  const p=f.plan();appendFixtureEvent(f.ledger,{subjectId:'unrelated',eventType:'FIXTURE_CHANGE'});const before=snapshot(f);
  assert.throws(()=>recover(f.handle,{...f.args,mode:'apply-fixture',expectedPlanDigest:p.planDigest}),/COMPARE_AND_SWAP_PLAN_CHANGED/);assert.equal(snapshot(f),before);
});
check('event and consumption evidence reject UPDATE and DELETE',f=>{f.apply();
  for(const table of ['ledger_events','recovery_consumptions'])for(const verb of ['UPDATE','DELETE'])assert.throws(()=>f.ledger.db.exec(verb==='UPDATE'?`UPDATE ${table} SET ${table==='ledger_events'?'seq=seq':'result_json=result_json'}`:`DELETE FROM ${table}`),/append-only/);
});
test('no arbitrary Ledger, path or forged fixture handle accepted',()=>{
  for(const h of [{fixtureOnly:true},{databasePath:'/unopened/production.sqlite3'},{}])assert.throws(()=>recover(h),/AUTHENTICATED_OR_FIXTURE_HANDLE_REQUIRED/);
});
check('fixture handles cannot select live-apply',f=>assert.throws(()=>recover(f.handle,{...f.args,mode:'apply'}),/MODE_NOT_AUTHORIZED/));
check('fixture ledger cannot be retargeted or have transaction methods replaced',f=>{
  assert.throws(()=>{f.ledger.db={};},TypeError);
  assert.throws(()=>{f.ledger.databasePath='/unopened/live.sqlite3';},TypeError);
  assert.throws(()=>{f.ledger.transaction=()=>{};},TypeError);
});
miss('wrong root',f=>{f.context.root='C0';},'CALLER_NOT_G0');
miss('wrong concrete endpoint',f=>{f.context.endpoint=f.context.endpoint.replace('2222','3333');},'CONCRETE_ENDPOINT_MISMATCH');
miss('wrong epoch id',f=>{f.context.epochId='stale';},'EPOCH_FENCE_MISMATCH');
miss('wrong epoch fence',f=>{f.context.epochFence=2;},'EPOCH_FENCE_MISMATCH');
miss('expired root attestation',f=>f.ledger.db.exec("UPDATE roots SET last_attested_at='2026-10-06T02:00:00Z'"),'G0_NOT_CURRENT');
miss('future root attestation',f=>f.ledger.db.exec("UPDATE roots SET last_attested_at='2026-10-06T05:00:00Z'"),'G0_NOT_CURRENT');
miss('missing authorization',f=>{f.args.authorizationId='auth_absent';},'SIGNED_AUTHORIZATION_MISSING');
miss('rejected owner request',f=>f.ledger.db.exec("UPDATE owner_requests SET status='REJECTED'"),'APPROVAL_MISSING_OR_REJECTED');
miss('rejected owner authorization',f=>f.ledger.db.exec("UPDATE owner_authorizations SET decision='REJECT'"),'APPROVAL_MISSING_OR_REJECTED');
miss('changed request bytes',f=>f.ledger.db.exec("UPDATE owner_requests SET payload_json='{}'"),'REQUEST_CANONICAL_DIGEST_MISMATCH');
miss('noncanonical request bytes',f=>f.ledger.db.exec("UPDATE owner_requests SET payload_json=payload_json||' '"),'REQUEST_CANONICAL_DIGEST_MISMATCH');
miss('changed authorization bytes',f=>f.ledger.db.exec("UPDATE owner_authorizations SET authorization_payload_json='{}'"),'AUTH_CANONICAL_DIGEST_MISMATCH');
miss('changed authorization expiry column',f=>f.ledger.db.exec("UPDATE owner_authorizations SET expires_at='2026-10-06T05:00:00Z'"),'AUTH_REQUEST_BINDING_MISMATCH');
miss('invalid signature',f=>f.ledger.db.exec("UPDATE owner_authorizations SET signature_b64='AAAA'"),'OWNER_SIGNATURE_INVALID');
miss('wrong trusted owner key',f=>{f.policy.ownerPublicKey='not a public key';},'OWNER_SIGNATURE_INVALID');
miss('expired signed approval',f=>f.resign(()=>{},s=>{s.expires_at=NOW;}),'AUTH_TIME_INVALID_OR_EXPIRED');
miss('signed wrong holder',f=>f.resign(p=>{p.requested_holder='A0';}),'RECOVERY_SUBJECT_OR_HOLDER_MISMATCH');
miss('signed wrong task',f=>f.resign(p=>{p.task_id='task_other';}),'RECOVERY_SUBJECT_OR_HOLDER_MISMATCH');
miss('signed escalation to engine start',f=>f.resign(p=>{p.preserve.engineStartAuthorized=true;}),'EFFECT_CEILING_MISMATCH');
miss('signed duplicate token ID',f=>f.resign(p=>{p.rca.expiredTokenIds[1]=p.rca.expiredTokenIds[0];}),'EXACT_SIGNED_TOKEN_SET_INVALID');
miss('signed 54-token list',f=>f.resign(p=>{p.rca.expiredTokenIds.pop();}),'EXACT_SIGNED_TOKEN_SET_INVALID');
miss('signed nonexistent token ID',f=>f.resign(p=>{p.rca.expiredTokenIds[0]='ct_missing';}),'SIGNED_TOKEN_MISSING');
miss('signed wrong ancestry',f=>f.resign(p=>{p.observedLedgerHead.head_hash='0'.repeat(64);}),'SIGNED_ANCESTRY_ANCHOR_MISMATCH');
miss('altered task scope',f=>f.ledger.db.exec("UPDATE task_scopes SET resource='fs:/fixture-only/changed' WHERE resource='fs:/fixture-only/resource-0'"),'TASK_SCOPES_CHANGED');
miss('coordinated scope and token alteration still rejected by history',f=>{
  f.ledger.db.exec("UPDATE task_scopes SET resource='fs:/fixture-only/changed' WHERE resource='fs:/fixture-only/resource-0'; UPDATE custody_tokens SET resource='fs:/fixture-only/changed' WHERE token_id='ct_fixture_0'");
},'TOKEN_HISTORY_BINDING_MISMATCH');
miss('wrong token holder',f=>f.ledger.db.exec("UPDATE custody_tokens SET holder_root='A0' WHERE token_id='ct_fixture_0'"),'TOKEN_HOLDER_TASK_EPOCH_CHANGED');
miss('live token is not evicted',f=>f.ledger.db.exec("UPDATE custody_tokens SET expires_at='2026-10-06T06:00:00Z' WHERE token_id='ct_fixture_0'"),'TOKEN_NOT_EXPIRED_ACCEPTED');
miss('offered token is not accepted-token recovery',f=>f.ledger.db.exec("UPDATE custody_tokens SET state='OFFERED' WHERE token_id='ct_fixture_0'"),'TOKEN_NOT_EXPIRED_ACCEPTED');
miss('terminal task rejected',f=>f.ledger.db.exec("UPDATE tasks SET status='SUCCEEDED'"),'TASK_NOT_RECOVERABLE_OR_HELD');
miss('held task rejected',f=>f.ledger.db.exec('UPDATE tasks SET owner_hold=1'),'TASK_NOT_RECOVERABLE_OR_HELD');
miss('paused workflow rejected',f=>f.ledger.db.exec("UPDATE workflows SET status='PAUSED'"),'TASK_NOT_RECOVERABLE_OR_HELD');
miss('started-then-relabelled task rejected',f=>appendFixtureEvent(f.ledger,{eventType:'TASK_STARTED'}),'PRIOR_EFFECTS_UNKNOWN');
miss('unknown task effect rejected',f=>appendFixtureEvent(f.ledger,{eventType:'UNCLASSIFIED_EFFECT'}),'PRIOR_EFFECTS_UNKNOWN');
miss('known publication means reconciliation required',f=>f.ledger.db.prepare("INSERT INTO publications(publication_id,task_id,origin_root,kind,payload_bytes,payload_digest,created_at) VALUES('pub_fixture','task_fixture','G0','TASK_RESULT','{}','fixture',?)").run(NOW),'PRIOR_EFFECTS_UNKNOWN');
miss('fence counter rollback rejected',f=>f.ledger.setMeta('next_fence','1000'),'FENCE_COUNTER_BEHIND');
miss('TTL extension rejected',f=>{f.policy.ttlSeconds=7201;},'TTL_OUT_OF_BOUNDS');
miss('fractional TTL rejected',f=>{f.policy.ttlSeconds=1.1;},'TTL_OUT_OF_BOUNDS');
miss('second foreign conflicting token blocks even if expired',f=>{
  f.ledger.db.exec("INSERT INTO tasks(task_id,wave_id,lane_id,client_task_key,title,description,status,created_at,updated_at) SELECT 'task_other',wave_id,lane_id,'other','other','other','CLAIMED',created_at,updated_at FROM tasks LIMIT 1");
  f.ledger.db.exec("INSERT INTO custody_tokens(token_id,task_id,holder_root,resource,mode,state,epoch_id,fence,issued_at,expires_at) SELECT 'ct_foreign','task_other','A0',resource,'WRITE','ACCEPTED',epoch_id,2000,issued_at,expires_at FROM custody_tokens WHERE token_id='ct_fixture_0'");
},'CUSTODY_CONFLICT');
miss('undeclared same-task token blocks recovery',f=>f.ledger.db.exec("INSERT INTO custody_tokens(token_id,task_id,holder_root,resource,mode,state,epoch_id,fence,issued_at,expires_at) SELECT 'ct_extra',task_id,holder_root,resource,mode,state,epoch_id,2000,issued_at,expires_at FROM custody_tokens LIMIT 1"),'TASK_TOKEN_SET_CHANGED');
miss('invalid clock',f=>{f.args.now='not-a-time';},'CLOCK_INVALID');
miss('signed workflow mismatch',f=>f.resign(p=>{p.workflow_id='wf_wrong';}),'TASK_BINDING_MISMATCH');
miss('acceptance timestamp moved outside original event interval',f=>f.ledger.db.exec("UPDATE custody_tokens SET accepted_at='2026-10-06T00:00:20Z' WHERE token_id='ct_fixture_0'"),'TOKEN_HISTORY_BINDING_MISMATCH');
miss('accepted scope mode changed with task scope',f=>f.ledger.db.exec("UPDATE custody_tokens SET mode='CONTROL' WHERE token_id='ct_fixture_0'; UPDATE task_scopes SET mode='CONTROL' WHERE resource='fs:/fixture-only/resource-0'"),'TOKEN_HISTORY_BINDING_MISMATCH');
miss('approval record without append-only Owner event rejected',f=>f.ledger.db.exec("DROP TRIGGER ledger_events_no_delete; DELETE FROM ledger_events WHERE event_type='OWNER_APPROVED'"),'OWNER_APPROVAL_EVENT_MISSING');
miss('ledger payload tampering fails hash chain',f=>f.ledger.db.exec("DROP TRIGGER ledger_events_no_update; UPDATE ledger_events SET payload_json='{}' WHERE seq=1"),'LEDGER_CHAIN_INVALID');
miss('authorization request digest cannot be changed even with consistent row hash',f=>{
  const row=f.ledger.row('SELECT authorization_payload_json FROM owner_authorizations');const x=JSON.parse(row.authorization_payload_json);x.request_digest='0'.repeat(64);
  f.ledger.db.prepare('UPDATE owner_authorizations SET authorization_payload_json=?,authorization_digest=?').run(cj(x),sha256(cj(x)));
},'AUTH_REQUEST_BINDING_MISMATCH');
check('changed authorization identity cannot consume same request twice',f=>{
  f.apply();f.ledger.db.exec("INSERT INTO owner_authorizations SELECT 'auth_second',request_id,decision,scope,reason,authorization_digest,authorization_payload_json,signature_b64,key_id,created_at,expires_at FROM owner_authorizations WHERE authorization_id='auth_fixture'");
  appendFixtureEvent(f.ledger,{actor:'OWNER',eventType:'OWNER_APPROVED',payload:{request_id:'req_fixture',request_type:'CUSTODY_RECOVERY',authorization_id:'auth_second',authorization_digest:f.ledger.row("SELECT authorization_digest FROM owner_authorizations WHERE authorization_id='auth_second'").authorization_digest,scope:'owner_cli'}});
  const before=snapshot(f);assert.throws(()=>recover(f.handle,{...f.args,authorizationId:'auth_second'}),/CONSUMPTION_BINDING_MISMATCH/);assert.equal(snapshot(f),before);
});
check('consumption tampering detected against append-only recovery event',f=>{
  f.apply();const r=JSON.parse(f.ledger.row('SELECT result_json FROM recovery_consumptions').result_json);r.body.holder='A0';
  f.ledger.db.exec('DROP TRIGGER recovery_no_update');f.ledger.db.prepare('UPDATE recovery_consumptions SET result_json=?,result_digest=?').run(cj(r),sha256(cj(r)));
  const before=snapshot(f);assert.throws(()=>recover(f.handle,f.args),/CONSUMPTION_EVENT_MISMATCH/);assert.equal(snapshot(f),before);
});
test('permission boundary denies Owner key and production database access',()=>{
  assert.equal(process.permission.has('fs.read','/Users/edgardelacruz/.aen-mesh/owner/owner-private.pem'),false);
  assert.equal(process.permission.has('fs.read','/Users/edgardelacruz/.aen-mesh/state/aen-continuity.sqlite3'),false);
  assert.throws(()=>readFileSync('/Users/edgardelacruz/.aen-mesh/owner/owner-private.pem'),e=>e.code==='ERR_ACCESS_DENIED');
  assert.equal(process.env.AGNG_FIXTURE_OS_SANDBOX,'REQUIRED');
  assert.throws(()=>new DatabaseSync('/Users/edgardelacruz/.aen-mesh/state/aen-continuity.sqlite3',{readOnly:true}),e=>/unable to open|authorization denied|access|permission/i.test(e.message));
});
