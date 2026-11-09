import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import { URL, fileURLToPath } from "node:url";
import test from "node:test";

import {
  D1A_LICENSE_INPUT_CONTRACT_BODY,
  D1A_LICENSE_INPUT_PINS,
  loadLicenseInputContract,
} from "../scripts/license-capsule.mjs";
import {
  BUILDER_IMAGE_SCANNER_ORDER,
  BUILDER_IMAGE_STATUS_POLICY,
  OFFLINE_SANDBOX_PROFILE,
  PINNED_DATABASE_ARCHIVES,
  PINNED_SCANNER_TOOLS,
  SCANNER_EXECUTOR_LIMITS,
  SCANNER_ORDER,
  STATUS_POLICY,
} from "../scripts/scanner-capsule.mjs";
import {
  RESOLVED_SCANNER_POLICY_CONTRACT,
  RESOLVED_SCANNER_POLICY_SHA256,
  verifyResolvedScannerPolicy,
} from "../scripts/verify-scanner-policy.mjs";
import { sha256 } from "../scripts/lib.mjs";

const POLICY_ARTIFACT_URL = new URL("../contracts/scanner-policy.v1.json", import.meta.url);
const LICENSE_INPUT_CONTRACT_URL = new URL(
  "../contracts/d1a-license-inputs.v1.json",
  import.meta.url,
);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function policy() {
  return clone(RESOLVED_SCANNER_POLICY_CONTRACT);
}

function rejects(mutator) {
  const candidate = policy();
  mutator(candidate);
  assert.throws(
    () => verifyResolvedScannerPolicy(candidate),
    /AEN_(?:RELEASE_SCHEMA|D1A_SCANNER_POLICY)_INVALID/u,
  );
}

test("accepts only the exact resolved, non-activating owner-local policy", () => {
  const result = verifyResolvedScannerPolicy(policy());
  assert.equal(result.status, "RESOLVED_POLICY_EXACT_AND_NON_ACTIVATING");
  assert.deepEqual(result.toolIds, ["syft", "osv-scanner", "govulncheck", "gitleaks"]);
  assert.deepEqual(result.databaseIds, ["osv-go-all", "osv-alpine-all", "go-vulndb"]);
  assert.deepEqual(result.licenseInputContract, {
    bodySha256: D1A_LICENSE_INPUT_CONTRACT_BODY.sha256,
    semanticSha256: D1A_LICENSE_INPUT_PINS.semanticSha256,
    identityCount: D1A_LICENSE_INPUT_PINS.identityCount,
    fileCount: D1A_LICENSE_INPUT_PINS.fileCount,
  });
  assert.equal(result.distributionAuthorized, false);
  assert.equal(result.publicReleaseAllowed, false);
  assert.equal(result.activationAuthority, "NONE");
});

test("versioned JSON and executable policy literal have byte-exact canonical semantics", () => {
  const body = readFileSync(POLICY_ARTIFACT_URL);
  const parsed = JSON.parse(body.toString("utf8"));
  assert.deepEqual(
    Buffer.from(JSON.stringify(parsed), "utf8"),
    Buffer.from(JSON.stringify(RESOLVED_SCANNER_POLICY_CONTRACT), "utf8"),
  );
  assert.deepEqual(parsed, RESOLVED_SCANNER_POLICY_CONTRACT);
  assert.equal(RESOLVED_SCANNER_POLICY_SHA256, sha256(body));
  assert.doesNotMatch(body.toString("utf8"), /go-base36|reviewedNonSpdxMappings/u);
});

