#!/usr/bin/env node
import { mkdtemp, mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { verifyPredecessorRollbackLineage } from "../src/pre-lease-health.mjs";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const argumentsList = process.argv.slice(2);
let suppliedRoot = null;
let fixtureMode = false;
for (let index = 0; index < argumentsList.length; index += 1) {
  const argument = argumentsList[index];
  if (argument === "--root" && suppliedRoot === null && argumentsList[index + 1]) suppliedRoot = argumentsList[++index];
  else if (argument === "--fixture-mode" && fixtureMode === false) fixtureMode = true;
  else throw new Error(`INSTALLED_REGRESSION_ARGUMENT_INVALID:${argument}`);
}
if (suppliedRoot === null) throw new Error("INSTALLED_REGRESSION_ROOT_REQUIRED");
const [actualPackageRoot, requestedRoot] = await Promise.all([realpath(packageRoot), realpath(resolve(suppliedRoot))]);
if (actualPackageRoot !== requestedRoot) throw new Error("INSTALLED_REGRESSION_ROOT_MISMATCH");

const fixtureRoot = await mkdtemp(resolve(tmpdir(), "agng-sector9-v110-installed-regressions-"));
const predecessorPackageVersion = "1.0.10";
const configuration = {
  runtimeRoot: fixtureRoot,
  host: { successor: { predecessorPackageVersion } },
};
const lineagePath = resolve(fixtureRoot, "authority", "history", `predecessor-v${predecessorPackageVersion}`, "successor-lineage.v1.json");
const cases = [];

async function expectRejection(caseId, expectedError, operation) {
  let observed = null;
  try { await operation(); }
  catch (error) { observed = error instanceof Error ? error.message : String(error); }
  if (observed !== expectedError) throw new Error(`${caseId}:EXPECTED_${expectedError}:OBSERVED_${observed ?? "PASS"}`);
  cases.push({ caseId, expected: "FAIL_CLOSED", observed: "FAIL_CLOSED", error: observed });
}

try {
  await expectRejection(
    "ROLLBACK_LINEAGE_MISSING_FILE_REJECTS",
    "PRE_LEASE_ROLLBACK_LINEAGE_MISSING",
    () => verifyPredecessorRollbackLineage(configuration, { successorLineageSha256: "a".repeat(64) }),
  );
  await mkdir(dirname(lineagePath), { recursive: true, mode: 0o700 });
  const exactBytes = Buffer.from('{"schemaVersion":"1.0"}');
  await writeFile(lineagePath, exactBytes, { mode: 0o600, flag: "wx" });
  await expectRejection(
    "ROLLBACK_LINEAGE_DIGEST_MISMATCH_REJECTS",
    "PRE_LEASE_ROLLBACK_LINEAGE_DIGEST_MISMATCH",
    () => verifyPredecessorRollbackLineage(configuration, { successorLineageSha256: "b".repeat(64) }),
  );
  const accepted = await verifyPredecessorRollbackLineage(configuration, { successorLineageSha256: sha256(exactBytes) });
  if (accepted !== true) throw new Error("ROLLBACK_LINEAGE_EXACT_REGULAR_SINGLE_LINK_BYTES_PASS:EXPECTED_TRUE");
  cases.push({ caseId: "ROLLBACK_LINEAGE_EXACT_REGULAR_SINGLE_LINK_BYTES_PASS", expected: "PASS", observed: "PASS" });
  const expectedOrder = [
    "ROLLBACK_LINEAGE_MISSING_FILE_REJECTS",
    "ROLLBACK_LINEAGE_DIGEST_MISMATCH_REJECTS",
    "ROLLBACK_LINEAGE_EXACT_REGULAR_SINGLE_LINK_BYTES_PASS",
  ];
  if (cases.length !== 3 || JSON.stringify(cases.map(({ caseId }) => caseId)) !== JSON.stringify(expectedOrder)) throw new Error("INSTALLED_REGRESSION_CASE_SET_INVALID");
  process.stdout.write(canonicalJson({
    schemaVersion: "1.0",
    documentClass: "SECTOR9_INSTALLED_ROLLBACK_LINEAGE_REGRESSION_RESULT",
    protocol: "AGNG-SECTOR9-PEER-FABRIC/1.0.0",
    executionRoot: actualPackageRoot,
    evidenceClass: fixtureMode ? "SOURCE_CANDIDATE_ONLY_NOT_B3_EVIDENCE" : "INSTALLED_SEALED_PATH_REGRESSION_EVIDENCE",
    exactCaseCount: 3,
    cases,
    externalSurfaceEffectsAuthorized: false,
  }));
} finally {
  await rm(fixtureRoot, { recursive: true, force: true });
}
