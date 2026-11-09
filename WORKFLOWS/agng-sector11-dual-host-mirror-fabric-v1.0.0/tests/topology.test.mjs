import test from "node:test";
import assert from "node:assert/strict";
import { bindTopology, counterpart, validateHostBinding, validateTopology } from "../src/contract.mjs";
import { hostBinding, SYNTHETIC_CHILDREN } from "./helpers.mjs";

test("binds exactly nine Mini sessions to nine exact Air mirrors", () => {
  const bound = bindTopology(hostBinding("MINI"), hostBinding("AIR"));
  assert.equal(validateTopology(bound), bound);
  assert.deepEqual(bound.children, SYNTHETIC_CHILDREN);
  assert.equal(bound.pairs.length, 9);
  assert.equal(counterpart("AIR/G4"), "MINI/G4");
  assert.deepEqual(bound.authority.aenRoots, ["MINI/A0", "MINI/C0", "MINI/G0"]);
  assert.equal(bound.authority.airDirectPublish, false);
  assert.equal(bound.authority.airApprove, false);
});

test("Air roots cannot carry AEN_ROOT_ID semantics", () => {
  const air = hostBinding("AIR");
  air.sessions.find((item) => item.logicalId === "A0").expectedAenRootId = "A0";
  assert.throws(() => validateHostBinding(air), /AEN_ROOT_BOUNDARY/);
});

test("mismatched or invented child sets fail closed", () => {
  const air = hostBinding("AIR", ["A1", "A2", "A3", "C1", "G1", "G5"]);
  assert.throws(() => bindTopology(hostBinding("MINI"), air), /CHILD_SETS_DO_NOT_MATCH/);
});
