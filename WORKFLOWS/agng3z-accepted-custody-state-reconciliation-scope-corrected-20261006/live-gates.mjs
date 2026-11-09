import {readFileSync,realpathSync,statSync} from 'node:fs';
import {resolve,relative,isAbsolute} from 'node:path';
import {OwnerSigner} from '../aen-triad-mcp-workflow/src/owner-key.js';
import {canonicalJson as cj,sha256,normalizeResource} from '../aen-triad-mcp-workflow/src/util.js';
import {need,json} from './common.mjs';
import {BASE,HOME,P} from './policy.mjs';
const eq=(a,b)=>cj(a)===cj(b);
const scopes=a=>a.map(x=>cj({resource:x.resource,mode:x.mode})).sort();
export function pinnedFile(path,digest) {
  need(/^[a-f0-9]{64}$/.test(digest??''),'FILE_DIGEST_REQUIRED');
  need(realpathSync(path)===path && statSync(path).isFile(),'PINNED_FILE_PATH_DRIFT');
  const bytes=readFileSync(path); need(sha256(bytes)===digest,'FILE_DIGEST_MISMATCH');return bytes;
}
export function containedFile(parent,path) {
  const rel=relative(parent,path);
  need(rel && !isAbsolute(rel) && rel!=='..' && !rel.startsWith('../') && resolve(parent,rel)===path,'EVIDENCE_PATH_OUTSIDE_SCOPE');
  need(realpathSync(path)===path,'EVIDENCE_SYMLINK_FORBIDDEN');return path;
}
export function verifyManifest(expectedDigest) {
  need(P.moduleHome===HOME && realpathSync(HOME)===HOME,'ADAPTER_HOME_DRIFT');
  const raw=pinnedFile(HOME+'/MANIFEST.v1.json',expectedDigest);const m=json(raw);
  need(readFileSync(HOME+'/MANIFEST.v1.json.sha256','utf8').trim().split(/\s+/)[0]===expectedDigest,'MANIFEST_SIDECAR_MISMATCH');
  need(m.taskId===P.implementTask && m.workflowId===P.workflow && m.liveApplied===false,'MANIFEST_BINDING_MISMATCH');
  const seen=new Set();
  for(const f of m.files??[]) {
    need(typeof f.path==='string' && !seen.has(f.path),'MANIFEST_DUPLICATE_PATH'); seen.add(f.path);
    const p=containedFile(HOME,resolve(HOME,f.path));const b=pinnedFile(p,f.sha256);
    need(b.length===f.bytes,'MANIFEST_FILE_SIZE_MISMATCH');
  }
  for(const name of ['package.json','reconcile.mjs','common.mjs','live-gates.mjs','process-identity.mjs','policy.mjs','authenticated-live-adapter','live-entry.mjs','predecessors.json','baseline.json'])
    need(seen.has(name),'MANIFEST_RUNTIME_FILE_OMITTED');
  const pins=json(readFileSync(HOME+'/predecessors.json'));
  for(const [rel,digest] of Object.entries(pins))pinnedFile(containedFile(BASE,resolve(BASE,rel)),digest);
  return {digest:expectedDigest,manifest:m};
}
export function verifySignedRequest(l,requestId,digest,type,pub,now) {
  const req=l.row('SELECT * FROM owner_requests WHERE request_id=?',requestId);
  need(req && req.status==='APPROVED' && req.request_type===type,'REQUIRED_OWNER_APPROVAL_ABSENT');
  const body=json(req.payload_json,'OWNER_REQUEST_JSON_INVALID');
  need(cj(body)===req.payload_json && sha256(req.payload_json)===digest && req.payload_digest===digest,'OWNER_REQUEST_PIN_MISMATCH');
  const auths=l.rows("SELECT * FROM owner_authorizations WHERE request_id=? AND decision='APPROVE'",requestId);
  const valid=auths.filter(a=>{
    const s=json(a.authorization_payload_json,'OWNER_AUTH_JSON_INVALID');
    return cj(s)===a.authorization_payload_json && sha256(a.authorization_payload_json)===a.authorization_digest &&
      a.key_id===sha256(pub) && s.request_id===requestId && s.request_digest===digest && s.decision==='APPROVE' &&
      ['owner_cli','request'].includes(a.scope) && s.scope===a.scope && s.reason===a.reason &&
      s.created_at===a.created_at && req.decided_at===a.created_at && s.expires_at===a.expires_at &&
      Date.parse(req.created_at)<=Date.parse(a.created_at) && Date.parse(a.created_at)<=now &&
      (a.expires_at===null || now<Date.parse(a.expires_at)) &&
      OwnerSigner.verify({payload_json:a.authorization_payload_json,signature_b64:a.signature_b64,public_key_pem:pub});
  });
  need(valid.length===1,'UNIQUE_VALID_OWNER_AUTHORIZATION_REQUIRED');const a=valid[0];
  need(l.rows("SELECT * FROM ledger_events WHERE actor='OWNER' AND event_type='OWNER_APPROVED' AND subject_id=?",req.subject_id)
    .some(e=>{const b=json(e.payload_json,'EVENT_JSON_INVALID');return b.request_id===requestId && b.authorization_id===a.authorization_id &&
      b.authorization_digest===a.authorization_digest && b.request_type===type && b.scope===a.scope;}),'OWNER_AUTHORIZATION_EVENT_ABSENT');
  return {request:req,authorization:a,body};
}
export function verifyAuditCapsule(capsule,receipt,manifestDigest,policy=P) {
  const a=capsule?.adapterAudit;
  need(a && a.manifestSha256===manifestDigest && a.decision===policy.auditDecision,'CHANGED_CONTRACT_AUDIT_NOT_PASS');
  need(receipt.decision===policy.auditDecision && receipt.manifestSha256===manifestDigest &&
    receipt.taskId===policy.auditTask && receipt.workflowId===policy.workflow && receipt.auditorRoot==='A0' &&
    Array.isArray(receipt.blockingMissList) && receipt.blockingMissList.length===0 &&
    receipt.liveApplied===false && receipt.productGreen===false && receipt.productLive===false && receipt.path1Hold===true,
    'AUDIT_RECEIPT_BINDING_MISMATCH');
  return a;
}
export function verifyExecutionTask(l,work,now,epoch,policy=P) {
  const t=l.row(`SELECT t.*,w.status wave_status,o.status order_status,f.status workflow_status,f.workflow_id,
    n.status lane_status FROM tasks t JOIN waves w USING(wave_id) JOIN work_orders o USING(work_order_id)
    JOIN workflows f USING(workflow_id) JOIN lanes n ON n.lane_id=t.lane_id WHERE t.task_id=?`,policy.applyTask);
  need(t && t.workflow_id===policy.workflow && t.preferred_root==='G0' && t.status==='RUNNING' && !t.owner_hold &&
    ['ACTIVE','APPROVED'].includes(t.workflow_status) && ['ACTIVE','APPROVED'].includes(t.order_status) &&
    t.wave_status==='ACTIVE' && ['OPEN','ACTIVE'].includes(t.lane_status),'APPLY_TASK_NOT_RUNNING_IN_APPROVED_WORKFLOW');
  const declared=work.work_orders?.flatMap(o=>o.waves?.flatMap(w=>w.tasks??[])??[]).filter(x=>x.key===t.client_task_key)??[];
  need(declared.length===1 && declared[0].preferred_root==='G0','SIGNED_APPLY_TASK_MISSING');
  const ss=l.rows('SELECT resource,mode FROM task_scopes WHERE task_id=?',policy.applyTask);
  need(eq(scopes(ss),scopes(declared[0].scopes)),'SIGNED_APPLY_SCOPES_DRIFT');
  const tokens=l.rows('SELECT * FROM custody_tokens WHERE task_id=? AND state=\'ACCEPTED\'',policy.applyTask);
  need(tokens.length===ss.length && eq(scopes(tokens),scopes(ss)) && tokens.every(x=>
    x.holder_root==='G0' && x.epoch_id===epoch.epoch_id && x.released_at===null && x.accepted_at &&
    Date.parse(x.accepted_at)<=now && now<Date.parse(x.expires_at) && x.resource===normalizeResource(x.resource)),
    'CURRENT_G0_APPLY_CUSTODY_REQUIRED');
  need(ss.some(x=>x.resource==='process:'+HOME+'/authenticated-live-adapter' && x.mode==='EXECUTE'), 'EXACT_ADAPTER_EXECUTE_SCOPE_REQUIRED');
  need(ss.some(x=>x.resource==='aen-task:'+policy.originalTask && x.mode==='CONTROL'),'EXACT_TASK_CONTROL_SCOPE_REQUIRED');
  need(ss.some(x=>x.resource==='fs:'+policy.outputHome && x.mode==='WRITE'), 'EXACT_ADAPTER_OUTPUT_SCOPE_REQUIRED');
  need(l.row('SELECT 1 FROM task_dependencies WHERE task_id=? AND depends_on_task_id=?',policy.applyTask,policy.auditTask),'AUDIT_DEPENDENCY_MISSING');
  const events=l.rows("SELECT * FROM ledger_events WHERE actor='G0'").map(e=>({...e,body:json(e.payload_json,'EVENT_JSON_INVALID')}));
  for(const token of tokens) {
    const matches=x=>x.token_id===token.token_id && x.fence===Number(token.fence) && x.resource===token.resource && x.mode===token.mode;
    const offered=events.find(e=>e.event_type==='CUSTODY_OFFERED' && e.subject_id===policy.applyTask &&
      e.body.epoch_id===epoch.epoch_id && e.body.expires_at===token.expires_at && e.body.tokens?.some(matches));
    const accepted=events.find(e=>e.event_type==='CUSTODY_ACCEPTED' &&
      e.body.acceptance_subject===token.acceptance_subject && e.body.accepted?.some(matches));
    need(offered && accepted && offered.seq<accepted.seq && Date.parse(accepted.occurred_at)<=now &&
      Date.parse(token.accepted_at)<=Date.parse(accepted.occurred_at) && Date.parse(accepted.occurred_at)-Date.parse(token.accepted_at)<10000,
      'APPLY_CUSTODY_EVENT_BINDING_MISSING');
    need(events.some(e=>e.event_type==='TASK_START' && e.subject_id===policy.applyTask && e.seq>accepted.seq &&
      e.body.from==='CLAIMED' && e.body.to==='RUNNING' && Date.parse(e.occurred_at)<=now),'APPLY_START_EVENT_MISSING');
  }
  return tokens.map(x=>({token_id:x.token_id,fence:x.fence,resource:x.resource,mode:x.mode}));
}
export function verifyLiveGates(l,{publicKey,now,manifestDigest,auditPublicationId}, fixtureDependencies) {
  // Only a pure verifier accepts fixtures. The live capability factory never exposes
  // this parameter; no verifier return value is itself a mutation capability.
  const policy=fixtureDependencies?.policy??P;
  const checkManifest=fixtureDependencies?.verifyManifest??verifyManifest;
  const readAudit=fixtureDependencies?.readAudit??(a=>{
    const path=containedFile(P.auditHome,a.receiptPath);
    const raw=pinnedFile(path,a.receiptSha256);
    need(readFileSync(path+'.sha256','utf8').trim().split(/\s+/)[0]===a.receiptSha256,'AUDIT_RECEIPT_SIDECAR_MISMATCH');
    return json(raw,'AUDIT_RECEIPT_JSON_INVALID');
  });
  need(l.verifyChain().valid,'LEDGER_CHAIN_INVALID');
  const epoch=l.currentEpoch();
  checkManifest(manifestDigest);
  for(const e of l.rows('SELECT payload_json FROM ledger_events'))json(e.payload_json,'EVENT_JSON_INVALID');
  const work=verifySignedRequest(l,policy.workRequest,policy.workDigest,'WORK_PACKAGE',publicKey,now);
  need(work.request.subject_id===policy.workflow,'WORKFLOW_AUTHORITY_MISMATCH');
  // LOCAL_HIGH apply custody requires its own Owner allocation.
  const requests=l.rows("SELECT * FROM owner_requests WHERE request_type='CUSTODY_ALLOCATION' AND subject_id=? AND status='APPROVED'",policy.applyTask);
  need(requests.some(r=>{const b=json(r.payload_json);if(b.requested_holder!=='G0'||b.task_id!==policy.applyTask)return false;
    verifySignedRequest(l,r.request_id,r.payload_digest,'CUSTODY_ALLOCATION',publicKey,now);return true;}),'SIGNED_APPLY_CUSTODY_ALLOCATION_REQUIRED');
  const custody=verifyExecutionTask(l,work.body,now,epoch,policy);
  const t=l.row('SELECT * FROM tasks WHERE task_id=?',policy.auditTask);
  const pub=l.row('SELECT * FROM publications WHERE publication_id=?',auditPublicationId);
  need(t?.status==='SUCCEEDED' && t.preferred_root==='A0' && t.result_publication_id===auditPublicationId &&
    pub?.task_id===policy.auditTask && pub.origin_root==='A0' && pub.kind==='TASK_RESULT' &&
    sha256(pub.payload_bytes)===pub.payload_digest,'DESIGNATED_AUDIT_PUBLICATION_NOT_SUCCEEDED');
  const capsule=json(pub.payload_bytes,'AUDIT_PUBLICATION_JSON_INVALID');need(cj(capsule)===pub.payload_bytes,'AUDIT_PUBLICATION_NOT_CANONICAL');
  const a=capsule.adapterAudit;need(a,'AUDIT_CAPSULE_BINDING_ABSENT');
  const receipt=readAudit(a);
  verifyAuditCapsule(capsule,receipt,manifestDigest,policy);
  const ev=l.rows('SELECT * FROM ledger_events WHERE subject_id=?',auditPublicationId);
  need(ev.some(e=>e.actor==='A0' && e.event_type==='PEACH_PUBLISHED' && json(e.payload_json).payload_digest===pub.payload_digest),'AUDIT_PUBLICATION_EVENT_ABSENT');
  for(const recipient of ['C0','G0']) {
    need(l.row("SELECT 1 FROM peach_receipts WHERE publication_id=? AND origin_root='A0' AND recipient_root=? AND stage='VERIFIED_ACCEPTED' AND payload_digest=?",
      auditPublicationId,recipient,pub.payload_digest) && ev.some(e=>e.actor===recipient && e.event_type==='PEACH_VERIFIED_ACCEPTED' &&
      json(e.payload_json).payload_digest===pub.payload_digest),'AUDIT_EXACT_TRANSPORT_QUORUM_MISSING');
  }
  return {workAuthorizationId:work.authorization.authorization_id,workAuthorizationDigest:work.authorization.authorization_digest,manifestDigest,auditPublicationId,
    auditDigest:pub.payload_digest,auditReceiptSha256:a.receiptSha256,custody};
}

