import { Buffer } from "node:buffer";

import { GIT_OBJECT_PATTERN, SHA256_PATTERN, assertExactKeys, fail, sha256 } from "./lib.mjs";

const ERROR = "AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID";

export const BINARY_SECURITY_EVIDENCE_PATHS = Object.freeze(
  [
    "binary.sbom.spdx.json",
    "closed-scanner-evidence.v1.json",
    "license-closure.v1.json",
    "scanner-capsule.v1.json",
    "scanner-execution.v1.json",
    "scanner-security-evidence.v1.json",
  ].sort(),
);

export const BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS = Object.freeze(
  [
    "builder-image-acquisition.v1.json",
    "builder-image-advisory-closure.v1.json",
    "builder-image-closed-scanner-evidence.v1.json",
    "builder-image-license-inventory.v1.json",
    "builder-image-scanner-capsule.v1.json",
    "builder-image-scanner-execution.v1.json",
    "builder-image.sbom.v1.json",
  ].sort(),
);

function canonicalJson(value) {
  return `${JSON.stringify(value)}\n`;
}

function record(value, label) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    fail(ERROR, `${label} must be an object`);
  }
  return value;
}

function exactSha256(value, label) {
  if (typeof value !== "string" || !SHA256_PATTERN.test(value)) {
    fail(ERROR, `${label} must be a lowercase SHA-256`);
  }
  return value;
}

function exactGitObject(value, label) {
  if (typeof value !== "string" || !GIT_OBJECT_PATTERN.test(value)) {
    fail(ERROR, `${label} must be a lowercase Git object identity`);
  }
  return value;
}

function zero(value, label) {
  if (value !== 0) fail(ERROR, `${label} must be exactly zero`);
  return value;
}

function identity(value, label) {
  record(value, label);
  assertExactKeys(value, ["bytes", "sha256"], label);
  if (!Number.isSafeInteger(value.bytes) || value.bytes <= 0) {
    fail(ERROR, `${label}.bytes must be a positive safe integer`);
  }
  return Object.freeze({
    bytes: value.bytes,
    sha256: exactSha256(value.sha256, `${label}.sha256`),
  });
}

function evidenceSet(value, expectedPaths, label) {
  if (!Array.isArray(value) || value.length !== expectedPaths.length) {
    fail(ERROR, `${label} must contain the exact positive evidence set`);
  }
  const entries = value.map((entry, index) => {
    record(entry, `${label}[${index}]`);
    assertExactKeys(entry, ["bytes", "path", "sha256"], `${label}[${index}]`);
    if (entry.path !== expectedPaths[index]) {
      fail(ERROR, `${label} paths must be exact and canonically sorted`);
    }
    const checked = identity({ bytes: entry.bytes, sha256: entry.sha256 }, `${label}[${index}]`);
    return Object.freeze({ path: entry.path, ...checked });
  });
  if (new Set(entries.map((entry) => entry.sha256)).size !== entries.length) {
    fail(ERROR, `${label} document identities must be distinct`);
  }
  return Object.freeze(entries);
}

function source(value) {
  record(value, "source binding");
  assertExactKeys(value, ["sourceCommit", "sourceSetSha256", "sourceTree"], "source binding");
  const result = {
    sourceCommit: exactGitObject(value.sourceCommit, "sourceCommit"),
    sourceTree: exactGitObject(value.sourceTree, "sourceTree"),
    sourceSetSha256: exactSha256(value.sourceSetSha256, "sourceSetSha256"),
  };
  if (result.sourceCommit === result.sourceTree) {
    fail(ERROR, "source commit and tree identities must remain distinct");
  }
  return Object.freeze(result);
}

function build(value) {
  record(value, "build binding");
  const keys = [
    "binarySha256",
    "buildLineageSha256",
    "buildPlanSha256",
    "builderImageArchiveBindingSha256",
    "builderImageSubjectSha256",
  ];
  assertExactKeys(value, keys, "build binding");
  return Object.freeze(Object.fromEntries(keys.map((key) => [key, exactSha256(value[key], key)])));
}

