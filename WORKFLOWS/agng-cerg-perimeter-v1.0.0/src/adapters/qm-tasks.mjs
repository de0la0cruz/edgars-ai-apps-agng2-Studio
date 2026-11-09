import { fixture, id, text, objectKeys, ref } from "./common.mjs";
import { payloadDigest } from "../canonical.mjs";
import { requireThat } from "../errors.mjs";
export function qmTasks(f, request) {
  fixture(f, "QM_TASKS", [
    "project_id",
    "task_id",
    "repository_id",
    "commit_sha",
    "complete",
    "receipt",
  ]);
  id(f.project_id);
  id(f.task_id);
  id(f.repository_id);
  requireThat(f.commit_sha === null || /^[0-9a-f]{40}$/.test(f.commit_sha), "COMMIT_ID_INVALID");
  requireThat(typeof f.complete === "boolean", "TASK_STATE_INVALID");
  let receipt = null,
    run = null,
    terminal = null,
    state = "NONE";
  if (f.receipt !== null) {
    objectKeys(f.receipt, ["body", "sha256"]);
    const r = f.receipt.body;
    objectKeys(r, ["run_id", "task_id", "repository_id", "commit_sha", "terminal"]);
    id(r.run_id);
    text(r.terminal);
    requireThat(payloadDigest(r) === f.receipt.sha256, "REFERENCE_DRIFT");
    requireThat(
      r.task_id === f.task_id &&
        r.repository_id === f.repository_id &&
        r.commit_sha === f.commit_sha,
      "TASK_RUN_MISMATCH",
    );
    requireThat(["PASS", "BLOCKED", "FAIL"].includes(r.terminal), "TERMINAL_INVALID");
    receipt = ref("task-receipt", r);
    run = r.run_id;
    terminal = r.terminal;
    state = "RUN_TERMINAL";
  }
  return {
    record: {
      schema: "cerg.qm-tasks-observation.v1",
      project_id: f.project_id,
      task_id: f.task_id,
      repository_id: f.repository_id,
      commit_sha: f.commit_sha,
      pull_request: null,
      cerg_run_id: run,
      cerg_receipt: receipt,
      cerg_terminal: terminal,
      code_state: f.complete && f.commit_sha ? "CODE_SHIPPED" : "UNKNOWN",
      cerg_state: state,
      authority: "OBSERVATION_ONLY",
      observed_at: request.issued_at,
    },
    details: { provider_called: false, synthetic_receipt_only: true, result_verified: false },
  };
}
