import path from 'node:path';
import { canonical, parseStrict } from '../agng-cerg-perimeter-v1.0.0/src/canonical.mjs';
import { need, readExact, sha, repoRoot } from '../agng-cerg-perimeter-obsidian-writer-v1.0.0/src/integrity.mjs';
import { literal, hostFacts, resources, validateBudget, validateBinding, callStorage } from '../agng-cerg-perimeter-obsidian-writer-v1.0.0/src/writer.mjs';

const STATUS = 'PROPOSED_NOT_CANONICAL_NOT_APPROVED';
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const keys = (o, names) => need(o && !Array.isArray(o) && Object.keys(o).sort().join('|') === names.sort().join('|'), 'SHAPE');
const load = ref => parseStrict(readExact(ref));
const refAt = (r, hash = 'sha256') => ({path: path.resolve(repoRoot, r.path), sha256:r[hash], bytes:r.bytes});
const match = (a,b) => need(a.path === b.path && a.sha256 === b.sha256 && a.bytes === b.bytes, 'RECORD_JOIN');
const windowOpen = v => need(typeof v === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(v) && Date.parse(v) > Date.now()+30000, 'EXECUTION_WINDOW_HOLD');

export function validateRecords(r, c, a, g, i, contract) {
  need(c.schema === 'agng.sector13.b8-candidate-v3.v1' && c.status === STATUS && c.sourceLocalOnly === true && c.canonicalTruthClaimed === false, 'CANDIDATE_CLASS');
  for (const x of [c,a,g,i]) need(x.run_id === r.runId, 'RUN_JOIN');
  need(a.documentClass === 'M_A0_S13_B8_DESIGNATED_SUCCESSOR_AUDIT' && a.DECISION === 'PASS', 'AUDIT_REQUIRED');
  match(refAt(a.subject), r.candidate);
  match(refAt(a.auditContract), r.auditContract);
  need(contract && typeof contract === 'object', 'AUDIT_CONTRACT');
  need(g.schema === 'agng.sector13.mg0-b8-candidate-v3-g0-registration.v1' &&
    g.legalRoot === 'G0' && g.terminal === 'G0_REGISTERED_PROPOSED_NOT_CANONICAL_NOT_APPROVED' &&
    g.g0_register_candidate === true && g.stubMockOrSubstitutePathUsed === false && g.green === false && g.live === false, 'REAL_REGISTRATION_REQUIRED');
  match(refAt(g.candidate),r.candidate); match(refAt(g.audit),r.audit);
  need(i.documentClass === 'M_C0_S13_B8_G0_CANDIDATE_REGISTRATION_INGEST' &&
    i.status === 'B8_EXACT_AUDITED_CANDIDATE_G0_REGISTRATION_INGESTED' &&
    i.durableReadback?.exactCandidateRows === 1, 'INGEST_REQUIRED');
  match(refAt(i.registration),r.registration);
  match(refAt(i.candidate,'fileSha256'),r.candidate); match(refAt(i.designatedAudit,'fileSha256'),r.audit);
  for (const [actual, expected] of [[sha(canonical(c)),g.candidate.canonical_digest],
    [sha(canonical(a)),g.audit.canonical_digest]]) need(actual === expected, 'CANONICAL_DIGEST');
  for (const row of [g.durableRow, i.durableReadback.row]) need(row.run_id === r.runId &&
    row.candidate_digest === g.candidate.canonical_digest && row.audit_digest === g.audit.canonical_digest && row.status === STATUS, 'DURABLE_ROW_JOIN');
  match(refAt(c.source),r.source); match(refAt(i.source),r.source);
}