function databases(value) {
  record(value, "database binding");
  const keys = [
    "alpinePolicyAdoptionSha256",
    "alpineReviewSha256",
    "goVulnerabilityArchiveSha256",
    "goVulnerabilityTreeSha256",
    "osvAlpineArchiveSha256",
    "osvGoArchiveSha256",
  ];
  assertExactKeys(value, keys, "database binding");
  const result = Object.fromEntries(
    keys.map((key) => [key, exactSha256(value[key], `database binding ${key}`)]),
  );
  if (result.alpinePolicyAdoptionSha256 === result.alpineReviewSha256) {
    fail(ERROR, "Alpine review and committed-policy adoption must remain distinct receipts");
  }
  return Object.freeze(result);
}

function derive(input) {
  record(input, "release security closure input");
  assertExactKeys(
    input,
    [
      "binaryEvidence",
      "builderImageEvidence",
      "build",
      "closure",
      "databases",
      "scannerPolicySha256",
      "source",
    ],
    "release security closure input",
  );
  record(input.closure, "release security disposition");
  assertExactKeys(
    input.closure,
    [
      "binaryBlockedFindingCount",
      "binaryDetectedSecretCount",
      "binaryUnresolvedLicenseCount",
      "builderBlockedFindingCount",
      "builderUnresolvedLicenseCount",
      "globalZeroAdvisoryClaim",
      "rawOutputsPublished",
    ],
    "release security disposition",
  );
  const closure = Object.freeze({
    binaryUnresolvedLicenseCount: zero(
      input.closure.binaryUnresolvedLicenseCount,
      "binary unresolved license count",
    ),
    builderUnresolvedLicenseCount: zero(
      input.closure.builderUnresolvedLicenseCount,
      "builder unresolved license count",
    ),
    binaryBlockedFindingCount: zero(
      input.closure.binaryBlockedFindingCount,
      "binary blocked finding count",
    ),
    builderBlockedFindingCount: zero(
      input.closure.builderBlockedFindingCount,
      "builder blocked finding count",
    ),
    binaryDetectedSecretCount: zero(
      input.closure.binaryDetectedSecretCount,
      "binary detected secret count",
    ),
    globalZeroAdvisoryClaim:
      input.closure.globalZeroAdvisoryClaim === false
        ? false
        : fail(ERROR, "global zero-advisory claims are forbidden"),
    rawOutputsPublished:
      input.closure.rawOutputsPublished === false
        ? false
        : fail(ERROR, "private raw outputs must not be published"),
  });
  const binaryEvidence = evidenceSet(
    input.binaryEvidence,
    BINARY_SECURITY_EVIDENCE_PATHS,
    "binary evidence",
  );
  const builderImageEvidence = evidenceSet(
    input.builderImageEvidence,
    BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
    "builder image evidence",
  );
  if (
    new Set([...binaryEvidence, ...builderImageEvidence].map((entry) => entry.sha256)).size !==
    binaryEvidence.length + builderImageEvidence.length
  ) {
    fail(ERROR, "binary and builder evidence identities must remain cross-domain distinct");
  }
  const closureInput = Object.freeze({
    source: source(input.source),
    build: build(input.build),
    scannerPolicySha256: exactSha256(input.scannerPolicySha256, "scannerPolicySha256"),
    databases: databases(input.databases),
    binaryEvidence,
    builderImageEvidence,
    closure,
  });
  const releaseSecurityClosureSha256 = sha256(
    Buffer.from(`AGNG:AEN:D1A:RELEASE_SECURITY_CLOSURE:v1\0${canonicalJson(closureInput)}`, "utf8"),
  );
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.release-security-closure.v1",
    status: "BINARY_AND_BUILDER_SECURITY_DOMAINS_CROSS_BOUND_NON_ACTIVATING",
    ...closureInput,
    releaseSecurityClosureSha256,
    legalConclusion: false,
    distributionAuthorized: false,
    runtimeAuthority: "NONE",
    activationAuthority: "NONE",
  });
}

export function deriveReleaseSecurityClosure(input) {
  return derive(input);
}

export function verifyReleaseSecurityClosure(candidate, input) {
  record(candidate, "release security closure candidate");
  const expected = derive(input);
  if (canonicalJson(candidate) !== canonicalJson(expected)) {
    fail(ERROR, "release security closure differs from independently derived inputs");
  }
  return expected;
}

