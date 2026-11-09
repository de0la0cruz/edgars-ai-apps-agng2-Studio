// Immutable successor. Fixtures and guarded live handles are separate capabilities.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, mkdirSync, mkdtempSync, rmSync, realpathSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Ledger } from '../aen-triad-mcp-workflow/src/ledger.js';
import { OwnerSigner } from '../aen-triad-mcp-workflow/src/owner-key.js';
import { canonicalJson as cj, sha256, id, normalizeResource, resourcesOverlap, modesConflict }
  from '../aen-triad-mcp-workflow/src/util.js';

import {RecoveryMiss, need, json, typed} from './common.mjs';
import {authenticateOwnG0Process} from './process-identity.mjs';
import {verifyLiveGates, verifyManifest} from './live-gates.mjs';
import {P, DB, PUBLIC_KEY} from './policy.mjs';
export {RecoveryMiss} from './common.mjs';
const wallNow = Date.now.bind(Date);
const stores = new WeakMap();
const migration = new URL('../aen-triad-mcp-workflow/migrations/001_init.sql', import.meta.url);
const repository = fileURLToPath(new URL('../../', import.meta.url));
const allowedFixtureHomes = [
  repository + '.agng/state/c0/s26/agng3z-custody-recovery-adapter-20261006/.fixture-ledgers/',
  repository + '.agng/state/a0/s26/agng3z-custody-recovery-adapter-audit-20261006/.fixture-ledgers/'
];
const fixtureHome = process.env.AGNG_FIXTURE_HOME;
const same = (a, b) => cj(a) === cj(b);
const sorted = a => [...a].sort();
const isoMillis = s => typeof s === 'string' && Number.isFinite(Date.parse(s)) ? Date.parse(s) : NaN;
const scopeKey = x => cj({resource: x.resource, mode: x.mode});

// A fixture factory, NOT a production connector. Always allocates a new SQLite
// database. The Ledger constructor (which resolves defaults/migrates live state)
// is deliberately never called. Its pure SQL/event methods are reused unchanged.
export function createFixtureStore({ fileBacked = false } = {}) {
  let directory = null;
  if (fileBacked) {
    need(allowedFixtureHomes.includes(fixtureHome), 'EXACT_FIXTURE_OUTPUT_ROOT_REQUIRED');
    mkdirSync(fixtureHome, {recursive: true, mode: 0o700});
    directory = mkdtempSync(`${fixtureHome}run-`);
  }
  const filename = directory ? `${directory}/fixture.sqlite3` : ':memory:';
  const db = new DatabaseSync(filename, {allowExtension: false, timeout: 10});
  db.exec(readFileSync(migration, 'utf8'));
  db.exec(`CREATE TABLE recovery_consumptions (
    authorization_id TEXT PRIMARY KEY REFERENCES owner_authorizations(authorization_id),
    request_id TEXT NOT NULL UNIQUE REFERENCES owner_requests(request_id),
    request_digest TEXT NOT NULL, result_json TEXT NOT NULL, result_digest TEXT NOT NULL
  );
  CREATE TRIGGER recovery_no_update BEFORE UPDATE ON recovery_consumptions
    BEGIN SELECT RAISE(ABORT, 'recovery evidence is append-only'); END;
  CREATE TRIGGER recovery_no_delete BEFORE DELETE ON recovery_consumptions
    BEGIN SELECT RAISE(ABORT, 'recovery evidence is append-only'); END;`);
  const ledger = Object.create(Ledger.prototype);
  ledger.db = db; ledger.databasePath = filename;
  Object.freeze(ledger); // A fixture handle cannot be retargeted to another DB.
  const handle = Object.freeze({fixtureOnly: true});
  const context = {root: 'G0', endpoint: null, epochId: null, epochFence: null};
  const policy = {ownerPublicKey: null, expectedEndpoint: null, ttlSeconds: 7200};
  stores.set(handle, {ledger, context, policy, closed: false, live:false});
  let second = null;
  return {handle, ledger, context, policy,
    // Tests use this second connection solely to prove SQLite writer exclusion.
    contentionConnection() {
      need(directory && !second, 'FILE_FIXTURE_REQUIRED');
      second = new DatabaseSync(filename, {allowExtension: false, timeout: 10});
      return second;
    },
    close() {
      stores.get(handle).closed = true;
      second?.close(); db.close();
      if (directory) rmSync(directory, {recursive: true});
    }
  };
}

