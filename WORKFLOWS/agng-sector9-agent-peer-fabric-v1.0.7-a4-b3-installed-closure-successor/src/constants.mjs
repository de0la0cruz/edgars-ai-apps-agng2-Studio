export const PROTOCOL = "AGNG-SECTOR9-PEER-FABRIC/1.0.0";
export const VERSION = "1.0.0";
export const ROOTS = Object.freeze(["C0", "A0", "G0"]);
export const RISKS = Object.freeze(["READ_ONLY", "LOCAL_LOW", "LOCAL_HIGH", "EXTERNAL"]);
export const AUTO_RISKS = new Set(["READ_ONLY", "LOCAL_LOW"]);
export const HELD_RISKS = new Set(["LOCAL_HIGH", "EXTERNAL"]);
export const A2A_METHODS = Object.freeze(["SendMessage", "GetTask", "ListTasks", "CancelTask"]);
export const A2A_EXTENSION_URI = "urn:agng:sector9:digest-reference:1.0";
export const SHA256_RE = /^[0-9a-f]{64}$/;
export const TASK_ID_RE = /^s9task_[0-9a-f]{32}$/;
export const MESSAGE_ID_RE = /^s9msg_[0-9a-f]{32}$/;
export const KEY_ID_RE = /^sector9-(C0|A0|G0)-[0-9a-f]{16}$/;
export const INVOCATION_PERMIT_RE = /^s9permit_[0-9a-f]{32}$/;
export const MAX_ENVELOPE_BYTES = 65_536;
export const MAX_CAPSULE_BYTES = 16_777_216;
export const MAX_INLINE_BYTES = 2_048;
export const TASK_STATES = Object.freeze([
  "TASK_STATE_SUBMITTED",
  "TASK_STATE_WORKING",
  "TASK_STATE_INPUT_REQUIRED",
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
]);
export const TERMINAL_STATES = new Set([
  "TASK_STATE_COMPLETED",
  "TASK_STATE_FAILED",
  "TASK_STATE_CANCELED",
  "TASK_STATE_REJECTED",
]);

export function streamFor(root) {
  assertRoot(root);
  return `sector9:tasks:${root}`;
}

export function resultsStreamFor(root) {
  assertRoot(root);
  return `sector9:results:${root}`;
}

export function assertRoot(root) {
  if (!ROOTS.includes(root)) throw new Error(`INVALID_ROOT:${String(root)}`);
  return root;
}
