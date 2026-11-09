import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import { deriveGovulnDatabaseExecutionIdentityForTestOnly } from "../scripts/helper-binary-evidence.mjs";

function rawGovuln(databaseUri) {
  return Buffer.from(
    `${JSON.stringify({
      config: {
        protocol_version: "v1.0.0",
        scanner_name: "govulncheck",
        scanner_version: "v0.0.0",
        db: databaseUri,
        db_last_modified: "2026-07-27T20:14:16Z",
        scan_level: "symbol",
        scan_mode: "binary",
      },
    })}\n${JSON.stringify({ progress: { message: "fixture" } })}\n`,
    "utf8",
  );
}

const invocationReceipt = Buffer.from('{"name":"govuln-aen-process-probe"}\n', "utf8");
const scannerCapsuleReceipt = Buffer.from('{"kind":"scanner-capsule"}\n', "utf8");

test("helper database identity survives completed-state capsule relocation without a private path", () => {
  const executionUri = "file:///Volumes/agng-d1a-scanner-capsule/databases/govuln/db";
  const raw = rawGovuln(executionUri);
  const atExecution = deriveGovulnDatabaseExecutionIdentityForTestOnly({
    raw,
    invocationReceipt,
    scannerCapsuleReceipt,
    expectedUri: executionUri,
  });
  const afterRelocation = deriveGovulnDatabaseExecutionIdentityForTestOnly({
    raw,
    invocationReceipt,
    scannerCapsuleReceipt,
  });

  assert.deepEqual(afterRelocation, atExecution);
  assert.deepEqual(Object.keys(atExecution), ["locator", "executionIdentitySha256"]);
  assert.equal(atExecution.locator, "file://${CAPSULE}/databases/govuln/db");
  assert.match(atExecution.executionIdentitySha256, /^[a-f0-9]{64}$/u);
  assert.equal(JSON.stringify(atExecution).includes("/Volumes/"), false);
});

test("helper database identity detects URI, invocation, and capsule substitution", () => {
  const executionUri = "file:///Volumes/agng-d1a-scanner-capsule/databases/govuln/db";
  const original = deriveGovulnDatabaseExecutionIdentityForTestOnly({
    raw: rawGovuln(executionUri),
    invocationReceipt,
    scannerCapsuleReceipt,
    expectedUri: executionUri,
  });
  const substitutedUri = "file:///private/tmp/substituted-capsule/databases/govuln/db";
  const substituted = deriveGovulnDatabaseExecutionIdentityForTestOnly({
    raw: rawGovuln(substitutedUri),
    invocationReceipt,
    scannerCapsuleReceipt,
  });
  const substitutedInvocation = deriveGovulnDatabaseExecutionIdentityForTestOnly({
    raw: rawGovuln(executionUri),
    invocationReceipt: Buffer.from('{"name":"substituted"}\n', "utf8"),
    scannerCapsuleReceipt,
  });
  const substitutedCapsule = deriveGovulnDatabaseExecutionIdentityForTestOnly({
    raw: rawGovuln(executionUri),
    invocationReceipt,
    scannerCapsuleReceipt: Buffer.from('{"kind":"substituted"}\n', "utf8"),
  });

  assert.notDeepEqual(substituted, original);
  assert.notDeepEqual(substitutedInvocation, original);
  assert.notDeepEqual(substitutedCapsule, original);
  assert.throws(
    () =>
      deriveGovulnDatabaseExecutionIdentityForTestOnly({
        raw: rawGovuln(substitutedUri),
        invocationReceipt,
        scannerCapsuleReceipt,
        expectedUri: executionUri,
      }),
    /AEN_D1A_HELPER_SCANNER_EVIDENCE_INVALID.*authoritative execution database URI/u,
  );
});

test("helper database identity rejects noncanonical or noncapsule locators", () => {
  for (const databaseUri of [
    "https://example.test/databases/govuln/db",
    "file:///private/tmp/not-the-database",
    "file:///private/tmp/capsule/databases/govuln/../govuln/db",
    "file://host/private/tmp/capsule/databases/govuln/db",
  ]) {
    assert.throws(
      () =>
        deriveGovulnDatabaseExecutionIdentityForTestOnly({
          raw: rawGovuln(databaseUri),
          invocationReceipt,
          scannerCapsuleReceipt,
        }),
      /AEN_D1A_HELPER_SCANNER_EVIDENCE_INVALID/u,
    );
  }
});
