// Read-only join of independently supplied G0 acceptance; never signs for G0.
import {RUN,load,sha,canonical,need} from './common.mjs';
const engines={REGISTRY:'EDGAR_REGISTRY',EXCHANGE:'EXCHANGE',ASTSP:'ASTSP',SSE:'SSE'};
export function acceptedEnvelope(producerRef,acceptanceRef,selection,waveSet){
 const p=load(producerRef),a=load(acceptanceRef),r=load(p.result),w=selection.witness;
 need(p.run_id===RUN&&p.proof_class==='ACTUAL_EXECUTION'&&p.fixture===false&&Object.hasOwn(engines,p.lens),'PRODUCER_NOT_ACTUAL');
 need(p.result_sha256===p.result.sha256&&r.run_id===RUN&&r.lens===p.lens&&r.terminal==='RESULT_'+p.lens&&r.source_sha256===w.source_sha256&&r.source_snapshot_sha256===w.source_snapshot_sha256,'RESULT_BINDING');
 need(a.issued_by==='G0'&&a.decision==='ACCEPT_EXACT_RUN_LENS_RESULT'&&a.run_id===RUN&&a.lens===p.lens&&a.result_sha256===p.result.sha256&&a.producer_receipt_sha256===producerRef.sha256&&a.wave_set_id===waveSet,'G0_ACCEPTANCE_UNBOUND');
 return {schema:'agng.s26.agng3z-admitted-path.v1',descriptor:{run_id:RUN,wave_set_id:waveSet,source_snapshot_sha256:w.source_snapshot_sha256,witness_id:w.witness_id,revision_id:w.revision_id,source_sha256:w.source_sha256,lens:p.lens,terminal:r.terminal,evidence_class:r.evidence_class,rank:1,engine:engines[p.lens],result_sha256:p.result.sha256},result:p.result,producer_receipt:producerRef,acceptance:acceptanceRef};
}
