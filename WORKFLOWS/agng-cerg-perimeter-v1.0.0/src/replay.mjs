import { canonical, digest } from "./canonical.mjs";
import { requireThat } from "./errors.mjs";
// Pure protocol model for fixture tests only. NOT a durable cross-process effect journal.
export class FixtureReplayLedger {
  #entries = new Map();
  begin(principal, requestId, intent) {
    requireThat(
      typeof principal === "string" &&
        principal.startsWith("fixture:") &&
        typeof requestId === "string" &&
        requestId.length > 0,
      "AUTH_UNKNOWN",
    );
    const key = digest(canonical([principal, requestId])),
      sha = digest(canonical(intent)),
      old = this.#entries.get(key);
    if (old) {
      requireThat(old.intent_sha256 === sha, "IDEMPOTENCY_CONFLICT");
      return {
        ...old,
        status: old.status === "FINISHED" ? "REPLAY_NOOP" : "RECONCILING_UNKNOWN_EFFECT",
      };
    }
    const entry = { key, intent_sha256: sha, status: "IN_PROGRESS", result_sha256: null };
    this.#entries.set(key, entry);
    return { ...entry, status: "CLAIMED" };
  }
  finish(principal, requestId, intent, result) {
    const key = digest(canonical([principal, requestId])),
      old = this.#entries.get(key);
    requireThat(
      old && old.status === "IN_PROGRESS" && old.intent_sha256 === digest(canonical(intent)),
      "JOURNAL_STATE_CONFLICT",
    );
    const entry = { ...old, status: "FINISHED", result_sha256: digest(canonical(result)) };
    this.#entries.set(key, entry);
    return { ...entry };
  }
  snapshot() {
    return structuredClone([...this.#entries.values()]);
  }
  static recover(snapshot) {
    const ledger = new FixtureReplayLedger();
    requireThat(Array.isArray(snapshot), "JOURNAL_STATE_CONFLICT");
    for (const e of snapshot) {
      requireThat(
        e &&
          Object.keys(e).sort().join(",") === "intent_sha256,key,result_sha256,status" &&
          /^[0-9a-f]{64}$/.test(e.key) &&
          /^[0-9a-f]{64}$/.test(e.intent_sha256) &&
          ["IN_PROGRESS", "FINISHED"].includes(e.status) &&
          !ledger.#entries.has(e.key) &&
          (e.status === "IN_PROGRESS"
            ? e.result_sha256 === null
            : /^[0-9a-f]{64}$/.test(e.result_sha256)),
        "JOURNAL_STATE_CONFLICT",
      );
      ledger.#entries.set(e.key, structuredClone(e));
    }
    return ledger;
  }
}
