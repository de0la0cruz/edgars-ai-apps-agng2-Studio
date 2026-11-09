import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { readFile, unlink, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { readGatewayDecision } from "../src/decision.mjs";
import { inspectRequest, submitEncodedResponse } from "../src/gateway.mjs";
import { admitRequest } from "../src/admit.mjs";
import { openRequest } from "../src/request.mjs";
import { decisionPaths, encodeEnvelope, testConfiguration, writeInputs } from "./helpers.mjs";

test("decision semantic tamper is rejected even when the attacker recomputes .ready", async () => {
  const fixture = await signedDecisionFixture();
  const decision = JSON.parse(await readFile(fixture.paths.decision, "utf8"));
  decision.payload.response.body = "tampered after signing";
  const tamperedBytes = canonicalJson(decision);
  await writeFile(fixture.paths.decision, tamperedBytes, { mode: 0o640 });
  await writeFile(fixture.paths.ready, `${sha256(tamperedBytes)}\n`, { mode: 0o640 });

  await assert.rejects(
    () => readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256),
    /GATEWAY_DECISION_RESPONSE_(?:BINDING|SEMANTICS)_INVALID/,
  );
});

test("decision signature tamper is rejected even when the attacker recomputes .ready", async () => {
  const fixture = await signedDecisionFixture();
  const decision = JSON.parse(await readFile(fixture.paths.decision, "utf8"));
  const signature = Buffer.from(decision.signatureBase64url, "base64url");
  signature[0] ^= 0x01;
  decision.signatureBase64url = signature.toString("base64url");
  const tamperedBytes = canonicalJson(decision);
  await writeFile(fixture.paths.decision, tamperedBytes, { mode: 0o640 });
  await writeFile(fixture.paths.ready, `${sha256(tamperedBytes)}\n`, { mode: 0o640 });

  await assert.rejects(
    () => readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256),
    /GATEWAY_DECISION_SIGNATURE_INVALID/,
  );
});

test("decision is rejected when .ready does not bind the exact signed bytes", async () => {
  const fixture = await signedDecisionFixture();
  await writeFile(fixture.paths.ready, `${"0".repeat(64)}\n`, { mode: 0o640 });

  await assert.rejects(
    () => readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256),
    /GATEWAY_DECISION_READY_DIGEST_MISMATCH/,
  );
});

test("decision without .ready is unavailable and cannot be admitted or archived", async () => {
  const fixture = await signedDecisionFixture();
  await unlink(fixture.paths.ready);

  assert.equal(
    await readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256),
    null,
  );
  await assert.rejects(
    () => admitRequest({
      configuration: fixture.configuration,
      requestId: fixture.opened.requestId,
      contextPath: fixture.contextPath,
      notifyAgentastic: false,
    }),
    /SIGNED_GATEWAY_DECISION_UNAVAILABLE/,
  );
  assert.equal(existsSync(resolve(fixture.configuration.paths.runtimeRoot, "archive", fixture.opened.requestId)), false);
});

test("signed decision policy binding tamper fails before admission", async () => {
  const fixture = await signedDecisionFixture();
  const decision = JSON.parse(await readFile(fixture.paths.decision, "utf8"));
  decision.payload.policySha256 = "f".repeat(64);
  const tamperedBytes = canonicalJson(decision);
  await writeFile(fixture.paths.decision, tamperedBytes, { mode: 0o640 });
  await writeFile(fixture.paths.ready, `${sha256(tamperedBytes)}\n`, { mode: 0o640 });

  await assert.rejects(
    () => readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256),
    /GATEWAY_DECISION_REQUEST_BINDING_MISMATCH/,
  );
});

async function signedDecisionFixture() {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  const inspection = await inspectRequest(configuration, opened.requestId);
  const result = await submitEncodedResponse(configuration, opened.requestId, encodeEnvelope(inspection));
  assert.equal(result.terminal, "TEST_ONLY_NOT_ADMISSIBLE");
  assert.equal(result.accepted, false);
  return {
    configuration,
    contextPath,
    opened,
    inspection,
    paths: decisionPaths(configuration, opened.requestId),
  };
}
