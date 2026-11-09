import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadConfiguration } from "../src/config.mjs";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));

test("host and policy configuration are closed and authority preserving", async () => {
  const config = await loadConfiguration();
  assert.equal(config.host.status, "INSTALL_CANDIDATE_NOT_ACTIVE");
  assert.equal(config.policy.authority.sector9MayMintCustody, false);
  assert.equal(config.policy.task.externalSurfaceEffectsAuthorized, false);
  assert.equal(config.policy.automaticDelivery.runtimeLeaseRequired, true);
});

test("AEN work package validates against the installed v1 scheduler", async () => {
  const schedulerPath = resolve(root, "..", "aen-triad-mcp-workflow", "src", "scheduler.js");
  const { normalizeWorkPackage } = await import(pathToFileURL(schedulerPath));
  const workPackage = JSON.parse(await readFile(resolve(root, "machine/aen-install-work-package.json"), "utf8"));
  const normalized = normalizeWorkPackage(workPackage);
  assert.equal(normalized.work_orders.length, 1);
  assert.deepEqual(normalized.work_orders[0].waves.map((wave) => wave.ordinal), [1, 2]);
  assert.ok(normalized.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks)).every((task) => ["C0", "A0", "G0"].includes(task.preferred_root)));
  const tasks = normalized.work_orders[0].waves.flatMap((wave) => wave.tasks);
  assert.deepEqual(tasks.map((task) => task.key), ["sector9-v107-c0-implementation-source-freeze", "sector9-v107-a0-independent-source-audit"]);
  assert.deepEqual(tasks[1].depends_on, ["sector9-v107-c0-implementation-source-freeze"]);
  assert.ok(tasks.every((task) => task.scopes.every((scope) => !scope.resource.startsWith("service:") && !scope.resource.includes("runtime-lease"))));
});
