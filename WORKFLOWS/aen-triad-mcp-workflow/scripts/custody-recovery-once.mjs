import { randomBytes } from "node:crypto";
import { Ledger, defaultDatabasePath } from "../src/ledger.js";
import { MeshService } from "../src/service.js";

const TASK = "task_d1d99e54767b45c792f1a1cbda180f20";
const AUTH = "auth_8b664d6ceb814822b7957f76d1c99ba1";
const REQ = "req_690964d2efa14ee1b17c160df126c053";
const ROOT = "G0";

function nowIso() {
  return new Date().toISOString();
}
function id(prefix) {
  return `${prefix}_${randomBytes(16).toString("hex")}`;
}

const ledger = new Ledger(defaultDatabasePath());
const service = new MeshService(ledger, "OWNER");

const result = ledger.transaction(() => {
  // owner identity gate
  service.requireOwner();
  const timestamp = nowIso();
  const expired = ledger.rows(
    `SELECT token_id FROM custody_tokens
     WHERE task_id = ? AND holder_root = ? AND state = 'OFFERED'
       AND expires_at IS NOT NULL AND expires_at <= ?`,
    TASK,
    ROOT,
    timestamp,
  );
  if (expired.length === 0) throw new Error("No expired OFFERED tokens to reconcile.");
  const revoked = [];
  for (const token of expired) {
    ledger.db
      .prepare(
        `UPDATE custody_tokens SET state = 'REVOKED', released_at = ?
         WHERE token_id = ? AND state = 'OFFERED'`,
      )
      .run(timestamp, token.token_id);
    revoked.push(token.token_id);
  }
  const scopes = ledger.rows(`SELECT resource, mode FROM task_scopes WHERE task_id = ?`, TASK);
  if (scopes.length === 0) throw new Error("Task has no scopes.");
  const epoch = ledger.currentEpoch();
  const TOKEN_TTL_SECONDS = Number(process.env.AEN_CUSTODY_TTL_SECONDS || 7200);
  const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
  const tokens = scopes.map((scope) => {
    const tokenId = id("ct");
    const fence = ledger.nextFence();
    ledger.db
      .prepare(
        `INSERT INTO custody_tokens(
           token_id, task_id, holder_root, resource, mode, epoch_id,
           fence, issued_at, expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        tokenId,
        TASK,
        ROOT,
        scope.resource,
        scope.mode,
        epoch.epoch_id,
        fence,
        timestamp,
        expiresAt,
      );
    return {
      token_id: tokenId,
      resource: scope.resource,
      mode: scope.mode,
      fence,
      state: "OFFERED",
    };
  });
  ledger.db
    .prepare(`UPDATE tasks SET status = 'CUSTODY_OFFERED', updated_at = ? WHERE task_id = ?`)
    .run(timestamp, TASK);
  const ownerSeal = service.ownerSeal("CUSTODY_RECOVERY_RECONCILED", {
    task_id: TASK,
    authorization_id: AUTH,
    request_id: REQ,
    revoked_count: revoked.length,
    reoffered_count: tokens.length,
    expires_at: expiresAt,
    occurred_at: timestamp,
  });
  const recoverEvent = ledger.appendEvent({
    actor: "OWNER",
    eventType: "CUSTODY_RECOVERY_RECONCILED",
    subjectType: "task",
    subjectId: TASK,
    payload: {
      request_id: REQ,
      authorization_id: AUTH,
      revoked_count: revoked.length,
      reoffered_count: tokens.length,
      decision:
        "RECONCILE_EXPIRED_UNACCEPTED_OFFERED_BATCH_AND_REOFFER_FRESH_TOKENS_TO_G0_ON_THE_SAME_TASK",
      owner_seal: ownerSeal,
    },
  });
  const offerEvent = ledger.appendEvent({
    actor: "OWNER",
    eventType: "CUSTODY_OFFERED",
    subjectType: "task",
    subjectId: TASK,
    payload: {
      tokens,
      epoch_id: epoch.epoch_id,
      expires_at: expiresAt,
      recovery_from_request_id: REQ,
      holder_root: ROOT,
    },
  });
  return {
    revoked: revoked.length,
    reoffered: tokens.length,
    expires_at: expiresAt,
    recover_seq: recoverEvent.seq,
    offer_seq: offerEvent.seq,
  };
});

console.log(JSON.stringify({ state: "RECONCILED", ...result }, null, 2));
ledger.close();