export function validateCitations(c, source) {
  need(typeof c.answer === 'string' && c.answer.trim().length >= 32 &&
    typeof c.limitations === 'string' && c.limitations.trim().length >= 16, 'SUBSTANCE');
  need(Array.isArray(c.claims) && c.claims.length > 0 && c.claims.length <= 100, 'CLAIMS');
  const ids = new Set();
  for(const claim of c.claims) {
    need(ID.test(claim.claim_id) && !ids.has(claim.claim_id) && typeof claim.text === 'string' && claim.text.length >= 8, 'CLAIM'); ids.add(claim.claim_id);
    need(Array.isArray(claim.citations) && claim.citations.length > 0 && claim.citations.length <= 100, 'CITATIONS');
    need(!(claim.evidenceClass !== undefined && claim.evidence_class !== undefined && claim.evidenceClass !== claim.evidence_class), 'CLASS_CONFLICT');
    for(const x of claim.citations) {
      need(x.offset_unit === 'UTF8_BYTE' && Number.isSafeInteger(x.start_offset) && Number.isSafeInteger(x.end_offset) && x.start_offset >= 0 && x.end_offset > x.start_offset && x.end_offset <= source.length, 'SPAN');
      need(x.relative_path === path.basename(c.source.path) && sha(source.subarray(x.start_offset,x.end_offset)) === x.text_digest, 'CITATION_DIGEST');
      const start = source.subarray(0,x.start_offset).toString('utf8').split('\n').length;
      const end = source.subarray(0,x.end_offset-1).toString('utf8').split('\n').length;
      need(x.start_line === start && x.end_line === end, 'CITATION_LINES');
    }
  }
}

export function renderRecord(c,r) {
  const parts = ['# CERG historical registered-record projection',
    'REBUILDABLE_HUMAN_VIEW. Historical B8 record, not a completed current v2.7 run. Not canon, truth approval, GREEN or LIVE.',
    'Run: '+literal(r.runId), 'Historical candidate status: '+STATUS,
    '## Answer',literal(c.answer),'## Limitations',literal(c.limitations),'## Claims'];
  for(const claim of c.claims) parts.push('### '+literal(claim.claim_id),literal(claim.text),
    'Evidence class: '+(claim.evidenceClass !== undefined ? literal(claim.evidenceClass) : claim.evidence_class !== undefined ? literal(claim.evidence_class) : 'NOT_SUPPLIED_BY_CANDIDATE'),
    'Epistemic status: '+(claim.epistemic_status === undefined ? 'NOT_SUPPLIED_BY_CANDIDATE' : literal(claim.epistemic_status)),
    'Exact claim record: '+literal(canonical(claim)));
  parts.push('## Original candidate record (literal, complete)',
    'Creation-time audit/registration flags remain unchanged; later audit and registration are separate referenced records.',literal(canonical(c)),'## Provenance');
  for(const k of ['candidate','audit','auditContract','registration','ingest','source']) parts.push(k+': '+literal(canonical(r[k])));
  const content = parts.join('\n\n')+'\n', contentSha256 = sha(content);
  const output = '# Projection metadata\n\nschema: cerg.obsidian-registered-record-projection.v1\n\nprojection_id: '+r.tenantId+'.'+r.requestId+'\n\ncontent_sha256: '+contentSha256+'\n\nEncoding: CERG_ESCAPED_MARKDOWN_V1; content hash covers bytes after separator. No executable frontmatter.\n\n---\n\n'+content;
  need(Buffer.byteLength(output) <= r.policy.maxOutputBytes,'OUTPUT_BUDGET');
  return {output,outputSha256:sha(output),contentSha256};
}

