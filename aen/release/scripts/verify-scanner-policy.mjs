import { readFileSync } from "node:fs";
import { URL } from "node:url";

import { assertExactKeys, fail, sha256 } from "./lib.mjs";

const POLICY_ERROR = "AEN_D1A_SCANNER_POLICY_INVALID";

function deepFreeze(value) {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const PRIVATE_ENVIRONMENT = {
  HOME: "{SCANNER_PRIVATE_HOME}",
  LANG: "C",
  LC_ALL: "C",
  NO_COLOR: "1",
  PATH: "/usr/bin:/bin",
  TERM: "dumb",
  TMPDIR: "{SCANNER_PRIVATE_TMP}",
  TZ: "UTC",
};

export const RESOLVED_SCANNER_POLICY_CONTRACT = deepFreeze({
  $schema: "https://agng.local/schemas/aen/d1a-scanner-policy.v1.json",
  schemaVersion: 1,
  kind: "agng.aen.d1a.scanner-policy.v1",
  status: "RESOLVED_PINNED_ALLOWLIST",
  executionPlatform: "darwin/arm64",
  tools: {
    syft: {
      id: "syft",
      name: "syft",
      distributionVersion: "1.48.0",
      selfReportedVersion: "1.48.0",
      outputSchemaVersion: "16.1.10",
      executableBytes: 80_879_890,
      executableSha256: "8aa2a637690b66781f5a238f98871cfb1115c62a46ea9b8d8428d7a1801dd018",
      executableMode: 0o555,
      executableSourcePath: "/opt/homebrew/Cellar/syft/1.48.0/bin/syft",
      platform: "darwin/arm64",
      homebrew: {
        formula: "syft",
        formulaVersion: "1.48.0",
        installReceiptBytes: 932,
        installReceiptSha256: "f43f7402e07b4bc3e0dc73c3a1d45f5fd4a880a9ba1a0815afec0b4a2a81dbd4",
        installReceiptMode: 0o644,
        installReceiptSourcePath: "/opt/homebrew/Cellar/syft/1.48.0/INSTALL_RECEIPT.json",
        bottleSha256: "f01a2d53b0a130cd8b949e196b075f416a75562dca2417a1f56b960fa23f3496",
      },
    },
    osvScanner: {
      id: "osv-scanner",
      name: "osv-scanner",
      distributionVersion: "2.4.0",
      selfReportedVersion: "2.4.0",
      osvScalibrVersion: "0.4.5",
      executableBytes: 52_915_506,
      executableSha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
      executableMode: 0o555,
      executableSourcePath: "/opt/homebrew/Cellar/osv-scanner/2.4.0/bin/osv-scanner",
      platform: "darwin/arm64",
      homebrew: {
        formula: "osv-scanner",
        formulaVersion: "2.4.0",
        installReceiptBytes: 930,
        installReceiptSha256: "503e8f0d08ca5e91da9bb0ae14869ffc60f134bdddf0cfeda384d9afa67e24ac",
        installReceiptMode: 0o644,
        installReceiptSourcePath: "/opt/homebrew/Cellar/osv-scanner/2.4.0/INSTALL_RECEIPT.json",
        bottleSha256: "b75b90725c65fe1349481753e799e337f261ee6258db26d8fe1ea31f17970654",
      },
    },
    govulncheck: {
      id: "govulncheck",
      name: "govulncheck",
      distributionVersion: "1.6.0",
      selfReportedVersion: "v0.0.0",
      selfReportedGoVersion: "go1.25.12",
      executableBytes: 9_816_178,
      executableSha256: "425008240661b089ee6168dda0369269c24263bf389853e21a4be262d06258da",
      executableMode: 0o555,
      executableSourcePath: "/opt/homebrew/Cellar/govulncheck/1.6.0/bin/govulncheck",
      platform: "darwin/arm64",
      homebrew: {
        formula: "govulncheck",
        formulaVersion: "1.6.0",
        installReceiptBytes: 930,
        installReceiptSha256: "27c7210d5da0037b76aee26836f9c62acd1212c5fa98eb29c029cef283c37428",
        installReceiptMode: 0o644,
        installReceiptSourcePath: "/opt/homebrew/Cellar/govulncheck/1.6.0/INSTALL_RECEIPT.json",
        bottleSha256: "3ce3ef2c7ee9471bf980f13386092cb8654dc18a92ef496a4b09f56f276f152f",
      },
    },
    gitleaks: {
      id: "gitleaks",
      name: "gitleaks",
      distributionVersion: "8.30.1",
      selfReportedVersion: "8.30.1",
      executableBytes: 15_301_234,
      executableSha256: "f414bc2fb952be6c9072b75cb411e3368614ef4b16d48dbd9ad238034afd2302",
      executableMode: 0o555,
      executableSourcePath: "/opt/homebrew/Cellar/gitleaks/8.30.1/bin/gitleaks",
      platform: "darwin/arm64",
      homebrew: {
        formula: "gitleaks",
        formulaVersion: "8.30.1",
        installReceiptBytes: 936,
        installReceiptSha256: "0d879e7d4aeb6eac5ac671ef1f16da8d220adf19e68669706868408682bb25cf",
        installReceiptMode: 0o644,
        installReceiptSourcePath: "/opt/homebrew/Cellar/gitleaks/8.30.1/INSTALL_RECEIPT.json",
        bottleSha256: "ea543daa28d39acc7af3aab4491ef53d62c0402b540d087008ff4dce7e2484b3",
      },
    },
  },
  databases: {
    osvGo: {
      id: "osv-go-all",
      kind: "OSV_OFFLINE_ECOSYSTEM_ARCHIVE",
      ecosystem: "Go",
      sourceUrl: "https://osv-vulnerabilities.storage.googleapis.com/Go/all.zip",
      archiveRelativePath: "osv-scanner/Go/all.zip",
      archiveBytes: 10_940_978,
      archiveSha256: "bb5942417f351850cbaaae97002a98014af362448c9109d1350826a26cc541ca",
      capsuleRelativePath: "databases/osv-root/osv-scanner/Go/all.zip",
      pinAdoption: {
        status: "OWNER_CAMPAIGN_PIN_ADOPTION_20260803",
        reason:
          "NF-1 live upstream DRIFT vs stale pins; adopt current snapshots for D1A scanner prepare",
        activationAuthority: "NONE",
      },
    },
    osvAlpine: {
      id: "osv-alpine-all",
      kind: "OSV_OFFLINE_ECOSYSTEM_ARCHIVE",
      ecosystem: "Alpine",
      sourceUrl: "https://osv-vulnerabilities.storage.googleapis.com/Alpine/all.zip",
      archiveRelativePath: "osv-scanner/Alpine/all.zip",
      archiveBytes: 3_992_825,
      archiveSha256: "634f9a6e040ca2867dca6e6bf92a64a0f5840f7e48a02fe6aed7ea1cce6e8fb4",
      capsuleRelativePath: "databases/osv-root/osv-scanner/Alpine/all.zip",
      expandedFileCount: 4_415,
      expandedBytes: 18_721_106,
      expandedSourceSetSha256: "d49d966a235a03091ebfa17123f9a019dd9298d9ce46ed441e320febf254592c",
      requiredAffectedEcosystem: "Alpine:v3.24",
      reviewStatus: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
      reviewActivationAuthority: "NONE",
      committedPolicyAdoption: {
        receiptKind: "agng.aen.d1a.osv-alpine-committed-policy-adoption.v1",
        receiptStatus: "OSV_ALPINE_SNAPSHOT_ADOPTED_BY_COMMITTED_D1A_SCANNER_POLICY_NONACTIVATING",
        purpose: "D1A_PINNED_GO_BUILDER_IMAGE_ALPINE_PACKAGES_SNAPSHOT_SCAN_ONLY",
        candidateReviewRemainsTrustedProductionPin: false,
        requiresExactSourceCommitTreeAndSourceSet: true,
        requiresExactScannerPolicySha256: true,
        eligibleForBoundedD1aSnapshotScan: true,
        globalZeroAdvisoryClaim: false,
        activationAuthority: "NONE",
      },
    },
    goVulndb: {
      id: "go-vulndb",
      kind: "GO_VULNERABILITY_DATABASE_ARCHIVE",
      ecosystem: "Go",
      sourceUrl: "https://vuln.go.dev/vulndb.zip",
      archiveRelativePath: "vulndb.zip",
      archiveBytes: 3_059_372,
      archiveSha256: "3c14c85faa7dfec98bb68abb14e6916aa11e941a9ced92269d330b5cb1fc8c8c",
      capsuleRelativePath: "databases/govuln/vulndb.zip",
      expandedRootRelativePath: "databases/govuln/db",
      expandedFileCount: 4_137,
      expandedBytes: 6_155_130,
      expandedSourceSetSha256: "d55c6bca3d10f2bac737d30d23cec3d0a5cd301cfcc5a299c621964e7d1a1138",
      databaseLastModified: "2026-07-27T20:14:16Z",
    },
  },
  execution: {
    order: ["syft", "osv", "govuln", "gitleaks"],
    executor: "/usr/bin/sandbox-exec",
    sandboxProfile: "(version 1)\n(allow default)\n(deny network*)\n",
    shell: false,
    stdoutLimitBytes: 160 * 1024 * 1024,
    stderrLimitBytes: 8 * 1024 * 1024,
    timeoutMilliseconds: 15 * 60 * 1000,
    allowedExitStatuses: {
      syft: [0],
      osv: [0, 1],
      govuln: [0, 3],
      gitleaks: [0],
    },
  },
  builderImageExecution: {
    order: ["builderImageSbom", "builderImageAdvisoryScan"],
    allowedExitStatuses: {
      builderImageSbom: [0],
      builderImageAdvisoryScan: [0, 1],
    },
  },
  invocations: {
    binarySbom: {
      toolId: "syft",
      inputSubject: "AEND_BINARY",
      argv: ["file:{AEND_BINARY}", "--quiet", "--output", "spdx-json"],
      environment: {
        ...PRIVATE_ENVIRONMENT,
        SYFT_CHECK_FOR_APP_UPDATE: "false",
        SYFT_CPP_VCPKG_ALLOW_GIT_CLONE: "false",
        SYFT_ENRICH: "",
        SYFT_GOLANG_LOCAL_MOD_CACHE_DIR: "{LICENSE_CAPSULE_GO_MODULE_CACHE}",
        SYFT_GOLANG_SEARCH_LOCAL_MOD_CACHE_LICENSES: "true",
        SYFT_GOLANG_SEARCH_REMOTE_LICENSES: "false",
        SYFT_GOLANG_USE_PACKAGES_LIB: "false",
        SYFT_JAVA_USE_NETWORK: "false",
        SYFT_JAVASCRIPT_SEARCH_REMOTE_LICENSES: "false",
        SYFT_LICENSE_CONTENT: "all",
        SYFT_PYTHON_SEARCH_REMOTE_LICENSES: "false",
      },
      inheritProcessEnvironment: false,
      networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
      standardInput: "NONE",
    },
    builderImageSbom: {
      toolId: "syft",
      inputSubject: "PINNED_BUILDER_IMAGE_DOCKER_ARCHIVE",
      argv: ["docker-archive:{AEN_BUILDER_IMAGE_ARCHIVE}", "--quiet", "--output", "syft-json"],
      environment: {
        ...PRIVATE_ENVIRONMENT,
        SYFT_CHECK_FOR_APP_UPDATE: "false",
        SYFT_CPP_VCPKG_ALLOW_GIT_CLONE: "false",
        SYFT_ENRICH: "",
        SYFT_GOLANG_SEARCH_REMOTE_LICENSES: "false",
        SYFT_GOLANG_USE_PACKAGES_LIB: "false",
        SYFT_JAVA_USE_NETWORK: "false",
        SYFT_JAVASCRIPT_SEARCH_REMOTE_LICENSES: "false",
        SYFT_LICENSE_CONTENT: "all",
        SYFT_PYTHON_SEARCH_REMOTE_LICENSES: "false",
      },
      inheritProcessEnvironment: false,
      networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
      standardInput: "NONE",
    },
    advisoryScan: {
      toolId: "osv-scanner",
      inputSubject: "AEN_GO_MOD_LOCKFILE",
      argv: [
        "scan",
        "source",
        "--offline",
        "--offline-vulnerabilities",
        "--no-resolve",
        "--no-call-analysis=go",
        "--experimental-no-default-plugins",
        "--experimental-plugins=lockfile",
        "--config=/dev/null",
        "--format=json",
        "--all-packages",
        "--all-vulns",
        "--verbosity=error",
        "-L",
        "{AEN_GO_MOD_LOCKFILE}",
      ],
      environment: {
        ...PRIVATE_ENVIRONMENT,
        OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: "{OSV_OFFLINE_CACHE_ROOT}",
      },
      inheritProcessEnvironment: false,
      networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
      standardInput: "NONE",
    },
    builderImageAdvisoryScan: {
      toolId: "osv-scanner",
      inputSubject: "PINNED_BUILDER_IMAGE_DOCKER_ARCHIVE",
      argv: [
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
      ],
      environment: {
        ...PRIVATE_ENVIRONMENT,
        OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: "{OSV_OFFLINE_CACHE_ROOT}",
      },
      inheritProcessEnvironment: false,
      networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
      standardInput: "NONE",
    },
    compiledReachability: {
      toolId: "govulncheck",
      inputSubject: "AEND_BINARY",
      argv: [
        "-db=file://{GO_VULN_DB_ROOT}",
        "-mode=binary",
        "-scan=symbol",
        "-format=json",
        "{AEND_BINARY}",
      ],
      environment: {
        ...PRIVATE_ENVIRONMENT,
        GOENV: "off",
        GOPROXY: "off",
        GOSUMDB: "off",
        GOTOOLCHAIN: "local",
        GOVCS: "*:off",
        GOWORK: "off",
      },
      inheritProcessEnvironment: false,
      networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
      standardInput: "NONE",
    },
    secretScan: {
      toolId: "gitleaks",
      inputSubject: "CANONICAL_SOURCE_TEXT_BUNDLE",
      argv: [
        "stdin",
        "--redact=100",
        "--no-banner",
        "--no-color",
        "--log-level=error",
        "--report-format=json",
        "--report-path=-",
        "--exit-code=42",
        "--gitleaks-ignore-path=/dev/null",
        "--ignore-gitleaks-allow",
        "--max-decode-depth=5",
        "--max-archive-depth=1",
        "--timeout=600",
      ],
      environment: PRIVATE_ENVIRONMENT,
      inheritProcessEnvironment: false,
      networkPolicy: "NETWORK_DENIED_BY_EXECUTOR",
      standardInput: "CANONICAL_SOURCE_TEXT_BUNDLE",
    },
  },
  licensePolicy: {
    inputContract: {
      relativePath: "aen/release/contracts/d1a-license-inputs.v1.json",
      schemaVersion: 1,
      kind: "agng.aen.d1a.license-inputs.v1",
      status: "REVIEWED_OWNER_LOCAL_ENGINEERING_INPUTS",
      bodyBytes: 42_783,
      bodySha256: "ef2360c221a2ffc0ce184f15a8fd860c95a13506545ef6512efd6db6cff67e69",
      semanticSha256: "65c2266e99636072a715a198b32826950f0f236146094eac9807c2f1353c6571",
      identityCount: 56,
      dependencyCount: 54,
      fileCount: 84,
      dependencyFileCount: 82,
      stdlibFileCount: 2,
      totalBytes: 327_196,
      identitySetSha256: "632a3b3234b14978dbdbe09f07e1b0f5178713f9de758de2c40411f2805a6a3b",
      fileSetSha256: "e277e4feaf7cba4ff99495a8ff9207fefc477e4a86a670f0722791cba659155d",
    },
    observationBoundary: {
      evidenceClassification: "ENGINEERING_LICENSE_TEXT_AND_SCANNER_OBSERVATION_INVENTORY",
      spdxExpressionsAreScannerObservations: true,
      legalAdvice: false,
      legalConclusion: false,
      legalConjunctionInferred: false,
    },
    firstPartyNoAssertion: {
      modulePath: "github.com/de0la0cruz/agng-corpus-architect/aen/node",
      version: "UNKNOWN",
      reason: "REPOSITORY_HAS_NO_LICENSE",
      scope: "OWNER_LOCAL_D1A_ONLY",
      covers: ["MAIN_GO_MODULE", "ROOT_BINARY_ARTIFACT"],
      distributionAuthorized: false,
      publicReleaseAllowed: false,
    },
    noAssertionExceptionScope: "FIRST_PARTY_MAIN_MODULE_AND_ROOT_BINARY_ONLY",
    reviewedNonSpdxNoticeCount: 3,
    scannerFalsePositiveExclusionCount: 2,
    thirdPartyNoAssertionAllowed: false,
    unknownThirdPartyLicenseAllowed: false,
    ownerLocalOnly: true,
    distributionAuthorized: false,
    publicReleaseAllowed: false,
  },
  requirements: {
    rawOutputRequired: true,
    deterministicProjectionRequired: true,
    toolBytesReverifiedBeforeAndAfterExecution: true,
    databaseBytesReverifiedBeforeAndAfterExecution: true,
    subjectsReverifiedBeforeAndAfterExecution: true,
    onlineFallbackAllowed: false,
    unknownDatabaseIdentityMayPass: false,
    builderImageAdvisoryClosureRequiresCommittedPolicyAdoption: true,
    selfAuthoredZeroCountMayPass: false,
    thirdPartyNoAssertionMayPass: false,
    scannerSuccessGrantsActivationAuthority: false,
  },
  activationAuthority: "NONE",
});

export const RESOLVED_SCANNER_POLICY_SHA256 = sha256(
  readFileSync(new URL("../contracts/scanner-policy.v1.json", import.meta.url)),
);

function assertExactValue(actual, expected, label) {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      fail(POLICY_ERROR, `${label} must be the exact reviewed array`);
    }
    for (const [index, value] of expected.entries()) {
      assertExactValue(actual[index], value, `${label}[${index}]`);
    }
    return;
  }

  if (expected && typeof expected === "object") {
    assertExactKeys(actual, Object.keys(expected), label);
    for (const [key, value] of Object.entries(expected)) {
      assertExactValue(actual[key], value, `${label}.${key}`);
    }
    return;
  }

  if (actual !== expected) {
    fail(POLICY_ERROR, `${label} differs from the reviewed scanner policy`);
  }
}

export function verifyResolvedScannerPolicy(value) {
  assertExactValue(value, RESOLVED_SCANNER_POLICY_CONTRACT, "scanner policy");
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-policy-verification.v1",
    status: "RESOLVED_POLICY_EXACT_AND_NON_ACTIVATING",
    executionPlatform: "darwin/arm64",
    toolIds: ["syft", "osv-scanner", "govulncheck", "gitleaks"],
    databaseIds: ["osv-go-all", "osv-alpine-all", "go-vulndb"],
    licenseInputContract: {
      bodySha256: RESOLVED_SCANNER_POLICY_CONTRACT.licensePolicy.inputContract.bodySha256,
      semanticSha256: RESOLVED_SCANNER_POLICY_CONTRACT.licensePolicy.inputContract.semanticSha256,
      identityCount: RESOLVED_SCANNER_POLICY_CONTRACT.licensePolicy.inputContract.identityCount,
      fileCount: RESOLVED_SCANNER_POLICY_CONTRACT.licensePolicy.inputContract.fileCount,
    },
    distributionAuthorized: false,
    publicReleaseAllowed: false,
    activationAuthority: "NONE",
  };
}
