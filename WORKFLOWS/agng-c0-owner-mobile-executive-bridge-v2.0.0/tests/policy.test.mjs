import test from "node:test";
import assert from "node:assert/strict";
import { validateOpenSpec, validateSubmittedDecision, validateOperationContext } from "../src/policy.mjs";
import { decodeBase64urlStrict, parseStrictJson, secretFindings, validateResponseEnvelope } from "../src/security.mjs";
import { openRequest } from "../src/request.mjs";
import { inspectRequest, submitEncodedResponse } from "../src/gateway.mjs";
import { readFileSync } from "node:fs";
import { testConfiguration, context, decisionPaths, encodeRawEnvelope, localSpec, writeInputs } from "./helpers.mjs";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { SILENT_FOUR as BRIDGE_SILENT_FOUR } from "../src/constants.mjs";
import { SILENT_FOUR as TRIAD_SILENT_FOUR } from "../../aen-triad-mcp-workflow/src/constants.js";

test("forbidden route fragments track the canonical silent lanes and do not block G1", async () => {
  const configuration = await testConfiguration();
  assert.deepEqual(BRIDGE_SILENT_FOUR, TRIAD_SILENT_FOUR);
  assert.deepEqual(configuration.policy.forbiddenRouteFragments, ["CUR0", "Cursor", ...BRIDGE_SILENT_FOUR]);
  assert.equal(configuration.policy.forbiddenRouteFragments.includes("G1"), false);
});

test("external empty route and provider-to-A1 routes fail closed", async () => {
  const configuration = await testConfiguration();
  const external = {
    ...localSpec(), effectClass: "AEN_EXTERNAL_REQUEST", allowedRoutes: [""], suggestedRoute: "",
    subjectSha256: "a".repeat(64), targetScopeSha256: "b".repeat(64), exactTarget: "aen:test",
  };
  assert.throws(() => validateOpenSpec(external, configuration), /not admitted/);
  external.allowedRoutes = ["ROUTE:A1"];
  external.suggestedRoute = "ROUTE:A1";
  assert.throws(() => validateOpenSpec(external, configuration), /not admitted/);
});

test("A1 is bound to exact non-root UI pen facts", async () => {
  const configuration = await testConfiguration();
  const spec = {
    ...localSpec(), effectClass: "A1_UI_PEN_REQUEST", allowedRoutes: ["ROUTE:A1"], suggestedRoute: "ROUTE:A1",
    a1: {
      eligible: true, terminalId: configuration.host.agentastic.terminals.A1, accountableRoot: "A0", dispatcher: "G0",
      workOrderId: "wo_1", leaseId: "lease_1", fence: 2,
      allowedPaths: ["apps/web/src/Dashboard.tsx"], allowedPathsSha256: sha256(canonicalJson(["apps/web/src/Dashboard.tsx"])),
    },
  };
  assert.equal(validateOpenSpec(spec, configuration), spec);
  spec.a1.allowedPaths = ["../netlify.toml"];
  assert.throws(() => validateOpenSpec(spec, configuration), /ordinary UI source pen/);
});

test("A0,G0 fanout requires standalone PARALLEL token", () => {
  const request = { requestId: "x", requestSha256: "y", requestNonce: "z", effectClass: "OTHER", allowedRoutes: ["ROUTE:A0,G0"], policyRoutes: ["ROUTE:A0,G0"] };
  const base = { requestId: "x", requestSha256: "y", requestNonce: "z", status: "APPROVED", route: "ROUTE:A0,G0", body: "NOTPARALLEL" };
  assert.throws(() => validateSubmittedDecision(request, base), /standalone token/);
  assert.equal(validateSubmittedDecision(request, { ...base, body: "Proceed PARALLEL now" }).canonicalRoute, "ROUTE:A0,G0");
});

test("DENIED and NEED_INFO never require or produce an external route", () => {
  const request = { requestId: "x", requestSha256: "y", requestNonce: "z", effectClass: "AEN_EXTERNAL_REQUEST", allowedRoutes: ["ROUTE:G0"], policyRoutes: ["ROUTE:G0"] };
  const base = { requestId: "x", requestSha256: "y", requestNonce: "z", status: "DENIED", route: "", body: "Hold" };
  assert.equal(validateSubmittedDecision(request, base).canonicalRoute, "ROUTE:C0");
  assert.throws(() => validateSubmittedDecision(request, { ...base, route: "ROUTE:G0" }), /must not route/);
});

test("operation context is fresh, exact, and custody-bearing", async () => {
  const configuration = await testConfiguration();
  const current = context(configuration);
  assert.equal(validateOperationContext(current, configuration).rootId, "C0");
  current.epochId = "stale";
  assert.throws(() => validateOperationContext(current, configuration), /HOST_BINDING_STALE/);
});

test("response JSON and base64url reject controls, padding, and extra keys", () => {
  assert.throws(() => decodeBase64urlStrict("YWJj="), /unpadded/);
  const envelope = {
    schemaVersion: "2.0", documentClass: "C0_OWNER_MOBILE_RESPONSE",
    requestId: "C0-20260814T165300Z-" + "a".repeat(32), requestSha256: "b".repeat(64), requestNonce: "c".repeat(32),
    status: "DENIED", route: "", body: "no\u202e", extra: true,
  };
  assert.throws(() => validateResponseEnvelope(envelope), /additional property/);
  delete envelope.extra;
  assert.throws(() => validateResponseEnvelope(envelope), /bidirectional/);
});

test("strict JSON parser rejects duplicate keys at every object depth", () => {
  assert.throws(() => parseStrictJson('{"status":"APPROVED","status":"DENIED"}', "duplicate response"), /duplicate key 'status'/);
  assert.throws(() => parseStrictJson('{"outer":{"route":"","route":"ROUTE:A0"}}', "nested duplicate"), /duplicate key 'route'/);
});

test("gateway quarantines a duplicate response key before route policy can consume it", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const raw = [
    "{",
    '"schemaVersion":"2.0",',
    '"documentClass":"C0_OWNER_MOBILE_RESPONSE",',
    `"requestId":${JSON.stringify(inspection.requestId)},`,
    `"requestSha256":${JSON.stringify(inspection.requestSha256)},`,
    `"requestNonce":${JSON.stringify(inspection.requestNonce)},`,
    '"status":"APPROVED",',
    '"route":"",',
    '"route":"ROUTE:A0",',
    '"body":""',
    "}",
  ].join("");
  const result = await submitEncodedResponse(configuration, opened.requestId, encodeRawEnvelope(raw));

  assert.equal(result.terminal, "TEST_ONLY_NOT_ADMISSIBLE");
  assert.equal(result.underlyingTerminal, "QUARANTINED");
  assert.equal(result.accepted, false);
  const decision = JSON.parse(readFileSync(decisionPaths(configuration, opened.requestId).decision, "utf8"));
  assert.ok(decision.payload.reasonCodes.some((reason) => /DUPLICATE_KEY_ROUTE/.test(reason)));
  assert.equal(decision.payload.rawResponseStored, false);
});

test("secret scanner recognizes representative credentials", () => {
  assert.ok(secretFindings("-----BEGIN PRIVATE KEY-----").includes("PEM_PRIVATE_KEY"));
  assert.ok(secretFindings("service_role=very-secret-value").includes("SECRET_ASSIGNMENT"));
  assert.ok(secretFindings("sk-example0123456789012345").includes("PROVIDER_SECRET_PREFIX"));
});
