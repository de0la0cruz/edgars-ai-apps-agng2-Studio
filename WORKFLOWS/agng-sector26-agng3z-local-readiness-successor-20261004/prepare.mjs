// Explicit offline preparation. No producer execution, engine or remote call.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {RUN,REPO,create,reference,load,selection,sha,canonical,FLAGS,need} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
import {acceptedEnvelope} from '../agng-sector26-agng3z-producer-input-successor-20261004/accepted-envelope.mjs';
import {validateSpec} from './contracts.mjs';
const ROOT=import.meta.dirname, out=path.join(REPO,'.agng/state/c0/s26/agng3z-local-readiness-20261004/runtime');
export function inventory(root){const es=[];function visit(rel){for(const e of fs.readdirSync(path.join(root,rel),{withFileTypes:true}).sort((a,b)=>Buffer.compare(Buffer.from(a.name),Buffer.from(b.name)))){const r=path.join(rel,e.name),p=path.join(root,r),s=fs.lstatSync(p);if(e.isDirectory())visit(r);else if(e.isFile()){const h=crypto.createHash('sha256'),fd=fs.openSync(p,'r'),buf=Buffer.alloc(65536);try{for(let n;(n=fs.readSync(fd,buf,0,buf.length,null));)h.update(buf.subarray(0,n));}finally{fs.closeSync(fd);}const t=fs.statSync(p);need(s.ino===t.ino&&s.size===t.size&&s.mtimeMs===t.mtimeMs,'INVENTORY_DRIFT');es.push({path:r,bytes:s.size,kind:'FILE',sha256:h.digest('hex')});}else es.push({path:r,bytes:s.size,kind:'UNSUPPORTED_NONREGULAR',sha256:null});}}visit('');es.sort((a,b)=>Buffer.compare(Buffer.from(a.path),Buffer.from(b.path)));return {root,entries:es,aggregate_sha256:sha(JSON.stringify(es))};}
export function capture(){return {at:new Date().toISOString(),source:inventory(path.join(REPO,'CERG-R(ASe)LDLOMLAN SOURCE')),registry:inventory(path.join(REPO,'knowledge/regex')),predecessor:inventory(path.join(REPO,'WORKFLOWS/agng-sector26-agng3z-producer-input-successor-20261004'))};}
if(process.argv[1]===path.join(ROOT,'prepare.mjs')){
 fs.mkdirSync(out,{recursive:true,mode:0o700});const before=create(out,'BEFORE.v1.json',capture());
 const b=load(reference(path.join(REPO,'.agng/state/c0/s26/agng3z-producer-input-successor-20261004/INPUT_BUNDLE.v1.json'))),s=selection(b.selection);
 const g=path.join(REPO,'.agng/state/g0/s26/agng3z-cpu-precursors-20261004'),o=b.precursor_output_root,wave='wave_e2fc459892fc4afd8e2dd91344294e51';
 const accepted=['REGISTRY','EXCHANGE','ASTSP'].map(lens=>acceptedEnvelope(reference(path.join(o,'PRODUCER.'+lens+'.json')),reference(path.join(g,'G0_AGNG3Z_CPU_RESULT_ACCEPTANCE_'+lens+'.20261004T175932Z.v1.json')),s.document,wave));
 const assembled=create(out,'ACCEPTED_CPU_ENVELOPES.v1.json',{run_id:RUN,wave_set_id:wave,paths:accepted,producerInvocations:0,...FLAGS});
 // These labels concern passage retrieval, NOT whether the passage's claims are true.
 const labels=[
  [3,0,'How can rarity of a use matter more than its frequency?','A blessing is compared with repeated argumentative uses, not a compilation date.'],
  [14,2,'Who performs the transformation of an irreversible past?','The relevant passage questions the agent hidden by passive phrasing.'],
  [17,4,'When does deliberate parallel form make two concepts harder to distinguish?','The target critiques similarity measurement rather than missing thread URLs.'],
  [20,8,'How does learning from an accomplished deed differ from withholding a decision?','The target contrasts past action and deferred decision by tense.'],
  [29,11,'Where is anti-theology explicitly distinguished from simple binary negation?','The target reports a qualified transcendent position; exact matching duration is not that distinction.'],
  [31,24,'How can an enacted refusal reinstall a foundation it sought to reject?','The target tests the grounding implied by an ontogenic act, not a resolution-detector policy.'],
  [34,30,'What makes recurrence across speech, action, and third-party labels structural rather than merely verbal?','The target covers all levels and refuses a resolution; the negative discusses vocabulary alone.'],
  [41,32,'Why can perfectly repeated lexical measurements remain unchanged after further reading?','The target reports stable scan counts despite additional reading; the negative is a theological dilemma.'],
  [43,33,'Why must the reader leave a matched heading to find the difference it conceals?','The target concerns heading and subsequent sentence; the negative distinguishes modes of attestations.'],
  [51,39,'How does paired machine-readable and human-readable evidence constrain every action?','The target describes two coupled records; the negative lists three cores.'],
  [58,42,'Why does deriving a human ledger from machine state make manual alteration detectable?','The target describes rerender-and-compare; the negative describes tense and lexical differentiation.'],
  [64,44,'How can deferred bilingual matching make adjacent translations appear isolated?','The target names an untranslated couplet; the negative discusses context-window limits.']
 ];
 const spec={schema:'agng3z.semantic-evaluation-spec.v1',run_id:RUN,source_sha256:s.document.source.sha256,selection:b.selection,frozen_before_execution:true,model_tuning:false,label_author:'C0_OFFLINE_PREPARATION',independent_label_audit:'A0_REQUIRED',nonregression:'NOT_COMPARABLE_NO_QUALIFIED_PRIOR_MODEL',limits:'Disjoint passage-level retrieval probes on the frozen Generations witness, not whole-archive semantic adequacy or Gothic truth verification. No model-based judging.',thresholds:{holdout_pairwise_accuracy:0.875,holdout_recall_at_10:0.75,max_structural_failures:0},probes:labels.map(([pos,neg,query,rationale],i)=>({split:i<4?'calibration':'holdout',query,relevant:[s.document.passages[pos].span.span_id],negative:[s.document.passages[neg].span.span_id],rationale}))};validateSpec(spec,s);
 const evaluation=create(out,'EVALUATION_SPEC.v1.json',spec);const after=create(out,'AFTER_PREP.v1.json',capture());const x=load(before),y=load(after);for(const k of ['source','registry','predecessor'])need(x[k].aggregate_sha256===y[k].aggregate_sha256,'PRESERVED_TREE_DRIFT');console.log(JSON.stringify({before,assembled,evaluation,after,providerCalls:0,engineStarts:0}));
}