test("policy pins the exact audited license input contract and its sparse cache", () => {
  const candidate = policy();
  const input = candidate.licensePolicy.inputContract;
  const verifiedContract = loadLicenseInputContract(fileURLToPath(LICENSE_INPUT_CONTRACT_URL));
  assert.equal(input.bodyBytes, D1A_LICENSE_INPUT_CONTRACT_BODY.bytes);
  assert.equal(input.bodySha256, D1A_LICENSE_INPUT_CONTRACT_BODY.sha256);
  assert.deepEqual(
    {
      identityCount: input.identityCount,
      dependencyCount: input.dependencyCount,
      fileCount: input.fileCount,
      dependencyFileCount: input.dependencyFileCount,
      stdlibFileCount: input.stdlibFileCount,
      totalBytes: input.totalBytes,
      identitySetSha256: input.identitySetSha256,
      fileSetSha256: input.fileSetSha256,
      semanticSha256: input.semanticSha256,
    },
    D1A_LICENSE_INPUT_PINS,
  );
  assert.deepEqual(verifiedContract.summary.identitySetSha256, input.identitySetSha256);
  assert.deepEqual(verifiedContract.summary.fileSetSha256, input.fileSetSha256);
  assert.deepEqual(verifiedContract.summary.semanticSha256, input.semanticSha256);
  assert.equal(
    candidate.invocations.binarySbom.environment.SYFT_GOLANG_LOCAL_MOD_CACHE_DIR,
    "{LICENSE_CAPSULE_GO_MODULE_CACHE}",
  );
  assert.equal(
    candidate.invocations.binarySbom.environment.SYFT_GOLANG_SEARCH_LOCAL_MOD_CACHE_LICENSES,
    "true",
  );
  assert.equal(
    candidate.invocations.binarySbom.environment.SYFT_GOLANG_SEARCH_REMOTE_LICENSES,
    "false",
  );
  assert.equal(candidate.invocations.binarySbom.environment.SYFT_LICENSE_CONTENT, "all");
});

test("versioned policy and executable scanner capsule share exact pins", () => {
  const candidate = policy();
  assert.deepEqual(candidate.execution.order, [...SCANNER_ORDER]);
  assert.equal(candidate.execution.sandboxProfile, OFFLINE_SANDBOX_PROFILE);
  assert.equal(candidate.execution.stdoutLimitBytes, SCANNER_EXECUTOR_LIMITS.stdoutBytes);
  assert.equal(candidate.execution.stderrLimitBytes, SCANNER_EXECUTOR_LIMITS.stderrBytes);
  assert.equal(candidate.execution.timeoutMilliseconds, SCANNER_EXECUTOR_LIMITS.milliseconds);
  assert.deepEqual(candidate.execution.allowedExitStatuses, STATUS_POLICY);
  assert.deepEqual(candidate.builderImageExecution.order, [...BUILDER_IMAGE_SCANNER_ORDER]);
  assert.deepEqual(
    candidate.builderImageExecution.allowedExitStatuses,
    BUILDER_IMAGE_STATUS_POLICY,
  );

  const policyRoles = {
    syft: "syft",
    osvScanner: "osv",
    govulncheck: "govuln",
    gitleaks: "gitleaks",
  };
  for (const [policyRole, capsuleRole] of Object.entries(policyRoles)) {
    const expected = candidate.tools[policyRole];
    const actual = PINNED_SCANNER_TOOLS[capsuleRole];
    assert.deepEqual(
      {
        executableBytes: expected.executableBytes,
        executableMode: expected.executableMode,
        executableSha256: expected.executableSha256,
        executableSourcePath: expected.executableSourcePath,
        installReceiptBytes: expected.homebrew.installReceiptBytes,
        installReceiptMode: expected.homebrew.installReceiptMode,
        installReceiptSha256: expected.homebrew.installReceiptSha256,
        installReceiptSourcePath: expected.homebrew.installReceiptSourcePath,
        bottleSha256: expected.homebrew.bottleSha256,
      },
      {
        executableBytes: actual.binaryBytes,
        executableMode: actual.binaryMode,
        executableSha256: actual.binarySha256,
        executableSourcePath: actual.binaryPath,
        installReceiptBytes: actual.receiptBytes,
        installReceiptMode: actual.receiptMode,
        installReceiptSha256: actual.receiptSha256,
        installReceiptSourcePath: actual.receiptPath,
        bottleSha256: actual.bottleSha256,
      },
    );
  }
  assert.deepEqual(
    {
      bytes: candidate.databases.osvAlpine.archiveBytes,
      relativePath: candidate.databases.osvAlpine.capsuleRelativePath,
      sha256: candidate.databases.osvAlpine.archiveSha256,
      expandedFileCount: candidate.databases.osvAlpine.expandedFileCount,
      expandedBytes: candidate.databases.osvAlpine.expandedBytes,
      expandedSourceSetSha256: candidate.databases.osvAlpine.expandedSourceSetSha256,
      ecosystem: candidate.databases.osvAlpine.ecosystem,
      requiredAffectedEcosystem: candidate.databases.osvAlpine.requiredAffectedEcosystem,
    },
    {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      relativePath: PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
      expandedFileCount: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree.fileCount,
      expandedBytes: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree.totalBytes,
      expandedSourceSetSha256: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree.sourceSetSha256,
      ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
      requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
    },
  );
  assert.deepEqual(
    {
      bytes: candidate.databases.osvGo.archiveBytes,
      relativePath: candidate.databases.osvGo.capsuleRelativePath,
      sha256: candidate.databases.osvGo.archiveSha256,
    },
    {
      bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
      relativePath: PINNED_DATABASE_ARCHIVES.osvGo.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
    },
  );
  assert.deepEqual(
    {
      bytes: candidate.databases.goVulndb.archiveBytes,
      relativePath: candidate.databases.goVulndb.capsuleRelativePath,
      sha256: candidate.databases.goVulndb.archiveSha256,
    },
    {
      bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
      relativePath: PINNED_DATABASE_ARCHIVES.goVulndb.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
    },
  );
});

