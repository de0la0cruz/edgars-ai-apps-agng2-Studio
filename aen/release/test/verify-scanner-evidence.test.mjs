import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { readFileSync } from "node:fs";
import test from "node:test";
import { URL } from "node:url";

import { verifyLicenseInputContract } from "../scripts/license-capsule.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
  deriveOsvAlpineCommittedPolicyAdoption,
} from "../scripts/scanner-database-capsule.mjs";
import { PINNED_DATABASE_ARCHIVES, canonicalReceipt } from "../scripts/scanner-capsule.mjs";
import { OPENPGP_AFFECTED_PACKAGE_PATHS } from "../scripts/scanner-security-evidence.mjs";
import {
  deriveClosedScannerEvidence,
  verifyClosedScannerEvidence,
  verifyExactHelperInvocationReceipt,
} from "../scripts/verify-scanner-evidence.mjs";
import { sha256, sourceSetDigest } from "../scripts/lib.mjs";
import { RESOLVED_SCANNER_POLICY_SHA256 } from "../scripts/verify-scanner-policy.mjs";

const ROOT = "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend";
const MAIN = "github.com/de0la0cruz/agng-corpus-architect/aen/node";
const X_CRYPTO = "golang.org/x/crypto";
const ADVISORY = "GO-2026-5932";
const DATABASE_URI = "file:///sealed/go-vulndb";
const GO_MOD_PATH = "subjects/aen/node/go.mod";
const COMMIT = "a".repeat(40);
const TREE = "b".repeat(40);
const SOURCE_SET = "c".repeat(64);
const SOURCE_BUNDLE_FILES = [{ path: "aen/node/main.go", bytes: 1, sha256: "d".repeat(64) }];
const SOURCE_BUNDLE_SET = sourceSetDigest(SOURCE_BUNDLE_FILES);
const LICENSE_CONTRACT_BODY = readFileSync(
  new URL("../contracts/d1a-license-inputs.v1.json", import.meta.url),
);
const VERIFIED_LICENSE_CONTRACT = verifyLicenseInputContract(
  JSON.parse(LICENSE_CONTRACT_BODY.toString("utf8")),
);

function alpineReviewValue() {
  return {
    activationAuthority: "NONE",
    acquisitionClass: "NONAUTHORIZING_CANDIDATE_REVIEW",
    advisoryIdPathBijection: true,
    advisoryIdSetSha256: "abaed49c5b1ca74d193735497742b6e7d7cd79960b72774d61a0bb6844727f97",
    affectedRecordCount: 43_297,
    archive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
    jsonPolicy: "FATAL_UTF8_DUPLICATE_KEY_REJECTING_V1",
    kind: "agng.aen.d1a.osv-ecosystem-archive-review.v1",
    networkAuthority: "NONE",
    requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
    requiredAffectedRecordPresent: true,
    schemaVersion: 1,
    status: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
    tree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    trustedProductionPin: false,
    uniqueAdvisoryIds: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree.fileCount,
  };
}

const NOTICE_TEXTS = new Map(
  [
    [
      "github.com/prometheus/client_golang\0v1.23.2",
      "UHJvbWV0aGV1cyBpbnN0cnVtZW50YXRpb24gbGlicmFyeSBmb3IgR28gYXBwbGljYXRpb25zCkNvcHlyaWdodCAyMDEyLTIwMTUgVGhlIFByb21ldGhldXMgQXV0aG9ycwoKVGhpcyBwcm9kdWN0IGluY2x1ZGVzIHNvZnR3YXJlIGRldmVsb3BlZCBhdApTb3VuZENsb3VkIEx0ZC4gKGh0dHA6Ly9zb3VuZGNsb3VkLmNvbS8pLgoKClRoZSBmb2xsb3dpbmcgY29tcG9uZW50cyBhcmUgaW5jbHVkZWQgaW4gdGhpcyBwcm9kdWN0OgoKcGVya3MgLSBhIGZvcmsgb2YgaHR0cHM6Ly9naXRodWIuY29tL2JtaXplcmFueS9wZXJrcwpodHRwczovL2dpdGh1Yi5jb20vYmVvcm43L3BlcmtzCkNvcHlyaWdodCAyMDEzLTIwMTUgQmxha2UgTWl6ZXJhbnksIEJqw7ZybiBSYWJlbnN0ZWluClNlZSBodHRwczovL2dpdGh1Yi5jb20vYmVvcm43L3BlcmtzL2Jsb2IvbWFzdGVyL1JFQURNRS5tZCBmb3IgbGljZW5zZSBkZXRhaWxzLgoKR28gc3VwcG9ydCBmb3IgUHJvdG9jb2wgQnVmZmVycyAtIEdvb2dsZSdzIGRhdGEgaW50ZXJjaGFuZ2UgZm9ybWF0Cmh0dHA6Ly9naXRodWIuY29tL2dvbGFuZy9wcm90b2J1Zi8KQ29weXJpZ2h0IDIwMTAgVGhlIEdvIEF1dGhvcnMKU2VlIHNvdXJjZSBjb2RlIGZvciBsaWNlbnNlIGRldGFpbHMuCg==",
    ],
    [
      "github.com/prometheus/client_model\0v0.6.2",
      "RGF0YSBtb2RlbCBhcnRpZmFjdHMgZm9yIFByb21ldGhldXMuCkNvcHlyaWdodCAyMDEyLTIwMTUgVGhlIFByb21ldGhldXMgQXV0aG9ycwoKVGhpcyBwcm9kdWN0IGluY2x1ZGVzIHNvZnR3YXJlIGRldmVsb3BlZCBhdApTb3VuZENsb3VkIEx0ZC4gKGh0dHA6Ly9zb3VuZGNsb3VkLmNvbS8pLgo=",
    ],
    [
      "github.com/prometheus/common\0v0.67.5",
      "Q29tbW9uIGxpYnJhcmllcyBzaGFyZWQgYnkgUHJvbWV0aGV1cyBHbyBjb21wb25lbnRzLgpDb3B5cmlnaHQgMjAxNSBUaGUgUHJvbWV0aGV1cyBBdXRob3JzCgpUaGlzIHByb2R1Y3QgaW5jbHVkZXMgc29mdHdhcmUgZGV2ZWxvcGVkIGF0ClNvdW5kQ2xvdWQgTHRkLiAoaHR0cDovL3NvdW5kY2xvdWQuY29tLykuCg==",
    ],
  ].map(([key, encoded]) => [key, Buffer.from(encoded, "base64").toString("utf8")]),
);

