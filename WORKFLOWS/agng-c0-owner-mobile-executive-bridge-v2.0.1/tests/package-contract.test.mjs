import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import test from "node:test";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { loadConfiguration } from "../src/config.mjs";
import { validateEffectRegistry } from "../src/effect-registry.mjs";
import { verifyExecutableBytes } from "../src/effect-registry.mjs";
import { validateReadback } from "../src/executive-broker.mjs";
import { validateCommittedRequest, validateOpenSpec } from "../src/policy.mjs";
import { parseStrictJson } from "../src/security.mjs";

const ROOT = resolve(new URL("..", import.meta.url).pathname);
const pairs = {
  "admission-receipt.schema.json": "admission-receipt.example.json",
  "admit-commit.schema.json": "admit-commit.example.json",
  "committed-request.schema.json": "committed-request.example.json",
  "effect-execution-receipt.schema.json": "effect-execution-receipt.example.json",
  "effect-readback.schema.json": "effect-readback.example.json",
  "effect-registry.schema.json": "effect-registry.example.json",
  "execution-plan.schema.json": "execution-plan.example.json",
  "executive-broker-install-receipt.schema.json": "executive-broker-install-receipt.example.json",
  "gate-bundle.schema.json": "gate-bundle.example.json",
  "handoff-completion.schema.json": "handoff-completion.example.json",
  "handoff.schema.json": "handoff.example.json",
  "host-doctor.schema.json": "host-doctor.example.json",
  "install-checklist.schema.json": "owner-install-checklist.example.json",
  "local-install-receipt.schema.json": "local-install-receipt.example.json",
  "mobile-delegation.schema.json": "mobile-delegation.example.json",
  "mobile-delegation-revocation.schema.json": "mobile-delegation-revocation.example.json",
  "open-spec.schema.json": "open-aen-g0.json",
  "operation-context.schema.json": "operation-context.example.json",
  "package-verification.schema.json": "package-verification.example.json",
  "push-receipt.schema.json": "push-receipt.example.json",
  "request-commit.schema.json": "request-commit.example.json",
  "response-envelope.schema.json": "response-envelope.example.json",
  "restricted-ssh-probe-evidence.schema.json": "restricted-ssh-probe-evidence.example.json",
  "root-stage-plan.schema.json": "root-stage-plan.example.json",
  "root-stage-receipt.schema.json": "root-stage-receipt.example.json",
  "root-trust.schema.json": "root-trust.example.json",
  "signed-decision.schema.json": "signed-decision.example.json",
  "source-archive-commit.schema.json": "source-archive-commit.example.json",
  "tailnet-grant-evidence.schema.json": "tailnet-grant-evidence.example.json",
};

test("every schema has a strict top-level synthetic example with no stale v1 terminal", async () => {
  const schemaFiles = (await readdir(resolve(ROOT, "schemas"))).filter((name) => name.endsWith(".json")).sort();
  assert.deepEqual(schemaFiles, Object.keys(pairs).sort());
  for (const schemaName of schemaFiles) {
    const schema = await strictJson(resolve(ROOT, "schemas", schemaName));
    const example = await strictJson(resolve(ROOT, "examples", pairs[schemaName]));
    assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema", schemaName);
    assert.equal(schema.type, "object", schemaName);
    assert.equal(schema.additionalProperties, false, schemaName);
    for (const key of schema.required || []) assert.ok(Object.hasOwn(example, key), `${pairs[schemaName]} lacks ${key}`);
    for (const key of Object.keys(example)) assert.ok(Object.hasOwn(schema.properties, key), `${pairs[schemaName]} has unmodelled top-level key ${key}`);
    assert.doesNotMatch(JSON.stringify(schema), /MOBILE_PREDICATE_(?:ACCEPTED|DENIED)/);
    assert.doesNotMatch(JSON.stringify(example), /MOBILE_PREDICATE_(?:ACCEPTED|DENIED)/);
  }
});

