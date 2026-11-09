import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const policy = JSON.parse(readFileSync(resolve(root, "config/policy.v1.json"), "utf8"));
const tags = JSON.parse(readFileSync(resolve(root, "config/tag-set.v1.json"), "utf8"));
const seat = JSON.parse(readFileSync(resolve(root, "config/seat-index.v1.json"), "utf8"));

test("policy stays look-only", () => {
  assert.equal(policy.green, false);
  assert.equal(policy.actuator, false);
  assert.equal(policy.mayActBindLive, false);
  assert.equal(policy.autoInjectForbidden, true);
  assert.equal(policy.incomingIsActuator, false);
});

test("SUCCESSOR is not an elicitation tag", () => {
  assert.equal(tags.elicitation.includes("SUCCESSOR"), false);
  assert.equal(tags.doNotOverloadSUCCESSOR, true);
});

test("seat index is the closed six and forbids overwrite", () => {
  assert.equal(seat.rows.length, 6);
  assert.equal(seat.overwritePathsForbidden, true);
  assert.deepEqual(
    seat.rows.map((r) => r.writeClass),
    [
      "WF_SUCCESSOR_MAP",
      "WF_ADDENDUM_PACKAGE",
      "WF_NEW_VERSION",
      "WF_STEP_SEAT",
      "GENERATIONS_ROUTE_ONLY",
      "NO_WF_WRITE"
    ]
  );
});
