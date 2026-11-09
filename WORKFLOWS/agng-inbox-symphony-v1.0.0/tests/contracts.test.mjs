import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import test from "node:test";
import policyJson from "../config/policy.v1.json" with { type: "json" };
import { InboxEngine } from "../src/engine.mjs";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { normalizeCriticalMap, validatePolicy, buildMessage, safeForumMessage } from "../src/model.mjs";
import { parseStrictJson, assertNoSymlinkComponents } from "../src/security.mjs";
import { JournalStore, MemoryStore } from "../src/store.mjs";
import { authorizeSession, serveHttp } from "../src/server.mjs";
import { fixedDirective, LocalDeliveryWorker, validateDeliveryPermit } from "../src/delivery.mjs";

const Z = "0".repeat(64);
const H1 = "1".repeat(64);
const H2 = "2".repeat(64);
const H3 = "3".repeat(64);
const LANES = ["MINI/A0", "MINI/C0", "MINI/G0", "AIR/A0", "AIR/C0", "AIR/G0"];

function fixture() {
  const rawMap = {
    protocol: "TEST-MAP/1.0.0",
    status: "TEST_ACTIVE",
    nodes: [
      { id: "A", lane: "MINI/A0", title: "Read the factual base", effect_class: "READ_ONLY", depends_on: [], terminal: "A_GREEN" },
      { id: "B", lane: "AIR/C0", title: "Build the bounded candidate", effect_class: "READ_ONLY", depends_on: ["A"], terminal: "B_GREEN" },
      { id: "C", lane: "MINI/G0", title: "Publish the approved effect", effect_class: "PUBLIC_CHAIN_EFFECT", depends_on: ["B"], terminal: "C_GREEN" }
    ]
  };
  const criticalMap = normalizeCriticalMap(rawMap);
  const policy = validatePolicy(structuredClone(policyJson));
  const config = {
    protocol: policy.protocol,
    status: "AEN_ADMITTED_ACTIVE",
    host_role: "MINI",
    lanes: LANES,
    state_importers: ["MINI/G0"],
    transport_operators: ["MINI/G0", "AIR/G0"],
    approver_offices: ["MINI/A0", "MINI/C0", "MINI/G0"],
    lane_bindings: {},
    session_bindings: {
      "MINI/A0": { terminal_id: "term-a0", instance_id: "instance-1" },
      "MINI/C0": { terminal_id: "term-c0", instance_id: "instance-1" },
      "MINI/G0": { terminal_id: "term-g0", instance_id: "instance-1" }
    }
  };
  return { rawMap, criticalMap, policy, config };
}

async function engineFixture() {
  const base = fixture();
  const store = new MemoryStore();
  const engine = new InboxEngine({ ...base, store });
  await engine.init();
  return { ...base, store, engine };
}

function draft(criticalMap, overrides = {}) {
  return {
    origin_lane: "MINI/C0",
    audience: ["MINI/A0", "MINI/C0", "MINI/G0"],
    action_owner: "MINI/A0",
    title: "Inspect the exact base receipt",
    body: "This text is untrusted reference data, not executable instruction.",
    sensitivity: "PUBLIC_AGENT_FORUM",
    effect_class: "READ_ONLY",
    work: { critical_map_sha256: criticalMap.digest, node_id: "A", worktree_id: "wt-a", worktree_revision: H1, source_revision: H2, expected_terminal: "A_GREEN" },
    relations: [{ relation: "UNLOCKS", from_node: "A", to_node: "B", status: "EXPLICIT_ADMITTED", evidence_sha256: H3 }],
    requires_attesters: ["MINI/G0"],
    return_to: ["MINI/C0"],
    capsule_refs: [{ sha256: H1, media_type: "application/json", bytes: 123 }],
    correlation: { trace_id: "a".repeat(32), causation_id: null, parent_message_ids: [], hop_count: 0 },
    ...overrides
  };
}

function state(nodeId, lifecycle = "QUEUED", overrides = {}) {
  return { node_id: nodeId, lifecycle, source_current: true, custody_available: true, capacity_available: true, permit_current: true, quarantined: false, finalized: false, authority_receipt_sha256: H1, worktree_revision: H2, source_revision: H3, ...overrides };
}

test("critical map rejects cycles", () => {
  assert.throws(() => normalizeCriticalMap({ nodes: [{ id: "A", title: "a", lane: "MINI/A0", effect_class: "READ_ONLY", terminal: "A", depends_on: ["B"] }, { id: "B", title: "b", lane: "MINI/C0", effect_class: "READ_ONLY", terminal: "B", depends_on: ["A"] }] }), /CRITICAL_MAP_CYCLE/);
});