function signedInputs(s, options) {
  const {ledger: l, context: c, policy} = s;
  const now = s.live ? s.now : isoMillis(options.now);
  need(Number.isFinite(now), 'CLOCK_INVALID');
  need(l.verifyChain().valid, 'LEDGER_CHAIN_INVALID');
  const epoch = l.currentEpoch();
  const root = l.row('SELECT * FROM roots WHERE root_id = ?', c.root);
  need(c.root === 'G0', 'CALLER_NOT_G0');
  need(c.endpoint === policy.expectedEndpoint &&
    /^agentastic:\/\/[A-F0-9-]{36}\/[A-F0-9-]{36}\/G0$/.test(c.endpoint ?? '') &&
    root?.endpoint_subject === c.endpoint, 'CONCRETE_ENDPOINT_MISMATCH');
  need(epoch && c.epochId === epoch.epoch_id && c.epochFence === Number(epoch.fence) &&
    root.current_epoch_id === epoch.epoch_id, 'EPOCH_FENCE_MISMATCH');
  need(root.status === 'ATTESTED' && now >= isoMillis(root.last_attested_at) &&
    now - isoMillis(root.last_attested_at) < 3600000, 'G0_NOT_CURRENT');
  const req = l.row('SELECT * FROM owner_requests WHERE request_id = ?', options.requestId);
  const auth = l.row('SELECT * FROM owner_authorizations WHERE authorization_id = ?', options.authorizationId);
  need(req && auth, 'SIGNED_AUTHORIZATION_MISSING');
  let payload, seal;
  try { payload = json(req.payload_json); seal = json(auth.authorization_payload_json); }
  catch { throw new RecoveryMiss('SIGNED_JSON_INVALID'); }
  need(req.payload_json === cj(payload) && sha256(req.payload_json) === req.payload_digest,
    'REQUEST_CANONICAL_DIGEST_MISMATCH');
  need(auth.authorization_payload_json === cj(seal) &&
    sha256(auth.authorization_payload_json) === auth.authorization_digest, 'AUTH_CANONICAL_DIGEST_MISMATCH');
  need(req.status === 'APPROVED' && auth.decision === 'APPROVE' &&
    seal.decision === 'APPROVE', 'APPROVAL_MISSING_OR_REJECTED');
  need(auth.request_id === req.request_id && seal.request_id === req.request_id &&
    seal.request_digest === req.payload_digest && seal.scope === auth.scope &&
    seal.reason === auth.reason && seal.created_at === auth.created_at &&
    seal.expires_at === auth.expires_at && req.decided_at === auth.created_at,
    'AUTH_REQUEST_BINDING_MISMATCH');
  need(['owner_cli', 'request'].includes(auth.scope), 'AUTH_SCOPE_UNSUPPORTED');
  need(isoMillis(req.created_at) <= isoMillis(auth.created_at) &&
    isoMillis(auth.created_at) <= now &&
    (auth.expires_at === null || now < isoMillis(auth.expires_at)), 'AUTH_TIME_INVALID_OR_EXPIRED');
  need(typeof policy.ownerPublicKey === 'string' && auth.key_id === sha256(policy.ownerPublicKey) &&
    OwnerSigner.verify({payload_json: auth.authorization_payload_json,
      signature_b64: auth.signature_b64, public_key_pem: policy.ownerPublicKey}), 'OWNER_SIGNATURE_INVALID');
  need(req.request_type === 'CUSTODY_RECOVERY' && req.subject_type === 'task' &&
    req.subject_id === payload.task_id && payload.requested_holder === 'G0' &&
    payload.decisionRequested === 'RECOVER_EXISTING_G0_M06_ADMISSION_TASK_ONLY', 'RECOVERY_SUBJECT_OR_HOLDER_MISMATCH');
  need(payload.preserve?.path1Hold === true && payload.preserve?.engineStartAuthorized === false &&
    payload.preserve?.providerStartAuthorized === false && payload.preserve?.generationAuthorized === false &&
    payload.preserve?.runtimeStop === 'STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED', 'EFFECT_CEILING_MISMATCH');
  const events = l.rows('SELECT * FROM ledger_events ORDER BY seq');
  // Hash-chain integrity does not itself establish valid JSON. Validate the
  // entire sequence, including events beyond an early successful Array.find.
  for (const e of events) json(e.payload_json, 'EVENT_JSON_INVALID');
  const approval = events.find(e => {
    const p = json(e.payload_json);
    return e.actor === 'OWNER' && e.event_type === 'OWNER_APPROVED' &&
      e.subject_type === 'task' && e.subject_id === req.subject_id &&
      p.request_id === req.request_id && p.authorization_id === auth.authorization_id &&
      p.authorization_digest === auth.authorization_digest && p.request_type === req.request_type &&
      p.scope === auth.scope;
  });
  need(approval, 'OWNER_APPROVAL_EVENT_MISSING');
  const anchor = payload.observedLedgerHead;
  const anchorEvent = events.find(e => Number(e.seq) === anchor?.head_seq);
  need(anchor?.valid === true && anchorEvent?.event_hash === anchor.head_hash &&
    Number(anchorEvent.seq) < Number(approval.seq), 'SIGNED_ANCESTRY_ANCHOR_MISMATCH');
  const ids = payload.rca?.expiredTokenIds;
  need(Array.isArray(ids) && ids.length === 55 && ids.length === payload.rca?.custodyTokenCount &&
    ids.every(x => typeof x === 'string' && x.startsWith('ct_')) &&
    new Set(ids).size === ids.length, 'EXACT_SIGNED_TOKEN_SET_INVALID');
  return {now, req, auth, payload, events, ids, epoch, anchorEvent};
}

