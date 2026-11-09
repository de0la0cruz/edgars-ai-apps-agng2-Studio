import {fileURLToPath} from 'node:url';
export const BASE="/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2";
export const HOME=BASE+'/WORKFLOWS/agng3z-accepted-custody-state-reconciliation-20261006';
export const DB='/Users/edgardelacruz/.aen-mesh/state/aen-continuity.sqlite3';
export const PUBLIC_KEY='/Users/edgardelacruz/.aen-mesh/owner/owner-public.pem';
export const P=Object.freeze({
 moduleHome:fileURLToPath(new URL('.',import.meta.url)).replace(/\/$/,''),
 endpoint:'agentastic://44AFE989-590C-49C5-91FC-2662076DA6FD/A96D4BC8-225A-4F85-A530-AE975636B355/G0',
 workspace:'44AFE989-590C-49C5-91FC-2662076DA6FD',pane:'A96D4BC8-225A-4F85-A530-AE975636B355',
 keyDigest:'d57094586d4b0283af0a37b67df671ea0dfc5b03315482f45c2e59ff7e4840b5',
 workRequest:'req_b4e390c2a7494f3bb1093a6fc0aafa64',
 workDigest:'a12182ac0891658faf91e373408612a4392695af96e139a93655c7c09bb6488a',
 workflow:'wf_91d5aa397a78415f9961708388f5e927',
 implementTask:'task_30da19b970524157a9687468e3d194cd',
 auditTask:'task_b1c8306c330c4cd49164a16429b77067',
 applyTask:'task_2cd0eccbbd39487da3506b275d3b8aa9',
 originalTask:'task_f969eb25fa314db8b5adb95bf944313b',
 originalWorkflow:'wf_1e2e38041d6e49c19b04fbbe5a5a1b64',
 auditHome:BASE+'/.agng/state/a0/s26/agng3z-accepted-custody-state-reconciliation-20261006',
 outputHome:BASE+'/.agng/state/g0/s26/agng3z-accepted-custody-state-reconciliation-20261006',
 auditDecision:'PASS_ACCEPTED_CUSTODY_STATE_RECONCILIATION_CONTRACT',
 runtimeStop:'STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED'
});

