import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const workPackage = JSON.parse(readFileSync(new URL("../machine/aen-install-work-package.json", import.meta.url), "utf8"));
const binding = JSON.parse(readFileSync(new URL("../machine/prerequisite-binding.json", import.meta.url), "utf8"));
const tasks = workPackage.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks));

test("binds the exact frozen v1.0.5 audit boundary", () => {
  assert.equal(binding.frozenCandidate.workflowId, "wf_8044f8924eeb4c6c855192e0615733ae");
  assert.equal(binding.frozenCandidate.c0PublicationId, "pub_28fed2ae6d934ae590247a343073207e");
  assert.equal(binding.singleDesignatedAudit.taskId, "task_53357e46a98c4ebd92ed5c3f16baacbe");
  assert.equal(binding.singleDesignatedAudit.auditorRoot, "A0");
  assert.equal(binding.singleDesignatedAudit.semanticReauditForbiddenForSameTuple, true);
});

test("releases three disjoint roots in the first wave", () => {
  const first = workPackage.work_orders[0].waves[0].tasks;
  assert.deepEqual(new Set(first.map((task) => task.preferred_root)), new Set(["C0", "A0", "G0"]));
  const writes = first.map((task) => task.scopes.filter((scope) => scope.mode === "WRITE").map((scope) => scope.resource));
  assert.equal(new Set(writes.flat()).size, writes.flat().length);
});

test("contains no semantic re-audit or material-effect task", () => {
  assert.equal(tasks.length, 4);
  assert.equal(tasks.some((task) => /audit/.test(task.key)), false);
  assert.equal(tasks.some((task) => /independently audit the immutable v1\.0\.5/i.test(task.title)), false);
  for (const task of tasks) {
    assert.equal(task.scopes.some((scope) => scope.mode === "CONTROL"), false);
    assert.equal(task.scopes.some((scope) => /runtime-lease\.v1\.json/.test(scope.resource) && scope.mode === "WRITE"), false);
    assert.match(task.description, /Do not|do not/);
  }
});

test("second wave is only a mechanical join", () => {
  const second = workPackage.work_orders[0].waves[1].tasks;
  assert.equal(second.length, 1);
  assert.match(second[0].title, /Mechanically join/);
  assert.equal(second[0].depends_on.length, 3);
});
