import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workPackage = JSON.parse(readFileSync(new URL("../machine/aen-install-work-package.json", import.meta.url), "utf8"));
const binding = JSON.parse(readFileSync(new URL("../machine/prerequisite-binding.json", import.meta.url), "utf8"));
const contract = JSON.parse(readFileSync(new URL("../machine/a0-endpoint-rebind-contract.json", import.meta.url), "utf8"));
const tasks = workPackage.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks));

test("binds one predecessor A0 verdict and the exact endpoint drift", () => {
  assert.equal(binding.predecessor.auditTaskId, "task_4f52ade2f89346b3ae11cac47eb98df8");
  assert.equal(binding.predecessor.auditContractSha256, "37a4958f11847e253ec75ce909e02663f611d3261691bb60a715e03cd1ceb639");
  assert.match(binding.endpointDrift.oldAuthenticatedEndpoint, /60C5A837-E8D5-4414-B7EA-E85721EF841D/);
  assert.match(binding.endpointDrift.currentAuthenticatedEndpoint, /B0FD05BA-A5BF-4AEC-9A23-4FA13A513DB1/);
  assert.equal(binding.endpointDrift.uriComponentMustNotBeInferredAsTerminalResource, true);
});

test("first wave releases three disjoint root writers", () => {
  const first = workPackage.work_orders[0].waves[0].tasks;
  assert.deepEqual(new Set(first.map((task) => task.preferred_root)), new Set(["C0", "A0", "G0"]));
  const writes = first.flatMap((task) => task.scopes.filter((scope) => scope.mode === "WRITE").map((scope) => scope.resource));
  assert.equal(new Set(writes).size, writes.length);
});

test("contains zero audits and zero W1-W7 or material-effect authority", () => {
  assert.equal(tasks.length, 4);
  assert.equal(tasks.some((task) => /audit/.test(task.key)), false);
  assert.equal(tasks.some((task) => task.scopes.some((scope) => scope.mode === "CONTROL")), false);
  assert.equal(tasks.some((task) => task.scopes.some((scope) => /LaunchAgents/.test(scope.resource) && scope.mode !== "READ")), false);
  assert.equal(contract.forbidden.includes("W1_THROUGH_W7"), true);
  assert.equal(contract.forbidden.includes("EXTERNAL_EFFECT"), true);
});

test("mechanical join waits for all three factual outputs", () => {
  const second = workPackage.work_orders[0].waves[1].tasks[0];
  assert.match(second.title, /Mechanically join/);
  assert.equal(second.depends_on.length, 3);
});