function json(value) {
  return Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function receipt(value) {
  return canonicalReceipt(value).body;
}

function targetOsvRecord() {
  return {
    schema_version: "1.3.1",
    id: ADVISORY,
    modified: "2026-07-07T22:15:29Z",
    published: "2026-07-07T22:15:29Z",
    summary: "The OpenPGP package is unmaintained and unsafe by design",
    details: "Pinned owner-local fixture",
    affected: [
      {
        package: { name: X_CRYPTO, ecosystem: "Go" },
        ecosystem_specific: {
          imports: OPENPGP_AFFECTED_PACKAGE_PATHS.map((path) => ({ path })),
        },
      },
    ],
    references: [{ type: "REPORT", url: "https://go.dev/issue/44226" }],
    database_specific: {
      url: "https://pkg.go.dev/vuln/GO-2026-5932",
      review_status: "REVIEWED",
    },
  };
}

function dependencyKey(value) {
  return `${value.modulePath}\0${value.version}`;
}

function goModBody(dependencies) {
  return Buffer.from(
    [
      `module ${MAIN}`,
      "",
      "go 1.25.0",
      "",
      "toolchain go1.25.12",
      "",
      "require (",
      ...dependencies.map((entry) => `\t${entry.modulePath} ${entry.version}`),
      ")",
      "",
    ].join("\n"),
    "utf8",
  );
}

function syftRaw(contract, binarySha256) {
  const noticeByIdentity = new Map(
    contract.reviewedNonSpdxNotices.map((entry) => [dependencyKey(entry), entry]),
  );
  const packages = contract.binaryGraph.dependencies.map((dependency, index) => {
    const notice = noticeByIdentity.get(dependencyKey(dependency));
    const concluded = [...dependency.expectedObservedSpdxExpressions];
    if (notice) concluded.push(`LicenseRef-${notice.sha256}`);
    return {
      SPDXID: `SPDXRef-Package-${String(index).padStart(3, "0")}`,
      name: dependency.modulePath,
      versionInfo: dependency.version,
      licenseConcluded: concluded.join(" AND "),
      licenseDeclared: "NOASSERTION",
      licenseInfoFromFiles: [],
      externalRefs: [
        {
          referenceCategory: "PACKAGE-MANAGER",
          referenceType: "purl",
          referenceLocator: `pkg:golang/${dependency.modulePath}@${dependency.version}`,
        },
      ],
    };
  });
  packages.push(
    {
      SPDXID: "SPDXRef-Package-054",
      name: MAIN,
      versionInfo: "UNKNOWN",
      licenseConcluded: "NOASSERTION",
      licenseDeclared: "NOASSERTION",
      licenseInfoFromFiles: [],
    },
    {
      SPDXID: "SPDXRef-Package-055",
      name: "stdlib",
      versionInfo: "go1.25.12",
      licenseConcluded: "NOASSERTION",
      licenseDeclared: "BSD-3-Clause",
      licenseInfoFromFiles: [],
      externalRefs: [
        {
          referenceCategory: "PACKAGE-MANAGER",
          referenceType: "purl",
          referenceLocator: "pkg:golang/stdlib@1.25.12",
        },
      ],
    },
    {
      SPDXID: "SPDXRef-Package-056",
      name: "aend",
      versionInfo: `sha256:${binarySha256}`,
      licenseConcluded: "NOASSERTION",
      licenseDeclared: "NOASSERTION",
      licenseInfoFromFiles: [],
    },
  );
  return json({
    SPDXID: "SPDXRef-DOCUMENT",
    spdxVersion: "SPDX-2.3",
    name: "aend",
    dataLicense: "CC0-1.0",
    documentNamespace: "https://anchore.com/syft/file/aend-00000000-0000-0000-0000-000000000000",
    creationInfo: {
      licenseListVersion: "3.28",
      creators: ["Organization: Anchore, Inc", "Tool: syft-1.48.0"],
      created: "2026-07-20T00:00:00Z",
    },
    packages,
    files: [
      {
        fileName: "aend",
        SPDXID: "SPDXRef-File-aend",
        checksums: [{ algorithm: "SHA256", checksumValue: binarySha256 }],
      },
    ],
    hasExtractedLicensingInfos: contract.reviewedNonSpdxNotices.map((notice) => {
      const text = NOTICE_TEXTS.get(dependencyKey(notice));
      assert.equal(Buffer.byteLength(text, "utf8"), notice.bytes);
      assert.equal(sha256(Buffer.from(text, "utf8")), notice.sha256);
      return {
        licenseId: `LicenseRef-${notice.sha256}`,
        extractedText: text,
        name: `sha256:${notice.sha256}`,
        seeAlsos: [
          `file://$GOPATH/pkg/mod/${notice.modulePath}@${notice.version}/${notice.relativePath}`,
        ],
      };
    }),
    relationships: [],
  });
}

function toolReceiptProjection(name, version, values) {
  return {
    binary: {
      bytes: values.binaryBytes,
      mode: 0o555,
      sha256: values.binarySha256,
      sourceIdentity: `homebrew:${name}@${version}:binary`,
    },
    bottleSha256: values.bottleSha256,
    name,
    receipt: {
      bytes: values.receiptBytes,
      mode: 0o644,
      sha256: values.receiptSha256,
      sourceIdentity: `homebrew:${name}@${version}:install-receipt`,
    },
    version,
  };
}

const TOOLS = {
  syft: toolReceiptProjection("syft", "1.48.0", {
    binaryBytes: 80_879_890,
    binarySha256: "8aa2a637690b66781f5a238f98871cfb1115c62a46ea9b8d8428d7a1801dd018",
    receiptBytes: 932,
    receiptSha256: "f43f7402e07b4bc3e0dc73c3a1d45f5fd4a880a9ba1a0815afec0b4a2a81dbd4",
    bottleSha256: "f01a2d53b0a130cd8b949e196b075f416a75562dca2417a1f56b960fa23f3496",
  }),
  osv: toolReceiptProjection("osv-scanner", "2.4.0", {
    binaryBytes: 52_915_506,
    binarySha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
    receiptBytes: 930,
    receiptSha256: "503e8f0d08ca5e91da9bb0ae14869ffc60f134bdddf0cfeda384d9afa67e24ac",
    bottleSha256: "b75b90725c65fe1349481753e799e337f261ee6258db26d8fe1ea31f17970654",
  }),
  govuln: toolReceiptProjection("govulncheck", "1.6.0", {
    binaryBytes: 9_816_178,
    binarySha256: "425008240661b089ee6168dda0369269c24263bf389853e21a4be262d06258da",
    receiptBytes: 930,
    receiptSha256: "27c7210d5da0037b76aee26836f9c62acd1212c5fa98eb29c029cef283c37428",
    bottleSha256: "3ce3ef2c7ee9471bf980f13386092cb8654dc18a92ef496a4b09f56f276f152f",
  }),
  gitleaks: toolReceiptProjection("gitleaks", "8.30.1", {
    binaryBytes: 15_301_234,
    binarySha256: "f414bc2fb952be6c9072b75cb411e3368614ef4b16d48dbd9ad238034afd2302",
    receiptBytes: 936,
    receiptSha256: "0d879e7d4aeb6eac5ac671ef1f16da8d220adf19e68669706868408682bb25cf",
    bottleSha256: "ea543daa28d39acc7af3aab4491ef53d62c0402b540d087008ff4dce7e2484b3",
  }),
};

function fixture() {
  const dependencies = VERIFIED_LICENSE_CONTRACT.binaryGraph.dependencies;
  const binary = Buffer.from("exact two-build aend fixture\n", "utf8");
  const committedGoMod = goModBody(dependencies);
  const selectedModules = json([{ Path: MAIN, Main: true }]).subarray(0, 0);
  const goModules = Buffer.from(
    [
      JSON.stringify({ Path: MAIN, Main: true }),
      ...dependencies.map((entry) =>
        JSON.stringify({ Path: entry.modulePath, Version: entry.version }),
      ),
      "",
    ].join("\n"),
    "utf8",
  );
  void selectedModules;
  const compiledPackages = [ROOT, "golang.org/x/crypto/ed25519"].sort();
  const goPackages = Buffer.from(
    `${compiledPackages.map((ImportPath) => JSON.stringify({ ImportPath })).join("\n")}\n`,
    "utf8",
  );
  const compiledModules = [
    { path: MAIN, version: "(devel)" },
    ...dependencies.map((entry) => ({ path: entry.modulePath, version: entry.version })),
  ].sort((left, right) =>
    `${left.path}\0${left.version}`.localeCompare(`${right.path}\0${right.version}`),
  );
  const goVersionM = Buffer.from(
    [
      "/out/aend: go1.25.12",
      `\tpath\t${ROOT}`,
      `\tmod\t${MAIN}\t(devel)`,
      ...dependencies.map((entry) => `\tdep\t${entry.modulePath}\t${entry.version}`),
      "\tbuild\tCGO_ENABLED=0",
      "",
    ].join("\n"),
    "utf8",
  );
  const sourceBundle = Buffer.from("canonical source text tar fixture\n", "utf8");
  const binaryGraph = {
    goVersion: "go1.25.12",
    modules: compiledModules,
    roots: [ROOT],
    packages: compiledPackages,
  };
  const build = (buildId) => ({
    buildId,
    binaryBytes: binary.byteLength,
    binarySha256: sha256(binary),
    goModulesSha256: sha256(goModules),
    goPackagesSha256: sha256(goPackages),
    goVersionMSha256: sha256(goVersionM),
    sourceCommit: COMMIT,
    sourceTree: TREE,
    sourceSetSha256: SOURCE_SET,
    binaryGraph,
    activationAuthority: "NONE",
  });

  const databaseReceipt = receipt({
    activationAuthority: "NONE",
    archive: {
      bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
    },
    extractionImplementation: "NODE_ZLIB_BOUNDED_ZIP_V1",
    kind: "agng.aen.d1a.scanner-database-capsule.v1",
    networkAuthority: "NONE",
    schemaVersion: 1,
    status: "PINNED_OFFLINE_DATABASE_PREPARED",
    tree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
  });
  const sourceReceipt = receipt({
    activationAuthority: "NONE",
    bundle: { bytes: sourceBundle.byteLength, sha256: sha256(sourceBundle) },
    excludedFiles: [],
    files: SOURCE_BUNDLE_FILES,
    kind: "agng.aen.d1a.scanner-source-bundle.v1",
    schemaVersion: 1,
    sourceCommit: COMMIT,
    sourceSetSha256: SOURCE_BUNDLE_SET,
    sourceTree: TREE,
    status: "CLEAN_COMMITTED_AEN_TEXT_BUNDLED",
  });
  const licenseCapsule = readFileSync(
    new URL("./fixtures/scanner-materialization/license-capsule.v1.json", import.meta.url),
  );
  const alpineReview = receipt(alpineReviewValue());
  const alpinePolicyAdoption = receipt(
    deriveOsvAlpineCommittedPolicyAdoption({
      candidateReview: alpineReviewValue(),
      candidateReviewReceipt: {
        bytes: alpineReview.byteLength,
        sha256: sha256(alpineReview),
      },
      expectedArchive: {
        bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
        sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
      },
      expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
      scannerPolicySha256: RESOLVED_SCANNER_POLICY_SHA256,
      sourceCommit: COMMIT,
      sourceTree: TREE,
      sourceSetSha256: SOURCE_SET,
    }),
  );
  const scannerCapsuleValue = JSON.parse(
    readFileSync(
      new URL("./fixtures/scanner-materialization/scanner-capsule.v1.json", import.meta.url),
    ).toString("utf8"),
  );
  scannerCapsuleValue.databases.osvAlpine = {
    bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
    relativePath: PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath,
    sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    source: PINNED_DATABASE_ARCHIVES.osvAlpine.url,
  };
  scannerCapsuleValue.reviewedDatabaseCandidates = {
    osvAlpine: {
      receipt: {
        bytes: alpineReview.byteLength,
        relativePath: "evidence/osv-alpine-archive-review.v1.json",
        sha256: sha256(alpineReview),
      },
      status: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
      trustedProductionPin: false,
    },
  };
  scannerCapsuleValue.adoptedDatabaseSnapshots = {
    osvAlpine: {
      receipt: {
        bytes: alpinePolicyAdoption.byteLength,
        relativePath: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
        sha256: sha256(alpinePolicyAdoption),
      },
      status: "OSV_ALPINE_SNAPSHOT_ADOPTED_BY_COMMITTED_D1A_SCANNER_POLICY_NONACTIVATING",
      purpose: "D1A_PINNED_GO_BUILDER_IMAGE_ALPINE_PACKAGES_SNAPSHOT_SCAN_ONLY",
      eligibleForBoundedD1aSnapshotScan: true,
      globalZeroAdvisoryClaim: false,
      activationAuthority: "NONE",
    },
  };
  scannerCapsuleValue.sealedFiles.push(
    {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      destinationMode: 0o600,
      relativePath: PINNED_DATABASE_ARCHIVES.osvAlpine.relativePath,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    {
      bytes: alpineReview.byteLength,
      destinationMode: 0o600,
      relativePath: "evidence/osv-alpine-archive-review.v1.json",
      sha256: sha256(alpineReview),
    },
    {
      bytes: alpinePolicyAdoption.byteLength,
      destinationMode: 0o600,
      relativePath: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
      sha256: sha256(alpinePolicyAdoption),
    },
  );
  scannerCapsuleValue.sealedFiles.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  const scannerCapsule = receipt(scannerCapsuleValue);
  const scannerCapsuleIdentity = {
    bytes: scannerCapsule.byteLength,
    destinationMode: 0o600,
    relativePath: "evidence/scanner-capsule.v1.json",
    sha256: sha256(scannerCapsule),
  };

  const goPackagesForOsv = dependencies.map((entry) => ({
    name: entry.modulePath,
    version: entry.version.slice(1),
  }));
  const osvPackages = goPackagesForOsv.map((entry) => ({
    package: { ...entry, ecosystem: "Go" },
  }));
  const target = osvPackages.find((entry) => entry.package.name === X_CRYPTO);
  target.vulnerabilities = [targetOsvRecord()];
  target.groups = [{ ids: [ADVISORY], aliases: [ADVISORY], max_severity: "" }];
  const rawOsv = json({
    results: [{ source: { path: GO_MOD_PATH, type: "lockfile" }, packages: osvPackages }],
    experimental_config: { licenses: { summary: false, allowlist: null } },
  });
  const rawGovuln = Buffer.from(
    [
      {
        config: {
          protocol_version: "v1.0.0",
          scanner_name: "govulncheck",
          scanner_version: "v0.0.0",
          db: DATABASE_URI,
          db_last_modified: "2026-07-27T20:14:16Z",
          scan_level: "symbol",
          scan_mode: "binary",
        },
      },
      {
        SBOM: {
          go_version: "go1.25.12",
          modules: [...compiledModules, { path: "stdlib", version: "go1.25.12" }],
          roots: [MAIN],
        },
      },
      { progress: { message: "Scanning the exact binary for known vulnerabilities..." } },
      { osv: targetOsvRecord() },
      { finding: { osv: ADVISORY, trace: [{ module: X_CRYPTO, version: "v0.53.0" }] } },
    ]
      .map((entry) => JSON.stringify(entry))
      .join("\n") + "\n",
    "utf8",
  );
  const rawSyft = syftRaw(VERIFIED_LICENSE_CONTRACT, sha256(binary));
  const rawGitleaks = Buffer.from("[]\n", "utf8");
  const invocationReceipt = (name) => {
    const value = JSON.parse(
      readFileSync(
        new URL(`./fixtures/scanner-materialization/invocation-${name}.v1.json`, import.meta.url),
      ).toString("utf8"),
    );
    value.capsuleReceipt = scannerCapsuleIdentity;
    const trackedCapsule = value.trackedFiles.find(
      (entry) => entry.relativePath === scannerCapsuleIdentity.relativePath,
    );
    Object.assign(trackedCapsule, scannerCapsuleIdentity);
    return receipt(value);
  };
  const rawResults = {
    syft: {
      status: 0,
      stdout: rawSyft,
      stderr: Buffer.alloc(0),
      invocationReceipt: invocationReceipt("syft"),
    },
    osv: {
      status: 1,
      stdout: rawOsv,
      stderr: Buffer.alloc(0),
      invocationReceipt: invocationReceipt("osv"),
    },
    govuln: {
      status: 0,
      stdout: rawGovuln,
      stderr: Buffer.alloc(0),
      invocationReceipt: invocationReceipt("govuln"),
    },
    gitleaks: {
      status: 0,
      stdout: rawGitleaks,
      stderr: Buffer.alloc(0),
      invocationReceipt: invocationReceipt("gitleaks"),
    },
  };
  const securityExpectations = {
    statuses: { osv: 1, govuln: 0, gitleaks: 0 },
    tools: {
      osv: {
        id: "osv-scanner",
        distributionVersion: "2.4.0",
        selfReportedVersion: "2.4.0",
        binary: { bytes: TOOLS.osv.binary.bytes, sha256: TOOLS.osv.binary.sha256 },
      },
      govuln: {
        id: "govulncheck",
        distributionVersion: "1.6.0",
        selfReportedVersion: "v0.0.0",
        binary: { bytes: TOOLS.govuln.binary.bytes, sha256: TOOLS.govuln.binary.sha256 },
      },
      gitleaks: {
        id: "gitleaks",
        distributionVersion: "8.30.1",
        selfReportedVersion: "8.30.1",
        binary: { bytes: TOOLS.gitleaks.binary.bytes, sha256: TOOLS.gitleaks.binary.sha256 },
      },
    },
    databases: {
      osv: {
        id: "osv-go-all",
        archive: {
          bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
          sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
        },
      },
      govuln: {
        id: "go-vulndb",
        archive: {
          bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
          sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
        },
        tree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
        modified: "2026-07-27T20:14:16Z",
        uri: DATABASE_URI,
      },
    },
    subjects: {
      binary: { sha256: sha256(binary) },
      goMod: { sha256: sha256(committedGoMod) },
      sourceBundle: { sha256: sha256(sourceBundle) },
    },
    goMod: { sourcePath: GO_MOD_PATH, packages: goPackagesForOsv },
    binary: binaryGraph,
  };
  return {
    builds: { A: build("A"), B: build("B") },
    subjects: {
      binary,
      goMod: committedGoMod,
      goModules,
      goPackages,
      goVersionM,
      sourceBundle,
      licenseContract: LICENSE_CONTRACT_BODY,
    },
    receipts: {
      osvAlpinePolicyAdoption: alpinePolicyAdoption,
      osvAlpineReview: alpineReview,
      scannerCapsule,
      databaseCapsule: databaseReceipt,
      sourceBundle: sourceReceipt,
      licenseCapsule,
    },
    rawResults,
    verifiedLicenseContract: VERIFIED_LICENSE_CONTRACT,
    securityExpectations,
  };
}

test("real materialized capsule receipts derive and re-verify exact nonactivating evidence", () => {
  const context = fixture();
  const capsule = JSON.parse(context.receipts.scannerCapsule.toString("utf8"));
  assert.equal(
    sha256(context.receipts.scannerCapsule),
    "3c430dfd93f0ee80fd1007a36d8806f3269b3720bc74ca10871f1f083e033fd0",
  );
  assert.equal(capsule.sealedFiles.length, 4_240);
  assert.equal(capsule.license.contract.relativePath, "contracts/d1a-license-inputs.v1.json");
  const gitleaksInvocation = JSON.parse(
    context.rawResults.gitleaks.invocationReceipt.toString("utf8"),
  );
  assert.deepEqual(gitleaksInvocation.input, {
    bytes: context.subjects.sourceBundle.byteLength,
    destinationMode: 0o600,
    relativePath: "subjects/canonical-source-text-bundle.tar",
    sha256: sha256(context.subjects.sourceBundle),
  });
  const evidence = deriveClosedScannerEvidence(context);
  assert.equal(evidence.activationAuthority, "NONE");
  assert.equal(evidence.security.advisory.advisoryId, ADVISORY);
  assert.equal(evidence.license.closure.unresolvedCount, 0);
  assert.equal(evidence.security.compiledReachability.moduleCount, 55);
  assert.deepEqual(verifyClosedScannerEvidence(evidence, context), evidence);
  const publicProjection = JSON.stringify(evidence);
  assert.equal(publicProjection.includes("exact two-build aend fixture"), false);
  assert.equal(publicProjection.includes("canonical source text tar fixture"), false);
  assert.equal(publicProjection.includes("Pinned owner-local fixture"), false);
  assert.equal(publicProjection.includes("/private/tmp/"), false);
});

test("helper invocation receipt is reconstructed from the scanner capsule and exact binary", () => {
  const context = fixture();
  const capsule = JSON.parse(context.receipts.scannerCapsule.toString("utf8"));
  const helperIdentity = {
    bytes: 29,
    destinationMode: 0o700,
    relativePath: "subjects/aen-process-probe",
    sha256: "f".repeat(64),
  };
  capsule.subjects.push({
    bytes: helperIdentity.bytes,
    relativePath: helperIdentity.relativePath,
    sha256: helperIdentity.sha256,
  });
  capsule.sealedFiles.push(helperIdentity);
  const scannerCapsuleReceipt = receipt(capsule);
  const capsuleIdentity = {
    bytes: scannerCapsuleReceipt.byteLength,
    destinationMode: 0o600,
    relativePath: "evidence/scanner-capsule.v1.json",
    sha256: sha256(scannerCapsuleReceipt),
  };
  const invocation = JSON.parse(context.rawResults.syft.invocationReceipt.toString("utf8"));
  invocation.name = "syft-aen-process-probe";
  invocation.argv[1] = `file:${helperIdentity.relativePath}`;
  invocation.environment.HOME = "${SCRATCH}/home/syft-aen-process-probe";
  invocation.environment.TMPDIR = "${SCRATCH}/tmp/syft-aen-process-probe";
  invocation.capsuleReceipt = capsuleIdentity;
  invocation.trackedFiles = invocation.trackedFiles.map((entry) => {
    if (entry.relativePath === "subjects/aend") return helperIdentity;
    if (entry.relativePath === capsuleIdentity.relativePath) return capsuleIdentity;
    return entry;
  });
  const invocationBody = receipt(invocation);
  assert.doesNotThrow(() =>
    verifyExactHelperInvocationReceipt({
      name: invocation.name,
      invocationReceipt: invocationBody,
      scannerCapsuleReceipt,
    }),
  );

  const substituted = clone(invocation);
  substituted.argv[1] = "file:subjects/aen-provision";
  assert.throws(
    () =>
      verifyExactHelperInvocationReceipt({
        name: invocation.name,
        invocationReceipt: receipt(substituted),
        scannerCapsuleReceipt,
      }),
    /full canonical scanner-policy\/capsule reconstruction/u,
  );
});

test("closed scanner verifier rejects truncated argv and substituted Gitleaks input", () => {
  const truncated = fixture();
  const syftInvocation = JSON.parse(truncated.rawResults.syft.invocationReceipt.toString("utf8"));
  syftInvocation.argv.pop();
  truncated.rawResults.syft.invocationReceipt = receipt(syftInvocation);
  assert.throws(
    () => deriveClosedScannerEvidence(truncated),
    /full canonical scanner-policy\/capsule reconstruction/u,
  );

  const substituted = fixture();
  const capsule = JSON.parse(substituted.receipts.scannerCapsule.toString("utf8"));
  const binary = capsule.sealedFiles.find((entry) => entry.relativePath === "subjects/aend");
  const gitleaksInvocation = JSON.parse(
    substituted.rawResults.gitleaks.invocationReceipt.toString("utf8"),
  );
  gitleaksInvocation.input = binary;
  gitleaksInvocation.trackedFiles[2] = binary;
  substituted.rawResults.gitleaks.invocationReceipt = receipt(gitleaksInvocation);
  assert.throws(
    () => deriveClosedScannerEvidence(substituted),
    /full canonical scanner-policy\/capsule reconstruction/u,
  );
});

test("closed scanner verifier keeps nonempty private diagnostics outside positive evidence", () => {
  const context = fixture();
  context.rawResults.osv.stderr = Buffer.from("private diagnostic body", "utf8");
  assert.throws(
    () => deriveClosedScannerEvidence(context),
    /private diagnostic bytes that are not positive release evidence/u,
  );
});

test("closed scanner verifier rejects selected-module overclaim as compiled reachability", () => {
  const context = fixture();
  context.builds.A.binaryGraph.modules.push({
    path: "example.invalid/selected-but-not-compiled",
    version: "v1.0.0",
  });
  context.builds.B.binaryGraph.modules.push({
    path: "example.invalid/selected-but-not-compiled",
    version: "v1.0.0",
  });
  context.securityExpectations.binary.modules.push({
    path: "example.invalid/selected-but-not-compiled",
    version: "v1.0.0",
  });
  assert.throws(
    () => deriveClosedScannerEvidence(context),
    /module graph is duplicated or lacks the main module|raw Go module\/package graph differs/u,
  );
});

test("closed scanner verifier rejects path leaks, unknown fields, raw drift, and receipt extras", () => {
  const context = fixture();
  const evidence = deriveClosedScannerEvidence(context);

  const leaked = clone(evidence);
  leaked.execution.status = "/Users/owner/private/scanner-state";
  assert.throws(() => verifyClosedScannerEvidence(leaked, context), /local absolute path/u);

  const extra = clone(evidence);
  extra.unreviewed = true;
  assert.throws(() => verifyClosedScannerEvidence(extra, context), /differs from the exact/u);

  const driftedRaw = { ...context, rawResults: { ...context.rawResults } };
  driftedRaw.rawResults.gitleaks = {
    ...context.rawResults.gitleaks,
    stdout: Buffer.from('[{"RuleID":"secret"}]\n', "utf8"),
  };
  assert.throws(() => verifyClosedScannerEvidence(evidence, driftedRaw), /GITLEAKS|SECRET/u);

  const receiptExtra = { ...context, receipts: { ...context.receipts } };
  const source = JSON.parse(context.receipts.sourceBundle.toString("utf8"));
  source.unreviewed = true;
  receiptExtra.receipts.sourceBundle = receipt(source);
  assert.throws(
    () => deriveClosedScannerEvidence(receiptExtra),
    /sourceBundle receipt keys are not exact/u,
  );
});

test("closed scanner verifier requires the exact Alpine archive review body", () => {
  const omitted = fixture();
  delete omitted.receipts.osvAlpineReview;
  assert.throws(() => deriveClosedScannerEvidence(omitted), /scanner receipts keys are not exact/u);

  const substituted = fixture();
  const review = JSON.parse(substituted.receipts.osvAlpineReview.toString("utf8"));
  review.affectedRecordCount += 1;
  substituted.receipts.osvAlpineReview = receipt(review);
  assert.throws(
    () => deriveClosedScannerEvidence(substituted),
    /Alpine database review identity differs|exact audited projection/u,
  );
});

test("candidate review alone cannot satisfy committed Alpine policy adoption", () => {
  const omitted = fixture();
  delete omitted.receipts.osvAlpinePolicyAdoption;
  assert.throws(() => deriveClosedScannerEvidence(omitted), /scanner receipts keys are not exact/u);

  const candidateOnly = fixture();
  const capsule = JSON.parse(candidateOnly.receipts.scannerCapsule.toString("utf8"));
  delete capsule.adoptedDatabaseSnapshots;
  candidateOnly.receipts.scannerCapsule = receipt(capsule);
  assert.throws(
    () => deriveClosedScannerEvidence(candidateOnly),
    /scannerCapsule receipt keys are not exact/u,
  );

  const sourceDrift = fixture();
  const adoption = JSON.parse(sourceDrift.receipts.osvAlpinePolicyAdoption.toString("utf8"));
  adoption.sourceCommit = "f".repeat(40);
  sourceDrift.receipts.osvAlpinePolicyAdoption = receipt(adoption);
  assert.throws(
    () => deriveClosedScannerEvidence(sourceDrift),
    /does not bind the exact Alpine committed-policy adoption|differs from its exact derivation/u,
  );
});

// A pin advance that does not carry this fixture makes every capsule assertion above fail at the
// database allowlist gate, masking the specific rejection each one exists to prove. This guard
// fails first, by name, so the cause is the reported failure instead of a silent side effect.
test("scanner materialization fixture database pins have not drifted from PINNED_DATABASE_ARCHIVES", () => {
  const drift = (field, actual, expected) =>
    `FIXTURE_PIN_DRIFT: aen/release/test/fixtures/scanner-materialization/scanner-capsule.v1.json ` +
    `${field} is ${actual} but PINNED_DATABASE_ARCHIVES declares ${expected}. The pinned scanner ` +
    `databases advanced without carrying this fixture. Realign the fixture from the pinned capsule; ` +
    `do not weaken a gate to make this pass.`;

  const capsule = JSON.parse(
    readFileSync(
      new URL("./fixtures/scanner-materialization/scanner-capsule.v1.json", import.meta.url),
    ).toString("utf8"),
  );
  const sealedByPath = new Map(capsule.sealedFiles.map((entry) => [entry.relativePath, entry]));

  for (const name of ["osvGo", "goVulndb"]) {
    const pinned = PINNED_DATABASE_ARCHIVES[name];
    const declared = capsule.databases[name];
    assert.ok(declared, drift(`databases.${name}`, "absent", pinned.sha256));
    assert.equal(
      declared.sha256,
      pinned.sha256,
      drift(`databases.${name}.sha256`, declared.sha256, pinned.sha256),
    );
    assert.equal(
      declared.bytes,
      pinned.bytes,
      drift(`databases.${name}.bytes`, declared.bytes, pinned.bytes),
    );

    const sealed = sealedByPath.get(pinned.relativePath);
    assert.ok(sealed, drift(`sealedFiles ${pinned.relativePath}`, "absent", pinned.sha256));
    assert.equal(
      sealed.sha256,
      pinned.sha256,
      drift(`sealedFiles ${pinned.relativePath} sha256`, sealed.sha256, pinned.sha256),
    );
    assert.equal(
      sealed.bytes,
      pinned.bytes,
      drift(`sealedFiles ${pinned.relativePath} bytes`, sealed.bytes, pinned.bytes),
    );
  }

  const pinnedTree = PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree;
  const declaredTree = capsule.expandedDatabases.goVulndb?.tree;
  assert.ok(
    declaredTree,
    drift("expandedDatabases.goVulndb.tree", "absent", pinnedTree.sourceSetSha256),
  );
  assert.equal(
    declaredTree.sourceSetSha256,
    pinnedTree.sourceSetSha256,
    drift(
      "expandedDatabases.goVulndb.tree.sourceSetSha256",
      declaredTree.sourceSetSha256,
      pinnedTree.sourceSetSha256,
    ),
  );
  assert.equal(
    declaredTree.fileCount,
    pinnedTree.fileCount,
    drift(
      "expandedDatabases.goVulndb.tree.fileCount",
      declaredTree.fileCount,
      pinnedTree.fileCount,
    ),
  );
  assert.equal(
    declaredTree.totalBytes,
    pinnedTree.totalBytes,
    drift(
      "expandedDatabases.goVulndb.tree.totalBytes",
      declaredTree.totalBytes,
      pinnedTree.totalBytes,
    ),
  );

  const expandedEntries = capsule.sealedFiles.filter((entry) =>
    entry.relativePath.startsWith("databases/govuln/db/"),
  ).length;
  assert.equal(
    expandedEntries,
    pinnedTree.fileCount,
    drift("sealed go-vulndb expanded inventory count", expandedEntries, pinnedTree.fileCount),
  );
});
