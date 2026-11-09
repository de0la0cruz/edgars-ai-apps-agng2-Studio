import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";

const execFileAsync = promisify(execFile);
const packageRoot = resolve(import.meta.dirname, "..");
const runner = resolve(packageRoot, "scripts/run-installed-rollback-lineage-regressions.mjs");

test("fixed rollback-lineage runner returns exactly the three ordered cases", async () => {
  const { stdout } = await execFileAsync(process.execPath, [runner, "--root", packageRoot, "--fixture-mode"], { timeout: 30_000 });
  const result = JSON.parse(stdout);
  assert.equal(result.evidenceClass, "SOURCE_CANDIDATE_ONLY_NOT_B3_EVIDENCE");
  assert.equal(result.exactCaseCount, 3);
  assert.deepEqual(result.cases.map(({ caseId, observed }) => ({ caseId, observed })), [
    { caseId: "ROLLBACK_LINEAGE_MISSING_FILE_REJECTS", observed: "FAIL_CLOSED" },
    { caseId: "ROLLBACK_LINEAGE_DIGEST_MISMATCH_REJECTS", observed: "FAIL_CLOSED" },
    { caseId: "ROLLBACK_LINEAGE_EXACT_REGULAR_SINGLE_LINK_BYTES_PASS", observed: "PASS" },
  ]);
});

test("fixed rollback-lineage runner rejects a different execution root", async () => {
  await assert.rejects(
    execFileAsync(process.execPath, [runner, "--root", resolve(packageRoot, ".."), "--fixture-mode"], { timeout: 30_000 }),
    /INSTALLED_REGRESSION_ROOT_MISMATCH/,
  );
});