function plan(s, signed) {
  const {ledger: l, policy} = s;
  const {now, req, auth, payload, events, ids, epoch, anchorEvent} = signed;
  const task = l.row(`SELECT t.*, w.status AS wave_status, o.status AS order_status,
    f.status AS workflow_status, f.workflow_id, n.status AS lane_status
    FROM tasks t JOIN waves w USING(wave_id) JOIN work_orders o USING(work_order_id)
    JOIN workflows f USING(workflow_id) JOIN lanes n ON n.lane_id=t.lane_id WHERE t.task_id=?`, payload.task_id);
  need(task && task.workflow_id === payload.workflow_id && task.preferred_root === 'G0', 'TASK_BINDING_MISMATCH');
  need(task.status === 'CLAIMED' && !task.owner_hold && task.heartbeat_at === null &&
    task.result_publication_id === null && ['APPROVED','ACTIVE'].includes(task.workflow_status) &&
    ['APPROVED','ACTIVE'].includes(task.order_status) && task.wave_status === 'ACTIVE' &&
    ['OPEN','ACTIVE'].includes(task.lane_status), 'TASK_NOT_RECOVERABLE_OR_HELD');
  need(!l.row('SELECT 1 FROM publications WHERE task_id=?', task.task_id), 'PRIOR_EFFECTS_UNKNOWN');
  const permitted = new Set(['CUSTODY_OWNER_REQUESTED','CUSTODY_OFFERED','OWNER_APPROVED','OWNER_REQUESTED']);
  need(events.filter(e => e.subject_type === 'task' && e.subject_id === task.task_id)
    .every(e => permitted.has(e.event_type)), 'PRIOR_EFFECTS_UNKNOWN');
  const tokens = ids.map(tokenId => l.row('SELECT * FROM custody_tokens WHERE token_id=?', tokenId));
  need(tokens.every(Boolean), 'SIGNED_TOKEN_MISSING');
  const active = l.rows("SELECT * FROM custody_tokens WHERE state IN ('OFFERED','ACCEPTED','STALE')");
  need(same(sorted(active.filter(t => t.task_id === task.task_id).map(t => t.token_id)), sorted(ids)), 'TASK_TOKEN_SET_CHANGED');
  const scopes = l.rows('SELECT resource,mode FROM task_scopes WHERE task_id=?', task.task_id);
  need(same(sorted(scopes.map(scopeKey)), sorted(tokens.map(scopeKey))), 'TASK_SCOPES_CHANGED');
  for (const token of tokens) {
    need(token.holder_root === 'G0' && token.task_id === task.task_id && token.epoch_id === epoch.epoch_id,
      'TOKEN_HOLDER_TASK_EPOCH_CHANGED');
    need(token.resource === normalized(token.resource), 'RESOURCE_NOT_NORMALIZED');
    need(token.state === 'ACCEPTED' && token.released_at === null &&
      isoMillis(token.expires_at) <= now, 'TOKEN_NOT_EXPIRED_ACCEPTED');
    const offer = events.find(e => {
      const p = json(e.payload_json);
      return Number(e.seq) <= Number(anchorEvent.seq) && e.actor === 'G0' &&
        e.event_type === 'CUSTODY_OFFERED' && e.subject_id === task.task_id &&
        p.epoch_id === token.epoch_id && p.expires_at === token.expires_at &&
        isoMillis(token.issued_at) <= isoMillis(e.occurred_at) &&
        isoMillis(e.occurred_at) - isoMillis(token.issued_at) <= 10000 &&
        p.tokens?.some(t => t.token_id === token.token_id &&
          t.resource === token.resource && t.mode === token.mode && Number(t.fence) === Number(token.fence));
    });
    const accept = events.find(e => {
      const p = json(e.payload_json);
      return Number(e.seq) <= Number(anchorEvent.seq) && e.actor === 'G0' &&
        e.event_type === 'CUSTODY_ACCEPTED' &&
        isoMillis(token.accepted_at) <= isoMillis(e.occurred_at) &&
        isoMillis(e.occurred_at) - isoMillis(token.accepted_at) <= 10000 &&
        p.acceptance_subject === token.acceptance_subject && p.accepted?.some(t =>
          t.token_id === token.token_id && t.resource === token.resource && t.mode === token.mode &&
          Number(t.fence) === Number(token.fence));
    });
    need(offer && accept && Number(accept.seq) > Number(offer.seq) &&
      isoMillis(token.accepted_at) >= isoMillis(offer.occurred_at) &&
      isoMillis(token.accepted_at) < isoMillis(token.expires_at), 'TOKEN_HISTORY_BINDING_MISMATCH');
    need(!active.some(other => !ids.includes(other.token_id) &&
      resourcesOverlap(token.resource, other.resource) && modesConflict(token.mode, other.mode)), 'CUSTODY_CONFLICT');
  }
  need(Number.isInteger(policy.ttlSeconds) && policy.ttlSeconds > 0 && policy.ttlSeconds <= 7200,
    'TTL_OUT_OF_BOUNDS');
  const maxFence = Number(l.row(`SELECT MAX(fence) AS f FROM (
    SELECT fence FROM custody_tokens UNION ALL SELECT fence FROM handshakes UNION ALL SELECT fence FROM epochs)`).f ?? 0);
  need(Number(l.getMeta('next_fence')) >= maxFence, 'FENCE_COUNTER_BEHIND');
  const body = {requestId: req.request_id, authorizationId: auth.authorization_id,
    authorizationDigest: auth.authorization_digest, requestDigest: req.payload_digest,
    taskId: task.task_id, holder: 'G0', epoch, endpoint: s.context.endpoint,
    ledgerHead: l.head(), tokens, scopes, taskUpdatedAt: task.updated_at,
    ttlSeconds: policy.ttlSeconds, effect: 'REVOKE_EXACT_EXPIRED_BATCH_AND_OFFER_SAME_SCOPES_NO_ACCEPT'};
  return {body, digest: sha256(cj(body)), task};
}

