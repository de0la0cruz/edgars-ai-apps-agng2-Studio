import test from "node:test";
import assert from "node:assert/strict";
import { parseStrictJson, secretFindings } from "../src/security.mjs";
import { signTaskEnvelope, validateTaskEnvelope, verifyTaskEnvelopeSignature } from "../src/envelope.mjs";
import { sha256Json } from "../src/canonical.mjs";
import { consumeInvocationPermit, validateRuntimeLease } from "../src/runtime-lease.mjs";
import { fixture, validEnvelope, validLease } from "./helpers.mjs";

test("strict JSON rejects duplicate and prototype keys", () => {
  assert.throws(() => parseStrictJson('{"x":1,"x":2}'), /duplicate key/);
  assert.throws(() => parseStrictJson('{"__proto__":{}}'), /forbidden key/);
});

test("secret scanner catches representative values", () => {
  assert.deepEqual(secretFindings("api_key=abcdefghijklmno"), ["SECRET_ASSIGNMENT"]);
  assert.deepEqual(secretFindings("ordinary digest deadbeef"), []);
});

test("valid signed task keeps epoch and custody fences distinct and binds each to live readback", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  validateTaskEnvelope(envelope, f.configuration.policy);
  assert.equal(verifyTaskEnvelopeSignature(envelope, f.keys.C0.publicPem), true);
  validateTaskEnvelope(envelope, f.configuration.policy, { aenReadback: {
    epochId: envelope.aen.epochId,
    epochFence: envelope.aen.epochFence,
    acceptedCustody: envelope.aen.custody.map((item) => ({ ...item, state: "ACCEPTED" })),
  } });
  assert.throws(() => validateTaskEnvelope({ ...envelope, idempotencyKey: "0".repeat(64) }, f.configuration.policy), /IDEMPOTENCY/);
  const stale = structuredClone(envelope);
  stale.aen.custody[0].fence += 1;
  assert.throws(() => validateTaskEnvelope(stale, f.configuration.policy, { aenReadback: {
    epochId: envelope.aen.epochId,
    epochFence: envelope.aen.epochFence,
    acceptedCustody: envelope.aen.custody.map((item) => ({ ...item, state: "ACCEPTED" })),
  } }), /CUSTODY_LIVE_READBACK/);
});

test("self routes, A1 routes, and mismatched external classes fail", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  assert.throws(() => validateTaskEnvelope({ ...envelope, recipientRoots: ["C0"] }, f.configuration.policy), /ROUTE/);
  assert.throws(() => validateTaskEnvelope({ ...envelope, recipientRoots: ["A1"] }, f.configuration.policy), /ROUTE/);
  assert.throws(() => validateTaskEnvelope({ ...envelope, riskClass: "EXTERNAL" }, f.configuration.policy), /EXTERNAL_EFFECT_CLASS_REQUIRED/);
});

test("task scopes and transported custody references are an exact set", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  envelope.task.scopes = ["fs:/tmp/sector9-fixture:READ", "fs:/tmp/unheld:WRITE"];
  envelope.task.scopeSha256 = sha256Json([...envelope.task.scopes].sort());
  const { signature: ignored, ...unsigned } = envelope;
  const resigned = signTaskEnvelope(unsigned, f.keys.C0);
  assert.throws(() => validateTaskEnvelope(resigned, f.configuration.policy), /EXACTLY_BOUND_TO_CUSTODY/);
});

test("runtime lease is bounded and matches exact endpoint and task epoch", async () => {
  const f = await fixture();
  const envelope = validEnvelope({ key: f.keys.C0 });
  const lease = validLease({ root: "A0", hostConfig: f.configuration.host });
  assert.equal(validateRuntimeLease(lease, "A0", f.configuration.host, f.configuration.policy, envelope).rootId, "A0");
  assert.throws(() => validateRuntimeLease({ ...lease, endpointSubject: "agentastic://wrong/A0" }, "A0", f.configuration.host, f.configuration.policy, envelope), /ENDPOINT/);
  assert.throws(() => validateRuntimeLease({ ...lease, expiresAtUtc: new Date(Date.now() - 1).toISOString() }, "A0", f.configuration.host, f.configuration.policy, envelope), /EXPIRED_OR_OVERSIZED/);
});

test("runtime lease provider permits are durable and one-shot", async () => {
  const f = await fixture();
  const lease = validLease({ root: "C0", hostConfig: f.configuration.host, maximumDeliveries: 2 });
  validateRuntimeLease(lease, "C0", f.configuration.host, f.configuration.policy);
  const first = await consumeInvocationPermit(f.directory, lease, { taskId: "s9task_00000000000000000000000000000001", envelopeSha256: "a".repeat(64), purpose: "TASK_DELIVERY" });
  const second = await consumeInvocationPermit(f.directory, lease, { taskId: "s9task_00000000000000000000000000000002", envelopeSha256: "b".repeat(64), purpose: "RESULT_DELIVERY" });
  assert.notEqual(first.permitId, second.permitId);
  await assert.rejects(consumeInvocationPermit(f.directory, lease, { taskId: "s9task_00000000000000000000000000000003", envelopeSha256: "c".repeat(64), purpose: "TASK_DELIVERY" }), /PERMITS_EXHAUSTED/);
  assert.throws(() => validateRuntimeLease({ ...lease, invocationPermits: [lease.invocationPermits[0], lease.invocationPermits[0]] }, "C0", f.configuration.host, f.configuration.policy), /PERMIT_SET/);
});
