import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url));
const sourceRoot = path.resolve(root, '../sources');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const read = f => fs.readFileSync(path.join(root, f));
const json = f => JSON.parse(read(f));
let checks = 0;
const failures = [];
const check = (ok, label) => { checks++; if (!ok) failures.push(label); };
const manifestBytes = fs.readFileSync(path.join(sourceRoot,'SOURCE_PACKET_MANIFEST.v1.json'));
check(hash(manifestBytes)==='0005e10f2431967a28a6149aa89bd034d906a5056668633db8d753084727e447','source manifest pin');
const sourceManifest = JSON.parse(manifestBytes);
for (const a of sourceManifest.artifacts) {
  const b = fs.readFileSync(path.join(sourceRoot,a.path));
  check(hash(b)===a.sha256,'source artifact digest: '+a.path);
  check(b.length===a.bytes,'source artifact length: '+a.path);
}
const admissions = JSON.parse(fs.readFileSync(path.join(sourceRoot,'SOURCE_ADMISSIONS.v1.json')));
const admitted = new Map(admissions.records.map(r=>[r.source_id,r]));
const windows = [
  ...JSON.parse(fs.readFileSync(path.join(sourceRoot,'SELECTED_WINDOWS.v1.json'))).windows,
  ...JSON.parse(fs.readFileSync(path.join(sourceRoot,'OPERATOR_WINDOW.v1.json'))).windows
];
const wm = new Map(windows.map(w=>[w.window_id,w]));
const excerpts = JSON.parse(fs.readFileSync(path.join(sourceRoot,'EXTERNAL_EXCERPTS.v1.json')));
const em = new Map(excerpts.sources.map(e=>[e.id,e]));
const claims = json('CLAIM_LEDGER.v1.json').claims;
const cm = new Map(claims.map(c=>[c.claim_id,c]));
check(cm.size===claims.length && claims.length===32,'32 unique research claims');
for (const c of claims) {
  check(c.source_refs.length>0,'source references '+c.claim_id);
  check(Boolean(c.evidence_class && c.warranted_inference && c.counterevidence_or_counterreading && c.limitation),'complete claim fields '+c.claim_id);
  for (const r of c.source_refs) {
    check(admitted.get(r.source_id)?.admission_status==='ADMITTED','bounded source admission '+c.claim_id+' '+r.source_id);
    if (r.window_id) {
      check(wm.get(r.window_id)?.span_id===r.span_id,'exact window identity '+c.claim_id+' '+r.window_id);
    } else {
      check(em.get(r.external_excerpt_id)?.excerpt_sha256===r.excerpt_sha256,'excerpt identity '+c.claim_id+' '+r.source_id);
    }
  }
}
const research = read('RESEARCH.txt').toString('utf8');
for (const ref of research.match(/R\d{2}/g)??[]) check(cm.has(ref),'research ref '+ref);
check((research.match(/^D\d{2} /gm)??[]).length===13,'13 required distinction entries');
const rc = json('RESEARCH_SELF_CHECK.v1.json');
check(rc.independent_audit_performed===false && rc.generation_written_at_this_check===false,'author-only research check before generation');
for (const f of rc.checked_files) check(hash(read(f.path))===f.sha256,'frozen pre-generation research '+f.path);
const gi = json('GENERATION_INDEX.v1.json');
const g = read('GENERATIONS.txt').toString('utf8');
check(gi.entries.length===36 && new Set(gi.entries.map(e=>e.entry_id)).size===36,'36 unique generations');
const requiredForms = ['APHORISM','APORIA','META','CLAIM','PROTECTED_VOID','GENERATED_VOID','BOUNDED_SHORT_ESSAY'];
const forms = {};
let bodyWords = 0;
for (const e of gi.entries) {
  forms[e.form] = (forms[e.form]??0)+1;
  const words = e.text.trim().split(/\s+/).length;
  bodyWords += words;
  check(requiredForms.includes(e.form),'known form '+e.entry_id);
  check(g.includes(e.entry_id+' — '+e.title) && g.includes(e.text),'manuscript matches index '+e.entry_id);
  check(Boolean(e.evidence_class && e.interpretive_leap && e.research_refs.length),'entry evidence metadata '+e.entry_id);
  for (const r of e.research_refs) check(cm.has(r),'generation research ref '+e.entry_id+' '+r);
  if(e.form==='APHORISM') check(words<=45,'concentrated aphorism '+e.entry_id);
  if(e.form==='BOUNDED_SHORT_ESSAY') check(words<=1000,'bounded essay '+e.entry_id);
}
for(const f of requiredForms) check(forms[f]>0,'required form '+f);
for(const t of ['RESEARCH.txt','GENERATIONS.txt']) {
  const b=read(t).toString('utf8');
  for(const label of ['DIRECT_CODEX_OWNER_REVIEW_DRAFT','UNAUDITED','NOT_S26_AUDITED','NOT_CANONICAL','NOT_GRAPH_ADMITTED']) check(b.includes(label),'provenance '+t+' '+label);
  check(b.includes('• AntiGod_:_NotGod •'),'axiomatic name '+t);
  check(b.toLowerCase().includes('fuck god into non-being'),'central operator preserved '+t);
}
const scope=json('SCOPE_AMENDMENT.v1.json');
for(const k of ['passClaimed','admitted','integrated','green','live','productGreen','productLive','source_writes','registry_writes','graph_exports','public_posting','icloud_export','engine_or_provider_start']) check(scope[k]===false,'boundary flag '+k);
check(scope.path1Hold===true,'Path-1 HOLD');
check(scope.runtime_stop_preserved==='STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED','runtime STOP preserved');
const expectedFiles=['RESEARCH.txt','CLAIM_LEDGER.v1.json','GENERATIONS.txt','GENERATION_INDEX.v1.json','RESEARCH_SELF_CHECK.v1.json','SCOPE_AMENDMENT.v1.json','COVERAGE_READBACK.v1.json','VERIFY_DRAFT.v1.mjs'];
const files=expectedFiles.map(f=>{const b=read(f);return {path:f,bytes:b.length,sha256:hash(b)};});
console.log(JSON.stringify({schema:'agng.situationship.draft-mechanical-check/1.0',at:new Date().toISOString(),checks,failures,source_artifacts_checked:sourceManifest.artifacts.length,research_claims:claims.length,generation_count:gi.entries.length,generation_body_words:bodyWords,forms,files,independent_audit_performed:false,productGreen:false,productLive:false},null,2));
if(failures.length) process.exitCode=1;

