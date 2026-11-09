import {fileURLToPath} from 'node:url';
export const BASE = '/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2';
export const HOME = BASE + '/WORKFLOWS/agng3z-signed-custody-recovery-adapter-20261006';
export const DB = '/Users/edgardelacruz/.aen-mesh/state/aen-continuity.sqlite3';
export const PUBLIC_KEY = '/Users/edgardelacruz/.aen-mesh/owner/owner-public.pem';
export const P = Object.freeze({
  moduleHome: fileURLToPath(new URL('.', import.meta.url)).replace(/\/$/, ''),
  endpoint: 'agentastic://44AFE989-590C-49C5-91FC-2662076DA6FD/A96D4BC8-225A-4F85-A530-AE975636B355/G0',
  workspace: '44AFE989-590C-49C5-91FC-2662076DA6FD', pane: 'A96D4BC8-225A-4F85-A530-AE975636B355',
  keyDigest: 'd57094586d4b0283af0a37b67df671ea0dfc5b03315482f45c2e59ff7e4840b5',
  requestId: 'req_5885783a03b242f48b457b3da03281d6', authorizationId: 'auth_d50d8de33bf54da2bada2247ee0252f3',
  recoveryDigest: 'b1777bd68873fcc50d44d05ef994c124dd5467e2cbdb5ea4e5e04045263cf46a',
  authorizationDigest: 'd97aa98d4d93d8c0669b176d910cdb3cd8d6d745faedb355ab4b98ead2d2094a',
  adapterRequest: 'req_8e207450cbf34a3b89fd4b5261f1daa4',
  adapterDigest: '8853fc67ec8c52586f51da29fa88d71dd3e18f592f0210917090e53e57417ef8',
  workRequest: 'req_976f9fb40bed4243b71fbed8ee96b93b',
  workDigest: '91025170646df119a1b198c2dbfeae047b91082feb3824a3f5756cef2da3d75c',
  workflow: 'wf_df3a6bc6c76c450594b8f3370edd47e5',
  implementTask: 'task_d082ece3b73a46d486544e7baf062ab5', auditTask: 'task_6cc501fea7404dd28de39e29a2fe38df',
  applyTask: 'task_1cda47c5a0954a359399851e6d4d1620', originalTask: 'task_f969eb25fa314db8b5adb95bf944313b',
  originalWorkflow: 'wf_1e2e38041d6e49c19b04fbbe5a5a1b64',
  auditHome: BASE + '/.agng/state/a0/s26/agng3z-custody-recovery-adapter-audit-20261006',
  outputHome: BASE + '/.agng/state/g0/s26/agng3z-custody-recovery-adapter-apply-20261006',
  auditDecision: 'PASS_CHANGED_LIVE_RECOVERY_ADAPTER_CONTRACT',
  runtimeStop: 'STOP_THIS_AUDIT_BOUND_RUNTIME_SELECTION_NOT_DEFINED'
});
