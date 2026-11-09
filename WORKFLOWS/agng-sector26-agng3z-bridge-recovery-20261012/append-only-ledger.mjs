// Historical continuity only. This never evaluates or waives provider policy.
import {REPO,sha,json,need} from '../agng-sector26-agng3z-producer-input-successor-20261004/common.mjs';
export const LEDGER=REPO+'/knowledge/regex/canon/provider-alternation.jsonl';
export function ledgerContinuity(prior,current,raw){
 need(prior.path===LEDGER&&current.path===LEDGER,'LEDGER_PATH_ONLY');
 need(Buffer.isBuffer(raw)&&raw.length===current.bytes&&sha(raw)===current.sha256,'LEDGER_CURRENT_PIN');
 need(Number.isSafeInteger(prior.bytes)&&prior.bytes>0&&raw.length>=prior.bytes,'LEDGER_PREFIX_SIZE');
 const prefix=raw.subarray(0,prior.bytes),tail=raw.subarray(prior.bytes);
 need(sha(prefix)===prior.sha256,'LEDGER_HISTORY_CHANGED');
 need(prefix.at(-1)===10&&(!tail.length||tail.at(-1)===10),'LEDGER_COMPLETE_RECORDS');
 let addedRecords=0;
 if(tail.length){
  const text=new TextDecoder('utf-8',{fatal:true}).decode(tail);
  for(const line of text.slice(0,-1).split('\n')){
   need(line.trim().length>0,'LEDGER_EMPTY_RECORD');
   const row=json(Buffer.from(line));
   need(row&&typeof row==='object'&&!Array.isArray(row),'LEDGER_OBJECT_REQUIRED');
   addedRecords++;
  }
 }
 return {classification:tail.length?'APPEND_ONLY_HISTORY_PRESERVED':'IDENTICAL_HISTORY',historicalPrefix:prior,current,addedBytes:tail.length,addedRecords,providerPolicyReconciled:false,executionAdmission:false};
}