test("machine-readable external example binds exact target, gate, plan, and code validators", async () => {
  const configuration = loadConfiguration({ allowAlternateRuntimeRoot: true });
  const spec = await strictJson(resolve(ROOT, "examples/open-aen-g0.json"));
  validateOpenSpec(spec, configuration);
  assert.equal(spec.targetScopeSha256, sha256(canonicalJson(spec.targetScope)));
  assert.equal(spec.gateBundleSha256, sha256(canonicalJson(spec.gateBundle)));
  assert.equal(spec.executionPlanSha256, sha256(canonicalJson(spec.executionPlan)));
  assert.equal(spec.executionPlan.expectedPoststateSha256, sha256(Buffer.from(spec.executionPlan.expectedPoststate)));
  assert.deepEqual(spec.allowedRoutes, ["ROUTE:G0"]);
  assert.equal(spec.gateBundle.gates.find((gate) => gate.gate === "E4_OWNER_AUTHORIZED").state, "PENDING_OWNER_MOBILE");
  assert.ok(spec.gateBundle.gates.filter((gate) => gate.gate !== "E4_OWNER_AUTHORIZED").every((gate) => gate.state === "GREEN"));

  const committed = await strictJson(resolve(ROOT, "examples/committed-request.example.json"));
  validateCommittedRequest(committed, committed.requestId, configuration);
  const registry = await strictJson(resolve(ROOT, "examples/effect-registry.example.json"));
  validateEffectRegistry(registry, configuration);
  const readback = await strictJson(resolve(ROOT, "examples/effect-readback.example.json"));
  validateReadback(readback, { effectClass: spec.effectClass, targetScope: spec.targetScope });
  assert.throws(() => validateReadback(readback, { effectClass: spec.effectClass, targetScope: spec.targetScope, openedAtUtc: "2026-08-14T13:00:00.000Z" }, new Date("2026-08-14T13:01:00.000Z")), /EFFECT_READBACK_BINDING_INVALID/);
});

test("the shipped sshd policy closes alternate authentication and forwarding paths", async () => {
  const text = await readFile(resolve(ROOT, "config/sshd-match-user.v2.conf"), "utf8");
  for (const required of [
    "AllowUsers _agngmobile",
    "TrustedUserCAKeys none",
    "AuthorizedPrincipalsFile none",
    "AuthorizedKeysCommand none",
    "AuthenticationMethods publickey",
    "PasswordAuthentication no",
    "KbdInteractiveAuthentication no",
    "HostbasedAuthentication no",
    "DisableForwarding yes",
    "PermitOpen none",
    "PermitListen none",
    "PermitTTY no",
    "PermitUserEnvironment no",
    "MaxSessions 1",
  ]) assert.match(text, new RegExp(`^\\s*${required.replace(/[.*+?^${}()|[\\]\\]/g, "\\$&")}\\s*$`, "m"));
});

test("the install workflow gives the effect surface to G0 while C0 only opens and observes", async () => {
  const workflow = await strictJson(resolve(ROOT, "machine/aen-install-work-package.json"));
  const tasks = workflow.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks));
  assert.equal(tasks.length, 13);
  assert.ok(tasks.every((task) => ["C0", "A0", "G0"].includes(task.preferred_root)));
  const c0 = tasks.find((task) => task.key === "exec-mobile-two-way-open-and-observe");
  const g0 = tasks.find((task) => task.key === "exec-mobile-two-way-g0-effect");
  assert.equal(c0.preferred_root, "C0");
  assert.equal(g0.preferred_root, "G0");
  assert.ok(c0.scopes.every((scope) => !scope.resource.startsWith("surface:")));
  assert.deepEqual(g0.scopes.find((scope) => scope.resource.startsWith("surface:")), {
    resource: "surface:AEN_COSMOS:owner-mobile-executive-smoke",
    mode: "EXECUTE",
  });
  assert.deepEqual(c0.depends_on, ["exec-mobile-broker-install"]);
  assert.deepEqual(g0.depends_on, ["exec-mobile-broker-install"]);
});

test("the executor rejects env indirection and unmanifested interpreter scripts", async () => {
  const envPath = "/usr/bin/env";
  const envSha256 = sha256(await readFile(envPath));
  await assert.rejects(() => verifyExecutableBytes({
    executablePath: envPath,
    executableSha256: envSha256,
    argv: [],
  }, { trust: { installedSourceRoot: ROOT } }), /EXECUTION_ENV_INTERPRETER_FORBIDDEN/);
  const source = await readFile(resolve(ROOT, "src/effect-registry.mjs"), "utf8");
  assert.match(source, /INTERPRETED_ADAPTER_REQUIRES_MANIFESTED_ROOT_SCRIPT/);
  assert.match(source, /INTERPRETED_ADAPTER_SCRIPT_NOT_IN_SEALED_MANIFEST/);
});

async function strictJson(path) {
  return parseStrictJson(await readFile(path, "utf8"), path);
}
