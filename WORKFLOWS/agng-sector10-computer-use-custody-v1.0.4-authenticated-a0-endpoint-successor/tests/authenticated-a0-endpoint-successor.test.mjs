import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

import { parseJsonStrict } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";

const AUTHENTICATED_A0 = "agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/60C5A837-E8D5-4414-B7EA-E85721EF841D/A0";
const LIVE_A0_PANE_RESOURCE = "TERMINAL:7816818C-CC4A-4BDB-A505-D4BEF16B8E34";
const DEFECTIVE_V103_A0 = "agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/7816818C-CC4A-4BDB-A505-D4BEF16B8E34/A0";

async function readJson(path) {
  return parseJsonStrict(await readFile(path, "utf8"), path);
}

test("v1.0.4 separates authenticated A0 identity from its live terminal resource", async () => {
  const pkg = await readJson("package.json");
  const config = await readJson("config/host-bound.v1.0.json");
  const successor = await readJson("machine/authenticated-a0-endpoint-successor.v1.0.4.json");

  assert.equal(pkg.version, "1.0.4");
  assert.equal(validateConfigObject(config), config);
  assert.equal(config.packageStatus, "CANDIDATE_NOT_ACTIVE");
  assert.equal(config.runtimeMode, "CANDIDATE");
  assert.equal(config.allowActivation, false);
  assert.equal(config.roots.find(({ rootId }) => rootId === "A0").endpointId, AUTHENTICATED_A0);
  assert.equal(config.roots.some(({ endpointId }) => endpointId === DEFECTIVE_V103_A0), false);
  assert.equal(config.resourceCatalog.some(({ resourceId }) => resourceId === LIVE_A0_PANE_RESOURCE), true);
  assert.equal(config.resourceCatalog.some(({ resourceId }) => resourceId === "TERMINAL:60C5A837-E8D5-4414-B7EA-E85721EF841D"), false);

  assert.equal(successor.packageVersion, "1.0.4");
  assert.equal(successor.sourceManifestSha256, "b9c6c03eed86889ecbfb7f86101310bd635e3804a3a08e3a73cb2331c818488e");
  assert.equal(successor.boundEvidence.c0Publication.publicationId, "pub_d0c6041965d74ae197505f4eb9b1b1bf");
  assert.equal(successor.boundEvidence.c0Publication.payloadDigestSha256, "7aee01c0dbb6da5c50d151cda6d608e0a511a887cd8cf6deea3cb9b67c72eabd");
  assert.equal(successor.boundEvidence.g0Artifact.sha256, "2e7d7946b8722978021105487124d53b60c91e0784d9a083b9f5d0728df764d7");
  assert.equal(successor.boundEvidence.a0Artifact.sha256, "2e3830e24087a5aa8bbe533f6857aeacf10988e301629fdae3852685377f32a5");
  assert.equal(successor.singleSemanticCorrection.from, DEFECTIVE_V103_A0);
  assert.equal(successor.singleSemanticCorrection.to, AUTHENTICATED_A0);
  assert.equal(successor.singleSemanticCorrection.retainedResource, LIVE_A0_PANE_RESOURCE);
  assert.equal(successor.authorizedByThisCandidate.materializeShadow, false);
  assert.equal(successor.authorizedByThisCandidate.w1ThroughW7, false);
  assert.equal(successor.authorizedByThisCandidate.externalEffects, false);
});

test("machine work package contains only three read-only evidence lanes and the join", async () => {
  const machine = await readJson("machine/aen-install-work-package.json");
  const tasks = machine.work_orders.flatMap(({ waves }) => waves.flatMap(({ tasks }) => tasks));
  const join = tasks.find(({ key }) => key === "sector10-v104-c0-host-binding-join");

  assert.equal(tasks.length, 4);
  assert.ok(join);
  assert.deepEqual(new Set(join.depends_on), new Set([
    "sector10-v104-c0-source-evidence-verify",
    "sector10-v104-a0-identity-resource-audit",
    "sector10-v104-g0-live-pane-readback"
  ]));
  assert.equal(tasks.every(({ scopes }) => scopes.every(({ mode }) => mode === "READ" || mode === "EXECUTE")), true);
  assert.equal(tasks.some(({ key }) => /w1|w2|w3|w4|w5|w6|w7|materialize|start/iu.test(key)), false);
  assert.equal(tasks.some(({ scopes }) => scopes.some(({ resource }) => /launchagent|launchctl|tcc|provider|external.effect/iu.test(resource))), false);
});