function capturedEntry(captured, filePath) {
  if (!(captured instanceof Map)) {
    fail(ERROR, "captured release evidence must be a Map");
  }
  const entry = captured.get(filePath);
  if (
    !entry ||
    !Buffer.isBuffer(entry.body) ||
    entry.bytes !== entry.body.byteLength ||
    entry.sha256 !== sha256(entry.body)
  ) {
    fail(ERROR, `${filePath} is not one exact captured evidence document`);
  }
  return entry;
}

function parsedEntry(captured, filePath) {
  const entry = capturedEntry(captured, filePath);
  let value;
  try {
    value = JSON.parse(entry.body.toString("utf8"));
  } catch {
    fail(ERROR, `${filePath} is not valid JSON`);
  }
  return { entry, value: record(value, filePath) };
}

function evidenceIdentities(captured, paths) {
  return paths.map((filePath) => {
    const entry = capturedEntry(captured, filePath);
    return { path: filePath, bytes: entry.bytes, sha256: entry.sha256 };
  });
}

function safeArray(value, label) {
  if (!Array.isArray(value) || value.length > 100_000) {
    fail(ERROR, `${label} must be a bounded array`);
  }
  return value;
}

function safeCount(value, label) {
  if (!Number.isSafeInteger(value) || value < 0) {
    fail(ERROR, `${label} must be a nonnegative safe integer`);
  }
  return value;
}

/**
 * Derives the candidate cross-domain document from captured positive evidence plus the rich result
 * of the private builder-state verifier. This helper does not grant authority by itself. The full
 * release verifier must first rederive both private scanner domains and then compare this exact
 * result with the committed candidate.
 */
