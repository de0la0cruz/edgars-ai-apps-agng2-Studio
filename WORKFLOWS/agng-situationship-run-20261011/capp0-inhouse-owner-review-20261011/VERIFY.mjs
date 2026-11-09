import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

// Read-only author self-check. Never an independent semantic audit or AEN effect.
const dir = path.dirname(fileURLToPath(import.meta.url));
const json = name => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const p = json('PROVENANCE.json');
const failures = [];
let checks = 0;
function check(ok, label) { checks++; if (!ok) failures.push(label); }
const args = process.argv.slice(2);
check(args.length === 0 || (args.length === 1 && args[0] === '--candidate'), 'supported-arguments');
const candidateOnly = args[0] === '--candidate';
const sourceDir = path.join(p.root, p.sourceRelativePath);
const readSource = n => JSON.parse(fs.readFileSync(path.join(sourceDir, n), 'utf8'));
check(fs.realpathSync(dir) === path.join(p.root, p.outputRelativePath), 'output-location');
check(p.scope.canonical === false && p.scope.green === false && p.scope.live === false, 'no-promotion');
check(p.scope.researchIndependentAuditPerformed === false && p.scope.generationIndependentAuditPerformed === false, 'no-invented-audit');
check(p.scope.generationUsesUnauditedResearch === true, 'direct-draft-sequence-declared');
check(p.scope.priorAenWorkflowComplete === false, 'no-prior-workflow-completion');

for (const r of p.protectedFiles) {
  const f = path.isAbsolute(r.path) ? r.path : path.join(p.root, r.path);
  const b = fs.readFileSync(f);
  check(sha(b) === r.sha256 && b.length === r.bytes, 'protected:' + r.path);
}
const manifest = readSource('SOURCE_PACKET_MANIFEST.v1.json');
for (const a of manifest.artifacts) {
  const f = path.resolve(sourceDir, a.path);
  check(f.startsWith(sourceDir + path.sep), 'source-manifest-contained:' + a.path);
  const b = fs.readFileSync(f);
  check(sha(b) === a.sha256 && b.length === a.bytes, 'source-packet:' + a.path);
}
const sourceCommand = spawnSync(process.execPath, [path.join(sourceDir, 'VERIFY_SOURCES.v1.mjs')], {
  encoding: 'utf8', timeout: 30000, maxBuffer: 1024 * 1024
});
let sourceResult = {};
try { sourceResult = JSON.parse(sourceCommand.stdout); } catch { /* reported below */ }
check(sourceCommand.status === 0 && sourceResult.failures?.length === 0, 'source-verifier-exit');
check(sourceResult.checks === 233 && sourceResult.selectedSourceBytesUnchanged === true, 'source-verifier-233-and-unchanged');