export function prepare(r) {
  keys(r,['schema','tenantId','requestId','runId','expectedHost','expectedBoot','expiresAt','binding','candidate','audit','auditContract','registration','ingest','source','ownerReference','policy']);
  need(r.schema === 'cerg.perimeter.registered-record-request.v1' && r.tenantId === 'owner-local','REQUEST_SCHEMA_OR_TENANT');
  for(const k of ['requestId','runId']) need(typeof r[k] === 'string' && ID.test(r[k]),'REQUEST_ID');
  const facts = hostFacts(); need(facts.host === r.expectedHost && facts.boot === r.expectedBoot,'HOST_BOOT_MISMATCH'); windowOpen(r.expiresAt);
  const binding = load(r.binding), target = validateBinding(binding,facts);
  const owner = load(r.ownerReference);
  need(owner.schema === 'capp0.owner-direct-canary-instruction.v1' && owner.scope === 'ONE_LOCAL_HISTORICAL_REGISTERED_RECORD_PROJECTION' && owner.requestId === r.requestId && owner.newAuthorityMinted === false,'OWNER_SCOPE');
  match(owner.candidate,r.candidate); match(owner.targetBinding,r.binding);
  const measured = resources(target.path); validateBudget(r.policy,measured);
  need(r.policy.maxOutputBytes <= 65536 && r.policy.minFreeMemoryBytes >= 134217728 && r.policy.minFreeDiskBytes >= 67108864,'CANARY_BUDGET');
  const c=load(r.candidate),a=load(r.audit),g=load(r.registration),i=load(r.ingest),contract=load(r.auditContract);
  need(r.source.path.startsWith(repoRoot+'/CERG-R(ASe)LDLOMLAN SOURCE/'),'SOURCE_ROOT');
  const source=readExact(r.source); validateRecords(r,c,a,g,i,contract); validateCitations(c,source);
  const supplementary=[refAt(i.durableReadback.transactionLog),refAt(i.durableReadback.parquetPart),
    refAt(i.ownerAuthorization),refAt(i.writerLease),refAt(i.custodyBind)];
  // Historical custody proves the past event only; it is NOT consumed or reused.
  const consumed=refAt(g.consumption); consumed.bytes=readExactSizeNotAvailable(g.consumption.path);
  supplementary.push(consumed);
  for(const ref of supplementary) readExact(ref);
  const rendered=renderRecord(c,r);
  const intent={schema:'cerg.perimeter.registered-record-intent.v1',request:r,supplementary,
    inputKind:'HISTORICAL_G0_REGISTERED_B8_RECORD',coreResultInvoked:false,outputSha256:rendered.outputSha256,contentSha256:rendered.contentSha256};
  const intentBytes=canonical(intent);
  return {request:r,target,measured,supplementary,intentBytes,intentSha256:sha(intentBytes),...rendered};
}

// The consumption hash is already frozen by both G0 and C0; use C0's referenced
// digest and current bounded size, then verify the bytes through readExact.
import fs from 'node:fs';
function readExactSizeNotAvailable(p) { return fs.lstatSync(path.resolve(repoRoot,p)).size; }

export function execute(p,approvalRef,act=false) {
  let approval;
  if(act) {
    approval=load(approvalRef);
    keys(approval,['schema','decision','intentSha256','tenantId','requestId','expiresAt','ownerReference']);
    need(approval.schema === 'cerg.perimeter.registered-record-approval.v1' && approval.decision === 'AUTHORIZE_ONE_LOCAL_PROJECTION' && approval.intentSha256 === p.intentSha256 && approval.tenantId === p.request.tenantId && approval.requestId === p.request.requestId,'EXACT_APPROVAL_REQUIRED');
    match(approval.ownerReference,p.request.ownerReference); readExact(approval.ownerReference); windowOpen(approval.expiresAt);
  }
  // Reconstruct from exact inputs immediately before the private descriptor sink.
  const fresh=prepare(p.request); need(fresh.intentSha256 === p.intentSha256,'INTENT_DRIFT');
  const receipt={schema:'cerg.perimeter.registered-record-canary-execution.v1',status:'PROJECTION_WRITTEN_AUDIT_PENDING',
    tenantId:p.request.tenantId,requestId:p.request.requestId,runId:p.request.runId,inputKind:'HISTORICAL_G0_REGISTERED_B8_RECORD',
    request:p.request,approval:approvalRef??null,intentSha256:p.intentSha256,outputSha256:p.outputSha256,contentSha256:p.contentSha256,
    outputBytes:Buffer.byteLength(p.output),coreResultInvoked:false,perimeterAudit:'M_A0_PENDING',sourceWrites:0,coreWrites:0,
    modelCalls:0,providerRequests:0,registrationWrites:0,activationChanges:0,green:false,live:false};
  return {...callStorage({mode:act?'apply':'inspect',target:p.target,
    slot:sha(canonical([p.request.tenantId,p.request.requestId])),intent:p.intentBytes,note:p.output,receipt:canonical(receipt),
    expiresAtMs:Math.min(Date.parse(p.request.expiresAt),approval?Date.parse(approval.expiresAt):Infinity)}),
    intentSha256:p.intentSha256,outputSha256:p.outputSha256,contentSha256:p.contentSha256,outputBytes:Buffer.byteLength(p.output),resourceMeasurement:fresh.measured};
}