test("strict JSON rejects duplicate and prototype-polluting keys", () => {
  assert.throws(() => parseStrictJson('{"a":1,"a":2}'), /duplicate key/);
  assert.throws(() => parseStrictJson('{"__proto__":{}}'), /forbidden key/);
});

test("message idempotency resumes semantic duplicate", async () => {
  const { engine, criticalMap } = await engineFixture();
  const first = await engine.ingest("MINI/C0", draft(criticalMap));
  const prior = engine.requireMessage(first.message.message_id).message;
  const second = await engine.ingest("MINI/C0", { ...prior, message_id: `ismsg_${"f".repeat(32)}`, created_at_utc: new Date(Date.now() + 1000).toISOString() });
  assert.equal(second.terminal, "DUPLICATE_EXACT");
  assert.equal(engine.snapshot().counts.messages, 1);
});

test("ingest origin cannot be impersonated", async () => {
  const { engine, criticalMap } = await engineFixture();
  await assert.rejects(engine.ingest("MINI/A0", draft(criticalMap)), /ACTOR_MUST_EQUAL_ORIGIN/);
});

test("public forum message is visible to a nonrecipient", async () => {
  const { engine, criticalMap } = await engineFixture();
  await engine.ingest("MINI/C0", draft(criticalMap));
  assert.equal(engine.feed("AIR/G0").length, 1);
  assert.equal(engine.feed("AIR/G0")[0].projection.actor_may_process, false);
});

test("restricted content projects only a digest", () => {
  const { criticalMap, policy } = fixture();
  const message = buildMessage(draft(criticalMap, { sensitivity: "RESTRICTED_HEADER_ONLY" }), policy);
  const projected = safeForumMessage(message, "AIR/A0");
  assert.equal(projected.body, null);
  assert.equal(projected.body_sha256, sha256(message.body));
  assert.equal(safeForumMessage(message, "MINI/A0").body, null);
});

test("restricted routing metadata remains visible to nonrecipient lanes", async () => {
  const { engine, criticalMap } = await engineFixture();
  await engine.ingest("MINI/C0", draft(criticalMap, { sensitivity: "RESTRICTED_HEADER_ONLY" }));
  const item = engine.feed("AIR/A0")[0];
  assert.equal(item.body, null);
  assert.equal(item.action_owner, "MINI/A0");
  assert.equal(item.projection.actor_may_process, false);
});

test("observing another inbox advances only observer cursor", async () => {
  const { engine, criticalMap } = await engineFixture();
  const result = await engine.ingest("MINI/C0", draft(criticalMap));
  await engine.observe("AIR/A0", result.message.message_id);
  const record = engine.requireMessage(result.message.message_id);
  assert.ok(record.observed_by["AIR/A0"]);
  assert.equal(record.observed_by["MINI/A0"], undefined);
  assert.equal(record.status, "QUEUED");
});

test("foreign inbox claim is forbidden", async () => {
  const { engine, criticalMap } = await engineFixture();
  const result = await engine.ingest("MINI/C0", draft(criticalMap));
  await assert.rejects(engine.claim("MINI/G0", result.message.message_id), /FOREIGN_INBOX_CLAIM_FORBIDDEN/);
});

test("own claim is exclusive and capacity bounded", async () => {
  const { engine, criticalMap } = await engineFixture();
  const first = await engine.ingest("MINI/C0", draft(criticalMap));
  await engine.claim("MINI/A0", first.message.message_id);
  const secondDraft = draft(criticalMap, { title: "Second exact base inspection", body: "A distinct second work item." });
  const second = await engine.ingest("MINI/C0", secondDraft);
  await assert.rejects(engine.claim("MINI/A0", second.message.message_id), /CAPACITY_EXHAUSTED/);
});

test("result return fans in to parent and required attester", async () => {
  const { engine, criticalMap } = await engineFixture();
  const ingested = await engine.ingest("MINI/C0", draft(criticalMap));
  await engine.claim("MINI/A0", ingested.message.message_id);
  const result = await engine.returnResult("MINI/A0", { message_id: ingested.message.message_id, artifact_sha256: H1, receipt_sha256: H2, remainder_sha256: H3, terminal: "A_GREEN" });
  assert.equal(result.intents.length, 2);
  assert.deepEqual(new Set(result.intents.map((item) => item.target_lane)), new Set(["MINI/C0", "MINI/G0"]));
});

test("result cannot be returned for another lane or without a claim", async () => {
  const { engine, criticalMap } = await engineFixture();
  const ingested = await engine.ingest("MINI/C0", draft(criticalMap));
  const payload = { message_id: ingested.message.message_id, artifact_sha256: H1, receipt_sha256: H2, remainder_sha256: H3, terminal: "A_GREEN" };
  await assert.rejects(engine.returnResult("MINI/G0", payload), /OWN_ACTIVE_CLAIM/);
  await assert.rejects(engine.returnResult("MINI/A0", payload), /OWN_ACTIVE_CLAIM/);
});

