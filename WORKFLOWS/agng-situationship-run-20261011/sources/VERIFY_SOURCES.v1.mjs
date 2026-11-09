import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

// Read-only source-preparation integrity check, never an independent audit.
const root = path.dirname(fileURLToPath(import.meta.url));
const read = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
let checks = 0;
const failures = [];
function check(ok, name) { checks++; if (!ok) failures.push(name); }
const admissions = read('SOURCE_ADMISSIONS.v1.json');
const external = read('EXTERNAL_EXCERPTS.v1.json');
const windows = [...read('SELECTED_WINDOWS.v1.json').windows, ...read('OPERATOR_WINDOW.v1.json').windows];
const coverage = read('COVERAGE_AND_SEARCH.v1.json');
const excluded = read('EXCLUDED_UNRESOLVED.v1.json');
const witnessBytes = new Map();
const currentSourceReadbacks = [];
for (const name of fs.readdirSync(path.join(root, 'witnesses')).sort()) {
  const w = read('witnesses/' + name);
  const b = zlib.gunzipSync(Buffer.from(w.data, 'base64'));
  check(b.length === w.bytes && sha(b) === w.sha256, 'frozen-witness:' + w.witness_id);
  const live = fs.readFileSync(w.original_path);
  check(live.length === w.bytes && sha(live) === w.sha256, 'source-unchanged:' + w.witness_id);
  check(!fs.lstatSync(w.original_path).isSymbolicLink(), 'not-symlink:' + w.witness_id);
  witnessBytes.set(w.witness_id, b);
  currentSourceReadbacks.push({path:w.original_path, bytes:live.length, sha256:sha(live)});
}
const span = (id, revision, unit, start, end) => sha(Buffer.concat([
  Buffer.from('agng.situationship.source-window.v1\0'),
  Buffer.from(JSON.stringify([id, revision, unit, start, end]))
]));
for (const w of windows) {
  const b = witnessBytes.get(w.witness_id);
  check(w.offset_unit === 'UTF8_BYTE' && w.start_inclusive >= 0 && w.end_exclusive <= b.length && w.start_inclusive < w.end_exclusive, 'byte-range:' + w.window_id);
  check(b.subarray(w.start_inclusive, w.end_exclusive).equals(Buffer.from(w.text)), 'exact-window:' + w.window_id);
  check(sha(Buffer.from(w.text)) === w.text_sha256, 'excerpt-hash:' + w.window_id);
  check(sha(b) === w.source_sha256, 'window-revision:' + w.window_id);
  check(span(w.window_id, w.source_sha256, w.offset_unit, w.start_inclusive, w.end_exclusive) === w.span_id, 'span-identity:' + w.window_id);
  check(span(w.window_id, 'changed-revision', w.offset_unit, w.start_inclusive, w.end_exclusive) !== w.span_id, 'revision-negative-control:' + w.window_id);
  check(span(w.window_id, w.source_sha256, 'UTF16_CODE_UNIT', w.start_inclusive, w.end_exclusive) !== w.span_id, 'offset-unit-negative-control:' + w.window_id);
  check(span(w.window_id, w.source_sha256, w.offset_unit, w.start_inclusive + 1, w.end_exclusive) !== w.span_id, 'offset-negative-control:' + w.window_id);
}
const fields = ['source_id','title','author_or_responsible_body','source_type','date_version','location','access_date','provenance_class','classification','scope_of_relevance','exact_passages_used','citation_locator','verification_status','admission_status','notes','sha256','byte_length','edition_translation','rights_access_limits','admitted_by','admission_evidence','admitted_scope','disallowed_uses','supersedes'];
check(new Set(admissions.records.map(r => r.source_id)).size === admissions.records.length, 'unique-source-ids');
for (const r of admissions.records) {
  check(fields.every(k => Object.hasOwn(r,k)), 'required-schema:' + r.source_id);
  check(r.admission_status === 'ADMITTED' && r.admitted_by.startsWith('C0,'), 'scoped-admission:' + r.source_id);
  check(r.admission_evidence.owner_approval_seq === 7738 && r.admission_evidence.write_fence === 4455, 'authority-reference:' + r.source_id);
  check(/^[a-f0-9]{64}$/.test(r.sha256) && Number.isInteger(r.byte_length), 'representation-pin:' + r.source_id);
  for (const p of r.exact_passages_used) {
    if (p.window_id) check(windows.some(w => w.window_id === p.window_id && w.span_id === p.span_id), 'window-resolves:' + r.source_id);
    else check(external.sources.some(e => e.id === p.external_excerpt_id && e.excerpt_sha256 === p.excerpt_sha256 && e.quote === p.short_quote), 'external-resolves:' + r.source_id);
  }
}
for (const e of external.sources) {
  check(e.excerpt_exact_match_after_whitespace_normalization === true, 'external-observed-match:' + e.id);
  check(Buffer.byteLength(e.quote) === e.excerpt_bytes && sha(Buffer.from(e.quote)) === e.excerpt_sha256, 'external-frozen-excerpt:' + e.id);
  check(e.quote.trim().split(/\s+/u).length <= 25, 'quotation-bound:' + e.id);
  check(e.body_stored === false, 'no-full-external-redistribution:' + e.id);
}
check(admissions.records.find(r => r.source_id === 'C04').classification === 'CORPUS_CONTAINED_DERIVATIVE_NOT_PRIMARY', 'derivative-not-primary');
check(admissions.records.find(r => r.source_id === 'E04').classification === 'PRIMARY_EMPIRICAL_ABSTRACT_ONLY', 'abstract-only-not-full-appraisal');
check(excluded.records.every(r => r.admission_status !== 'ADMITTED'), 'unadmitted-not-promoted');
const inv = read('ARCHIVE_METADATA_INVENTORY.v1.json');
const ib = zlib.gunzipSync(Buffer.from(inv.entries_data,'base64'));
const rows = JSON.parse(ib);
check(ib.length === inv.entries_decoded_bytes && sha(ib) === inv.entries_decoded_sha256, 'inventory-container');
check(rows.length === inv.file_count && rows.length === coverage.archive.metadata_count, 'inventory-count');
const observed = {};
const metadataChanges = [];
for (const r of rows) {
  observed[r.extension] = (observed[r.extension] || 0) + 1;
  try { const s = fs.lstatSync(path.join(inv.root,r.path)); if (s.size !== r.bytes || s.mtime.toISOString() !== r.mtime) metadataChanges.push(r.path); }
  catch { metadataChanges.push(r.path); }
}
check(JSON.stringify(observed) === JSON.stringify(inv.formats), 'format-counts');
check(rows.every(r => r.kind === 'FILE'), 'no-symlink-traversal');
const rAudit = read('R-AUDIT.v1.json'), gAudit = read('G-AUDIT.v1.json');
check(rAudit.contract_id !== gAudit.contract_id && rAudit.object !== gAudit.object, 'distinct-audit-contracts');
check([rAudit,gAudit].every(a => a.author === 'C0' && a.designated_independent_auditor.startsWith('A0,') && a.audit_completed === false && a.passClaimed === false && a.productGreen === false && a.productLive === false && a.runtimeAdmitted === false && a.not_s26_audit === true), 'audit-not-invented');
check(admissions.records.length === 16 && external.sources.length === 11 && windows.length === 10, 'packet-counts');
check(coverage.public_web.privacy.personal_seed_queried === false && coverage.public_web.privacy.named_person_queried === false, 'recorded-search-privacy');
const result = {schema:'agng.situationship.source-self-check/1.0',at:new Date().toISOString(),status:failures.length ? 'SELF_CHECK_FAILURES' : 'MECHANICAL_CHECKS_SATISFIED_NOT_INDEPENDENT_AUDIT',checks,failures,localWitnessCount:witnessBytes.size,windowCount:windows.length,admittedRecordCount:admissions.records.length,externalRecordCount:external.sources.length,unadmittedRecordCount:excluded.records.length,archiveMetadataCount:rows.length,selectedSourceBytesUnchanged:failures.every(f=>!f.startsWith('source-unchanged:')),unselectedSourceBodiesHashed:false,archiveMetadataChangesSinceInventory:metadataChanges,currentSourceReadbacks,researchStarted:false,generationStarted:false,independentAuditPerformed:false,productGreen:false,productLive:false};
console.log(JSON.stringify(result,null,2));
process.exitCode = failures.length ? 1 : 0;
