import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { canonicalJson, signCanonical } from "../src/canonical.mjs";
import { createEnvelope, deliveryReceiptPayload, verifyEnvelope } from "../src/envelope.mjs";
import { acceptEnvelope, listPending } from "../src/spool.mjs";
import { keysAndRegistry, topology } from "./helpers.mjs";

const now = new Date("2030-01-01T00:00:00.000Z");

function task(bound, material, payload = Buffer.from("small exact task payload")) {
  const key = material.privateKeys["MINI/A0"];
  return createEnvelope({ topology: bound, originEndpoint: "MINI/A0", destinationEndpoint: "AIR/A0", kind: "TASK_PROPOSAL", payloadBytes: payload, mediaType: "text/plain", sequence: 1, ttlSeconds: 3600, keyId: key.keyId, publicKeyPem: key.publicKeyPem, privateKeyPem: key.privateKeyPem, now });
}

test("signed Brotli capsule verifies and exact-counterpart routing is mandatory", () => {
  const bound = topology();
  const material = keysAndRegistry(bound);
  const envelope = task(bound, material);
  const verified = verifyEnvelope(envelope, bound, material.registry, { now });
  assert.equal(verified.payloadBytes.toString(), "small exact task payload");
  assert.equal(envelope.authorityAssertions.approvalGranted, false);
  assert.throws(() => createEnvelope({ topology: bound, originEndpoint: "MINI/A0", destinationEndpoint: "AIR/C0", kind: "TASK_PROPOSAL", payloadBytes: Buffer.from("x"), keyId: material.privateKeys["MINI/A0"].keyId, publicKeyPem: material.privateKeys["MINI/A0"].publicKeyPem, privateKeyPem: material.privateKeys["MINI/A0"].privateKeyPem, now }), /EXACT_COUNTERPART/);
});

test("spool accepts exact replay and quarantines divergent same-ID replay", async () => {
  const bound = topology();
  const material = keysAndRegistry(bound);
  const runtimeRoot = await mkdtemp(resolve(tmpdir(), "s11-spool-"));
  const envelope = task(bound, material);
  const first = await acceptEnvelope({ runtimeRoot, envelopeBytes: Buffer.from(canonicalJson(envelope)), topology: bound, registry: material.registry, now });
  const second = await acceptEnvelope({ runtimeRoot, envelopeBytes: Buffer.from(canonicalJson(envelope)), topology: bound, registry: material.registry, now });
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal((await listPending(runtimeRoot, "AIR/A0")).length, 1);

  const divergentNew = task(bound, material, Buffer.from("different valid payload"));
  const { signature: ignored, ...unsignedNew } = divergentNew;
  const unsigned = { ...unsignedNew, messageId: envelope.messageId };
  const divergent = { ...unsigned, signature: signCanonical(unsigned, material.privateKeys["MINI/A0"].privateKeyPem) };
  assert.doesNotThrow(() => verifyEnvelope(divergent, bound, material.registry, { now }));
  await assert.rejects(acceptEnvelope({ runtimeRoot, envelopeBytes: Buffer.from(canonicalJson(divergent)), topology: bound, registry: material.registry, now }), /DIVERGENT_REPLAY_QUARANTINED/);
  assert.equal((await readFile(first.envelopePath, "utf8")), canonicalJson(envelope));
});

test("payload tampering fails before consumption", () => {
  const bound = topology();
  const material = keysAndRegistry(bound);
  const envelope = task(bound, material);
  envelope.payload.sha256 = "f".repeat(64);
  assert.throws(() => verifyEnvelope(envelope, bound, material.registry, { now }), /PAYLOAD_DIGEST/);
});

test("receiver returns a signed reverse delivery receipt without authority claims", async () => {
  const bound = topology();
  const material = keysAndRegistry(bound);
  const runtimeRoot = await mkdtemp(resolve(tmpdir(), "s11-receipt-"));
  const envelope = task(bound, material);
  const accepted = await acceptEnvelope({ runtimeRoot, envelopeBytes: Buffer.from(canonicalJson(envelope)), topology: bound, registry: material.registry, now });
  const airKey = material.privateKeys["AIR/A0"];
  const receipt = createEnvelope({ topology: bound, originEndpoint: "AIR/A0", destinationEndpoint: "MINI/A0", kind: "DELIVERY_RECEIPT", payloadBytes: deliveryReceiptPayload(accepted), mediaType: "application/json", sequence: 1, previousMessageSha256: accepted.envelopeSha256, ttlSeconds: 3600, keyId: airKey.keyId, publicKeyPem: airKey.publicKeyPem, privateKeyPem: airKey.privateKeyPem, now });
  const verified = verifyEnvelope(receipt, bound, material.registry, { now });
  const payload = JSON.parse(verified.payloadBytes.toString("utf8"));
  assert.equal(payload.receivedEnvelopeSha256, accepted.envelopeSha256);
  assert.equal(payload.receiptEstablishesAenAuthority, false);
  assert.equal(payload.receiptEstablishesSemanticOutcome, false);
});
