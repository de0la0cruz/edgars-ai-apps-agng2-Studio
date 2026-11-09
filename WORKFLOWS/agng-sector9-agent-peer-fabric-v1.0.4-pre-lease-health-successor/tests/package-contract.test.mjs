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
  assert.deepEqual(normalized.work_orders[0].waves.map((wave) => wave.ordinal), [1, 2, 3, 4, 5, 6]);
  assert.ok(normalized.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks)).every((task) => ["C0", "A0", "G0"].includes(task.preferred_root)));
  const tasks = normalized.work_orders[0].waves.flatMap((wave) => wave.tasks);
  for (const key of ["sector9-v104-c0-runtime-lease", "sector9-v104-a0-runtime-lease", "sector9-v104-g0-runtime-lease"]) {
    assert.deepEqual(tasks.find((task) => task.key === key).depends_on, ["sector9-v104-g0-pre-lease-health"]);
  }
});
