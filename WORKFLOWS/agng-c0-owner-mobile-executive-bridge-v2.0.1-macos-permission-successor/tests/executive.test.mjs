import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { createPublicKey, verify } from "node:crypto";
import { readFile } from "node:fs/promises";
import { executeApprovedRequest, brokerRunOnce } from "../src/executive-broker.mjs";
import { readGatewayDecision } from "../src/decision.mjs";
import { admitRequest } from "../src/admit.mjs";
import { validateOpenSpec } from "../src/policy.mjs";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { AenExecutiveLedger } from "../src/aen-executive.mjs";
import { createExecutiveFixture, externalSpec } from "./executive-helpers.mjs";

test("an authenticated mobile APPROVE is the exact E4 and one-shot execution predicate", async () => {
  const fixture = await createExecutiveFixture();
  assert.equal(fixture.inspection.protocol, fixture.configuration.host.protocol);
  assert.equal(fixture.inspection.gateBundleSha256, fixture.spec.gateBundleSha256);
  assert.equal(fixture.inspection.executionPlanSha256, fixture.spec.executionPlanSha256);
  assert.equal(fixture.inspection.ownerMobileDelegationId, fixture.configuration.trust.mobileDelegationId);
  const trusted = await readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256);
  assert.equal(trusted.payload.executingPredicate, true);
  assert.equal(trusted.payload.e4Established, true);
  assert.equal(trusted.payload.oneShotExecutionAuthorized, true);
  assert.equal(trusted.payload.automaticDispatchRequired, true);
  assert.equal(trusted.payload.externalEffectAuthorized, true);
  assert.equal(trusted.payload.custodyTransferred, false);
  assert.equal(trusted.payload.ownerMobileDelegationId, fixture.configuration.trust.mobileDelegationId);

  const result = await executeApprovedRequest(fixture.configuration, fixture.opened.requestId, {
    registry: fixture.registry,
    skipExecutableVerification: true,
  });
  assert.equal(result.terminal, "COMMITTED");
  assert.equal(result.effectDispatched, true);
  assert.equal((await readFile(fixture.counterPath, "utf8")).trim().split("\n").length, 1);

  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  const request = db.prepare("SELECT status FROM owner_requests WHERE request_id = ?").get(fixture.spec.aenRequestId);
  const authorization = db.prepare("SELECT scope, key_id, authorization_digest, authorization_payload_json, signature_b64 FROM owner_authorizations WHERE request_id = ?").get(fixture.spec.aenRequestId);
  const permit = db.prepare("SELECT state, signed_decision_sha256, custody_resource FROM owner_mobile_effect_permits WHERE request_id = ?").get(fixture.spec.aenRequestId);
  assert.equal(request.status, "APPROVED");
  assert.equal(authorization.scope, "owner_mobile_exact_one_shot_effect");
  assert.equal(authorization.key_id, fixture.configuration.trust.decisionPublicKeySha256);
  assert.equal(authorization.authorization_digest, sha256(Buffer.from(authorization.authorization_payload_json)));
  assert.equal(verify(null, Buffer.from(authorization.authorization_payload_json), createPublicKey(fixture.configuration.trust.decisionPublicKeyPem), Buffer.from(authorization.signature_b64, "base64")), true);
  assert.equal(permit.state, "COMMITTED");
  assert.equal(permit.signed_decision_sha256, trusted.digest);
  assert.equal(permit.custody_resource, fixture.spec.targetScope.custodyResource);
  db.close();
});

test("the broker scan automatically consumes a signed external approval without a second desktop decision", async () => {
  const fixture = await createExecutiveFixture();
  const scan = await brokerRunOnce(fixture.configuration, {
    registry: fixture.registry,
    skipExecutableVerification: true,
  });
  const result = scan.results.find((entry) => entry.requestId === fixture.opened.requestId);
  assert.equal(result.terminal, "COMMITTED");
  assert.equal(result.effectDispatched, true);
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM owner_mobile_delegations WHERE state = 'ACTIVE'").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM owner_authorizations WHERE request_id = ?").get(fixture.spec.aenRequestId).n, 1);
  db.close();
});

test("32 competing broker workers dispatch the exact effect once", async () => {
  const fixture = await createExecutiveFixture();
  const settled = await Promise.allSettled(Array.from({ length: 32 }, () => executeApprovedRequest(
    fixture.configuration,
    fixture.opened.requestId,
    { registry: fixture.registry, skipExecutableVerification: true },
  )));
  const fulfilled = settled.filter((entry) => entry.status === "fulfilled").map((entry) => entry.value);
  assert.ok(fulfilled.some((result) => result.terminal === "COMMITTED"));
  assert.equal((await readFile(fixture.counterPath, "utf8")).trim().split("\n").length, 1);
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM owner_mobile_effect_permits").get().n, 1);
  assert.equal(db.prepare("SELECT count(*) AS n FROM owner_mobile_effect_receipts").get().n, 1);
  assert.equal(db.prepare("SELECT state FROM owner_mobile_effect_permits").get().state, "COMMITTED");
  db.close();
});

