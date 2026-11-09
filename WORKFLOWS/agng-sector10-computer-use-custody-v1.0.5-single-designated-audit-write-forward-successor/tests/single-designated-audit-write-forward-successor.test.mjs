import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { parseJsonStrict } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";

const AUTHENTICATED_A0 = "agentastic://98C04EC8-C271-4A5E-8179-FCA33F789026/60C5A837-E8D5-4414-B7EA-E85721EF841D/A0";
const LIVE_A0_PANE_RESOURCE = "TERMINAL:7816818C-CC4A-4BDB-A505-D4BEF16B8E34";
const V104_MANIFEST_SHA256 = "7798cf6919227413c0d5fe02af7079747c53fa2cd327148eb0c5ab06e9f195fa";
const RULING_SHA256 = "6e40c8ab4d0deef7faae75b232e8cc48e8bd5625dbdbd06369feb09c3a775d31";
const AUDIT_CONTRACT_SHA256 = "37a4958f11847e253ec75ce909e02663f611d3261691bb60a715e03cd1ceb639";

async function readJson(path) {
  return parseJsonStrict(await readFile(path, "utf8"), path);
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

test("v1.0.5 preserves the v1.0.4 endpoint correction and binds the operative ruling", async () => {
  const pkg = await readJson("package.json");
  const config = await readJson("config/host-bound.v1.0.json");
  const predecessor = await readJson("machine/authenticated-a0-endpoint-successor.v1.0.4.json");
  const contract = await readJson("machine/single-designated-audit-contract.v1.0.5.json");

  assert.equal(pkg.version, "1.0.5");
  assert.equal(validateConfigObject(config), config);
  assert.equal(config.packageStatus, "CANDIDATE_NOT_ACTIVE");
  assert.equal(config.runtimeMode, "CANDIDATE");
  assert.equal(config.allowActivation, false);
  assert.equal(config.roots.find(({ rootId }) => rootId === "A0").endpointId, AUTHENTICATED_A0);
  assert.equal(config.resourceCatalog.some(({ resourceId }) => resourceId === LIVE_A0_PANE_RESOURCE), true);
  assert.equal(predecessor.packageVersion, "1.0.4");
  assert.equal(contract.packageVersion, "1.0.5");
  assert.equal(contract.ownerRuling.singleDesignatedAuditSha256, RULING_SHA256);
  assert.equal(contract.frozenTuple.candidateDigest, V104_MANIFEST_SHA256);
  assert.equal(contract.designatedSemanticAuditor, "A0");
  assert.equal(contract.semanticAuditCount, 1);
  assert.equal(contract.authorizedByThisContract.w1ThroughW7, false);
  assert.equal(contract.authorizedByThisContract.externalEffects, false);
});

test("machine work package has one semantic audit and immediate parallel WRITE_FORWARD rotation", async () => {
  const machine = await readJson("machine/aen-install-work-package.json");
  const tasks = machine.work_orders.flatMap(({ waves }) => waves.flatMap(({ tasks }) => tasks));
  const audits = tasks.filter(({ key }) => key.endsWith("single-designated-endpoint-audit"));
  const designated = tasks.find(({ key }) => key === "sector10-v105-a0-single-designated-endpoint-audit");
  const successors = tasks.filter(({ depends_on }) => depends_on.includes(designated.key));

  assert.equal(tasks.length, 4);
  assert.equal(audits.length, 1);
  assert.equal(audits[0].preferred_root, "A0");
  const nonA0AuditMentions = tasks.filter(({ preferred_root, description }) => preferred_root !== "A0" && /audit/iu.test(description));
  assert.equal(nonA0AuditMentions.every(({ description }) => /must not repeat|without re-performing|not another audit|do not repeat/iu.test(description)), true);
  assert.equal(successors.length, 3);
  assert.deepEqual(new Set(successors.map(({ preferred_root }) => preferred_root)), new Set(["C0", "A0", "G0"]));
  assert.equal(successors.every(({ description }) => /WRITE_FORWARD|write-forward|root-currentness/iu.test(description)), true);

  const processScopes = tasks.flatMap(({ key, scopes }) => scopes.filter(({ resource }) => resource.startsWith("process:")).map(({ resource }) => ({ key, resource })));
  assert.deepEqual(processScopes, [
    { key: "sector10-v105-a0-single-designated-endpoint-audit", resource: "process:agentastic-dev-a0-designated-audit-read-only" },
    { key: "sector10-v105-g0-root-currentness-write-forward", resource: "process:agentastic-dev-g0-currentness-read-only" }
  ]);
  assert.equal(new Set(processScopes.map(({ resource }) => resource)).size, processScopes.length);

  const writeScopes = successors.flatMap(({ preferred_root, scopes }) => scopes.filter(({ mode }) => mode === "WRITE").map(({ resource }) => ({ preferred_root, resource })));
  assert.equal(writeScopes.length, 3);
  assert.equal(new Set(writeScopes.map(({ resource }) => resource)).size, 3);
  assert.equal(tasks.some(({ key }) => /w1|w2|w3|w4|w5|w6|w7|materialize|start/iu.test(key)), false);
  assert.equal(tasks.some(({ scopes }) => scopes.some(({ resource }) => /launchagent|launchctl|tcc|provider|external.effect/iu.test(resource))), false);
});

test("audit contract digest is stable and binds the predecessor manifest identity", async () => {
  const contractBytes = await readFile("machine/single-designated-audit-contract.v1.0.5.json");
  const contract = parseJsonStrict(contractBytes.toString("utf8"), "audit contract");
  assert.equal(sha256(contractBytes), AUDIT_CONTRACT_SHA256);
  assert.equal(contract.frozenTuple.candidateDigest, V104_MANIFEST_SHA256);
});
