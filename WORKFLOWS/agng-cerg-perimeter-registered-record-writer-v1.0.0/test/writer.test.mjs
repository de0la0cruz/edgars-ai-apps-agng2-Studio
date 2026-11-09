import test from 'node:test';
import assert from 'node:assert/strict';
import {canonical} from '../../agng-cerg-perimeter-v1.0.0/src/canonical.mjs';
import {sha} from '../../agng-cerg-perimeter-obsidian-writer-v1.0.0/src/integrity.mjs';
import {validateRecords,validateCitations,renderRecord} from '../writer.mjs';

function fixture(){
  const source=Buffer.from('Synthetic test witness only.\n');
  const ref=(name)=>({path:'/test-only/'+name,sha256:'a'.repeat(64),bytes:100});
  const r={runId:'TEST_ONLY',tenantId:'owner-local',requestId:'test',source:ref('source.txt'),
    candidate:ref('candidate'),audit:ref('audit'),auditContract:ref('contract'),registration:ref('registration'),ingest:ref('ingest'),policy:{maxOutputBytes:65536}};
  const c={schema:'agng.sector13.b8-candidate-v3.v1',run_id:r.runId,status:'PROPOSED_NOT_CANONICAL_NOT_APPROVED',sourceLocalOnly:true,canonicalTruthClaimed:false,
    answer:'This is synthetic test content, never runtime corpus evidence.',limitations:'This fixture cannot establish a real canary.',source:r.source,
    claims:[{claim_id:'test-claim',text:'Synthetic test witness only.',epistemic_status:'SOURCE_LOCAL_INTERPRETATION',citations:[{
      relative_path:'source.txt',offset_unit:'UTF8_BYTE',start_offset:0,end_offset:source.length,start_line:1,end_line:1,text_digest:sha(source)}]}]};
  const a={run_id:r.runId,documentClass:'M_A0_S13_B8_DESIGNATED_SUCCESSOR_AUDIT',DECISION:'PASS',subject:r.candidate,auditContract:r.auditContract};
  const row={run_id:r.runId,candidate_digest:sha(canonical(c)),audit_digest:sha(canonical(a)),status:c.status};
  const g={schema:'agng.sector13.mg0-b8-candidate-v3-g0-registration.v1',run_id:r.runId,legalRoot:'G0',terminal:'G0_REGISTERED_PROPOSED_NOT_CANONICAL_NOT_APPROVED',g0_register_candidate:true,stubMockOrSubstitutePathUsed:false,green:false,live:false,
    candidate:{...r.candidate,canonical_digest:row.candidate_digest},audit:{...r.audit,canonical_digest:row.audit_digest},durableRow:row};
  const i={run_id:r.runId,documentClass:'M_C0_S13_B8_G0_CANDIDATE_REGISTRATION_INGEST',status:'B8_EXACT_AUDITED_CANDIDATE_G0_REGISTRATION_INGESTED',registration:r.registration,
    candidate:{...r.candidate,fileSha256:r.candidate.sha256},designatedAudit:{...r.audit,fileSha256:r.audit.sha256},source:r.source,durableReadback:{exactCandidateRows:1,row}};
  return {r,c,a,g,i,source,contract:{testOnly:true}};
}
const check=f=>validateRecords(f.r,f.c,f.a,f.g,f.i,f.contract);
test('exact historical joins validate without claiming current run completion',()=>{const f=fixture();check(f);validateCitations(f.c,f.source);});
for(const [name,change] of [
  ['cross run',f=>f.a.run_id='another'],['wrong audit subject',f=>f.a.subject={...f.r.candidate,sha256:'b'.repeat(64)}],
  ['non PASS audit',f=>f.a.DECISION='REVISE'],['mock registration',f=>f.g.stubMockOrSubstitutePathUsed=true],
  ['wrong root',f=>f.g.legalRoot='A0'],['false activation',f=>f.g.green=true],
  ['no registration effect',f=>f.g.g0_register_candidate=false],['unknown candidate version',f=>f.c.schema='different'],
  ['missing ingest',f=>f.i.status='RECEIVED'],['wrong durable candidate',f=>f.g.durableRow.candidate_digest='b'.repeat(64)],
  ['wrong source',f=>f.i.source={...f.r.source,sha256:'b'.repeat(64)}],['unbound contract',f=>f.a.auditContract={...f.r.auditContract,bytes:99}],
  ['truth promotion',f=>f.c.canonicalTruthClaimed=true],['altered candidate',f=>f.c.answer+='changed'],
]) test('deny '+name,()=>{const f=fixture();change(f);assert.throws(()=>check(f));});
for(const [name,change] of [
  ['wrong digest',f=>f.c.claims[0].citations[0].text_digest='f'.repeat(64)],
  ['unknown unit',f=>f.c.claims[0].citations[0].offset_unit='CHARACTERS'],
  ['outside span',f=>f.c.claims[0].citations[0].end_offset=99999],
  ['wrong lines',f=>f.c.claims[0].citations[0].start_line=2],
  ['wrong file',f=>f.c.claims[0].citations[0].relative_path='another.txt'],
  ['empty claims',f=>f.c.claims=[]],['duplicate claim',f=>f.c.claims.push(f.c.claims[0])],
  ['conflicting class',f=>Object.assign(f.c.claims[0],{evidence_class:'A',evidenceClass:'B'})],
]) test('deny citation '+name,()=>{const f=fixture();change(f);assert.throws(()=>validateCitations(f.c,f.source));});
test('literal escaped projection preserves every original field and epistemic status',()=>{
  const f=fixture();f.c.extra='[[run]] <script> {{execute}} ![x](file:///x)';const p=renderRecord(f.c,f.r);
  assert(p.output.includes('NOT_SUPPLIED_BY_CANDIDATE'));assert(p.output.includes('SOURCE&#95;LOCAL&#95;INTERPRETATION'));
  for(const syntax of ['[[','<script>','{{','![','file:'])assert(!p.output.includes(syntax));
  const marker='## Original candidate record (literal, complete)';assert(p.output.includes(marker));assert(p.output.includes('extra'));
  assert.equal(sha(p.output),p.outputSha256);assert(p.output.includes('not a completed current v2.7 run'));
});
test('bounded output fails closed',()=>{const f=fixture();f.r.policy.maxOutputBytes=1;assert.throws(()=>renderRecord(f.c,f.r));});
test('renderer determinism',()=>{const f=fixture();assert.deepEqual(renderRecord(f.c,f.r),renderRecord(f.c,f.r));});