test("DENIED mobile decision executes nothing and creates no E4 permit", async () => {
  const fixture = await createExecutiveFixture({ mobileStatus: "DENIED" });
  const result = await executeApprovedRequest(fixture.configuration, fixture.opened.requestId, {
    registry: fixture.registry,
    skipExecutableVerification: true,
  });
  assert.equal(result.terminal, "OWNER_MOBILE_DECISION_DENIED_NO_EXECUTION");
  assert.equal(result.effectDispatched, false);
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) AS n FROM owner_mobile_effect_permits").get().n, 0);
  assert.equal(db.prepare("SELECT status FROM owner_requests WHERE request_id = ?").get(fixture.spec.aenRequestId).status, "PENDING");
  db.close();
});

test("gate drift after phone approval blocks before dispatch and preserves the pending AEN request", async () => {
  const fixture = await createExecutiveFixture();
  const db = new DatabaseSync(fixture.databasePath, { readOnly: false });
  db.prepare("UPDATE external_gates SET state = 'RED' WHERE surface = 'NETLIFY' AND gate = 'E6_TARGET_PREFLIGHTED'").run();
  db.close();
  await assert.rejects(
    () => executeApprovedRequest(fixture.configuration, fixture.opened.requestId, { registry: fixture.registry, skipExecutableVerification: true }),
    /AEN_EXTERNAL_GATE_NOT_CURRENT:E6_TARGET_PREFLIGHTED/,
  );
  const read = new DatabaseSync(fixture.databasePath, { readOnly: true });
  assert.equal(read.prepare("SELECT count(*) AS n FROM owner_mobile_effect_permits").get().n, 0);
  assert.equal(read.prepare("SELECT status FROM owner_requests WHERE request_id = ?").get(fixture.spec.aenRequestId).status, "PENDING");
  read.close();
});

test("UNKNOWN readback consumes the one-shot permit, quarantines, and never retries", async () => {
  const fixture = await createExecutiveFixture({ readbackResult: "UNKNOWN" });
  const first = await executeApprovedRequest(fixture.configuration, fixture.opened.requestId, { registry: fixture.registry, skipExecutableVerification: true });
  const replay = await executeApprovedRequest(fixture.configuration, fixture.opened.requestId, { registry: fixture.registry, skipExecutableVerification: true });
  assert.equal(first.terminal, "UNKNOWN_QUARANTINED");
  assert.equal(first.retryAllowed, false);
  assert.equal(replay.state, "UNKNOWN_QUARANTINED");
  assert.equal((await readFile(fixture.counterPath, "utf8")).trim().split("\n").length, 1);
});

test("independent readback can establish KNOWN_NONCOMMIT without reopening the permit", async () => {
  const fixture = await createExecutiveFixture({ readbackResult: "KNOWN_NONCOMMIT" });
  const result = await executeApprovedRequest(fixture.configuration, fixture.opened.requestId, { registry: fixture.registry, skipExecutableVerification: true });
  assert.equal(result.terminal, "KNOWN_NONCOMMIT");
  assert.equal(result.retryAllowed, false);
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  assert.equal(db.prepare("SELECT state FROM owner_mobile_effect_permits").get().state, "KNOWN_NONCOMMIT");
  db.close();
});

test("external approvals cannot enter the legacy file-handoff admission path", async () => {
  const fixture = await createExecutiveFixture();
  await assert.rejects(
    () => admitRequest({ configuration: fixture.configuration, requestId: fixture.opened.requestId, contextPath: fixture.contextPath, notifyAgentastic: false }),
    /EXTERNAL_DECISION_REQUIRES_SEALED_EXECUTIVE_BROKER/,
  );
});

test("sign, broadcast, preview, and production remain separate closed effect classes", async () => {
  const fixture = await createExecutiveFixture();
  const base = structuredClone(fixture.spec);
  base.effectClass = "NETLIFY_PREVIEW_REQUEST";
  base.targetScope.operation = "PROD_DEPLOY";
  assert.throws(() => validateOpenSpec(base, fixture.configuration), /surface\/operation mismatch/);

  const cosmos = await externalSpec(fixture.configuration, { head_seq: 1, head_hash: "a".repeat(64) }, {
    effectClass: "AEN_SIGN_REQUEST", surface: "AEN_COSMOS", operation: "SIGN", environment: "PRODUCTION",
    aenRequestId: "req_88888888888888888888888888888888", custodyResource: "surface:AEN_COSMOS:production",
  });
  cosmos.targetScope.operation = "BROADCAST";
  assert.throws(() => validateOpenSpec(cosmos, fixture.configuration), /surface\/operation mismatch/);
});