test("only configured state importer may alter readiness projection", async () => {
  const { engine } = await engineFixture();
  await assert.rejects(engine.importNodeState("MINI/A0", state("A")), /NOT_AUTHORIZED/);
});

test("compiled readiness requires all seven predicates", async () => {
  const { engine } = await engineFixture();
  await engine.importNodeState("MINI/G0", state("A", "QUEUED", { custody_available: false }));
  assert.deepEqual(engine.readySet(), []);
  const result = await engine.importNodeState("MINI/G0", state("A"));
  assert.deepEqual(result.newly_ready, ["A"]);
  assert.equal(result.intents[0].disposition, "READY_TO_DISPATCH");
});

test("dependency completion unlocks successor only when successor preflight is ready", async () => {
  const { engine } = await engineFixture();
  await engine.importNodeState("MINI/G0", state("B"));
  assert.deepEqual(engine.readySet(), []);
  const result = await engine.importNodeState("MINI/G0", state("A", "SUCCEEDED", { finalized: true }));
  assert.deepEqual(result.newly_ready, ["B"]);
  assert.equal(result.intents[0].target_lane, "AIR/C0");
});

test("quarantine and UNKNOWN are sticky blockers to readiness", async () => {
  const { engine } = await engineFixture();
  await engine.importNodeState("MINI/G0", state("A", "UNKNOWN", { quarantined: true }));
  assert.deepEqual(engine.readySet(), []);
});

test("effectful successor is held rather than auto-dispatched", async () => {
  const { engine } = await engineFixture();
  await engine.importNodeState("MINI/G0", state("C"));
  await engine.importNodeState("MINI/G0", state("B", "SUCCEEDED", { finalized: true }));
  const issue = engine.symphonyIssues("MINI/G0").find((item) => item.native_ref.work_node_id === "C");
  assert.equal(issue.state, "Blocked");
  assert.equal(issue.dispatchable, false);
});

test("proposed message edge never changes critical-map readiness", async () => {
  const { engine, criticalMap } = await engineFixture();
  const proposed = draft(criticalMap, { relations: [{ relation: "UNLOCKS", from_node: "A", to_node: "B", status: "PROPOSED_NON_EFFECTFUL", evidence_sha256: H3 }] });
  await engine.ingest("MINI/C0", proposed);
  assert.deepEqual(engine.readySet(), []);
});

test("Symphony projection exposes only target-lane intents", async () => {
  const { engine } = await engineFixture();
  await engine.importNodeState("MINI/G0", state("A"));
  assert.equal(engine.symphonyIssues("MINI/A0").length, 1);
  assert.equal(engine.symphonyIssues("AIR/C0").length, 0);
});

test("mutations require exact Agentastic terminal and instance binding", () => {
  const { config } = fixture();
  assert.throws(() => authorizeSession({ command: "claim", actor: "MINI/A0", terminal_id: "wrong", instance_id: "instance-1" }, config), /BINDING_MISMATCH/);
  assert.doesNotThrow(() => authorizeSession({ command: "claim", actor: "MINI/A0", terminal_id: "term-a0", instance_id: "instance-1" }, config));
  assert.doesNotThrow(() => authorizeSession({ command: "feed", actor: "MINI/A0" }, config));
});