test("rejects extra or missing keys at every policy level", () => {
  rejects((candidate) => {
    candidate.unreviewed = true;
  });
  rejects((candidate) => {
    candidate.tools.syft.unreviewed = true;
  });
  rejects((candidate) => {
    candidate.invocations.advisoryScan.environment.unreviewed = "true";
  });
  rejects((candidate) => {
    delete candidate.requirements.rawOutputRequired;
  });
});

test("rejects tool byte, Homebrew receipt, and bottle drift", () => {
  for (const tool of ["syft", "osvScanner", "govulncheck", "gitleaks"]) {
    rejects((candidate) => {
      candidate.tools[tool].executableSha256 = "0".repeat(64);
    });
    rejects((candidate) => {
      candidate.tools[tool].homebrew.installReceiptSha256 = "1".repeat(64);
    });
    rejects((candidate) => {
      candidate.tools[tool].homebrew.bottleSha256 = "2".repeat(64);
    });
  }
});

test("rejects version drift and preserves truthful govulncheck identities", () => {
  rejects((candidate) => {
    candidate.tools.osvScanner.distributionVersion = "2.4.1";
  });
  rejects((candidate) => {
    candidate.tools.govulncheck.distributionVersion = "v0.0.0";
  });
  rejects((candidate) => {
    candidate.tools.govulncheck.selfReportedVersion = "1.6.0";
  });
  rejects((candidate) => {
    candidate.tools.govulncheck.selfReportedGoVersion = "go1.26.0";
  });
});

test("rejects advisory database identity or topology drift", () => {
  for (const database of ["osvGo", "osvAlpine", "goVulndb"]) {
    rejects((candidate) => {
      candidate.databases[database].archiveBytes += 1;
    });
    rejects((candidate) => {
      candidate.databases[database].archiveSha256 = "f".repeat(64);
    });
    rejects((candidate) => {
      candidate.databases[database].sourceUrl = "https://example.invalid/database.zip";
    });
    rejects((candidate) => {
      candidate.databases[database].archiveRelativePath = "other/all.zip";
    });
  }
  rejects((candidate) => {
    candidate.databases.osvAlpine.expandedFileCount += 1;
  });
  rejects((candidate) => {
    candidate.databases.osvAlpine.expandedSourceSetSha256 = "e".repeat(64);
  });
  rejects((candidate) => {
    candidate.databases.osvAlpine.requiredAffectedEcosystem = "Alpine:v3.23";
  });
  rejects((candidate) => {
    candidate.databases.osvAlpine.reviewActivationAuthority = "D1A";
  });
});