export function deriveReleaseSecurityClosureFromComponents(value) {
  record(value, "release security component input");
  assertExactKeys(value, ["builderVerification", "captured"], "release security component input");
  const captured = value.captured;
  const builder = record(value.builderVerification, "builder verification");
  const publicByPath = record(builder.publicByPath, "builder verification public evidence");
  for (const filePath of BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS) {
    const publicEntry = record(publicByPath[filePath], `builder public ${filePath}`);
    const capturedPublic = capturedEntry(captured, filePath);
    if (
      !Buffer.isBuffer(publicEntry.body) ||
      publicEntry.bytes !== capturedPublic.bytes ||
      publicEntry.sha256 !== capturedPublic.sha256 ||
      !publicEntry.body.equals(capturedPublic.body)
    ) {
      fail(ERROR, `${filePath} differs from the private builder-state rederivation`);
    }
  }

  const sourceBinding = parsedEntry(captured, "source-binding.v1.json");
  const buildPlan = capturedEntry(captured, "build-plan.v1.json");
  const buildA = parsedEntry(captured, "build-a.v1.json").value;
  const binaryExecution = parsedEntry(captured, "scanner-execution.v1.json").value;
  const binaryClosed = parsedEntry(captured, "closed-scanner-evidence.v1.json").value;
  const binaryLicense = parsedEntry(captured, "license-closure.v1.json").value;
  const binarySecurity = parsedEntry(captured, "scanner-security-evidence.v1.json").value;
  const acquisition = record(builder.acquisition?.value, "verified builder acquisition");
  const builderEvidence = record(builder.evidence, "verified builder evidence");
  const builderDatabases = record(builder.databases, "verified builder databases");
  const databaseAdoptionRecord = record(
    builder.databasePolicyAdoption,
    "verified Alpine policy-adoption record",
  );
  const databaseAdoption = record(databaseAdoptionRecord.value, "verified Alpine policy adoption");
  const binaryReceipts = record(binaryClosed.receipts, "binary closed-evidence receipts");
  const adoptionReceipt = identity(
    binaryReceipts.osvAlpinePolicyAdoption,
    "binary Alpine policy-adoption receipt",
  );
  const reviewReceipt = identity(
    binaryReceipts.osvAlpineReview,
    "binary Alpine candidate-review receipt",
  );
  if (
    builder.activationAuthority !== "NONE" ||
    builderEvidence.activationAuthority !== "NONE" ||
    acquisition.activationAuthority !== "NONE" ||
    acquisition.sourceBindingSha256 !== sourceBinding.entry.sha256 ||
    acquisition.buildPlanSha256 !== buildPlan.sha256 ||
    acquisition.buildLineageSha256 !== builderEvidence.buildLineageSha256 ||
    acquisition.buildLineageSha256 !== binaryExecution.buildLineageSha256 ||
    acquisition.builderImageSubjectSha256 !== builder.archiveEvidence?.builderImageSubjectSha256 ||
    acquisition.archiveEvidence?.imageBindingSha256 !==
      builder.archiveEvidence?.imageBindingSha256 ||
    databaseAdoptionRecord.sha256 !== adoptionReceipt.sha256 ||
    databaseAdoption.candidateReview?.sha256 !== reviewReceipt.sha256 ||
    databaseAdoption.globalZeroAdvisoryClaim !== false ||
    databaseAdoption.activationAuthority !== "NONE"
  ) {
    fail(ERROR, "binary and builder release bindings do not form one exact nonactivating run");
  }
  const goDatabase = record(builderDatabases.go, "builder Go advisory database");
  const alpineDatabase = record(builderDatabases.alpine, "builder Alpine advisory database");
  const binaryDatabases = record(binarySecurity.databases, "binary advisory databases");
  const binaryGoDatabase = record(binaryDatabases.osv, "binary Go OSV database");
  const goVulnerabilityDatabase = record(
    binaryDatabases.govuln,
    "binary Go vulnerability database",
  );
  if (
    goDatabase.sha256 !== binaryGoDatabase.archive?.sha256 ||
    goDatabase.sha256 !== builderEvidence.databases?.go?.sha256 ||
    alpineDatabase.sha256 !== builderEvidence.databases?.alpine?.sha256
  ) {
    fail(ERROR, "binary and builder advisory database identities differ");
  }
  const builderFindings = safeArray(
    builderEvidence.projectionDocuments?.osv?.findings,
    "builder advisory findings",
  );
  const blockedBuilderFindings = builderFindings.filter((finding) =>
    ["CRITICAL", "HIGH", "UNKNOWN"].includes(finding?.severity),
  ).length;
  const builderLicenseCoverage = record(
    builderEvidence.projectionDocuments?.syft?.licenseCoverage,
    "builder license coverage",
  );
  const builderUnresolvedLicenseCount =
    safeCount(
      builderLicenseCoverage.unresolvedPackageLicenseObservationCount,
      "builder unresolved package-license count",
    ) +
    safeCount(
      builderLicenseCoverage.unresolvedToolchainObservationCount,
      "builder unresolved toolchain-license count",
    );
  const binarySecretFindingCount = safeCount(
    binarySecurity.secretScan?.projection?.findingCount,
    "binary detected-secret count",
  );
  const input = {
    source: {
      sourceCommit: sourceBinding.value.sourceCommit,
      sourceTree: sourceBinding.value.sourceTree,
      sourceSetSha256: sourceBinding.value.sourceSetSha256,
    },
    build: {
      binarySha256: buildA.binarySha256,
      buildLineageSha256: acquisition.buildLineageSha256,
      buildPlanSha256: buildPlan.sha256,
      builderImageArchiveBindingSha256: builder.archiveEvidence.imageBindingSha256,
      builderImageSubjectSha256: acquisition.builderImageSubjectSha256,
    },
    scannerPolicySha256: sourceBinding.value.scannerPolicySha256,
    databases: {
      alpinePolicyAdoptionSha256: adoptionReceipt.sha256,
      alpineReviewSha256: reviewReceipt.sha256,
      goVulnerabilityArchiveSha256: goVulnerabilityDatabase.archive?.sha256,
      goVulnerabilityTreeSha256: goVulnerabilityDatabase.tree?.sourceSetSha256,
      osvAlpineArchiveSha256: alpineDatabase.sha256,
      osvGoArchiveSha256: goDatabase.sha256,
    },
    binaryEvidence: evidenceIdentities(captured, BINARY_SECURITY_EVIDENCE_PATHS),
    builderImageEvidence: evidenceIdentities(captured, BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS),
    closure: {
      binaryUnresolvedLicenseCount: safeCount(
        binaryLicense.unresolvedCount,
        "binary unresolved-license count",
      ),
      builderUnresolvedLicenseCount,
      binaryBlockedFindingCount: 0,
      builderBlockedFindingCount: blockedBuilderFindings,
      binaryDetectedSecretCount: binarySecretFindingCount,
      globalZeroAdvisoryClaim: false,
      rawOutputsPublished: false,
    },
  };
  return deriveReleaseSecurityClosure(input);
}