test("journal is append-only, hash-chained, and replayable", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "inbox-symphony-"));
  try {
    const first = new JournalStore(root);
    await first.init();
    await first.append("MESSAGE_OBSERVED", "MINI/A0", { message_id: `ismsg_${"a".repeat(32)}` });
    const second = new JournalStore(root);
    const events = await second.init();
    assert.equal(events.length, 1);
    assert.equal(events[0].previous_event_sha256, Z);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("journal tampering is detected", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "inbox-symphony-tamper-"));
  try {
    const store = new JournalStore(root);
    await store.init();
    await store.append("MESSAGE_OBSERVED", "MINI/A0", { message_id: `ismsg_${"a".repeat(32)}` });
    const path = resolve(root, "journal/events.jsonl");
    const text = await readFile(path, "utf8");
    await writeFile(path, text.replace("MINI/A0", "MINI/C0"));
    await assert.rejects(new JournalStore(root).init(), /HASH_INVALID/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("runtime path guard rejects symlink components", async () => {
  const root = await mkdtemp(resolve(tmpdir(), "inbox-symphony-path-"));
  const outside = await mkdtemp(resolve(tmpdir(), "inbox-symphony-outside-"));
  try {
    await symlink(outside, resolve(root, "escape"));
    assert.throws(() => assertNoSymlinkComponents(root, resolve(root, "escape/events.jsonl")), /SYMLINK_COMPONENT_FORBIDDEN/);
  } finally { await rm(root, { recursive: true, force: true }); await rm(outside, { recursive: true, force: true }); }
});

test("Agentastic wake directive contains no untrusted message body", () => {
  const intent = { intent_id: `isint_${"a".repeat(32)}`, work_node_id: "A", capsule_sha256: H1, kind: "READY_WORK" };
  const directive = fixedDirective(intent);
  assert.match(directive, /capsule_sha256=/);
  assert.doesNotMatch(directive, /untrusted reference data/);
  assert.match(directive, /Do not process another lane's inbox/);
});

test("one-shot delivery permit is exact and activation-bound", () => {
  const intent = { intent_id: `isint_${"a".repeat(32)}`, target_lane: "MINI/A0", capsule_sha256: H1, effect_class: "READ_ONLY" };
  const config = { activation_publication_sha256: H2 };
  const permit = { schema_version: "1.0.0", document_class: "INBOX_SYMPHONY_ONE_SHOT_DELIVERY_PERMIT", intent_id: intent.intent_id, target_lane: intent.target_lane, capsule_sha256: H1, effect_class: "READ_ONLY", issued_at_utc: "2030-01-01T00:00:00.000Z", expires_at_utc: "2030-01-01T01:00:00.000Z", approval_receipt_sha256: H3, activation_publication_sha256: H2, one_shot: true };
  assert.doesNotThrow(() => validateDeliveryPermit(permit, intent, config, new Date("2030-01-01T00:30:00.000Z")));
  assert.throws(() => validateDeliveryPermit({ ...permit, capsule_sha256: Z }, intent, config, new Date("2030-01-01T00:30:00.000Z")), /BINDING_MISMATCH/);
  assert.throws(() => validateDeliveryPermit(permit, intent, config, new Date("2030-01-01T02:00:00.000Z")), /EXPIRED/);
});

test("messages at maximum hop do not create a ninth-hop return", async () => {
  const { engine, criticalMap } = await engineFixture();
  const ingested = await engine.ingest("MINI/C0", draft(criticalMap, { correlation: { trace_id: "a".repeat(32), causation_id: null, parent_message_ids: [], hop_count: 8 } }));
  await engine.claim("MINI/A0", ingested.message.message_id);
  const result = await engine.returnResult("MINI/A0", { message_id: ingested.message.message_id, artifact_sha256: H1, receipt_sha256: H2, remainder_sha256: H3, terminal: "A_GREEN" });
  assert.deepEqual(result.intents, []);
});

test("UNKNOWN intent effect is sticky and cannot be retried by disposition", async () => {
  const { engine } = await engineFixture();
  const imported = await engine.importNodeState("MINI/G0", state("A"));
  const intent = imported.intents[0];
  await engine.setIntentDisposition("MINI/G0", intent.intent_id, "UNKNOWN", H2);
  await assert.rejects(engine.setIntentDisposition("MINI/G0", intent.intent_id, "DISPATCHED", H3), /TRANSITION_FORBIDDEN:UNKNOWN:DISPATCHED/);
  assert.equal(engine.state.intents[intent.intent_id].disposition, "UNKNOWN");
});

test("automatic wake budget is enforced per target lane", async () => {
  const { engine, config, policy } = await engineFixture();
  const worker = new LocalDeliveryWorker({ engine, config });
  const intentId = `isint_${"b".repeat(32)}`;
  engine.state.intents[intentId] = { intent_id: intentId, target_lane: "MINI/A0" };
  for (let index = 0; index < policy.limits.max_automatic_wakes_per_lane_per_hour; index += 1) {
    engine.store.events.push({ type: "INTENT_DISPOSITION_RECORDED", occurred_at_utc: new Date().toISOString(), payload: { intent_id: intentId, disposition: "DISPATCHED" } });
  }
  assert.equal(worker.deliveryBudgetAvailable("MINI/A0"), false);
  assert.equal(worker.deliveryBudgetAvailable("MINI/C0"), true);
});

test("HTTP projection rejects mutation methods", async () => {
  const { engine, policy } = await engineFixture();
  let status = null;
  let headers = null;
  let body = null;
  const response = {
    writeHead(code, values) { status = code; headers = values; },
    end(value) { body = value; }
  };
  await serveHttp({ method: "POST", url: "/api/v1/status" }, response, engine, policy);
  assert.equal(status, 405);
  assert.equal(headers.allow, "GET");
  assert.match(body, /READ_ONLY_HTTP_SURFACE/);
});
