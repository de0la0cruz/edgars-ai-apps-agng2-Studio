// No module-level database opens. Live and fixture handles are separate capabilities.
import {DatabaseSync} from 'node:sqlite';
import {readFileSync,realpathSync,statSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {Ledger} from '../aen-triad-mcp-workflow/src/ledger.js';
import {canonicalJson as cj,sha256,id,normalizeResource,resourcesOverlap,modesConflict} from '../aen-triad-mcp-workflow/src/util.js';
import {need,json,typed,RecoveryMiss} from './common.mjs';
import {authenticateOwnG0Process} from './process-identity.mjs';
import {verifyLiveGates,verifyManifest} from './live-gates.mjs';
import {P,DB,PUBLIC_KEY,BASE} from './policy.mjs';
const stores=new WeakMap(),wallNow=Date.now.bind(Date);
const same=(a,b)=>cj(a)===cj(b),ordered=a=>[...a].sort();
const scope=x=>cj({resource:x.resource,mode:x.mode});
const millis=s=>typeof s==='string'?Date.parse(s):NaN;
const metadata=t=>Object.fromEntries(['token_id','task_id','holder_root','resource','mode','epoch_id','fence','issued_at','expires_at'].map(k=>[k,t[k]]));
const table='custody_state_reconciliations_v1';
const schema=`CREATE TABLE IF NOT EXISTS ${table}(
 request_id TEXT NOT NULL REFERENCES owner_requests(request_id), phase TEXT NOT NULL CHECK(phase IN ('REOFFER','CLAIM')),
 authorization_id TEXT NOT NULL REFERENCES owner_authorizations(authorization_id), request_digest TEXT NOT NULL,
 result_json TEXT NOT NULL,result_digest TEXT NOT NULL,PRIMARY KEY(request_id,phase),UNIQUE(authorization_id,phase));
 CREATE TRIGGER IF NOT EXISTS custody_state_no_update BEFORE UPDATE ON ${table}
 BEGIN SELECT RAISE(ABORT,'reconciliation is append-only'); END;
 CREATE TRIGGER IF NOT EXISTS custody_state_no_delete BEFORE DELETE ON ${table}
 BEGIN SELECT RAISE(ABORT,'reconciliation is append-only'); END;`;

export function createFixtureStore({fileBacked=false}={}) {
 let dir=null;
 if(fileBacked){const home=process.env.AGNG_FIXTURE_HOME;
  need([BASE+'/.agng/state/c0/s26/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/.fixture-ledgers/',
   BASE+'/.agng/state/a0/s26/agng3z-accepted-custody-state-reconciliation-scope-corrected-20261006/.fixture-ledgers/'].includes(home),'EXACT_FIXTURE_HOME_REQUIRED');
  mkdirSync(home,{recursive:true,mode:0o700});dir=mkdtempSync(home+'run-');}
 const filename=dir?dir+'/fixture.sqlite3':':memory:';
 const db=new DatabaseSync(filename,{allowExtension:false,timeout:10});
 db.exec(readFileSync(new URL('../aen-triad-mcp-workflow/migrations/001_init.sql',import.meta.url),'utf8'));
 db.exec('PRAGMA busy_timeout=10');db.exec(schema);
 const ledger=Object.create(Ledger.prototype);ledger.db=db;ledger.databasePath=filename;
 const handle=Object.freeze({fixtureOnly:true});
 const config={policy:null,baseline:null,publicKey:null,context:null,gate:null,appendEvent:null};
 ledger.appendEvent=input=>{need(typeof config.appendEvent==='function','FIXTURE_EVENT_WRITER_REQUIRED');return config.appendEvent(input);};
 Object.freeze(ledger);
 const state={ledger,fixture:config,live:false,closed:false};stores.set(handle,state);
 let second;
 return {handle,ledger,config,contentionConnection(){need(dir&&!second,'FILE_FIXTURE_REQUIRED');second=new DatabaseSync(filename,{timeout:10});return second;},
  close(){state.closed=true;second?.close();db.close();if(dir)rmSync(dir,{recursive:true});}};
}

function prior(l,policy,phase,authority) {
 if(!l.row("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?",table))return null;
 const row=l.row(`SELECT * FROM ${table} WHERE request_id=? AND phase=?`,policy.workRequest,phase);
 if(!row)return null;
 need(row.authorization_id===authority.workAuthorizationId&&row.request_digest===policy.workDigest&&sha256(row.result_json)===row.result_digest,'CONSUMPTION_BINDING_MISMATCH');
 const result=json(row.result_json),body=result.body;
 need(cj(result)===row.result_json&&body.phase===phase&&body.taskId===policy.originalTask&&body.requestId===policy.workRequest&&
  body.authorizationId===authority.workAuthorizationId&&body.authorizationDigest===authority.workAuthorizationDigest&&
  sha256(cj(body))===result.bodyDigest,'CONSUMPTION_BODY_MISMATCH');
 const e=l.row('SELECT * FROM ledger_events WHERE seq=?',result.evidence.seq);
 need(e?.actor==='G0'&&e.event_hash===result.evidence.event_hash&&e.subject_id===policy.originalTask&&
  e.event_type===(phase==='CLAIM'?'CUSTODY_TASK_STATE_RECONCILED':'CUSTODY_STATE_EXPIRY_REOFFERED')&&same(json(e.payload_json),{...body,bodyDigest:result.bodyDigest}),'CONSUMPTION_EVENT_MISMATCH');
 if(phase==='REOFFER'){
  const offer=l.row('SELECT * FROM ledger_events WHERE seq=?',result.offerEvidence.seq);
  need(offer?.actor==='G0'&&offer.event_hash===result.offerEvidence.event_hash&&offer.subject_id===policy.originalTask&&offer.event_type==='CUSTODY_OFFERED'&&
   same(json(offer.payload_json),{tokens:body.offered,epoch_id:body.epoch.epoch_id,expires_at:body.expiresAt,holder_root:'G0',reconciliation_from_request_id:policy.workRequest}),'REOFFER_EVENT_MISMATCH');}
 return result;
}

function authorityAndRoot(s,options) {
 const l=s.ledger,p=s.live?P:s.fixture.policy;
 const now=s.live?wallNow():millis(options.now);
 need(Number.isFinite(now),'CLOCK_INVALID');
 need(l.verifyChain().valid,'LEDGER_CHAIN_INVALID');
 const events=l.rows('SELECT * FROM ledger_events ORDER BY seq').map(e=>({...e,body:json(e.payload_json,'EVENT_JSON_INVALID')}));
 const epoch=l.currentEpoch(),c=s.live?s.context:s.fixture.context;
 const root=l.row("SELECT * FROM roots WHERE root_id='G0'");
 need(c?.root==='G0'&&c.endpoint===p.endpoint&&root?.endpoint_subject===p.endpoint,'G0_ENDPOINT_REQUIRED');
 need(epoch?.status==='CURRENT'&&epoch.epoch_id===c.epochId&&Number(epoch.fence)===c.epochFence&&root.current_epoch_id===epoch.epoch_id,'EPOCH_FENCE_MISMATCH');
 need(root.status==='ATTESTED'&&now>=millis(root.last_attested_at)&&now-millis(root.last_attested_at)<3600000,'G0_NOT_CURRENT');
 if(s.live){need(authenticateOwnG0Process().endpoint===c.endpoint,'PROCESS_IDENTITY_CHANGED');}
 const authority=s.live?verifyLiveGates(l,{...s.bindings,publicKey:s.publicKey,now}):s.fixture.gate(now);
 const baseline=s.live?json(readFileSync(new URL('./baseline.json',import.meta.url))):s.fixture.baseline;
 need(baseline.initial.length===55&&baseline.revoked.length===55&&new Set([...baseline.initial,...baseline.revoked].map(t=>t.token_id)).size===110,'BASELINE_TOKEN_COUNT_INVALID');
 need(events.some(e=>Number(e.seq)===baseline.anchor.seq&&e.event_hash===baseline.anchor.event_hash),'ANCESTRY_ANCHOR_MISMATCH');
 const approval=events.find(e=>e.actor==='OWNER'&&e.event_type==='OWNER_APPROVED'&&e.body.request_id===p.workRequest&&e.body.authorization_id===authority.workAuthorizationId);
 need(approval&&approval.seq>baseline.anchor.seq,'SIGNED_ANCESTRY_ORDER_MISMATCH');
 return {l,p,now,events,epoch,authority,baseline};
}

function makePlan(s,a) {
 const {l,p,now,events,epoch,authority,baseline:b}=a;
 const task=l.row(`SELECT t.*,w.status wave_status,o.status order_status,f.status workflow_status,f.workflow_id,n.status lane_status
 FROM tasks t JOIN waves w USING(wave_id) JOIN work_orders o USING(work_order_id) JOIN workflows f USING(workflow_id)
 JOIN lanes n ON n.lane_id=t.lane_id WHERE t.task_id=?`,p.originalTask);
 need(task&&task.workflow_id===p.originalWorkflow&&task.preferred_root==='G0'&&['CUSTODY_OFFERED','CLAIMED'].includes(task.status)&&!task.owner_hold&&
  task.result_publication_id===null&&task.heartbeat_at===null&&['APPROVED','ACTIVE'].includes(task.workflow_status)&&
  ['APPROVED','ACTIVE'].includes(task.order_status)&&task.wave_status==='ACTIVE'&&['OPEN','ACTIVE'].includes(task.lane_status),'TARGET_TASK_NOT_RECONCILABLE');
 need(!l.row('SELECT 1 FROM publications WHERE task_id=?',p.originalTask)&&
  !events.some(e=>e.subject_id===p.originalTask&&/^TASK_(START|RESUME|FAIL|PAUSE|BLOCK)$/.test(e.event_type)),'PRIOR_EXECUTION_OR_PUBLICATION_PRESENT');
 const reoffer=prior(l,p,'REOFFER',authority);
 const expected=reoffer?reoffer.body.offered:b.initial;
 const history=l.rows('SELECT * FROM custody_tokens WHERE task_id=? ORDER BY token_id',p.originalTask);
 const expectedIds=[...b.revoked,...b.initial,...(reoffer?expected:[])].map(t=>t.token_id);
 need(same(ordered(history.map(t=>t.token_id)),ordered(expectedIds)),'TARGET_TOKEN_HISTORY_CHANGED');
 for(const old of b.revoked){const row=history.find(t=>t.token_id===old.token_id);need(row&&same(row,old),'PRIOR_REVOKED_HISTORY_CHANGED');}
 if(reoffer)for(const old of reoffer.body.tokensBefore){const row=history.find(t=>t.token_id===old.token_id);
  need(row&&same(row,{...old,state:'REVOKED',released_at:reoffer.body.occurredAt}),'INITIAL_REVOKED_HISTORY_CHANGED');}
 const tokens=expected.map(t=>history.find(x=>x.token_id===t.token_id));
 const scopes=l.rows('SELECT resource,mode FROM task_scopes WHERE task_id=?',p.originalTask);
 need(scopes.length===55&&same(ordered(scopes.map(scope)),ordered(b.initial.map(scope)))&&same(ordered(tokens.map(scope)),ordered(scopes.map(scope))),'TARGET_SCOPES_CHANGED');
 const active=l.rows("SELECT * FROM custody_tokens WHERE state IN ('OFFERED','ACCEPTED','STALE')");
 for(let i=0;i<tokens.length;i++){
  const t=tokens[i],e=expected[i];need(same(metadata(t),metadata(e))&&t.holder_root==='G0'&&t.epoch_id===epoch.epoch_id&&t.released_at===null&&t.resource===normalizeResource(t.resource),'TOKEN_METADATA_CHANGED');
  need(!active.some(x=>x.task_id!==p.originalTask&&resourcesOverlap(x.resource,t.resource)&&modesConflict(x.mode,t.mode)),'CUSTODY_CONFLICT');
 }
 if(reoffer&&tokens.every(t=>t.state==='OFFERED'&&t.accepted_at===null&&t.acceptance_subject===null)){
  need(tokens.every(t=>now<millis(t.expires_at)),'REPLACEMENT_EXPIRED_NO_SECOND_REOFFER');return {waiting:true,result:reoffer};}
 need(tokens.every(t=>t.state==='ACCEPTED'&&t.acceptance_subject&&millis(t.issued_at)<=millis(t.accepted_at)&&millis(t.accepted_at)<=now&&millis(t.accepted_at)<millis(t.expires_at)),'EXACT_ACCEPTED_BATCH_REQUIRED');
 const batch=sha256(ordered(tokens.map(t=>t.token_id)).join('|'));
 const acceptance=events.find(e=>e.actor==='G0'&&e.event_type==='CUSTODY_ACCEPTED'&&e.subject_id===batch&&
  e.body.accepted?.length===55&&same(ordered(e.body.accepted.map(x=>cj({token_id:x.token_id,fence:x.fence,resource:x.resource,mode:x.mode}))),
  ordered(tokens.map(x=>cj({token_id:x.token_id,fence:x.fence,resource:x.resource,mode:x.mode}))))&&tokens.every(t=>e.body.acceptance_subject===t.acceptance_subject&&
   millis(t.accepted_at)<=millis(e.occurred_at)&&millis(e.occurred_at)-millis(t.accepted_at)<10000));
 const offer=events.find(e=>e.seq===(reoffer?reoffer.offerEvidence.seq:b.offerSeq));
 need(acceptance&&offer&&offer.actor==='G0'&&offer.event_type==='CUSTODY_OFFERED'&&offer.subject_id===p.originalTask&&
  offer.seq<acceptance.seq&&millis(acceptance.occurred_at)<=now&&offer.body.tokens?.length===55&&
  same(ordered(offer.body.tokens.map(x=>cj({token_id:x.token_id,fence:x.fence,resource:x.resource,mode:x.mode}))),
   ordered(tokens.map(x=>cj({token_id:x.token_id,fence:x.fence,resource:x.resource,mode:x.mode}))))&&
  tokens.every(t=>offer.body.expires_at===t.expires_at&&offer.body.epoch_id===t.epoch_id&&
   millis(t.issued_at)<=millis(offer.occurred_at)&&millis(offer.occurred_at)-millis(t.issued_at)<10000&&millis(t.accepted_at)>=millis(offer.occurred_at)&&
   offer.body.tokens.some(x=>x.token_id===t.token_id)),'TOKEN_EVENT_ANCESTRY_MISMATCH');
 if(!reoffer)need(offer.event_hash===b.offerHash&&acceptance.seq===b.acceptanceSeq&&acceptance.event_id===b.acceptanceEventId&&
  acceptance.body.acceptance_subject===b.acceptanceSubject,'INITIAL_ACCEPTANCE_PIN_MISMATCH');
 const expired=tokens.filter(t=>millis(t.expires_at)<=now).length;
 need(expired===0||expired===55,'MIXED_EXPIRY_REFUSED');
 need(!(reoffer&&expired),'REPLACEMENT_EXPIRED_NO_SECOND_REOFFER');
 need(!(expired&&task.status!=='CUSTODY_OFFERED'),'EXPIRED_TASK_NOT_IN_EXPECTED_STATE');
 const phase=expired?'REOFFER':'CLAIM';
 const max=Number(l.row('SELECT MAX(fence) AS f FROM (SELECT fence FROM custody_tokens UNION ALL SELECT fence FROM handshakes UNION ALL SELECT fence FROM epochs)').f);
 need(Number(l.getMeta('next_fence'))>=max,'FENCE_COUNTER_BEHIND');
 const body={phase,requestId:p.workRequest,requestDigest:p.workDigest,authorizationId:authority.workAuthorizationId,
  authorizationDigest:authority.workAuthorizationDigest,taskId:p.originalTask,epoch,endpoint:p.endpoint,ledgerHead:l.head(),
  taskUpdatedAt:task.updated_at,fromStatus:task.status,tokens,scopes,nextFence:Number(l.getMeta('next_fence')),
  priorReofferDigest:reoffer?sha256(cj(reoffer)):null,acceptanceSeq:acceptance.seq,
  manifestDigest:authority.manifestDigest,auditDigest:authority.auditDigest,applyCustody:authority.custody,
  effect:phase==='CLAIM'?'EXACT_ACCEPTED_TASK_STATE_ONLY_NO_TOKEN_MUTATION':'ONE_SAME_SCOPE_REOFFER_NO_ACCEPT',ttlSeconds:phase==='REOFFER'?7200:null};
 return {body,digest:sha256(cj(body)),task};
}

export function reconcile(handle,options={}){
 const s=stores.get(handle);need(s&&!s.closed,'AUTHENTICATED_OR_FIXTURE_HANDLE_REQUIRED');
 need(Object.keys(options).every(k=>(s.live?['mode','expectedPlanDigest']:['mode','expectedPlanDigest','now','fixtureFault']).includes(k)),'OPTION_NOT_AUTHORIZED');
 const apply=options.mode===(s.live?'apply':'apply-fixture');
 need(options.mode===undefined||options.mode==='plan'||apply,'MODE_NOT_AUTHORIZED');need(!s.live||!apply||s.allowApply,'APPLY_NOT_AUTHORIZED');
 try{return s.ledger.transaction(()=>{
  const a=authorityAndRoot(s,options),{l,p,authority,now,epoch}=a;
  const claimed=prior(l,p,'CLAIM',authority);if(claimed)return {state:'ALREADY_RECONCILED_NOT_ADMISSION',result:claimed};
  const plan=makePlan(s,a);
  if(plan.waiting)return {state:'REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED',result:plan.result};
  if(plan.task.status==='CLAIMED')return {state:'ALREADY_CLAIMED_EXACT_ACCEPTED_BATCH_VERIFIED_NOT_ADMISSION',plan:plan.body,planDigest:plan.digest};
  if(!apply)return {state:'PLAN_ONLY',plan:plan.body,planDigest:plan.digest};
  need(options.expectedPlanDigest===plan.digest,'COMPARE_AND_SWAP_PLAN_CHANGED');
  l.db.exec(schema);const at=new Date(now).toISOString();let offered=[],offerEvidence=null;
  if(plan.body.phase==='REOFFER'){
   const expiry=new Date(now+7200000).toISOString();
   for(const t of plan.body.tokens){const c=l.db.prepare("UPDATE custody_tokens SET state='REVOKED',released_at=? WHERE token_id=? AND state='ACCEPTED' AND fence=? AND released_at IS NULL AND expires_at=?")
    .run(at,t.token_id,t.fence,t.expires_at);need(Number(c.changes)===1,'TOKEN_COMPARE_AND_SWAP_FAILED');}
   if(options.fixtureFault==='after-revoke')throw new RecoveryMiss('FIXTURE_CRASH_AFTER_REVOKE');
   offered=plan.body.tokens.map(t=>{const out={...metadata(t),token_id:id('ct'),state:'OFFERED',issued_at:at,expires_at:expiry,fence:l.nextFence(),replaces:t.token_id};
    l.db.prepare("INSERT INTO custody_tokens(token_id,task_id,holder_root,resource,mode,state,epoch_id,fence,issued_at,expires_at) VALUES(?,?,?,?,?,'OFFERED',?,?,?,?)")
     .run(out.token_id,out.task_id,out.holder_root,out.resource,out.mode,out.epoch_id,out.fence,out.issued_at,out.expires_at);return out;});
  }
  const to=plan.body.phase==='CLAIM'?'CLAIMED':'CUSTODY_OFFERED';
  const changed=l.db.prepare("UPDATE tasks SET status=?,updated_at=? WHERE task_id=? AND status='CUSTODY_OFFERED' AND updated_at=? AND owner_hold=0 AND heartbeat_at IS NULL AND result_publication_id IS NULL")
   .run(to,at,p.originalTask,plan.task.updated_at);need(Number(changed.changes)===1,'TASK_COMPARE_AND_SWAP_FAILED');
  if(options.fixtureFault==='after-task')throw new RecoveryMiss('FIXTURE_CRASH_AFTER_TASK');
  const body={phase:plan.body.phase,taskId:p.originalTask,requestId:p.workRequest,requestDigest:p.workDigest,authorizationId:authority.workAuthorizationId,
   authorizationDigest:authority.workAuthorizationDigest,epoch,endpoint:p.endpoint,occurredAt:at,planDigest:plan.digest,from:'CUSTODY_OFFERED',to,
   tokenIds:plan.body.tokens.map(t=>t.token_id),tokensBefore:plan.body.tokens,offered,expiresAt:offered[0]?.expires_at??null,acceptanceSeq:plan.body.acceptanceSeq,
   autoAccepted:false,engineStarted:false,providerStarted:false,path1Hold:true,liveAuthority:authority};
  const bodyDigest=sha256(cj(body));
  const evidence=l.appendEvent({actor:'G0',eventType:plan.body.phase==='CLAIM'?'CUSTODY_TASK_STATE_RECONCILED':'CUSTODY_STATE_EXPIRY_REOFFERED',subjectType:'task',subjectId:p.originalTask,payload:{...body,bodyDigest}});
  if(offered.length)offerEvidence=l.appendEvent({actor:'G0',eventType:'CUSTODY_OFFERED',subjectType:'task',subjectId:p.originalTask,
   payload:{tokens:offered,epoch_id:epoch.epoch_id,expires_at:body.expiresAt,holder_root:'G0',reconciliation_from_request_id:p.workRequest}});
  const result={body,bodyDigest,evidence,offerEvidence};const bytes=cj(result);
  l.db.prepare(`INSERT INTO ${table} VALUES(?,?,?,?,?,?)`).run(p.workRequest,plan.body.phase,authority.workAuthorizationId,p.workDigest,bytes,sha256(bytes));
  if(options.fixtureFault==='before-commit')throw new RecoveryMiss('FIXTURE_CRASH_BEFORE_COMMIT');
  need(l.verifyChain().valid,'OUTPUT_LEDGER_INVALID');
  if(s.live){const end=wallNow();need(end>=now&&end-now<5000,'TRUSTED_CLOCK_OR_TRANSACTION_WINDOW_DRIFT');
   need(plan.body.phase!=='CLAIM'||plan.body.tokens.every(t=>end<millis(t.expires_at)),'CLAIM_TOKENS_EXPIRED_BEFORE_COMMIT');
   // Recheck time-sensitive signed authority, root currentness, custody, and pins.
   authorityAndRoot(s,options);}
  return {state:offered.length?'REOFFERED_EXPLICIT_G0_ACCEPTANCE_REQUIRED':'TASK_STATE_RECONCILED_CLAIMED_NOT_ADMISSION',result};
 });}catch(e){throw typed(e);}
}

export function openAuthenticatedLive(options={}){
 need(Object.keys(options).every(k=>['apply','manifestDigest','auditPublicationId'].includes(k)),'LIVE_ARGUMENT_NOT_ALLOWED');
 need(options.apply===undefined||typeof options.apply==='boolean','LIVE_APPLY_FLAG_INVALID');
 const identity=authenticateOwnG0Process();verifyManifest(options.manifestDigest);
 for(const path of [DB,PUBLIC_KEY]){const st=statSync(path);need(realpathSync(path)===path&&st.isFile()&&st.uid===process.getuid()&&!(st.mode&0o022),'LIVE_PATH_OWNER_OR_MODE_INVALID');}
 const publicKey=readFileSync(PUBLIC_KEY,'utf8');need(sha256(publicKey)===P.keyDigest,'OWNER_PUBLIC_KEY_PIN');
 const db=new DatabaseSync(DB,{readOnly:!options.apply,allowExtension:false,timeout:5000});
 try{db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');need(Number(db.prepare('PRAGMA busy_timeout').get().timeout)===5000,'BUSY_TIMEOUT_DRIFT');
  const l=Object.create(Ledger.prototype);l.db=db;l.databasePath=DB;
  l.transaction=fn=>{db.exec(options.apply?'BEGIN IMMEDIATE':'BEGIN');try{const out=fn();db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}};Object.freeze(l);
  const epoch=l.currentEpoch(),handle=Object.freeze({authenticatedLive:true});
  const s={ledger:l,live:true,closed:false,allowApply:!!options.apply,publicKey,bindings:{manifestDigest:options.manifestDigest,auditPublicationId:options.auditPublicationId},
   context:{root:'G0',endpoint:identity.endpoint,epochId:epoch?.epoch_id,epochFence:Number(epoch?.fence)}};
  stores.set(handle,s);return Object.freeze({handle,close(){s.closed=true;db.close();}});
 }catch(e){db.close();throw typed(e);}
}