test("builder-image scanner policy is separate, exact, offline, and non-suppressive", () => {
  const candidate = policy();
  assert.deepEqual(candidate.execution.order, ["syft", "osv", "govuln", "gitleaks"]);
  assert.deepEqual(candidate.builderImageExecution, {
    order: ["builderImageSbom", "builderImageAdvisoryScan"],
    allowedExitStatuses: {
      builderImageSbom: [0],
      builderImageAdvisoryScan: [0, 1],
    },
  });
  assert.deepEqual(candidate.invocations.builderImageSbom.argv, [
    "docker-archive:{AEN_BUILDER_IMAGE_ARCHIVE}",
    "--quiet",
    "--output",
    "syft-json",
  ]);
  assert.deepEqual(candidate.invocations.builderImageAdvisoryScan.argv, [
    "scan",
    "image",
    "--archive",
    "{AEN_BUILDER_IMAGE_ARCHIVE}",
    "--offline",
    "--offline-vulnerabilities",
    "--no-resolve",
    "--no-call-analysis=go",
    "--experimental-no-default-plugins",
    "--experimental-plugins=artifact",
    "--config=/dev/null",
    "--format=json",
    "--all-packages",
    "--all-vulns",
    "--verbosity=error",
  ]);
  assert.equal(candidate.invocations.builderImageSbom.inheritProcessEnvironment, false);
  assert.equal(candidate.invocations.builderImageAdvisoryScan.inheritProcessEnvironment, false);
  assert.equal(candidate.invocations.builderImageSbom.networkPolicy, "NETWORK_DENIED_BY_EXECUTOR");
  assert.equal(
    candidate.invocations.builderImageAdvisoryScan.networkPolicy,
    "NETWORK_DENIED_BY_EXECUTOR",
  );
  assert.deepEqual(candidate.databases.osvAlpine.committedPolicyAdoption, {
    receiptKind: "agng.aen.d1a.osv-alpine-committed-policy-adoption.v1",
    receiptStatus: "OSV_ALPINE_SNAPSHOT_ADOPTED_BY_COMMITTED_D1A_SCANNER_POLICY_NONACTIVATING",
    purpose: "D1A_PINNED_GO_BUILDER_IMAGE_ALPINE_PACKAGES_SNAPSHOT_SCAN_ONLY",
    candidateReviewRemainsTrustedProductionPin: false,
    requiresExactSourceCommitTreeAndSourceSet: true,
    requiresExactScannerPolicySha256: true,
    eligibleForBoundedD1aSnapshotScan: true,
    globalZeroAdvisoryClaim: false,
    activationAuthority: "NONE",
  });
  assert.equal(
    candidate.requirements.builderImageAdvisoryClosureRequiresCommittedPolicyAdoption,
    true,
  );

  rejects((value) => {
    value.builderImageExecution.order.reverse();
  });
  rejects((value) => {
    value.builderImageExecution.allowedExitStatuses.builderImageAdvisoryScan.push(128);
  });
  rejects((value) => {
    value.invocations.builderImageSbom.argv[0] = "registry:docker.io/library/golang:latest";
  });
  rejects((value) => {
    value.invocations.builderImageAdvisoryScan.argv =
      value.invocations.builderImageAdvisoryScan.argv.filter(
        (argument) => argument !== "--offline",
      );
  });
  rejects((value) => {
    value.databases.osvAlpine.committedPolicyAdoption.globalZeroAdvisoryClaim = true;
  });
  rejects((value) => {
    value.databases.osvAlpine.committedPolicyAdoption.candidateReviewRemainsTrustedProductionPin = true;
  });
  rejects((value) => {
    value.invocations.builderImageAdvisoryScan.argv.push("--download-offline-databases");
  });
});