test("generic AEN external action cannot classify a production chain effect", async () => {
  const fixture = await createExecutiveFixture();
  const spec = await externalSpec(fixture.configuration, { head_seq: 1, head_hash: "a".repeat(64) }, {
    effectClass: "AEN_EXTERNAL_REQUEST",
    surface: "AEN_COSMOS",
    operation: "EXTERNAL_ACTION",
    environment: "LOCAL",
    aenRequestId: "req_99999999999999999999999999999999",
    custodyResource: "surface:AEN_COSMOS:preparation",
  });
  spec.targetScope.environment = "PRODUCTION";
  spec.executionPlan.environment = "PRODUCTION";
  spec.targetScopeSha256 = sha256(canonicalJson(spec.targetScope));
  spec.executionPlan.targetScopeSha256 = spec.targetScopeSha256;
  spec.executionPlanSha256 = sha256(canonicalJson(spec.executionPlan));
  assert.throws(() => validateOpenSpec(spec, fixture.configuration), /environment is forbidden/);
});

test("database edits cannot widen the Owner-signed standing delegation", async () => {
  const fixture = await createExecutiveFixture();
  const db = new DatabaseSync(fixture.databasePath, { readOnly: false });
  db.prepare("UPDATE owner_mobile_delegations SET max_permit_ttl_seconds = 3599 WHERE state = 'ACTIVE'").run();
  db.close();
  await assert.rejects(
    () => executeApprovedRequest(fixture.configuration, fixture.opened.requestId, { registry: fixture.registry, skipExecutableVerification: true }),
    /OWNER_MOBILE_DELEGATION_SIGNED_RECORD_MISMATCH/,
  );
});

test("revoking the standing delegation after phone approval closes the execution edge", async () => {
  const fixture = await createExecutiveFixture();
  const db = new DatabaseSync(fixture.databasePath, { readOnly: false });
  db.prepare("UPDATE owner_mobile_delegations SET state = 'REVOKED' WHERE state = 'ACTIVE'").run();
  db.close();
  await assert.rejects(
    () => executeApprovedRequest(fixture.configuration, fixture.opened.requestId, { registry: fixture.registry, skipExecutableVerification: true }),
    /OWNER_MOBILE_DELEGATION_NOT_ACTIVE_FOR_DECISION/,
  );
  const read = new DatabaseSync(fixture.databasePath, { readOnly: true });
  assert.equal(read.prepare("SELECT count(*) AS n FROM owner_mobile_effect_permits").get().n, 0);
  assert.equal(read.prepare("SELECT status FROM owner_requests WHERE request_id = ?").get(fixture.spec.aenRequestId).status, "PENDING");
  read.close();
});

test("the Owner can cryptographically revoke the bounded delegation", async () => {
  const fixture = await createExecutiveFixture();
  const ledger = new AenExecutiveLedger(fixture.configuration);
  const revoked = ledger.revokeDelegation(fixture.configuration.trust.mobileDelegationId, "Owner closed the mobile execution window", {
    privateKeyPem: fixture.ownerKeys.privateKey,
    publicKeyPem: fixture.ownerKeys.publicKey,
  });
  assert.equal(revoked.terminal, "OWNER_MOBILE_DELEGATION_REVOKED");
  assert.equal(ledger.verifyLedgerChain().valid, true);
  ledger.close();
  const db = new DatabaseSync(fixture.databasePath, { readOnly: true });
  const row = db.prepare("SELECT d.state, r.authorization_digest, r.owner_authorization_payload_json, r.owner_signature_b64, r.owner_key_id FROM owner_mobile_delegations d JOIN owner_mobile_delegation_revocations r USING(delegation_id)").get();
  assert.equal(row.state, "REVOKED");
  assert.equal(row.authorization_digest, sha256(Buffer.from(row.owner_authorization_payload_json)));
  assert.equal(verify(null, Buffer.from(row.owner_authorization_payload_json), createPublicKey(fixture.ownerKeys.publicKey), Buffer.from(row.owner_signature_b64, "base64")), true);
  db.close();
});

test("a gate-bundle head that is not in the current AEN lineage cannot establish E4", async () => {
  const fixture = await createExecutiveFixture();
  const trusted = await readGatewayDecision(fixture.configuration, fixture.opened.requestId, fixture.inspection.requestSha256);
  trusted.payload.requestSnapshot.gateBundle.ledgerHeadHash = "f".repeat(64);
  // The signed request itself cannot be edited, so directly exercise the current-lineage predicate.
  const ledger = new AenExecutiveLedger(fixture.configuration);
  assert.throws(() => ledger.assertCurrentExecutionPreconditions(trusted.payload.requestSnapshot), /AEN_GATE_BUNDLE_LEDGER_HEAD_NOT_IN_CURRENT_LINEAGE/);
  ledger.close();
});