const research = fs.readFileSync(path.join(dir, 'RESEARCH.md'), 'utf8');
const generation = fs.readFileSync(path.join(dir, 'GENERATIONS.md'), 'utf8');
const researchMatches = [...research.matchAll(/^### (R\d{2}) — (.+)$/gm)];
const rIds = new Set(researchMatches.map(m => m[1]));
check(researchMatches.length === 20 && rIds.size === 20, '20-unique-research-claims');
const admissions = readSource('SOURCE_ADMISSIONS.v1.json').records;
const admittedIds = new Set(admissions.filter(r => r.admission_status === 'ADMITTED').map(r => r.source_id));
for (const [rId, sources] of Object.entries(p.researchSourceRefs)) {
  check(rIds.has(rId), 'research-ref-present:' + rId);
  check(sources.length > 0 && sources.every(s => admittedIds.has(s)), 'research-source-resolves:' + rId);
  check(!sources.includes('E04'), 'captcha-source-not-new-support:' + rId);
}
for (let i = 0; i < researchMatches.length; i++) {
  const m = researchMatches[i];
  const text = research.slice(m.index, researchMatches[i + 1]?.index ?? research.length);
  check(text.includes('**Class:**'), 'research-class:' + m[1]);
  check(m[1] === 'R20' || (text.includes('**Counterreading:**') && text.includes('**Limit:**')), 'research-counterreading-limit:' + m[1]);
}

const headings = [...generation.matchAll(/^### ([APMCVWE]\d{2}) — (.+)$/gm)];
const entryIds = new Set(headings.map(m => m[1]));
check(headings.length === 33 && entryIds.size === 33, '33-unique-generation-entries');
const forms = {};
const entryIndex = [];
for (let i = 0; i < headings.length; i++) {
  const h = headings[i];
  const text = generation.slice(h.index, headings[i + 1]?.index ?? generation.length);
  const m = text.match(/^Form: ([A-Z_]+) · Research: (R\d{2}(?:, R\d{2})*) · Evidence: GENERATED · Leap: (.+)$/m);
  check(Boolean(m), 'typed-metadata:' + h[1]);
  if (!m) continue;
  const refs = m[2].split(', ');
  check(refs.every(r => rIds.has(r)), 'generation-lineage:' + h[1]);
  check(m[3].length >= 20, 'explicit-leap:' + h[1]);
  check(text.slice(text.indexOf(m[0]) + m[0].length).trim().length >= 80, 'nonempty-literary-body:' + h[1]);
  forms[m[1]] = (forms[m[1]] ?? 0) + 1;
  entryIndex.push({entry_id:h[1], form:m[1], research_refs:refs, evidence_class:'GENERATED', interpretive_leap:m[3]});
}
check(Object.keys(forms).length === 7, 'seven-forms');
for (const [form, count] of Object.entries(p.requiredForms)) check(forms[form] === count, 'form-count:' + form);
check(p.requiredDistinctions.length === 13, '13-distinction-slots');
for (const c of p.requiredDistinctions) {
  check(c.research.every(id => rIds.has(id)) && c.entries.every(id => entryIds.has(id)), 'coverage-resolves:' + c.name);
}
check(generation.includes('Fuck God into non-being') && research.includes('fucking God into non-being'), 'nonliteral-operator-retained');
for (const f of [research,generation]) {
  check(f.includes('UNAUDITED') && f.includes('NON_CANONICAL'), 'visible-boundary-labels');
  check(!f.includes('Pink Chu'), 'personal-name-not-republished-in-manuscripts');
}
for (const label of ['Being','Name','Metaphysical sovereign','Condition','Desire','Prohibition','Projection','Absence','Nothingness','The Good beyond God']) {
  check(research.includes('| ' + label + ' |'), 'god-sense:' + label);
}

const outputNames = ['RESEARCH.md','GENERATIONS.md','README.md','PROVENANCE.json','VERIFY.mjs'];
const outputs = outputNames.map(name => {
  const b = fs.readFileSync(path.join(dir,name));
  return {path:name, bytes:b.length, sha256:sha(b)};
});
if (!candidateOnly) {
  check(fs.existsSync(path.join(dir,'COMPLETION.json')), 'completion-exists');
  if (fs.existsSync(path.join(dir,'COMPLETION.json'))) {
    const completion = json('COMPLETION.json');
    check(completion.independentAuditPerformed === false && completion.green === false && completion.live === false, 'completion-boundaries');
    check(completion.outputs.length === outputs.length, 'completion-output-count');
    for (const out of outputs) check(completion.outputs.some(x => x.path === out.path && x.sha256 === out.sha256 && x.bytes === out.bytes), 'completion-hash:' + out.path);
  }
}
console.log(JSON.stringify({schema:'capp0.situationship.direct-self-check.v1',at:new Date().toISOString(),
  status:failures.length ? 'FAIL' : 'MECHANICAL_PASS_NOT_INDEPENDENT_AUDIT', checks, failures,
  sourceChecks:sourceResult.checks ?? null, sourceFailures:sourceResult.failures ?? ['SOURCE_RESULT_UNAVAILABLE'],
  researchClaims:rIds.size, generationEntries:entryIds.size, forms, entryIndex, outputs,
  candidateOnly, independentAuditPerformed:false, semanticTruthEstablished:false, green:false, live:false},null,2));
process.exitCode = failures.length ? 1 : 0;
