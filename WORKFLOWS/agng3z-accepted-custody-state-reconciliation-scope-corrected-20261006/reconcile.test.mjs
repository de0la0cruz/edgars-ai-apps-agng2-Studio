import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fixture,NOW,appendFixtureEvent,snapshot} from './fixture.mjs';
import {reconcile,openAuthenticatedLive} from './reconcile.mjs';
import {RecoveryMiss} from './common.mjs';
import {canonicalJson as cj,sha256,resourcesOverlap,modesConflict} from '../aen-triad-mcp-workflow/src/util.js';
const code=c=>e=>e instanceof RecoveryMiss&&e.code===c;
function using(opts,fn){const f=fixture(opts);try{fn(f);}finally{f.close();}}
test('plan is read-only and identifies state-only CLAIM',()=>using({},f=>{
 const before=snapshot(f),p=f.plan();assert.equal(p.state,'PLAN_ONLY');assert.equal(p.plan.phase,'CLAIM');assert.equal(p.plan.tokens.length,55);assert.equal(snapshot(f),before);
}));
test('valid accepted batch becomes CLAIMED with no token changes and no START',()=>using({},f=>{
 const tokens=cj(f.ledger.rows('SELECT * FROM custody_tokens ORDER BY token_id'));
 const r=f.apply();assert.equal(r.state,'TASK_STATE_RECONCILED_CLAIMED_NOT_ADMISSION');
 assert.equal(f.ledger.row("SELECT status FROM tasks WHERE task_id='task_original'").status,'CLAIMED');
 assert.equal(cj(f.ledger.rows('SELECT * FROM custody_tokens ORDER BY token_id')),tokens);
 assert.equal(f.ledger.row("SELECT COUNT(*) n FROM ledger_events WHERE subject_id='task_original' AND event_type='TASK_START'").n,0);
 assert.equal(r.result.body.engineStarted,false);assert.equal(r.result.body.providerStarted,false);assert.equal(r.result.body.path1Hold,true);
 assert.equal(f.ledger.verifyChain().valid,true);
}));
test('successful correction replay has zero duplicate effects',()=>using({},f=>{
 const r=f.apply(),before=snapshot(f),again=f.apply();assert.equal(again.state,'ALREADY_RECONCILED_NOT_ADMISSION');
 assert.equal(cj(again.result),cj(r.result));assert.equal(snapshot(f),before);
}));
test('already CLAIMED exact batch is verified without another mutation',()=>using({},f=>{
 f.ledger.db.exec("UPDATE tasks SET status='CLAIMED' WHERE task_id='task_original'");
 const before=snapshot(f);assert.equal(f.apply().state,'ALREADY_CLAIMED_EXACT_ACCEPTED_BATCH_VERIFIED_NOT_ADMISSION');assert.equal(snapshot(f),before);
}));
test('expired exact batch yields one unaccepted same-scope replacement then state correction after explicit accept',()=>using({expired:true},f=>{
 const r=f.apply();assert.equal(r.state,'REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED');
 assert.equal(r.result.body.offered.length,55);assert.equal(r.result.body.autoAccepted,false);
 assert.ok(r.result.body.offered.every(t=>t.fence>2002&&t.state==='OFFERED'));
 assert.deepEqual(r.result.body.offered.map(t=>t.resource).sort(),f.initial.map(t=>t.resource).sort());
 assert.equal(f.ledger.row("SELECT COUNT(*) n FROM custody_tokens WHERE task_id='task_original' AND state='ACCEPTED'").n,0);
 const before=snapshot(f);assert.equal(f.apply().state,'REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED');assert.equal(snapshot(f),before);
 f.acceptReplacement();assert.equal(f.apply().state,'TASK_STATE_RECONCILED_CLAIMED_NOT_ADMISSION');
 assert.equal(f.ledger.row('SELECT COUNT(*) n FROM custody_state_reconciliations_v1').n,2);
 const after=snapshot(f);assert.equal(f.apply().state,'ALREADY_RECONCILED_NOT_ADMISSION');assert.equal(snapshot(f),after);
 assert.equal(f.ledger.verifyChain().valid,true);
}));
test('expired replacement is not replaced again, even without acceptance',()=>using({expired:true},f=>{
 f.apply();f.now='2026-10-06T20:01:00.000Z';f.ledger.db.prepare("UPDATE roots SET last_attested_at=? WHERE root_id='G0'").run(f.now);
 const before=snapshot(f);assert.throws(f.apply,code('REPLACEMENT_EXPIRED_NO_SECOND_REOFFER'));assert.equal(snapshot(f),before);
}));
test('expired accepted replacement is not replaced again',()=>using({expired:true},f=>{
 f.apply();f.acceptReplacement();f.now='2026-10-06T20:01:00.000Z';f.ledger.db.prepare("UPDATE roots SET last_attested_at=? WHERE root_id='G0'").run(f.now);
 assert.throws(f.apply,code('REPLACEMENT_EXPIRED_NO_SECOND_REOFFER'));
}));
for(const expired of [false,true])for(const fault of (expired?['after-revoke','after-task','before-commit']:['after-task','before-commit']))
 test('atomic rollback '+(expired?'REOFFER':'CLAIM')+' '+fault,()=>using({expired},f=>{
 const before=snapshot(f);assert.throws(()=>f.apply({fixtureFault:fault}),code('FIXTURE_CRASH_'+fault.toUpperCase().replaceAll('-','_')));
 assert.equal(snapshot(f),before);assert.equal(f.ledger.verifyChain().valid,true);
}));
test('compare-and-swap rejects unrelated ledger movement between plan and apply',()=>using({},f=>{
 const p=f.plan();appendFixtureEvent(f.ledger,{eventType:'UNRELATED'});const before=snapshot(f);
 assert.throws(()=>reconcile(f.handle,{now:f.now,mode:'apply-fixture',expectedPlanDigest:p.planDigest}),code('COMPARE_AND_SWAP_PLAN_CHANGED'));assert.equal(snapshot(f),before);
}));
test('plan cannot cross batch expiry silently',()=>using({},f=>{
 const p=f.plan();f.now='2026-10-06T19:00:01.000Z';f.ledger.db.prepare("UPDATE roots SET last_attested_at=? WHERE root_id='G0'").run(f.now);
 assert.throws(()=>reconcile(f.handle,{now:f.now,mode:'apply-fixture',expectedPlanDigest:p.planDigest}),code('COMPARE_AND_SWAP_PLAN_CHANGED'));
}));
for(const [name,mutate,c] of [
 ['root stale',f=>f.ledger.db.exec("UPDATE roots SET last_attested_at='2026-10-06T16:59:00Z'"),'G0_NOT_CURRENT'],
 ['root future',f=>f.ledger.db.exec("UPDATE roots SET last_attested_at='2026-10-06T19:00:00Z'"),'G0_NOT_CURRENT'],
 ['root wrong pane',f=>f.ledger.db.exec("UPDATE roots SET endpoint_subject='wrong'"),'G0_ENDPOINT_REQUIRED'],
 ['wrong epoch fence',f=>{f.config.context.epochFence=2;},'EPOCH_FENCE_MISMATCH'],
 ['wrong actor',f=>{f.config.context.root='C0';},'G0_ENDPOINT_REQUIRED'],
 ['owner unsigned',f=>f.ledger.db.exec("UPDATE owner_requests SET status='PENDING' WHERE request_id='req_work'"),'REQUIRED_OWNER_APPROVAL_ABSENT'],
 ['owner signature altered',f=>f.ledger.db.exec("UPDATE owner_authorizations SET signature_b64='AAAA' WHERE request_id='req_work'"),'UNIQUE_VALID_OWNER_AUTHORIZATION_REQUIRED'],
 ['owner payload drift',f=>f.ledger.db.exec("UPDATE owner_requests SET payload_json='{}' WHERE request_id='req_work'"),'OWNER_REQUEST_PIN_MISMATCH'],
 ['owner malformed JSON',f=>f.ledger.db.exec("UPDATE owner_requests SET payload_json='{' WHERE request_id='req_work'"),'OWNER_REQUEST_JSON_INVALID'],
 ['allocation absent',f=>f.ledger.db.exec("UPDATE owner_requests SET status='PENDING' WHERE request_id='req_allocation'"),'SIGNED_APPLY_CUSTODY_ALLOCATION_REQUIRED'],
 ['allocation signature bad',f=>f.ledger.db.exec("UPDATE owner_authorizations SET signature_b64='AAAA' WHERE request_id='req_allocation'"),'UNIQUE_VALID_OWNER_AUTHORIZATION_REQUIRED'],
 ['apply not running',f=>f.ledger.db.exec("UPDATE tasks SET status='CLAIMED' WHERE task_id='task_apply'"),'APPLY_TASK_NOT_RUNNING_IN_APPROVED_WORKFLOW'],
 ['apply scope drift',f=>f.ledger.db.exec("UPDATE task_scopes SET resource='aen-task:other' WHERE task_id='task_apply' AND mode='CONTROL'"),'SIGNED_APPLY_SCOPES_DRIFT'],
 ['apply expired custody',f=>f.ledger.db.exec("UPDATE custody_tokens SET expires_at='2026-10-06T17:59:59Z' WHERE task_id='task_apply'"),'CURRENT_G0_APPLY_CUSTODY_REQUIRED'],
 ['apply accept subject drift',f=>f.ledger.db.exec("UPDATE custody_tokens SET acceptance_subject='invented' WHERE task_id='task_apply'"),'APPLY_CUSTODY_EVENT_BINDING_MISSING'],
 ['apply missing audit dependency',f=>f.ledger.db.exec('DELETE FROM task_dependencies'),'AUDIT_DEPENDENCY_MISSING'],
 ['audit not succeeded',f=>f.ledger.db.exec("UPDATE tasks SET status='AWAITING_RECEIPTS' WHERE task_id='task_audit'"),'DESIGNATED_AUDIT_PUBLICATION_NOT_SUCCEEDED'],
 ['audit quorum missing',f=>f.ledger.db.exec("DELETE FROM peach_receipts WHERE recipient_root='G0'"),'AUDIT_EXACT_TRANSPORT_QUORUM_MISSING'],
 ['audit wrong digest',f=>f.ledger.db.exec("UPDATE peach_receipts SET payload_digest='bad' WHERE recipient_root='C0'"),'AUDIT_EXACT_TRANSPORT_QUORUM_MISSING'],
 ['audit remaining finding',f=>{f.receipt.blockingMissList=['BLOCKED'];},'AUDIT_RECEIPT_BINDING_MISMATCH'],
 ['audit other manifest',f=>{f.receipt.manifestSha256='b'.repeat(64);},'AUDIT_RECEIPT_BINDING_MISMATCH'],
 ['audit wrong terminal',f=>{f.receipt.decision='NOT_PASS';},'AUDIT_RECEIPT_BINDING_MISMATCH'],
 ['audit product green',f=>{f.receipt.productGreen=true;},'AUDIT_RECEIPT_BINDING_MISMATCH'],
 ['original owner hold',f=>f.ledger.db.exec("UPDATE tasks SET owner_hold=1 WHERE task_id='task_original'"),'TARGET_TASK_NOT_RECONCILABLE'],
 ['original already running',f=>f.ledger.db.exec("UPDATE tasks SET status='RUNNING' WHERE task_id='task_original'"),'TARGET_TASK_NOT_RECONCILABLE'],
 ['original heartbeat',f=>f.ledger.db.exec("UPDATE tasks SET heartbeat_at='x' WHERE task_id='task_original'"),'TARGET_TASK_NOT_RECONCILABLE'],
 ['original wrong root',f=>f.ledger.db.exec("UPDATE tasks SET preferred_root='C0' WHERE task_id='task_original'"),'TARGET_TASK_NOT_RECONCILABLE'],
 ['original prior START',f=>appendFixtureEvent(f.ledger,{eventType:'TASK_START'}),'PRIOR_EXECUTION_OR_PUBLICATION_PRESENT'],
 ['original prior result',f=>f.insert('publications',{publication_id:'pub_other',task_id:'task_original',origin_root:'G0',kind:'TASK_RESULT',payload_bytes:'{}',payload_digest:sha256('{}'),created_at:NOW}),'PRIOR_EXECUTION_OR_PUBLICATION_PRESENT'],
 ['scope escalation',f=>f.ledger.db.exec("UPDATE task_scopes SET resource='fs:/other' WHERE task_id='task_original' AND resource='fs:/fixture-only/target-0'"),'TARGET_SCOPES_CHANGED'],
 ['revoked history changed',f=>f.ledger.db.exec("UPDATE custody_tokens SET acceptance_subject='changed' WHERE token_id='ct_prior_0'"),'PRIOR_REVOKED_HISTORY_CHANGED'],
 ['missing historical token',f=>f.ledger.db.exec("DELETE FROM custody_tokens WHERE token_id='ct_prior_0'"),'TARGET_TOKEN_HISTORY_CHANGED'],
 ['current fence changed',f=>f.ledger.db.exec("UPDATE custody_tokens SET fence=9999 WHERE token_id='ct_initial_0'"),'TOKEN_METADATA_CHANGED'],
 ['current holder changed',f=>f.ledger.db.exec("UPDATE custody_tokens SET holder_root='A0' WHERE token_id='ct_initial_0'"),'TOKEN_METADATA_CHANGED'],
 ['current accepted absent',f=>f.ledger.db.exec("UPDATE custody_tokens SET state='OFFERED' WHERE token_id='ct_initial_0'"),'EXACT_ACCEPTED_BATCH_REQUIRED'],
 ['current invented subject',f=>f.ledger.db.exec("UPDATE custody_tokens SET acceptance_subject='invented' WHERE token_id='ct_initial_0'"),'TOKEN_EVENT_ANCESTRY_MISMATCH'],
 ['current future acceptance',f=>f.ledger.db.exec("UPDATE custody_tokens SET accepted_at='2026-10-06T18:01:00Z' WHERE token_id='ct_initial_0'"),'EXACT_ACCEPTED_BATCH_REQUIRED'],
 ['anchor wrong',f=>{f.baseline.anchor.event_hash='bad';},'ANCESTRY_ANCHOR_MISMATCH'],
 ['offer wrong pin',f=>{f.baseline.offerHash='bad';},'INITIAL_ACCEPTANCE_PIN_MISMATCH'],
 ['fence counter backwards',f=>f.ledger.setMeta('next_fence','1',NOW),'FENCE_COUNTER_BEHIND'],
 ['conflicting stale writer',f=>f.insert('custody_tokens',{token_id:'ct_conflict',task_id:'task_apply',holder_root:'G0',resource:'fs:/fixture-only/target-0',mode:'WRITE',state:'STALE',epoch_id:'epoch_fixture',fence:9000,issued_at:NOW,expires_at:NOW}),'CUSTODY_CONFLICT']
])test('fail closed: '+name,()=>using({},f=>{mutate(f);const before=snapshot(f);assert.throws(f.apply,code(c));assert.equal(snapshot(f),before);}));
test('mixed expiration fails closed even with matching baseline metadata',()=>using({},f=>{
 f.ledger.db.exec("UPDATE custody_tokens SET expires_at='2026-10-06T17:30:00Z' WHERE token_id='ct_initial_0'");
 f.baseline.initial.find(t=>t.token_id==='ct_initial_0').expires_at='2026-10-06T17:30:00Z';
 assert.throws(f.apply,code('TOKEN_EVENT_ANCESTRY_MISMATCH'));
}));
test('old revoked row altered after reoffer fails closed',()=>using({expired:true},f=>{
 f.apply();f.acceptReplacement();f.ledger.db.exec("UPDATE custody_tokens SET accepted_at='changed' WHERE token_id='ct_initial_0'");
 assert.throws(f.apply,code('INITIAL_REVOKED_HISTORY_CHANGED'));
}));
test('consumption table rejects overwrite and delete',()=>using({},f=>{
 f.apply();assert.throws(()=>f.ledger.db.exec("DELETE FROM custody_state_reconciliations_v1"),/append-only/);
 assert.throws(()=>f.ledger.db.exec("UPDATE custody_state_reconciliations_v1 SET result_digest='x'"),/append-only/);
}));
test('malformed but correctly hashed event is typed with no mutation',()=>using({},f=>{
 const l=f.ledger,h=l.head(),seq=Number(h.seq)+1,bytes='{';
 const fields={seq,event_id:'evt_badjson',previous_hash:h.event_hash,occurred_at:NOW,actor:'G0',event_type:'OTHER',subject_type:'task',subject_id:'other',payload_digest:sha256(bytes)};
 l.db.prepare('INSERT INTO ledger_events VALUES(?,?,?,?,?,?,?,?,?,?,?)').run(seq,fields.event_id,fields.previous_hash,sha256(cj(fields)),NOW,'G0','OTHER','task','other',bytes,fields.payload_digest);
 assert.equal(l.verifyChain().valid,true);const before=snapshot(f);assert.throws(f.apply,code('EVENT_JSON_INVALID'));assert.equal(snapshot(f),before);
}));
test('SQL contention rolls back without effects and gives typed miss',()=>using({fileBacked:true},f=>{
 const other=f.contentionConnection();other.exec('BEGIN IMMEDIATE');const before=snapshot(f);
 assert.throws(f.apply,code('SQLITE_BUSY_NO_RECOVERY_EFFECT'));other.exec('ROLLBACK');assert.equal(snapshot(f),before);
}));
test('two fixture calls consume only once under serialized SQLite transaction',()=>using({fileBacked:true},f=>{
 f.apply();const before=snapshot(f);f.apply();assert.equal(snapshot(f),before);
}));
test('forged mutation handle is rejected',()=>assert.throws(()=>reconcile(Object.freeze({authenticatedLive:true}),{}),code('AUTHENTICATED_OR_FIXTURE_HANDLE_REQUIRED')));
test('closed fixture handle is rejected',()=>{const f=fixture();f.close();assert.throws(f.plan,code('AUTHENTICATED_OR_FIXTURE_HANDLE_REQUIRED'));});
test('fixture mode cannot spell live apply',()=>using({},f=>assert.throws(()=>reconcile(f.handle,{mode:'apply',now:f.now}),code('MODE_NOT_AUTHORIZED'))));
test('unknown option fails closed',()=>using({},f=>assert.throws(()=>reconcile(f.handle,{now:f.now,ttl:99999}),code('OPTION_NOT_AUTHORIZED'))));
test('clock absent fails closed',()=>using({},f=>assert.throws(()=>reconcile(f.handle,{}),code('CLOCK_INVALID'))));
test('live entry has no caller clock, SQL, alternate root, or test dependency capability',()=>{
 for(const k of ['now','root','database','ledger','clock','ownerPublicKey','fixtureDependencies','fixtureFault'])
  assert.throws(()=>openAuthenticatedLive({[k]:'spoof'}),code('LIVE_ARGUMENT_NOT_ALLOWED'));
 const source=readFileSync(new URL('./reconcile.mjs',import.meta.url),'utf8');
 assert.ok(source.includes('wallNow=Date.now.bind(Date)'));assert.ok(source.includes('PRAGMA busy_timeout=5000'));
 assert.ok(source.includes('CLAIM_TOKENS_EXPIRED_BEFORE_COMMIT'));assert.ok(source.includes('authorityAndRoot(s,options);'));
});
test('lost output after commit replays original evidence without another effect',()=>using({},f=>{
 let committed;
 assert.throws(()=>{committed=f.apply();throw new Error('SIMULATED_RECEIPT_WRITE_FAILURE');},/SIMULATED_RECEIPT_WRITE_FAILURE/);
 const before=snapshot(f),r=f.apply();assert.equal(cj(r.result),cj(committed.result));assert.equal(snapshot(f),before);
}));
test('predecessor scope conflict reproduces; corrected signed scopes have zero original-token conflicts',()=>{
 const scopes=JSON.parse(readFileSync(new URL('./predecessor-apply-scopes.json',import.meta.url))).scopes;
 const corrected=JSON.parse(readFileSync(new URL('./apply-scopes.json',import.meta.url))).scopes;
 const baseline=JSON.parse(readFileSync(new URL('./baseline.json',import.meta.url))).initial;
 const conflicts=ss=>ss.flatMap(s=>baseline.filter(t=>resourcesOverlap(s.resource,t.resource)&&modesConflict(s.mode,t.mode)).map(t=>({s,t})));
 const found=conflicts(scopes);assert.equal(found.length,1);assert.equal(found[0].s.mode,'READ');assert.equal(found[0].t.mode,'WRITE');
 assert.equal(found[0].s.resource,found[0].t.resource);
 assert.equal(conflicts(scopes.filter(s=>s!==found[0].s)).length,0);
 assert.equal(conflicts(corrected).length,0);
 // This is a proposal check, NOT permission to alter signed scopes or custody.
});