test("rejects online fallback, inherited environment, and scanner flag drift", () => {
  rejects((candidate) => {
    candidate.invocations.advisoryScan.argv = candidate.invocations.advisoryScan.argv.filter(
      (argument) => argument !== "--offline",
    );
  });
  rejects((candidate) => {
    candidate.invocations.advisoryScan.argv.splice(2, 0, "--download-offline-databases");
  });
  rejects((candidate) => {
    candidate.invocations.advisoryScan.environment.OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY =
      "{UNREVIEWED_CACHE}";
  });
  rejects((candidate) => {
    candidate.invocations.binarySbom.environment.SYFT_GOLANG_SEARCH_REMOTE_LICENSES = "true";
  });
  rejects((candidate) => {
    candidate.invocations.binarySbom.environment.SYFT_GOLANG_LOCAL_MOD_CACHE_DIR =
      "{SCANNER_PRIVATE_HOME}";
  });
  rejects((candidate) => {
    candidate.invocations.binarySbom.environment.SYFT_GOLANG_SEARCH_LOCAL_MOD_CACHE_LICENSES =
      "false";
  });
  rejects((candidate) => {
    delete candidate.invocations.binarySbom.environment.SYFT_GOLANG_LOCAL_MOD_CACHE_DIR;
  });
  rejects((candidate) => {
    candidate.invocations.binarySbom.environment.SYFT_LICENSE_CONTENT = "none";
  });
  rejects((candidate) => {
    candidate.invocations.compiledReachability.argv[3] = "-db=https://vuln.go.dev";
  });
  rejects((candidate) => {
    candidate.invocations.secretScan.argv.push("--config", "unreviewed.toml");
  });
  rejects((candidate) => {
    candidate.invocations.secretScan.argv.push("--baseline-path", "ignored.json");
  });
  rejects((candidate) => {
    candidate.invocations.secretScan.inheritProcessEnvironment = true;
  });
  rejects((candidate) => {
    candidate.invocations.advisoryScan.networkPolicy = "NETWORK_ALLOWED";
  });
});

test("rejects license contract drift and any stale opportunistic mapping", () => {
  for (const key of ["bodySha256", "semanticSha256", "identitySetSha256", "fileSetSha256"]) {
    rejects((candidate) => {
      candidate.licensePolicy.inputContract[key] = "a".repeat(64);
    });
  }
  for (const key of ["identityCount", "dependencyCount", "fileCount", "totalBytes"]) {
    rejects((candidate) => {
      candidate.licensePolicy.inputContract[key] += 1;
    });
  }
  rejects((candidate) => {
    candidate.licensePolicy.reviewedNonSpdxMappings = [
      {
        modulePath: "github.com/multiformats/go-base36",
        spdxExpression: "Apache-2.0 OR MIT",
      },
    ];
  });
});

test("rejects widened or drifted owner-local license boundaries", () => {
  rejects((candidate) => {
    candidate.licensePolicy.firstPartyNoAssertion.modulePath = "github.com/example/other";
  });
  rejects((candidate) => {
    candidate.licensePolicy.firstPartyNoAssertion.scope = "PUBLIC_DISTRIBUTION";
  });
  rejects((candidate) => {
    candidate.licensePolicy.firstPartyNoAssertion.publicReleaseAllowed = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.firstPartyNoAssertion.covers.push("THIRD_PARTY_MODULES");
  });
  rejects((candidate) => {
    candidate.licensePolicy.noAssertionExceptionScope = "ALL_BINARY_PACKAGES";
  });
  rejects((candidate) => {
    candidate.licensePolicy.observationBoundary.spdxExpressionsAreScannerObservations = false;
  });
  rejects((candidate) => {
    candidate.licensePolicy.observationBoundary.legalAdvice = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.observationBoundary.legalConclusion = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.observationBoundary.legalConjunctionInferred = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.thirdPartyNoAssertionAllowed = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.unknownThirdPartyLicenseAllowed = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.ownerLocalOnly = false;
  });
  rejects((candidate) => {
    candidate.licensePolicy.distributionAuthorized = true;
  });
  rejects((candidate) => {
    candidate.licensePolicy.publicReleaseAllowed = true;
  });
});

test("rejects activation authority and weakened evidence requirements", () => {
  rejects((candidate) => {
    candidate.activationAuthority = "D1A";
  });
  for (const requirement of [
    "rawOutputRequired",
    "deterministicProjectionRequired",
    "toolBytesReverifiedBeforeAndAfterExecution",
    "databaseBytesReverifiedBeforeAndAfterExecution",
    "subjectsReverifiedBeforeAndAfterExecution",
  ]) {
    rejects((candidate) => {
      candidate.requirements[requirement] = false;
    });
  }
  rejects((candidate) => {
    candidate.requirements.builderImageAdvisoryClosureRequiresCommittedPolicyAdoption = false;
  });
  for (const requirement of [
    "onlineFallbackAllowed",
    "unknownDatabaseIdentityMayPass",
    "selfAuthoredZeroCountMayPass",
    "thirdPartyNoAssertionMayPass",
    "scannerSuccessGrantsActivationAuthority",
  ]) {
    rejects((candidate) => {
      candidate.requirements[requirement] = true;
    });
  }
});