export function recover(handle, options = {}) {
  const s = stores.get(handle);
  need(s && !s.closed, 'AUTHENTICATED_OR_FIXTURE_HANDLE_REQUIRED');
  need(options.mode === undefined || (s.live ? ['plan',...(s.allowApply?['apply']:[])] : ['plan','apply-fixture']).includes(options.mode), 'MODE_NOT_AUTHORIZED');
  if(s.live) need(options.requestId===P.requestId && options.authorizationId===P.authorizationId, 'EXACT_RECOVERY_IDS_REQUIRED');
  try { return s.ledger.transaction(() => {
    if(s.live) {
      s.now=wallNow();
      need(!Object.hasOwn(options,'now') && !Object.hasOwn(options,'fixtureFault'),'LIVE_CALLER_CLOCK_OR_FAULT_FORBIDDEN');
      const identity=authenticateOwnG0Process();
      need(identity.endpoint===s.context.endpoint,'LIVE_PROCESS_IDENTITY_DRIFT');
      s.authority=verifyLiveGates(s.ledger,{...s.liveBindings,publicKey:s.policy.ownerPublicKey,now:s.now});
    }
    const signed = signedInputs(s, options);
    const l = s.ledger;
    const tableExists=l.row("SELECT 1 FROM sqlite_master WHERE type='table' AND name='recovery_consumptions'");
    const prior = tableExists ? l.row('SELECT * FROM recovery_consumptions WHERE authorization_id=? OR request_id=?',
      signed.auth.authorization_id, signed.req.request_id) : null;
    if (prior) {
      need(prior.authorization_id === signed.auth.authorization_id &&
        prior.request_digest === signed.req.payload_digest &&
        sha256(prior.result_json) === prior.result_digest, 'CONSUMPTION_BINDING_MISMATCH');
      const result = json(prior.result_json);
      const e = l.row('SELECT * FROM ledger_events WHERE seq=?', result.evidence.seq);
      const offerEvent = l.row('SELECT * FROM ledger_events WHERE seq=?',result.offerEvidence.seq);
      need(sha256(cj(result.body)) === result.bodyDigest && e?.event_hash === result.evidence.event_hash &&
        same(json(e.payload_json), {...result.body,resultDigest:result.bodyDigest}) &&
        offerEvent?.event_hash === result.offerEvidence.event_hash, 'CONSUMPTION_EVENT_MISMATCH');
      return {state: 'ALREADY_CONSUMED', result};
    }
    const p = plan(s, signed);
    if (!['apply-fixture','apply'].includes(options.mode)) return {state: 'PLAN_ONLY', plan: p.body, planDigest: p.digest};
    need(options.expectedPlanDigest === p.digest, 'COMPARE_AND_SWAP_PLAN_CHANGED');
    if(s.live) ensureConsumptionSchema(l.db);
    const at = new Date(signed.now).toISOString();
    const expiresAt = new Date(signed.now + p.body.ttlSeconds * 1000).toISOString();
    for (const token of p.body.tokens) {
      const changed = l.db.prepare(`UPDATE custody_tokens SET state='REVOKED', released_at=?
        WHERE token_id=? AND task_id=? AND holder_root='G0' AND state='ACCEPTED'
        AND fence=? AND epoch_id=? AND resource=? AND mode=? AND expires_at=? AND released_at IS NULL`)
        .run(at, token.token_id, token.task_id, token.fence, token.epoch_id, token.resource, token.mode, token.expires_at);
      need(Number(changed.changes) === 1, 'TOKEN_COMPARE_AND_SWAP_FAILED');
    }
    if (options.fixtureFault === 'after-revoke') throw new RecoveryMiss('FIXTURE_CRASH_AFTER_REVOKE');
    const replacement = p.body.tokens.map(token => {
      const out = {token_id: id('ct'), task_id: p.body.taskId, holder_root: 'G0', resource: token.resource,
        mode: token.mode, epoch_id: signed.epoch.epoch_id, fence: l.nextFence(), state: 'OFFERED',
        issued_at: at, expires_at: expiresAt, replaces: token.token_id};
      l.db.prepare(`INSERT INTO custody_tokens(token_id,task_id,holder_root,resource,mode,state,epoch_id,fence,issued_at,expires_at)
        VALUES(?,?,?,?,?,'OFFERED',?,?,?,?)`).run(out.token_id,out.task_id,out.holder_root,out.resource,out.mode,
          out.epoch_id,out.fence,out.issued_at,out.expires_at);
      return out;
    });
    const changed = l.db.prepare(`UPDATE tasks SET status='CUSTODY_OFFERED', updated_at=?
      WHERE task_id=? AND status='CLAIMED' AND updated_at=? AND owner_hold=0 AND result_publication_id IS NULL`)
      .run(at,p.body.taskId,p.task.updated_at);
    need(Number(changed.changes) === 1, 'TASK_COMPARE_AND_SWAP_FAILED');
    const body = {requestId: signed.req.request_id, authorizationId: signed.auth.authorization_id,
      requestDigest: signed.req.payload_digest, authorizationDigest: signed.auth.authorization_digest,
      planDigest: p.digest, taskId: p.body.taskId, epoch: signed.epoch, callerEndpoint: s.context.endpoint,
      revoked: p.body.tokens.map(t => t.token_id), offered: replacement, expiresAt,
      mode: s.live ? 'SIGNED_G0_ONE_TIME_RECOVERY_NOT_ADMISSION' : 'OFFLINE_FIXTURE_ONLY',
      ...(s.live ? {liveAuthority:s.authority} : {}), autoAccepted: false, engineStarted: false, path1Hold: true};
    const bodyDigest = sha256(cj(body));
    const evidence = l.appendEvent({actor:'G0',eventType:'CUSTODY_RECOVERY_RECONCILED',
      subjectType:'task',subjectId:p.body.taskId,payload:{...body,resultDigest:bodyDigest}});
    const offerEvidence = l.appendEvent({actor:'G0',eventType:'CUSTODY_OFFERED',subjectType:'task',
      subjectId:p.body.taskId,payload:{tokens:replacement,epoch_id:signed.epoch.epoch_id,expires_at:expiresAt,
        recovery_from_request_id:signed.req.request_id,holder_root:'G0'}});
    const result = {body,bodyDigest,evidence,offerEvidence};
    const bytes = cj(result);
    l.db.prepare(`INSERT INTO recovery_consumptions VALUES(?,?,?,?,?)`).run(signed.auth.authorization_id,
      signed.req.request_id,signed.req.payload_digest,bytes,sha256(bytes));
    if (options.fixtureFault === 'before-commit') throw new RecoveryMiss('FIXTURE_CRASH_BEFORE_COMMIT');
    need(l.verifyChain().valid, 'OUTPUT_EVENT_CHAIN_INVALID');
    if(s.live) need(wallNow()>=signed.now && wallNow()-signed.now<5000,'TRUSTED_CLOCK_OR_TRANSACTION_WINDOW_DRIFT');
    return {state:s.live?'RECOVERED_OFFERED_NOT_ADMITTED':'FIXTURE_RECOVERED_NOT_ADMITTED',result};
  }); } catch(e) { throw typed(e); }
}

