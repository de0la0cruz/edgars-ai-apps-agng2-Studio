import test from "node:test";
import assert from "node:assert/strict";
import { activationAllowsEndpoint, validateActivationRecord } from "../src/activation.mjs";
import { activation, keysAndRegistry, topology } from "./helpers.mjs";

const now = new Date("2030-01-01T12:00:00.000Z");

test("roots-only activation requires all three Mini root signatures", () => {
  const bound = topology();
  const material = keysAndRegistry(bound);
  const record = activation(bound, material.registry, material.privateKeys, new Date("2030-01-01T00:00:00.000Z"));
  assert.equal(validateActivationRecord(record, bound, material.registry, { now }), record);
  assert.equal(activationAllowsEndpoint(record, "AIR/A0"), true);
  assert.equal(activationAllowsEndpoint(record, "AIR/A1"), false);
  record.signatures.pop();
  assert.throws(() => validateActivationRecord(record, bound, material.registry, { now }), /THREE_MINI_ROOT_SIGNATURES/);
});

test("a draft trust registry cannot activate watchers", () => {
  const bound = topology();
  const material = keysAndRegistry(bound);
  const record = activation(bound, material.registry, material.privateKeys, new Date("2030-01-01T00:00:00.000Z"));
  material.registry.status = "DRAFT_NOT_ACTIVE";
  material.registry.aenAdmissionPublicationId = null;
  material.registry.aenAdmissionPublicationSha256 = null;
  assert.throws(() => validateActivationRecord(record, bound, material.registry, { now }), /AEN_ADMITTED_TRUST/);
});
