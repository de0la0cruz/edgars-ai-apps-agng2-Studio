import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const blueprint = JSON.parse(readFileSync(resolve(root, "machine/p2-pass-blueprint.v1.json"), "utf8"));

test("strict P2 route has one Owner, four domains, and three external operators", () => {
  assert.equal(blueprint.recommendedTopology.commissioningOwners, 1);
  assert.equal(blueprint.recommendedTopology.validatorDomains, 4);
  assert.equal(blueprint.recommendedTopology.ownerOperatedMaximum, 1);
  assert.equal(blueprint.recommendedTopology.independentExternalOperatorsMinimum, 3);
});

test("P0, P1, P2, and P3 remain distinct and ordered", () => {
  const gates = new Map(blueprint.gates.map((gate) => [gate.id, gate]));
  assert.deepEqual(gates.get("P1_OWNER_VALIDATOR_ROSTER_SEALED").dependsOn, ["P0_PATH1_DOMAIN_EVIDENCE"]);
  assert.deepEqual(gates.get("P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN").dependsOn, ["P1_OWNER_VALIDATOR_ROSTER_SEALED"]);
  assert.deepEqual(gates.get("P3_GENESIS_CANDIDATE_SEALED").dependsOn, ["P2_CHAIN_W8_VALIDATOR_DOMAIN_GREEN"]);
});

test("held transport actions remain STOP", () => {
  for (const stop of blueprint.preservedStops) {
    assert.equal(stop.state, "HOLD");
    assert.equal(stop.next, "STOP");
  }
});

test("package does not claim effects or PASS", () => {
  for (const value of Object.values(blueprint.nonClaims)) assert.equal(value, false);
});

