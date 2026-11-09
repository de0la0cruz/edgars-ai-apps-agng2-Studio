import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { parseJsonStrict } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";

const EXPECTED_A0 = "agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/7816818C-CC4A-4BDB-A505-D4BEF16B8E34/A0";
const PREDECESSOR_A0 = "agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/60C5A837-E8D5-4414-B7EA-E85721EF841D/A0";

async function readJson(path) {
  return parseJsonStrict(await readFile(path, "utf8"), path);
}

test("v1.0.3 binds the observed A0 pane but fails closed on the authoring AEN divergence", async () => {
  const pkg = await readJson("package.json");
  const config = await readJson("config/host-bound.v1.0.json");
  const binding = await readJson("machine/host-binding-successor.v1.0.3.json");

  assert.equal(pkg.version, "1.0.3");
  assert.equal(validateConfigObject(config), config);
  assert.equal(config.packageStatus, "CANDIDATE_NOT_ACTIVE");
  assert.equal(config.runtimeMode, "CANDIDATE");
  assert.equal(config.allowActivation, false);
  assert.equal(config.roots.find(({ rootId }) => rootId === "A0").endpointId, EXPECTED_A0);
  assert.equal(config.resourceCatalog.some(({ resourceId }) => resourceId === "TERMINAL:7816818C-CC4A-4BDB-A505-D4BEF16B8E34"), true);
  assert.equal(config.resourceCatalog.some(({ resourceId }) => resourceId === "TERMINAL:60C5A837-E8D5-4414-B7EA-E85721EF841D"), false);

  assert.equal(binding.sourceEvidence.publicationId, "pub_56df97566fd643a889f25661a87134b7");
  assert.equal(binding.sourceEvidence.payloadDigestSha256, "23282c2f38552f8743eb499072b27f89ad883196ca97aa1e0eb39f24f46abdac");
  assert.equal(binding.authoringAenReadback.rootEndpoints.A0, PREDECESSOR_A0);
  assert.equal(binding.observedLiveAgentasticEndpoints.A0, EXPECTED_A0);
  assert.equal(binding.candidateConfiguredEndpoints.A0, EXPECTED_A0);
  assert.equal(binding.authoringDivergences.length, 1);
  assert.equal(binding.preW1Gate.requiredMismatchCount, 0);
  assert.equal(binding.preW1Gate.requiresThreeDistinctRootReceipts, true);
  assert.equal(binding.authorizedByThisCandidate.materializeShadowAfterJoin, true);
  assert.equal(binding.authorizedByThisCandidate.startShadow, false);
  assert.equal(binding.authorizedByThisCandidate.w2ThroughW7, false);
  assert.equal(binding.authorizedByThisCandidate.externalEffects, false);
});

test("machine work package repairs and joins before materialization and exposes no start task", async () => {
  const machine = await readJson("machine/aen-install-work-package.json");
  const tasks = machine.work_orders.flatMap(({ waves }) => waves.flatMap(({ tasks }) => tasks));
  const keys = new Set(tasks.map(({ key }) => key));
  const join = tasks.find(({ key }) => key === "sector10-v103-c0-host-binding-join");
  const materialize = tasks.find(({ key }) => key === "sector10-v103-g0-shadow-materialize");

  assert.ok(join);
  assert.ok(materialize);
  assert.deepEqual(new Set(join.depends_on), new Set([
    "sector10-v103-c0-host-binding-readback",
    "sector10-v103-a0-endpoint-repair-readback",
    "sector10-v103-g0-agentastic-binding-readback"
  ]));
  assert.deepEqual(materialize.depends_on, ["sector10-v103-c0-host-binding-join"]);
  assert.equal(tasks.some(({ key }) => /start-shadow|shadow-start/iu.test(key)), false);
  assert.equal(tasks.some(({ scopes }) => scopes.some(({ resource, mode }) => mode === "EXECUTE" && /launchctl|bootstrap|bootout/iu.test(resource))), false);
  assert.equal(keys.has("sector10-g0-shadow-install"), false);
  assert.equal(keys.has("sector10-g0-shadow-start-readback"), false);
});
