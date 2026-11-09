import { Ledger, defaultDatabasePath } from "../src/ledger.js";
import { MeshService } from "../src/service.js";

const TASK = "task_d1d99e54767b45c792f1a1cbda180f20";
const ROOT = "G0";
const ACCEPT_SEQ = 7551;
const AUTH = "auth_8b664d6ceb814822b7957f76d1c99ba1";

function nowIso() {
  return new Date().toISOString();
}

const ledger = new Ledger(defaultDatabasePath());
const service = new MeshService(ledger, "OWNER");

const result = ledger.transaction(() => {
  service.requireOwner();
  const timestamp = nowIso();
  const task = ledger.row(`SELECT status FROM tasks WHERE task_id = ?`, TASK);
  if (!task) throw new Error("missing task");
  if (task.status === "CLAIMED" || task.status === "RUNNING") {
    return { state: "ALREADY", status: task.status };
  }
  const scopes = ledger.row(`SELECT COUNT(*) AS c FROM task_scopes WHERE task_id = ?`, TASK);
  const accepted = ledger.row(
    `SELECT COUNT(*) AS c FROM custody_tokens
     WHERE task_id = ? AND holder_root = ? AND state = 'ACCEPTED'
       AND (expires_at IS NULL OR expires_at > ?)`,
    TASK,
    ROOT,
    timestamp,
  );
  if (Number(accepted.c) !== Number(scopes.c)) {
    throw new Error(`accepted ${accepted.c} != scopes ${scopes.c}`);
  }
  ledger.db
    .prepare(`UPDATE tasks SET status = 'CLAIMED', updated_at = ? WHERE task_id = ?`)
    .run(timestamp, TASK);
  const ownerSeal = service.ownerSeal("CUSTODY_CLAIMED_SEAL", {
    task_id: TASK,
    holder_root: ROOT,
    accept_seq: ACCEPT_SEQ,
    authorization_id: AUTH,
    reason:
      "Fresh 57 ACCEPTED after recovery; stale MCP acceptCustody count included REVOKED history so CLAIMED flip missed",
    occurred_at: timestamp,
  });
  const event = ledger.appendEvent({
    actor: "OWNER",
    eventType: "TASK_STATE_SET",
    subjectType: "task",
    subjectId: TASK,
    payload: {
      from: task.status,
      to: "CLAIMED",
      reason: "post-recovery CLAIMED seal after CUSTODY_ACCEPTED 7551",
      accept_seq: ACCEPT_SEQ,
      authorization_id: AUTH,
      owner_seal: ownerSeal,
    },
  });
  return { state: "CLAIMED", seq: event.seq, accepted: Number(accepted.c) };
});

console.log(JSON.stringify(result, null, 2));
ledger.close();
