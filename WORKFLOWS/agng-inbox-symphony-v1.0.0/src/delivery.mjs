import { execFile } from "node:child_process";
import { mkdir, open, readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { assertExactKeys, assertIsoUtc, assertSha256, parseStrictJson, publicError } from "./security.mjs";

const execFileAsync = promisify(execFile);

export function fixedDirective(intent) {
  return [
    "AGNG_INBOX_SYMPHONY_INTENT",
    `intent=${intent.intent_id}`,
    `node=${intent.work_node_id}`,
    `capsule_sha256=${intent.capsule_sha256}`,
    `kind=${intent.kind}`,
    "Open your own Inbox Symphony inbox; verify the exact capsule and current AEN/lease/permit bindings before acting. Do not process another lane's inbox."
  ].join(" ");
}

export function validateDeliveryPermit(permit, intent, config, now = new Date()) {
  assertExactKeys(permit, ["schema_version", "document_class", "intent_id", "target_lane", "capsule_sha256", "effect_class", "issued_at_utc", "expires_at_utc", "approval_receipt_sha256", "activation_publication_sha256", "one_shot"], [], "delivery permit");
  if (permit.schema_version !== "1.0.0" || permit.document_class !== "INBOX_SYMPHONY_ONE_SHOT_DELIVERY_PERMIT" || permit.one_shot !== true) throw new Error("DELIVERY_PERMIT_CLASS_INVALID");
  if (permit.intent_id !== intent.intent_id || permit.target_lane !== intent.target_lane || permit.capsule_sha256 !== intent.capsule_sha256 || permit.effect_class !== intent.effect_class) throw new Error("DELIVERY_PERMIT_BINDING_MISMATCH");
  assertIsoUtc(permit.issued_at_utc, "permit.issued_at_utc");
  assertIsoUtc(permit.expires_at_utc, "permit.expires_at_utc");
  if (Date.parse(permit.expires_at_utc) <= now.getTime()) throw new Error("DELIVERY_PERMIT_EXPIRED");
  assertSha256(permit.approval_receipt_sha256, "permit.approval_receipt_sha256");
  assertSha256(permit.activation_publication_sha256, "permit.activation_publication_sha256");
  if (permit.activation_publication_sha256 !== config.activation_publication_sha256) throw new Error("DELIVERY_PERMIT_ACTIVATION_DRIFT");
  return permit;
}

export class LocalDeliveryWorker {
  constructor({ engine, config }) {
    this.engine = engine;
    this.config = config;
    this.running = false;
  }

  async tick() {
    if (!this.config.automatic_delivery?.enabled) return { terminal: "AUTOMATIC_DELIVERY_DISABLED" };
    if (this.running) return { terminal: "DELIVERY_TICK_COALESCED" };
    this.running = true;
    const results = [];
    try {
      const eligible = Object.values(this.engine.state.intents).filter((intent) => intent.disposition === "READY_TO_DISPATCH" && intent.target_lane.startsWith(`${this.config.host_role}/`));
      for (const intent of eligible) {
        if (!this.deliveryBudgetAvailable(intent.target_lane)) {
          results.push({ intent_id: intent.intent_id, terminal: "AUTOMATIC_WAKE_BUDGET_EXHAUSTED_HELD" });
          continue;
        }
        results.push(await this.deliver(intent));
      }
      return { terminal: "DELIVERY_TICK_COMPLETE", results };
    } finally { this.running = false; }
  }

  deliveryBudgetAvailable(targetLane, now = new Date()) {
    const cutoff = now.getTime() - 3_600_000;
    const count = this.engine.store.events.filter((event) => {
      if (event.type !== "INTENT_DISPOSITION_RECORDED" || !["DISPATCHED", "UNKNOWN"].includes(event.payload.disposition)) return false;
      if (Date.parse(event.occurred_at_utc) < cutoff) return false;
      return this.engine.state.intents[event.payload.intent_id]?.target_lane === targetLane;
    }).length;
    return count < this.engine.policy.limits.max_automatic_wakes_per_lane_per_hour;
  }

  async deliver(intent) {
    const session = this.config.session_bindings[intent.target_lane];
    if (!session) return { intent_id: intent.intent_id, terminal: "TARGET_SESSION_NOT_BOUND" };
    const permitPath = resolve(this.config.automatic_delivery.permit_directory, `${intent.intent_id}.json`);
    let permit;
    try { permit = validateDeliveryPermit(parseStrictJson(await readFile(permitPath, "utf8"), "delivery permit"), intent, this.config); }
    catch (error) { return { intent_id: intent.intent_id, terminal: "AWAITING_EXACT_ONE_SHOT_PERMIT", reason: publicError(error) }; }
    const consumptionPath = resolve(this.config.automatic_delivery.consumption_directory, `${intent.intent_id}.json`);
    await mkdir(this.config.automatic_delivery.consumption_directory, { recursive: true, mode: 0o700 });
    let claim;
    try {
      claim = await open(consumptionPath, "wx", 0o600);
      await claim.writeFile(canonicalJson({ intent_id: intent.intent_id, permit_sha256: sha256(canonicalJson(permit)), claimed_at_utc: new Date().toISOString(), provider_attempt_started: false }));
      await claim.sync();
    } catch (error) {
      if (error?.code === "EEXIST") return { intent_id: intent.intent_id, terminal: "PERMIT_ALREADY_CONSUMED_OR_RECONCILIATION_REQUIRED" };
      throw error;
    } finally { await claim?.close(); }
    const directive = fixedDirective(intent);
    const attempt = { schema_version: "1.0.0", document_class: "INBOX_SYMPHONY_AGENTASTIC_DELIVERY_RECEIPT", intent_id: intent.intent_id, target_lane: intent.target_lane, terminal_id: session.terminal_id, instance_id: session.instance_id, directive_sha256: sha256(directive), attempted_at_utc: new Date().toISOString(), establishes_task_start: false, establishes_authority: false };
    await atomicWrite(resolve(this.config.runtime_root, "delivery-attempts", `${intent.intent_id}.json`), canonicalJson({ ...attempt, outcome: "PROVIDER_ATTEMPT_STARTED_EFFECT_UNKNOWN_UNTIL_RESPONSE" }), 0o600);
    try {
      const { stdout = "" } = await execFileAsync(this.config.agentastic.dev_path, ["--instance", String(session.instance_id), "--json", "send", session.terminal_id, directive], { timeout: 30_000, maxBuffer: 1_000_000, windowsHide: true });
      const receipt = { ...attempt, outcome: "DEV_SEND_ACKNOWLEDGED", stdout_sha256: sha256(stdout) };
      const receiptSha = sha256(canonicalJson(receipt));
      await atomicWrite(resolve(this.config.runtime_root, "delivery-receipts", `${intent.intent_id}.json`), canonicalJson(receipt), 0o600);
      await this.engine.setIntentDisposition(this.config.transport_operators.find((lane) => lane.startsWith(`${this.config.host_role}/`)), intent.intent_id, "DISPATCHED", receiptSha);
      return { intent_id: intent.intent_id, terminal: "DIRECTIVE_SENT_CAPSULE_REMAINS_AUTHORITATIVE", receipt_sha256: receiptSha };
    } catch (error) {
      const receipt = { ...attempt, outcome: "UNKNOWN", error: publicError(error), reconciliation_required: true };
      const receiptSha = sha256(canonicalJson(receipt));
      await atomicWrite(resolve(this.config.runtime_root, "delivery-failures", `${intent.intent_id}.json`), canonicalJson(receipt), 0o600);
      await this.engine.setIntentDisposition(this.config.transport_operators.find((lane) => lane.startsWith(`${this.config.host_role}/`)), intent.intent_id, "UNKNOWN", receiptSha);
      return { intent_id: intent.intent_id, terminal: "UNKNOWN_PROVIDER_EFFECT_QUARANTINED", receipt_sha256: receiptSha };
    }
  }
}