function normalized(resource) {
  try { return normalizeResource(resource); } catch { throw new RecoveryMiss('RESOURCE_NOT_NORMALIZED'); }
}
function ensureConsumptionSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS recovery_consumptions (
    authorization_id TEXT PRIMARY KEY REFERENCES owner_authorizations(authorization_id),
    request_id TEXT NOT NULL UNIQUE REFERENCES owner_requests(request_id),
    request_digest TEXT NOT NULL, result_json TEXT NOT NULL, result_digest TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS recovery_no_update BEFORE UPDATE ON recovery_consumptions
      BEGIN SELECT RAISE(ABORT, 'recovery evidence is append-only'); END;
    CREATE TRIGGER IF NOT EXISTS recovery_no_delete BEFORE DELETE ON recovery_consumptions
      BEGIN SELECT RAISE(ABORT, 'recovery evidence is append-only'); END;`);
}
// No caller-provided Ledger, root, clock, database, key or target. This is the
// ONLY live handle factory. C0/A0 fixture runners cannot call it in their sandbox.
export function openAuthenticatedLive(options={}) {
  need(Object.keys(options).every(k=>['apply','manifestDigest','auditPublicationId'].includes(k)), 'LIVE_ARGUMENT_NOT_ALLOWED');
  need(options.apply===undefined || typeof options.apply==='boolean','LIVE_APPLY_FLAG_INVALID');
  authenticateOwnG0Process();
  verifyManifest(options.manifestDigest);
  for(const path of [DB,PUBLIC_KEY]) {
    const st=statSync(path);
    need(realpathSync(path)===path && st.isFile() && st.uid===process.getuid() && !(st.mode & 0o022),'LIVE_PATH_OWNER_OR_MODE_INVALID');
  }
  const publicKey=readFileSync(PUBLIC_KEY,'utf8');
  need(sha256(publicKey)===P.keyDigest,'PINNED_OWNER_PUBLIC_KEY_MISMATCH');
  // No constructor migrations, bootstrap, key ensure, private material or arbitrary DB path.
  const db=new DatabaseSync(DB,{readOnly:!options.apply,allowExtension:false,timeout:5000});
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
    need(Number(db.prepare('PRAGMA busy_timeout').get().timeout)===5000,'LIVE_BUSY_TIMEOUT_NOT_5000');
    const ledger=Object.create(Ledger.prototype); ledger.db=db;ledger.databasePath=DB;
    ledger.transaction=function(fn) { db.exec(options.apply?'BEGIN IMMEDIATE':'BEGIN');try{const r=fn();db.exec('COMMIT');return r;}catch(e){db.exec('ROLLBACK');throw e;} };
    Object.freeze(ledger);
    const epoch=ledger.currentEpoch();
    const handle=Object.freeze({authenticatedLive:true});
    const state={ledger,closed:false,live:true,allowApply:!!options.apply,
      context:{root:'G0',endpoint:P.endpoint,epochId:epoch?.epoch_id,epochFence:Number(epoch?.fence)},
      policy:{ownerPublicKey:publicKey,expectedEndpoint:P.endpoint,ttlSeconds:7200},
      liveBindings:{manifestDigest:options.manifestDigest,auditPublicationId:options.auditPublicationId}};
    stores.set(handle,state);
    return Object.freeze({handle,close(){state.closed=true;db.close();}});
  } catch(e) { db.close();throw typed(e); }
}
