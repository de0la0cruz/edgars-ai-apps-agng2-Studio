import { createHash } from "node:crypto";
import {
  chmod,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { describe, expect, it } from "vitest";

import {
  AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES,
  AEN_A2_CANONICAL_RPC_ROUTES,
  AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
  AEN_A2_PINNED_BUILDER_IMAGE_DIGEST,
  a2RuntimeProfileManifestSchema,
  calculateA2CandidateIdentitySha256,
} from "../../aen-config/src/a2-schemas.js";
import { resolveAenRuntimeProfileV1 } from "../../aen-config/src/a2-profile.js";
import releaseContract from "../../../aen/release/contracts/d1a-release-contract.v1.json" with { type: "json" };
import {
  A2PointOfUseError,
  assertAuthenticA2PrelaunchPointOfUseMaterialization,
  assertAuthenticA2PrelaunchPointOfUseMaterializationStable,
  composeA2PrelaunchEvidenceInventory,
  parseA2PrelaunchCandidateAtPointOfUse,
  verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse,
  verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseForTestOnly,
  type A2PrelaunchEvidenceRole,
} from "../src/a2-point-of-use.js";

const SOURCE_COMMIT = "b".repeat(40);
const SOURCE_TREE = "c".repeat(40);
const CLOSED_BUILDER_STATUS =
  "CLOSED_EXACT_BUILDER_IMAGE_SCAN_ZERO_FINDINGS_LICENSE_INPUT_SET_BOUND_NON_ACTIVATING";
const BINARY_SECURITY_EVIDENCE_PATHS = [
  "binary.sbom.spdx.json",
  "closed-scanner-evidence.v1.json",
  "license-closure.v1.json",
  "scanner-capsule.v1.json",
  "scanner-execution.v1.json",
  "scanner-security-evidence.v1.json",
].sort();
const BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS = [
  "builder-image-acquisition.v1.json",
  "builder-image-advisory-closure.v1.json",
  "builder-image-closed-scanner-evidence.v1.json",
  "builder-image-license-inventory.v1.json",
  "builder-image-scanner-capsule.v1.json",
  "builder-image-scanner-execution.v1.json",
  "builder-image.sbom.v1.json",
].sort();
const RELEASE_BINARY_FIXTURE_DESCRIPTORS = [
  {
    name: "aend",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend",
    buildIdFile: "go-build-id.txt",
    packagesFile: "go-packages.json",
    versionFile: "go-version-m.txt",
  },
  {
    name: "aen-process-probe",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aen-process-probe",
    buildIdFile: "aen-process-probe.go-build-id.txt",
    packagesFile: "aen-process-probe.go-packages.json",
    versionFile: "aen-process-probe.go-version-m.txt",
  },
  {
    name: "aen-provision",
    root: "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aen-provision",
    buildIdFile: "aen-provision.go-build-id.txt",
    packagesFile: "aen-provision.go-packages.json",
    versionFile: "aen-provision.go-version-m.txt",
  },
] as const;
function digest(body: Buffer): string {
  return createHash("sha256").update(body).digest("hex");
}

function json(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
}

function nodeBinary(): Buffer {
  const body = Buffer.alloc(4_096, 0xa5);
  body.writeUInt32LE(0xfeedfacf, 0);
  body.writeInt32LE(0x0100000c, 4);
  body.writeInt32LE(0, 8);
  body.writeUInt32LE(2, 12);
  body.writeUInt32LE(1, 16);
  body.writeUInt32LE(24, 20);
  body.writeUInt32LE(0x1b, 32);
  body.writeUInt32LE(24, 36);
  return body;
}

const ROLE_PATHS: Readonly<Record<A2PrelaunchEvidenceRole, string>> = {
  cleanTreeEvidence: "release/source-binding.v1.json",
  sourceSet: "overlay/source-lock.v1.json",
  builderImageAcquisition: "release/builder-image-acquisition.v1.json",
  toolchainEvidence: "release/host-toolchain.v1.json",
  moduleGraph: "release/build-a/go-modules.json",
  goSum: "overlay/go.sum",
  builderImageSbom: "release/builder-image.sbom.v1.json",
  builderImageLicenseInventory: "release/builder-image-license-inventory.v1.json",
  builderImageAdvisoryClosure: "release/builder-image-advisory-closure.v1.json",
  binarySbom: "release/binary.sbom.spdx.json",
  licenseClosure: "release/license-closure.v1.json",
  advisoryClosure: "release/scanner-security-evidence.v1.json",
  releaseSecurityClosure: "release/release-security-closure.v1.json",
  twoBuildReceipt: "release/two-build-execution.v1.json",
  genesisTemplate: "overlay/genesis/template.json",
  resolvedGenesis: "overlay/genesis/resolved.json",
  networkManifest: "overlay/manifests/network.json",
  nativeAssetManifest: "overlay/manifests/native-asset.json",
  addressMappingEvidence: "overlay/manifests/address-mapping.json",
  economicManifest: "overlay/manifests/economic.json",
  compiledSurface: "overlay/operator/compiled-surface.json",
  secretScanReceipt: "release/scanner-security-evidence.v1.json",
  supervisorEvidence: "overlay/operator/supervisor.json",
  runtimeRootPolicyEvidence: "overlay/operator/runtime-root-policy.json",
};

interface FixtureOptions {
  readonly overrideBody?: Partial<Record<A2PrelaunchEvidenceRole, Buffer>>;
  readonly mutateBodies?: (bodies: Record<A2PrelaunchEvidenceRole, Buffer>) => void;
  readonly roleKindOverride?: Partial<Record<A2PrelaunchEvidenceRole, string>>;
  readonly inventoryFormat?: "A2" | "D1A";
  readonly nodeBody?: Buffer;
  readonly nodeKind?: string;
  readonly omitPath?: string;
  readonly extraPath?: string;
  readonly modeOverride?: Readonly<{ path: string; mode: number }>;
  readonly symlinkRole?: A2PrelaunchEvidenceRole;
  readonly hardlinkRoles?: readonly [A2PrelaunchEvidenceRole, A2PrelaunchEvidenceRole];
  readonly mutateReleaseBodies?: (bodies: Map<string, Buffer>) => void;
}

interface Fixture {
  readonly container: string;
  readonly repositoryRoot: string;
  readonly evidenceRoot: string;
  readonly candidate: Record<string, unknown>;
  readonly paths: typeof ROLE_PATHS;
  cleanup(): Promise<void>;
}

function canonicalSpdx(name: string, binarySha256: string): Record<string, unknown> {
  return {
    SPDXID: "SPDXRef-DOCUMENT",
    spdxVersion: "SPDX-2.3",
    name,
    dataLicense: "CC0-1.0",
    documentNamespace: "https://agng.local/aen/d1a/syft-spdx/canonical-v1",
    creationInfo: {
      licenseListVersion: "3.28",
      creators: ["Organization: Anchore, Inc", "Tool: syft-1.48.0"],
      created: "1970-01-01T00:00:00Z",
    },
    packages: [
      {
        SPDXID: `SPDXRef-Package-${name}`,
        name: "github.com/cometbft/cometbft",
        versionInfo: "v1.0.1",
        licenseConcluded: "Apache-2.0",
        licenseDeclared: "Apache-2.0",
        externalRefs: [
          {
            referenceCategory: "PACKAGE-MANAGER",
            referenceType: "purl",
            referenceLocator: "pkg:golang/github.com/cometbft/cometbft@v1.0.1",
          },
        ],
      },
    ],
    files: [
      {
        fileName: name,
        SPDXID: `SPDXRef-File-${name}`,
        checksums: [{ algorithm: "SHA256", checksumValue: binarySha256 }],
      },
    ],
    hasExtractedLicensingInfos: [],
    relationships: [],
  };
}

function builderSyftProjection(): Record<string, unknown> {
  const licenseInputs = Array.from({ length: 35 }, (_, index) => ({
    relativePath: `LICENSE-${String(index).padStart(2, "0")}`,
    bytes: index === 34 ? 67_124 - 34 : 1,
    sha256: digest(Buffer.from(`license-${index}`, "utf8")),
  }));
  return {
    scanner: "syft",
    scannerVersion: "1.48.0",
    format: "syft-json@16.1.10",
    packageCount: 1,
    packageObservationCount: 1,
    packages: [{ ecosystem: "Go", name: "stdlib", version: "1.25.12" }],
    toolchain: {
      observationCount: 1,
      derivedCoObservedLicenseCount: 0,
      derivedDuplicateBinaryLicenseCount: 0,
      unresolvedLicenseObservationCount: 0,
      licenseCoverageStatus: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
      distributionLicenseInputInventory: {
        schemaVersion: 1,
        kind: "agng.aen.d1a.go-distribution-license-input-inventory.v1",
        status: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
        licenseInputs,
        licenseInputCount: 35,
        licenseInputBytes: 67_124,
        licenseInputSetSha256: "d".repeat(64),
        activationAuthority: "NONE",
      },
      observations: [{ kind: "GO_TOOLCHAIN_COMMAND", name: "go" }],
    },
    licenseCoverage: {
      unresolvedPackageLicenseObservationCount: 0,
      unresolvedToolchainObservationCount: 0,
      status: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
    },
    embeddedSource: {
      manifest: { bytes: 64, sha256: "1".repeat(64) },
      config: { bytes: 64, sha256: "2".repeat(64) },
      imageSize: 1_024,
      layers: [
        {
          mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
          digest: `sha256:${"3".repeat(64)}`,
          compressedBytes: 512,
          uncompressedBytes: 1_024,
          diffId: `sha256:${"4".repeat(64)}`,
        },
      ],
      layerDescriptorSetSha256: "5".repeat(64),
      rootfsDiffIds: [`sha256:${"4".repeat(64)}`],
    },
    observedPlatformSentinels: { alpineRelease: "3.24", goVersion: "1.25.12" },
  };
}

function builderOsvProjection(): Record<string, unknown> {
  return {
    scanner: "osv-scanner",
    scannerVersion: "2.4.0",
    format: "osv-scanner-json@2",
    packageCount: 1,
    packageObservationCount: 1,
    packages: [{ ecosystem: "Alpine", name: "alpine-baselayout", version: "3.7.1-r0" }],
    findingCount: 0,
    findingObservationCount: 0,
    findings: [],
    imageMetadata: {
      os: "Alpine Linux v3.24",
      historyRecordCount: 1,
      rootfsDiffIds: [`sha256:${"4".repeat(64)}`],
      normalizedLayerMetadataSha256: "6".repeat(64),
    },
  };
}

const OPENPGP_PACKAGES = [
  "golang.org/x/crypto/openpgp",
  "golang.org/x/crypto/openpgp/armor",
  "golang.org/x/crypto/openpgp/clearsign",
  "golang.org/x/crypto/openpgp/elgamal",
  "golang.org/x/crypto/openpgp/errors",
  "golang.org/x/crypto/openpgp/packet",
  "golang.org/x/crypto/openpgp/s2k",
].sort();

function govulnProjection(root: string): Record<string, unknown> {
  return {
    scanner: "govulncheck",
    protocolVersion: "v1.0.0",
    scannerVersion: "v0.0.0",
    database: "databases/govuln/db",
    databaseModified: "2026-07-08T17:05:00Z",
    goVersion: "go1.25.12",
    scanLevel: "symbol",
    scanMode: "binary",
    messageCount: 4,
    progressCount: 1,
    moduleCount: 2,
    osvEntryCount: 1,
    findingCount: 1,
    moduleFindingCount: 1,
    packageFindingCount: 0,
    symbolFindingCount: 0,
    roots: [root],
    modules: [
      { path: "github.com/de0la0cruz/agng-corpus-architect/aen/node", version: "(devel)" },
      { path: "golang.org/x/crypto", version: "v0.53.0" },
    ],
    osvIds: ["GO-2026-5932"],
    findings: [
      {
        osv: "GO-2026-5932",
        fixedVersion: "",
        module: "golang.org/x/crypto",
        version: "v0.53.0",
        package: "",
        function: "",
        receiver: "",
        level: "module",
      },
    ],
  };
}

function scannerSecurity(binarySha256: string): Record<string, unknown> {
  const root = "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend";
  const modules = [
    { path: "github.com/de0la0cruz/agng-corpus-architect/aen/node", version: "(devel)" },
    { path: "golang.org/x/crypto", version: "v0.53.0" },
  ];
  const packages = [root, "github.com/cometbft/cometbft/types"];
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-security-evidence.v1",
    status: "PINNED_OWNER_LOCAL_SECURITY_DISPOSITION_VERIFIED_NON_ACTIVATING",
    scope: "OWNER_LOCAL_D1A_ONLY",
    raw: {
      osv: { status: 1, bytes: 100, sha256: "7".repeat(64) },
      govuln: { status: 0, bytes: 100, sha256: "8".repeat(64) },
      gitleaks: { status: 0, bytes: 3, sha256: "9".repeat(64) },
    },
    subjects: {
      binary: { sha256: binarySha256 },
      goMod: { sha256: "a".repeat(64) },
      sourceBundle: { sha256: "5".repeat(64) },
    },
    tools: {
      osv: {
        id: "osv-scanner",
        distributionVersion: "2.4.0",
        selfReportedVersion: "2.4.0",
        binary: { bytes: 52_915_506, sha256: "b".repeat(64) },
      },
      govuln: {
        id: "govulncheck",
        distributionVersion: "1.6.0",
        selfReportedVersion: "v0.0.0",
        binary: { bytes: 9_816_178, sha256: "c".repeat(64) },
      },
      gitleaks: {
        id: "gitleaks",
        distributionVersion: "8.30.1",
        selfReportedVersion: "8.30.1",
        binary: { bytes: 15_301_234, sha256: "d".repeat(64) },
      },
    },
    databases: {
      osv: { id: "osv-go-all", archive: { bytes: 10_370_226, sha256: "e".repeat(64) } },
      govuln: {
        id: "go-vulndb",
        archive: { bytes: 2_912_679, sha256: "f".repeat(64) },
        tree: { fileCount: 3_927, totalBytes: 5_872_620, sourceSetSha256: "0".repeat(64) },
        modified: "2026-07-08T17:05:00Z",
        expandedRootRelativePath: "databases/govuln/db",
      },
    },
    advisory: {
      status: "ONE_SELECTED_MODULE_ADVISORY_REQUIRES_COMPILED_REACHABILITY",
      advisoryId: "GO-2026-5932",
      selectedModule: "golang.org/x/crypto",
      selectedVersion: "0.53.0",
      sourcePath: "subjects/aen/node/go.mod",
      packageInventorySha256: "1".repeat(64),
      severityDisposition: "NO_SEVERITY_DATA_IN_PINNED_ADVISORY_RECORD",
      projection: {
        scanner: "osv-scanner",
        format: "json-v2.4",
        resultCount: 1,
        packageCount: 1,
        vulnerablePackageCount: 1,
        vulnerabilityCount: 1,
        groupCount: 1,
        packages: [{ ecosystem: "Go", name: "golang.org/x/crypto", version: "0.53.0" }],
        vulnerabilityIds: ["GO-2026-5932"],
        vulnerabilities: [{ id: "GO-2026-5932", affectedImports: OPENPGP_PACKAGES }],
        vulnerablePackages: [{ name: "golang.org/x/crypto", vulnerabilityIds: ["GO-2026-5932"] }],
      },
    },
    compiledReachability: {
      status: "MODULE_LEVEL_ONLY_OPENPGP_PACKAGES_ABSENT_FROM_EXACT_BINARY_GRAPH",
      advisoryId: "GO-2026-5932",
      module: "golang.org/x/crypto",
      moduleVersion: "v0.53.0",
      goVersion: "go1.25.12",
      moduleCount: modules.length,
      rootCount: 1,
      packageCount: packages.length,
      moduleInventorySha256: "2".repeat(64),
      rootInventorySha256: "3".repeat(64),
      packageInventorySha256: "4".repeat(64),
      absentAffectedPackages: OPENPGP_PACKAGES,
      modules,
      roots: [root],
      packages,
      projection: govulnProjection(root),
    },
    secretScan: {
      status: "ZERO_FINDINGS_IN_EXACT_PINNED_SOURCE_BUNDLE_SCAN",
      sourceBundleSha256: "5".repeat(64),
      projection: { scanner: "gitleaks", findingCount: 0, fingerprints: [] },
    },
    claimBoundary: {
      advisoryScope: "PINNED_OWNER_LOCAL_DATABASE_SNAPSHOTS_AND_SUBJECTS_ONLY",
      globalZeroAdvisoryClaim: false,
      callerCountClaimsAccepted: false,
      scannerExecutionAuthority: "NONE",
      networkAuthority: "NONE",
      runtimeAuthority: "NONE",
      activationAuthority: "NONE",
      legalDispositionAuthority: "NONE",
      distributionAuthority: "NONE",
    },
    activationAuthority: "NONE",
  };
}

function semanticBodies(binarySha256: string): Record<A2PrelaunchEvidenceRole, Buffer> {
  const sourceFiles = [
    { path: "cmd/aen-process-probe/main.go", bytes: 3, sha256: "0".repeat(64) },
    { path: "cmd/aen-provision/main.go", bytes: 3, sha256: "f".repeat(64) },
    { path: "cmd/aend/main.go", bytes: 3, sha256: "1".repeat(64) },
    { path: "go.mod", bytes: 4, sha256: "2".repeat(64) },
  ];
  const sourceSetSha256 = digest(Buffer.from(JSON.stringify(sourceFiles), "utf8"));
  const sourceSetBody = json({
    schemaVersion: 1,
    kind: "agng.aen.node.source-lock.v1",
    entrypointPackages: ["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"],
    sourceSetSha256,
    files: sourceFiles,
  });
  const goSumBody = Buffer.from(
    "github.com/cometbft/cometbft v1.0.1 h1:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=\n",
    "utf8",
  );
  const builderImageSubject = { digest: AEN_A2_PINNED_BUILDER_IMAGE_DIGEST };
  const builderImageSubjectSha256 = digest(
    Buffer.from(JSON.stringify(builderImageSubject), "utf8"),
  );
  const builderImageBinding = { format: "TEST_EXACT_IMAGE_BINDING_V1", layers: 1 };
  const builderImageArchiveBindingSha256 = digest(
    Buffer.from(JSON.stringify(builderImageBinding), "utf8"),
  );
  const buildPlanSha256 = "3".repeat(64);
  const buildLineageSha256 = "4".repeat(64);
  const cleanTreeBody = json({
    schemaVersion: 1,
    kind: "agng.aen.d1a.source-binding.v1",
    status: "CLEAN_COMMITTED_SOURCE_BOUND",
    sourceCommit: SOURCE_COMMIT,
    sourceTree: SOURCE_TREE,
    sourceSetSha256,
    sourceLockSha256: digest(sourceSetBody),
    contextArchiveSha256: "5".repeat(64),
    dockerfileSha256: "6".repeat(64),
    releaseContractSha256: "7".repeat(64),
    releaseVerifierSha256: "8".repeat(64),
    scannerPolicySha256: "9".repeat(64),
    goModSha256: "a".repeat(64),
    goSumSha256: digest(goSumBody),
    builderPlatform: "linux/arm64/v8",
    runtimePlatform: "darwin/arm64",
    cgoEnabled: false,
    activationAuthority: "NONE",
  });
  const releaseSource = { sourceCommit: SOURCE_COMMIT, sourceTree: SOURCE_TREE, sourceSetSha256 };
  const releaseBuild = {
    binarySha256,
    buildLineageSha256,
    buildPlanSha256,
    builderImageArchiveBindingSha256,
    builderImageSubjectSha256,
  };
  const releaseDatabases = {
    alpinePolicyAdoptionSha256: digest(Buffer.from("alpine-policy", "utf8")),
    alpineReviewSha256: digest(Buffer.from("alpine-review", "utf8")),
    goVulnerabilityArchiveSha256: digest(Buffer.from("go-vulnerability-archive", "utf8")),
    goVulnerabilityTreeSha256: digest(Buffer.from("go-vulnerability-tree", "utf8")),
    osvAlpineArchiveSha256: digest(Buffer.from("osv-alpine", "utf8")),
    osvGoArchiveSha256: digest(Buffer.from("osv-go", "utf8")),
  };
  const evidenceSet = (domain: string, paths: readonly string[]) =>
    paths.map((evidencePath) => ({
      path: evidencePath,
      bytes: 1,
      sha256: digest(Buffer.from(`${domain}:${evidencePath}`, "utf8")),
    }));
  const releaseClosure = {
    binaryUnresolvedLicenseCount: 0,
    builderUnresolvedLicenseCount: 0,
    binaryBlockedFindingCount: 0,
    builderBlockedFindingCount: 0,
    binaryDetectedSecretCount: 0,
    globalZeroAdvisoryClaim: false,
    rawOutputsPublished: false,
  };
  const releaseSecurityInput = {
    source: releaseSource,
    build: releaseBuild,
    scannerPolicySha256: "9".repeat(64),
    databases: releaseDatabases,
    binaryEvidence: evidenceSet("binary", BINARY_SECURITY_EVIDENCE_PATHS),
    builderImageEvidence: evidenceSet("builder", BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS),
    closure: releaseClosure,
  };
  const releaseSecurityClosureSha256 = digest(
    Buffer.from(
      `AGNG:AEN:D1A:RELEASE_SECURITY_CLOSURE:v1\0${JSON.stringify(releaseSecurityInput)}\n`,
      "utf8",
    ),
  );
  const scannerSecurityBody = json(scannerSecurity(binarySha256));
  const builderSyft = builderSyftProjection();
  const distributionInventory = (builderSyft.toolchain as Record<string, unknown>)
    .distributionLicenseInputInventory as Record<string, unknown>;
  return {
    cleanTreeEvidence: cleanTreeBody,
    sourceSet: sourceSetBody,
    builderImageAcquisition: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.builder-image-acquisition.v1",
      status: "PINNED_BUILDER_IMAGE_ARCHIVE_CAPTURED_PRIVATE_NON_ACTIVATING",
      sourceBindingSha256: digest(cleanTreeBody),
      buildPlanSha256,
      buildLineageSha256,
      builderImageSubject,
      builderImageSubjectSha256,
      archiveEvidence: {
        schemaVersion: 1,
        kind: "agng.aen.d1a.builder-image-archive.v1",
        status: "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING",
        builderImageSubject,
        builderImageSubjectSha256,
        imageBinding: builderImageBinding,
        imageBindingSha256: builderImageArchiveBindingSha256,
        filesystemPathAuthority: "NONE_PATH_NEUTRAL",
        networkAuthority: "NONE",
        activationAuthority: "NONE",
      },
      scannerSourceManifest: { bytes: 1, sha256: "d".repeat(64) },
      filesystemPathAuthority: "NONE_PATH_NEUTRAL",
      networkAuthority: "NONE",
      activationAuthority: "NONE",
    }),
    toolchainEvidence: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.host-toolchain.v1",
      status: "OWNER_PRIVATE_EXECUTORS_AND_SERVER_VERIFIED",
      goToolchain: { version: "go version go1.25.12 darwin/arm64" },
      activationAuthority: "NONE",
    }),
    moduleGraph: json([
      { Path: "github.com/cometbft/cometbft", Version: "v1.0.1" },
      { Path: "github.com/cometbft/cometbft-db", Version: "v1.0.1" },
    ]),
    goSum: goSumBody,
    builderImageSbom: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.builder-image-sbom.v1",
      status: CLOSED_BUILDER_STATUS,
      projection: builderSyft,
      activationAuthority: "NONE",
    }),
    builderImageLicenseInventory: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.builder-image-license-inventory.v1",
      status: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
      packages: builderSyft.packages,
      toolchain: builderSyft.toolchain,
      licenseCoverage: builderSyft.licenseCoverage,
      distributionLicenseInputInventory: distributionInventory,
      distributionLicenseInputInventoryReceipt: { bytes: 1_024, sha256: "e".repeat(64) },
      bodiesPublished: false,
      artifactSpdxConjunctionClaim: false,
      legalAdvice: false,
      legalConclusion: false,
      distributionAuthorized: false,
      publicReleaseAllowed: false,
      activationAuthority: "NONE",
    }),
    builderImageAdvisoryClosure: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.builder-image-advisory-closure.v1",
      status: CLOSED_BUILDER_STATUS,
      projection: builderOsvProjection(),
      databasePolicyAdoption: {
        bytes: 512,
        sha256: "a".repeat(64),
        status: "COMMITTED_POLICY_ADOPTED",
        purpose: "PINNED_ALPINE_DATABASE_POLICY",
      },
      historicalCandidateReview: {
        bytes: 256,
        sha256: "b".repeat(64),
        status: "HISTORICAL_CANDIDATE_REVIEWED",
        trustedProductionPin: false,
      },
      globalZeroAdvisoryClaim: false,
      activationAuthority: "NONE",
    }),
    binarySbom: json(canonicalSpdx("aend", binarySha256)),
    licenseClosure: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.license-closure.v1",
      status: "COMPLETE_ENGINEERING_INVENTORY_NO_UNKNOWN_THIRD_PARTY_OBSERVATIONS",
      binarySha256,
      unresolvedCount: 0,
      unknownThirdPartyObservationCount: 0,
      legalConclusion: false,
      distributionAuthorized: false,
      activationAuthority: "NONE",
    }),
    advisoryClosure: scannerSecurityBody,
    releaseSecurityClosure: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.release-security-closure.v1",
      status: "BINARY_AND_BUILDER_SECURITY_DOMAINS_CROSS_BOUND_NON_ACTIVATING",
      ...releaseSecurityInput,
      releaseSecurityClosureSha256,
      legalConclusion: false,
      distributionAuthorized: false,
      runtimeAuthority: "NONE",
      activationAuthority: "NONE",
    }),
    twoBuildReceipt: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.two-build-execution.v1",
      status: "TWO_BUILDS_COMPLETED_EVIDENCE_NOT_YET_CLOSED",
      sourceCommit: SOURCE_COMMIT,
      sourceTree: SOURCE_TREE,
      sourceSetSha256,
      lanes: [
        { lane: "A", binarySha256 },
        { lane: "B", binarySha256 },
      ],
      activationAuthority: "NONE",
    }),
    genesisTemplate: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.sanitized-genesis-template.v1",
      cosmosChainId: "agng-aen-devnet-1",
      activationAllowed: false,
    }),
    resolvedGenesis: json({
      genesis_time: "2026-07-21T00:00:00Z",
      chain_id: "agng-aen-devnet-1",
      validators: [{ address: "AABB", pub_key: { type: "ed25519", value: "test" }, power: "1" }],
      consensus_params: {},
      app_hash: "",
    }),
    networkManifest: json({
      schemaVersion: "agng-aen-network-v1",
      domain: "AEN",
      claim: "AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET",
      operatorFailureDomains: 1,
      validatorCount: 1,
      bftClaim: false,
      decentralizedClaim: false,
      chainIds: { cosmosDevnet: "agng-aen-devnet-1" },
      endpoints: [
        { kind: "comet_rpc", host: "127.0.0.1", port: 27657, public: false, unsafe: false },
      ],
      externalAuthorities: { publicRpc: false, publicP2p: false, publicTestnet: false },
    }),
    nativeAssetManifest: json({
      schemaVersion: "agng-aen-native-asset-v1",
      identity: {
        cosmosChainId: "agng-aen-devnet-1",
        canonicalId: "aen:agng-aen-devnet-1:native:aagng:v1",
      },
      activationAllowed: false,
    }),
    addressMappingEvidence: json({
      schemaVersion: "agng-aen-address-mapping-v1",
      mappingVersion: "AGNG_AEN_DEVNET_ADDRESS_MAPPING_V1",
      activationAllowed: false,
    }),
    economicManifest: json({
      schemaVersion: "agng-aen-economic-parameters-v1",
      baseFee: { implementationVerified: false },
      userTransactions: false,
      activationAllowed: false,
    }),
    compiledSurface: json({
      modules: ["agng-aen-bootstrap-abci"],
      messages: [],
      precompiles: [],
      moduleAccounts: [],
      governanceMessages: [],
      rpcSurface: {
        transactionRejectionBoundary: "CHECK_TX_APPLICATION_AND_NOP_MEMPOOL",
        allTransactionIngressRejected: true,
        routeFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
      },
      activationAuthority: "NONE",
    }),
    secretScanReceipt: scannerSecurityBody,
    supervisorEvidence: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.supervisor-prelaunch-evidence.v1",
      inheritedProtocol: "FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2",
      pathOrArgumentActivationAuthority: false,
      activationAuthority: "NONE",
    }),
    runtimeRootPolicyEvidence: json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.runtime-root-policy-evidence.v1",
      absolutePathRequired: true,
      ownerOnlyPermissionsRequired: true,
      outsideRepositoryRequired: true,
      outsideSyncedRootsRequired: true,
      activationAuthority: "NONE",
    }),
  };
}

function stableJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableJson);
  if (value !== null && typeof value === "object") {
    const source = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.keys(source)
        .sort()
        .map((key) => [key, stableJson(source[key])]),
    );
  }
  return value;
}

function releaseEvidenceKind(filePath: string): string {
  const scannerProjectionPaths = new Set([
    "binary.sbom.spdx.json",
    "closed-scanner-evidence.v1.json",
    "helper-binary-scanner-evidence.v1.json",
    "invocation-gitleaks.v1.json",
    "invocation-govuln.v1.json",
    "invocation-govuln-aen-process-probe.v1.json",
    "invocation-govuln-aen-provision.v1.json",
    "invocation-osv.v1.json",
    "invocation-syft.v1.json",
    "invocation-syft-aen-process-probe.v1.json",
    "invocation-syft-aen-provision.v1.json",
    "license-capsule.v1.json",
    "license-closure.v1.json",
    "osv-alpine-archive-review.v1.json",
    "scanner-capsule.v1.json",
    "scanner-database-capsule.v1.json",
    "scanner-execution.v1.json",
    "scanner-security-evidence.v1.json",
    "scanner-source-bundle.v1.json",
  ]);
  const builderProjectionPaths = new Set([
    ...BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
    "invocation-builder-image-advisory-scan.v1.json",
    "invocation-builder-image-sbom.v1.json",
  ]);
  if (scannerProjectionPaths.has(filePath)) return "SCANNER_PROJECTION";
  if (builderProjectionPaths.has(filePath)) return "BUILDER_IMAGE_SCANNER_PROJECTION";
  if (filePath === "release-security-closure.v1.json") return "RELEASE_SECURITY_CLOSURE";
  if (filePath.startsWith("build-a/")) return "BUILD_A_ARTIFACT";
  if (filePath.startsWith("build-b/")) return "BUILD_B_ARTIFACT";
  return "RELEASE_RECEIPT";
}

function helperScannerEvidence(
  binaries: ReadonlyMap<string, Buffer>,
  releaseBodies: ReadonlyMap<string, Buffer>,
): Record<string, unknown> {
  const helpers = ["aen-process-probe", "aen-provision"].map((name) => {
    const binary = binaries.get(name);
    if (binary === undefined) throw new Error(`missing helper fixture binary ${name}`);
    const syftInvocation = releaseBodies.get(`invocation-syft-${name}.v1.json`);
    const govulnInvocation = releaseBodies.get(`invocation-govuln-${name}.v1.json`);
    if (syftInvocation === undefined || govulnInvocation === undefined) {
      throw new Error(`missing helper fixture invocation receipt for ${name}`);
    }
    const binarySha256 = digest(binary);
    const root = `github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/${name}`;
    const canonical = canonicalSpdx(name, binarySha256);
    const projection = { ...govulnProjection(root), database: "PINNED_OFFLINE_GO_VULNDB" };
    return {
      name,
      package: `./cmd/${name}`,
      binary: { bytes: binary.byteLength, sha256: binarySha256 },
      graph: {
        goVersion: "go1.25.12",
        modules: [
          { path: "github.com/de0la0cruz/agng-corpus-architect/aen/node", version: "(devel)" },
          { path: "golang.org/x/crypto", version: "v0.53.0" },
        ],
        roots: [root],
        packages: [root],
      },
      sbom: {
        raw: { bytes: 1_024, sha256: digest(Buffer.from(`raw-sbom-${name}`, "utf8")) },
        invocationReceiptSha256: digest(syftInvocation),
        canonical,
        canonicalSha256: digest(Buffer.from(`${JSON.stringify(stableJson(canonical))}\n`, "utf8")),
      },
      advisory: {
        status: 0,
        raw: { bytes: 1_024, sha256: digest(Buffer.from(`raw-advisory-${name}`, "utf8")) },
        invocationReceiptSha256: digest(govulnInvocation),
        projection,
      },
    };
  });
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.helper-binary-scanner-evidence.v1",
    status: "HELPER_BINARIES_SCANNED_AND_BYTE_BOUND_NON_ACTIVATING",
    helpers,
    rawScannerOutputCommitted: false,
    activationAuthority: "NONE",
  };
}

function bindReleaseSecurityToBodies(
  bodies: Record<A2PrelaunchEvidenceRole, Buffer>,
  releaseBodies: ReadonlyMap<string, Buffer>,
): void {
  const receipt = JSON.parse(bodies.releaseSecurityClosure.toString("utf8")) as Record<
    string,
    unknown
  >;
  const binaryEvidence = receipt.binaryEvidence as Record<string, unknown>[];
  const builderImageEvidence = receipt.builderImageEvidence as Record<string, unknown>[];
  const identities = new Map(
    [...binaryEvidence, ...builderImageEvidence].map((entry) => [entry.path, entry]),
  );
  for (const evidencePath of [
    ...BINARY_SECURITY_EVIDENCE_PATHS,
    ...BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
  ]) {
    const identity = identities.get(evidencePath);
    const body = releaseBodies.get(evidencePath);
    if (identity === undefined) throw new Error(`missing fixture release identity ${evidencePath}`);
    if (body === undefined) throw new Error(`missing fixture release body ${evidencePath}`);
    identity.bytes = body.byteLength;
    identity.sha256 = digest(body);
  }
  const closureInput = {
    source: receipt.source,
    build: receipt.build,
    scannerPolicySha256: receipt.scannerPolicySha256,
    databases: receipt.databases,
    binaryEvidence,
    builderImageEvidence,
    closure: receipt.closure,
  };
  receipt.releaseSecurityClosureSha256 = digest(
    Buffer.from(
      `AGNG:AEN:D1A:RELEASE_SECURITY_CLOSURE:v1\0${JSON.stringify(closureInput)}\n`,
      "utf8",
    ),
  );
  bodies.releaseSecurityClosure = json(receipt);
}

async function writeOwnerFile(filePath: string, body: Buffer, mode = 0o600): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true, mode: 0o700 });
  let cursor = path.dirname(filePath);
  while (cursor !== path.dirname(cursor)) {
    if (cursor.endsWith("evidence")) break;
    await chmod(cursor, 0o700);
    cursor = path.dirname(cursor);
  }
  await writeFile(filePath, body, { mode });
  await chmod(filePath, mode);
}

async function createFixture(options: FixtureOptions = {}): Promise<Fixture> {
  const container = await mkdtemp(
    path.join(
      await import("node:fs/promises").then((fs) => fs.realpath(os.tmpdir())),
      "agng-a2-point-",
    ),
  );
  await chmod(container, 0o700);
  const repositoryRoot = path.join(container, "repository");
  const evidenceRoot = path.join(container, "evidence");
  await mkdir(repositoryRoot, { mode: 0o700 });
  await mkdir(evidenceRoot, { mode: 0o700 });

  const executableBodies = new Map<string, Buffer>([
    ["aend", options.nodeBody ?? nodeBinary()],
    ["aen-process-probe", nodeBinary()],
    ["aen-provision", nodeBinary()],
  ]);
  const binary = executableBodies.get("aend");
  if (binary === undefined) throw new Error("missing fixture aend binary");
  const binarySha256 = digest(binary);
  const bodies = semanticBodies(binarySha256);
  const releasePaths = [...releaseContract.mandatoryEvidence]
    .filter((filePath) => filePath !== "evidence-manifest.v1.json")
    .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)));
  const releaseBodies = new Map<string, Buffer>(
    releasePaths.map((filePath) => [
      filePath,
      json({
        schemaVersion: 1,
        kind: "agng.aen.d1a.contract-derived-test-evidence.v1",
        path: filePath,
        activationAuthority: "NONE",
      }),
    ]),
  );
  for (const [binaryName, body] of executableBodies) {
    releaseBodies.set(`build-a/${binaryName}`, body);
    releaseBodies.set(`build-b/${binaryName}`, body);
  }
  for (const lane of ["build-a", "build-b"] as const) {
    for (const descriptor of RELEASE_BINARY_FIXTURE_DESCRIPTORS) {
      const body = executableBodies.get(descriptor.name);
      if (body === undefined) throw new Error(`missing fixture binary ${descriptor.name}`);
      releaseBodies.set(`${lane}/${descriptor.buildIdFile}`, Buffer.alloc(0));
      releaseBodies.set(
        `${lane}/${descriptor.name}.sha256`,
        Buffer.from(`${digest(body)}  /out/${descriptor.name}\n`, "utf8"),
      );
      releaseBodies.set(
        `${lane}/${descriptor.packagesFile}`,
        json({ ImportPath: descriptor.root }),
      );
      releaseBodies.set(
        `${lane}/${descriptor.versionFile}`,
        Buffer.from(
          [
            "binary: go1.25.12",
            `\tpath\t${descriptor.root}`,
            "\tmod\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node\t(devel)",
            "\tdep\tgolang.org/x/crypto\tv0.53.0",
            "\tbuild\t-buildmode=exe",
            "",
          ].join("\n"),
          "utf8",
        ),
      );
    }
  }
  for (const [role, filePath] of Object.entries(ROLE_PATHS)) {
    if (filePath.startsWith("release/")) {
      releaseBodies.set(filePath.slice("release/".length), bodies[role as A2PrelaunchEvidenceRole]);
    }
  }
  releaseBodies.set(
    "helper-binary-scanner-evidence.v1.json",
    json(helperScannerEvidence(executableBodies, releaseBodies)),
  );
  bindReleaseSecurityToBodies(bodies, releaseBodies);
  releaseBodies.set("release-security-closure.v1.json", bodies.releaseSecurityClosure);
  for (const [role, override] of Object.entries(options.overrideBody ?? {})) {
    if (override !== undefined) bodies[role as A2PrelaunchEvidenceRole] = override;
  }
  options.mutateBodies?.(bodies);
  for (const [role, filePath] of Object.entries(ROLE_PATHS)) {
    if (filePath.startsWith("release/")) {
      releaseBodies.set(filePath.slice("release/".length), bodies[role as A2PrelaunchEvidenceRole]);
    }
  }
  options.mutateReleaseBodies?.(releaseBodies);

  const overlayKinds: Readonly<Record<string, string>> = {
    "overlay/source-lock.v1.json": "SOURCE_LOCK",
    "overlay/go.sum": "GO_SUM",
    "overlay/genesis/template.json": "GENESIS_TEMPLATE",
    "overlay/genesis/resolved.json": "RESOLVED_GENESIS",
    "overlay/manifests/network.json": "NETWORK_MANIFEST",
    "overlay/manifests/native-asset.json": "NATIVE_ASSET_MANIFEST",
    "overlay/manifests/address-mapping.json": "ADDRESS_MAPPING_EVIDENCE",
    "overlay/manifests/economic.json": "ECONOMIC_MANIFEST",
    "overlay/operator/compiled-surface.json": "COMPILED_SURFACE",
    "overlay/operator/supervisor.json": "SUPERVISOR_EVIDENCE",
    "overlay/operator/runtime-root-policy.json": "RUNTIME_ROOT_POLICY_EVIDENCE",
  };
  const overlayBodies = new Map<string, Buffer>();
  for (const [role, filePath] of Object.entries(ROLE_PATHS)) {
    if (filePath.startsWith("overlay/")) {
      overlayBodies.set(filePath, bodies[role as A2PrelaunchEvidenceRole]);
    }
  }
  const sourceSetDocument = JSON.parse(bodies.sourceSet.toString("utf8")) as {
    sourceSetSha256: string;
  };
  const releaseRootIdentity = "agng-aen-d1a-test-release";
  const releaseManifest = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.evidence-manifest.v1",
    status: "CLOSED_DIRECTORY_INVENTORY_EXCLUDING_SELF",
    releaseId: releaseRootIdentity,
    sourceCommit: SOURCE_COMMIT,
    sourceTree: SOURCE_TREE,
    sourceSetSha256: sourceSetDocument.sourceSetSha256,
    files: releasePaths.map((filePath) => {
      const body = releaseBodies.get(filePath);
      if (body === undefined) throw new Error(`missing contract-derived release body ${filePath}`);
      return {
        path: filePath,
        bytes: body.byteLength,
        sha256: digest(body),
        kind: releaseEvidenceKind(filePath),
      };
    }),
    activationAuthority: "NONE_UNTIL_HIGHER_LEVEL_ATTESTATION",
  };
  const releaseManifestBody = json(releaseManifest);
  const overlayFiles = [...overlayBodies].map(([filePath, body]) => ({
    path: filePath,
    bytes: body.byteLength,
    sha256: digest(body),
    kind: overlayKinds[filePath] ?? "INVALID_OVERLAY_KIND",
  }));
  const composedInventory = structuredClone(
    composeA2PrelaunchEvidenceInventory({
      releaseRootIdentity,
      releaseManifestBody,
      overlayFiles,
    }),
  );
  for (const [role, kind] of Object.entries(options.roleKindOverride ?? {})) {
    const entry = composedInventory.files.find(
      (candidate) => candidate.path === ROLE_PATHS[role as A2PrelaunchEvidenceRole],
    );
    if (entry !== undefined && kind !== undefined) entry.kind = kind;
  }
  if (options.nodeKind !== undefined) {
    const nodeEntry = composedInventory.files.find(
      (candidate) => candidate.path === "release/build-a/aend",
    );
    if (nodeEntry !== undefined) nodeEntry.kind = options.nodeKind;
  }
  const inventoryBody =
    options.inventoryFormat === "D1A" ? releaseManifestBody : json(composedInventory);

  const refs = Object.fromEntries(
    Object.entries(ROLE_PATHS).map(([role, filePath]) => {
      const body = bodies[role as A2PrelaunchEvidenceRole];
      return [role, { path: filePath, bytes: body.byteLength, sha256: digest(body) }];
    }),
  ) as Record<A2PrelaunchEvidenceRole, { path: string; bytes: number; sha256: string }>;

  const nodePath = "release/build-a/aend";
  const inventoryPath = "a2-prelaunch-inventory.v1.json";
  const candidate = {
    milestone: "A2_PRELAUNCH_TRANSACTION_DISABLED_CANDIDATE",
    candidateScope: "NONAUTHORIZING_EXACT_BYTES_POINT_OF_USE_VERIFICATION_REQUIRED",
    candidateIdentitySha256: "0".repeat(64),
    releaseIdentity: {
      sourceCommit: SOURCE_COMMIT,
      sourceTree: SOURCE_TREE,
      cleanTreeEvidence: refs.cleanTreeEvidence,
      sourceSet: refs.sourceSet,
      releaseRootIdentity,
    },
    build: {
      goVersion: "1.25.12",
      builderPlatform: "linux/arm64/v8",
      targetPlatform: "darwin/arm64",
      runtimeMode: "NATIVE_MACOS_BINARY",
      cgoEnabled: false,
      builderImageDigest: AEN_A2_PINNED_BUILDER_IMAGE_DIGEST,
      builderImageAcquisition: refs.builderImageAcquisition,
      toolchainEvidence: refs.toolchainEvidence,
      moduleGraph: refs.moduleGraph,
      goSum: refs.goSum,
      builderImageSbom: refs.builderImageSbom,
      builderImageLicenseInventory: refs.builderImageLicenseInventory,
      builderImageAdvisoryClosure: refs.builderImageAdvisoryClosure,
      binarySbom: refs.binarySbom,
      licenseClosure: refs.licenseClosure,
      advisoryClosure: refs.advisoryClosure,
      releaseSecurityClosure: refs.releaseSecurityClosure,
      twoBuildReceipt: refs.twoBuildReceipt,
    },
    node: {
      binaryPath: nodePath,
      binaryBytes: binary.byteLength,
      binarySha256,
      binaryFormat: "MACH_O_ARM64",
      composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP",
      cometbftVersion: "v1.0.1",
      cosmosSdkCompiled: false,
      cosmosEvmCompiled: false,
      gethCompiled: false,
      ibcCompiled: false,
    },
    genesis: {
      template: refs.genesisTemplate,
      resolvedInstance: refs.resolvedGenesis,
      cosmosChainId: "agng-aen-devnet-1",
      evmChainIdReservedNotActive: 462001,
      nativeAssetCanonicalId: "aen:agng-aen-devnet-1:native:aagng:v1",
      addressMappingVersionReservedNotActive: "AGNG_AEN_DEVNET_ADDRESS_MAPPING_V1",
      networkManifest: refs.networkManifest,
      nativeAssetManifest: refs.nativeAssetManifest,
      addressMappingEvidence: refs.addressMappingEvidence,
      economicManifest: refs.economicManifest,
      validatorIdentityCommitment: {
        mode: "NATIVE_AGNG_SELF_BOND_IDENTITY_COMMITMENT_ONLY",
        consensusPower: 1,
        bankBalanceCreated: false,
        stakingValidatorCreated: false,
        delegationCreated: false,
        tokenWeightedPower: false,
        spendable: false,
      },
    },
    compiledSurface: {
      modules: ["agng-aen-bootstrap-abci"],
      messages: [],
      precompiles: [],
      moduleAccounts: [],
      governanceMessages: [],
      rpcSurface: {
        cometbftVersion: "v1.0.1",
        routeSource: "github.com/cometbft/cometbft@v1.0.1/rpc/core/routes.go#Environment.GetRoutes",
        unsafeRouteSource:
          "github.com/cometbft/cometbft@v1.0.1/rpc/core/routes.go#Environment.AddUnsafeRoutes",
        transactionRejectionBoundary: "CHECK_TX_APPLICATION_AND_NOP_MEMPOOL",
        routes: AEN_A2_CANONICAL_RPC_ROUTES,
        absentUnsafeOrAdminRoutes: AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES,
        allTransactionIngressRejected: true,
        routeFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
      },
      allowlistEvidence: refs.compiledSurface,
    },
    prelaunchSecurity: { secretScanReceipt: refs.secretScanReceipt },
    operatorBoundary: {
      supervisorEvidence: refs.supervisorEvidence,
      runtimeRootPolicyEvidence: refs.runtimeRootPolicyEvidence,
      inheritedProtocol: "FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2",
      pathOrArgumentActivationAuthority: false,
      pointOfUseMustConsumeAttestedBytes: true,
    },
    prelaunchEvidenceRoot: {
      inventory: { path: inventoryPath, bytes: 1, sha256: "0".repeat(64) },
      inventoryClosed: true,
      boundToSourceCommit: SOURCE_COMMIT,
      boundToSourceTree: SOURCE_TREE,
      boundToBinarySha256: binarySha256,
      boundToResolvedGenesisSha256: refs.resolvedGenesis.sha256,
      evidenceBindings: {
        cleanTreeEvidenceSha256: refs.cleanTreeEvidence.sha256,
        sourceSetSha256: refs.sourceSet.sha256,
        builderImageAcquisitionSha256: refs.builderImageAcquisition.sha256,
        toolchainEvidenceSha256: refs.toolchainEvidence.sha256,
        moduleGraphSha256: refs.moduleGraph.sha256,
        goSumSha256: refs.goSum.sha256,
        builderImageSbomSha256: refs.builderImageSbom.sha256,
        builderImageLicenseInventorySha256: refs.builderImageLicenseInventory.sha256,
        builderImageAdvisoryClosureSha256: refs.builderImageAdvisoryClosure.sha256,
        binarySbomSha256: refs.binarySbom.sha256,
        licenseClosureSha256: refs.licenseClosure.sha256,
        advisoryClosureSha256: refs.advisoryClosure.sha256,
        releaseSecurityClosureSha256: refs.releaseSecurityClosure.sha256,
        twoBuildReceiptSha256: refs.twoBuildReceipt.sha256,
        genesisTemplateSha256: refs.genesisTemplate.sha256,
        networkManifestSha256: refs.networkManifest.sha256,
        nativeAssetManifestSha256: refs.nativeAssetManifest.sha256,
        addressMappingEvidenceSha256: refs.addressMappingEvidence.sha256,
        economicManifestSha256: refs.economicManifest.sha256,
        compiledSurfaceSha256: refs.compiledSurface.sha256,
        prelaunchSecretScanReceiptSha256: refs.secretScanReceipt.sha256,
        supervisorEvidenceSha256: refs.supervisorEvidence.sha256,
        runtimeRootPolicyEvidenceSha256: refs.runtimeRootPolicyEvidence.sha256,
      },
      boundToRpcRouteFingerprintSha256: AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
      runtimeImageNotUsed: true,
    },
    capabilities: {
      node: true,
      readOnlyCometRpc: true,
      userTransactions: false,
      wallet: false,
      signingClient: false,
      cosmosSdk: false,
      cosmosEvm: false,
      geth: false,
      ibc: false,
      precompiles: false,
      stakingActions: false,
      governanceActions: false,
      bridge: false,
    },
    externalAuthorities: {
      publicRpc: false,
      publicP2p: false,
      publicTestnet: false,
      mainnet: false,
      realValue: false,
      cloudToAen: false,
      phase6bBridge: false,
      custody: false,
      sale: false,
      airdrop: false,
    },
  };

  candidate.prelaunchEvidenceRoot.inventory = {
    path: inventoryPath,
    bytes: inventoryBody.byteLength,
    sha256: digest(inventoryBody),
  };
  candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);

  const combinedBodies = new Map<string, Buffer>();
  for (const [filePath, body] of releaseBodies) {
    combinedBodies.set(`release/${filePath}`, body);
  }
  combinedBodies.set("release/evidence-manifest.v1.json", releaseManifestBody);
  for (const [filePath, body] of overlayBodies) combinedBodies.set(filePath, body);
  for (const entry of composedInventory.files) {
    const body = combinedBodies.get(entry.path);
    if (body === undefined) throw new Error(`missing combined fixture body ${entry.path}`);
    await writeOwnerFile(
      path.join(evidenceRoot, ...entry.path.split("/")),
      body,
      ["aend", "aen-process-probe", "aen-provision"].some(
        (name) =>
          entry.path === `release/build-a/${name}` || entry.path === `release/build-b/${name}`,
      )
        ? 0o700
        : 0o600,
    );
  }
  await writeOwnerFile(path.join(evidenceRoot, inventoryPath), inventoryBody);

  if (options.modeOverride !== undefined) {
    await chmod(
      path.join(evidenceRoot, ...options.modeOverride.path.split("/")),
      options.modeOverride.mode,
    );
  }
  if (options.omitPath !== undefined) {
    await unlink(path.join(evidenceRoot, ...options.omitPath.split("/")));
  }
  if (options.extraPath !== undefined) {
    await writeOwnerFile(
      path.join(evidenceRoot, ...options.extraPath.split("/")),
      Buffer.from("extra\n"),
    );
  }
  if (options.symlinkRole !== undefined) {
    const target = path.join(evidenceRoot, ...ROLE_PATHS[options.symlinkRole].split("/"));
    const safeTarget = path.join(evidenceRoot, ...ROLE_PATHS.cleanTreeEvidence.split("/"));
    await unlink(target);
    await symlink(safeTarget, target);
  }
  if (options.hardlinkRoles !== undefined) {
    const [sourceRole, targetRole] = options.hardlinkRoles;
    const source = path.join(evidenceRoot, ...ROLE_PATHS[sourceRole].split("/"));
    const target = path.join(evidenceRoot, ...ROLE_PATHS[targetRole].split("/"));
    await unlink(target);
    await link(source, target);
  }

  return {
    container,
    repositoryRoot,
    evidenceRoot,
    candidate,
    paths: ROLE_PATHS,
    async cleanup() {
      await rm(container, { recursive: true, force: true });
    },
  };
}

function policy(fixture: Fixture) {
  return {
    runtimeRoot: fixture.evidenceRoot,
    repositoryRoot: fixture.repositoryRoot,
    synchronizedRoots: [],
  };
}

function hasCode(code: string) {
  return (error: unknown): boolean => error instanceof A2PointOfUseError && error.code === code;
}

describe("A2 point-of-use prelaunch evidence", () => {
  it("captures a closed exact root, verifies receipt semantics, and returns no activation authority", async () => {
    const fixture = await createFixture();
    try {
      const materialized = await verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(
        fixture.candidate,
        { evidenceRootPolicy: policy(fixture) },
      );
      expect(materialized.status).toBe(
        "EXACT_PRELAUNCH_BYTES_SEMANTICALLY_VERIFIED_NONAUTHORIZING",
      );
      expect(materialized.executable).toBe(false);
      expect(materialized.runtimeAuthority).toBe("NONE");
      expect(materialized.activationAuthority).toBe("NONE");
      expect(materialized.semanticReceipts).toHaveLength(24);
      expect(materialized.files).toHaveLength(90);
      expect(Object.isFrozen(materialized)).toBe(true);
      expect(materialized.evidenceRootBindingSha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(materialized.completeInventorySha256).toMatch(/^[a-f0-9]{64}$/u);
      expect(materialized.materializationIdentitySha256).toMatch(/^[a-f0-9]{64}$/u);

      const first = materialized.capturedBytes("release/build-a/aend");
      first.fill(0);
      expect(materialized.capturedBytes("release/build-a/aend")).not.toEqual(first);
      await expect(materialized.assertStable()).resolves.toBeUndefined();
      await materialized.close();
      await expect(materialized.assertStable()).rejects.toSatisfy(
        hasCode("AEN_A2_MATERIALIZATION_CLOSED"),
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it("brands and freezes production materializations while rejecting structural forgeries", async () => {
    const fixture = await createFixture();
    try {
      const materialized = await verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(
        fixture.candidate,
        { evidenceRootPolicy: policy(fixture) },
      );
      expect(Reflect.set(materialized, "candidateIdentitySha256", "f".repeat(64))).toBe(false);
      expect(materialized.candidateIdentitySha256).not.toBe("f".repeat(64));
      expect(() => assertAuthenticA2PrelaunchPointOfUseMaterialization(materialized)).not.toThrow();
      expect(() =>
        assertAuthenticA2PrelaunchPointOfUseMaterialization({
          ...materialized,
          assertStable: async () => undefined,
        }),
      ).toThrow(/AEN_A2_CANDIDATE_SCHEMA_INVALID/u);
      await materialized.close();
    } finally {
      await fixture.cleanup();
    }
  });

  it("rechecks the closed inventory and directory modes through the private brand boundary", async () => {
    const extraFixture = await createFixture();
    try {
      const materialized = await verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(
        extraFixture.candidate,
        { evidenceRootPolicy: policy(extraFixture) },
      );
      await writeOwnerFile(
        path.join(extraFixture.evidenceRoot, "late-uninventoried.json"),
        Buffer.from("{}\n", "utf8"),
      );
      await expect(
        assertAuthenticA2PrelaunchPointOfUseMaterializationStable(materialized),
      ).rejects.toSatisfy(hasCode("AEN_A2_INVENTORY_MISMATCH"));
      await materialized.close();
    } finally {
      await extraFixture.cleanup();
    }

    const modeFixture = await createFixture();
    try {
      const materialized = await verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(
        modeFixture.candidate,
        { evidenceRootPolicy: policy(modeFixture) },
      );
      await chmod(path.join(modeFixture.evidenceRoot, "overlay", "operator"), 0o755);
      await expect(
        assertAuthenticA2PrelaunchPointOfUseMaterializationStable(materialized),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_MODE_INVALID"));
      await materialized.close();
    } finally {
      await modeFixture.cleanup();
    }
  });

  it("keeps production verifier options hook-free at runtime", async () => {
    const fixture = await createFixture();
    let invoked = false;
    try {
      const hostileOptions = {
        evidenceRootPolicy: policy(fixture),
        testHooks: {
          beforeFinalStability() {
            invoked = true;
          },
        },
      };
      const materialized = await verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(
        fixture.candidate,
        hostileOptions,
      );
      expect(invoked).toBe(false);
      await materialized.close();
    } finally {
      await fixture.cleanup();
    }
  });

  it("binds advisory and secret-scan roles to the one real combined scanner artifact", async () => {
    const fixture = await createFixture();
    try {
      const candidate = structuredClone(fixture.candidate) as {
        candidateIdentitySha256: string;
        prelaunchSecurity: { secretScanReceipt: { path: string } };
      };
      candidate.prelaunchSecurity.secretScanReceipt.path = "invented-secret-scan.json";
      candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
      expect(() => parseA2PrelaunchCandidateAtPointOfUse(candidate)).toThrowError(
        /AEN_A2_CANDIDATE_SCHEMA_INVALID/u,
      );
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a raw D1A release manifest in place of the composed A2 inventory", async () => {
    const fixture = await createFixture({ inventoryFormat: "D1A" });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_INVENTORY_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects the obsolete singular-entrypoint source-lock shape", async () => {
    const fixture = await createFixture({
      mutateBodies(bodies) {
        const source = JSON.parse(bodies.sourceSet.toString("utf8")) as Record<string, unknown>;
        delete source.entrypointPackages;
        source.entrypointPackage = "./cmd/aend";
        bodies.sourceSet = json(source);
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it.each([
    "release/build-a/provenance.json",
    "release/scanner-capsule.v1.json",
    "release/helper-binary-scanner-evidence.v1.json",
  ])("rejects omission of authoritative release component %s", async (filePath) => {
    const fixture = await createFixture({ omitPath: filePath });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_INVENTORY_MISMATCH"));
    } finally {
      await fixture.cleanup();
    }
  });

  it.each([
    "release/build-a/provenance.json",
    "release/scanner-capsule.v1.json",
    "release/helper-binary-scanner-evidence.v1.json",
  ])("rejects byte substitution of manifest-bound component %s", async (filePath) => {
    const fixture = await createFixture();
    try {
      await writeOwnerFile(
        path.join(fixture.evidenceRoot, ...filePath.split("/")),
        Buffer.from("substituted\n", "utf8"),
      );
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_BYTES_MISMATCH"));
    } finally {
      await fixture.cleanup();
    }
  });

  it.each(["closed-scanner-evidence.v1.json", "builder-image-closed-scanner-evidence.v1.json"])(
    "rejects a manifest-consistent drift inside the exact 13-document closure: %s",
    async (filePath) => {
      const fixture = await createFixture({
        mutateReleaseBodies(releaseBodies) {
          releaseBodies.set(
            filePath,
            json({
              schemaVersion: 1,
              kind: "agng.aen.d1a.hostile-self-consistent-manifest-substitution.v1",
              activationAuthority: "NONE",
            }),
          );
        },
      });
      try {
        await expect(
          verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
            evidenceRootPolicy: policy(fixture),
          }),
        ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
      } finally {
        await fixture.cleanup();
      }
    },
  );

  it("binds each helper SBOM/advisory projection to its exact captured invocation receipt", async () => {
    const fixture = await createFixture({
      mutateReleaseBodies(releaseBodies) {
        releaseBodies.set(
          "invocation-syft-aen-process-probe.v1.json",
          json({
            schemaVersion: 1,
            kind: "agng.aen.d1a.hostile-helper-invocation-substitution.v1",
            activationAuthority: "NONE",
          }),
        );
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("binds helper scanner graphs to both exact release-build metadata lanes", async () => {
    const fixture = await createFixture({
      mutateReleaseBodies(releaseBodies) {
        releaseBodies.set(
          "build-b/aen-provision.go-packages.json",
          json({
            ImportPath:
              "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/hostile-substitute",
          }),
        );
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("requires all six release binaries, and only those binaries, to use mode 0700", async () => {
    const helperFixture = await createFixture({
      modeOverride: { path: "release/build-b/aen-provision", mode: 0o600 },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(helperFixture.candidate, {
          evidenceRootPolicy: policy(helperFixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_MODE_INVALID"));
    } finally {
      await helperFixture.cleanup();
    }

    const evidenceFixture = await createFixture({
      modeOverride: { path: "release/build-a/provenance.json", mode: 0o700 },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(evidenceFixture.candidate, {
          evidenceRootPolicy: policy(evidenceFixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_MODE_INVALID"));
    } finally {
      await evidenceFixture.cleanup();
    }
  });

  it("validates Mach-O structure for helper binaries in both independent build lanes", async () => {
    const fixture = await createFixture({
      mutateReleaseBodies(releaseBodies) {
        releaseBodies.set("build-a/aen-process-probe", Buffer.alloc(64, 0x41));
        releaseBodies.set("build-b/aen-process-probe", Buffer.alloc(64, 0x41));
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_TYPE_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects the formerly accepted skeletal scanner-security projection", async () => {
    const fixture = await createFixture({
      mutateBodies(bodies) {
        const skeletal = json({
          schemaVersion: 1,
          kind: "agng.aen.d1a.scanner-security-evidence.v1",
          status: "PINNED_OWNER_LOCAL_SECURITY_DISPOSITION_VERIFIED_NON_ACTIVATING",
          compiledReachability: {
            status: "MODULE_LEVEL_ONLY_OPENPGP_PACKAGES_ABSENT_FROM_EXACT_BINARY_GRAPH",
          },
          secretScan: {
            status: "ZERO_FINDINGS_IN_EXACT_PINNED_SOURCE_BUNDLE_SCAN",
            sourceBundleSha256: "5".repeat(64),
            projection: { findingCount: 0, fingerprints: [] },
          },
          activationAuthority: "NONE",
        });
        bodies.advisoryClosure = skeletal;
        bodies.secretScanReceipt = skeletal;
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("preserves the ordinary profile fail-closed boundary by rejecting an invalid candidate before evidence access", async () => {
    const fixture = await createFixture();
    try {
      const invalid = structuredClone(fixture.candidate);
      (invalid as { unknownField?: boolean }).unknownField = true;
      expect(() => parseA2PrelaunchCandidateAtPointOfUse(invalid)).toThrowError(
        /AEN_A2_CANDIDATE_SCHEMA_INVALID/u,
      );
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(invalid, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_CANDIDATE_SCHEMA_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("does not make the ordinary local_devnet profile resolver executable", async () => {
    const fixture = await createFixture();
    try {
      const candidate = parseA2PrelaunchCandidateAtPointOfUse(fixture.candidate);
      const manifest = a2RuntimeProfileManifestSchema.parse({
        schemaVersion: "agng-aen-runtime-profile-v1",
        selector: "AGNG_AEN_PROFILE",
        contract: "A2_D1A_COMET_ONLY_BOOTSTRAP",
        defaultProfile: "disabled",
        allowedProfiles: ["disabled", "local_devnet"],
        environmentLabel: "DEVNET / NO EXTERNAL VALUE INTENDED",
        networkClaim: "AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET",
        displayLabel: "Single-operator development network — not decentralized",
        localDevnetActivation: {
          state: "A2_PRELAUNCH_CANDIDATE",
          candidate,
          postRun: null,
          missingPrelaunchEvidence: [],
          pendingPostRunEvidence: [
            "POINT_OF_USE_FRESH_CHALLENGE_AFTER_EXCLUSIVE_CLAIM",
            "CONSUMED_ONCE_NONCE_JOURNAL_RECEIPT",
            "LAUNCHED_BINARY_IDENTITY_RECEIPT",
            "LOOPBACK_SOCKET_INVENTORY",
            "TRANSACTION_REJECTION_RECEIPT",
            "FINALIZED_BLOCK_RECEIPT",
            "RESTART_RECEIPT",
            "BACKUP_RESTORE_RECEIPTS",
            "SIGNER_FENCING_RECEIPT",
            "RUNTIME_SECRET_SCAN_RECEIPT",
            "CLOSED_POST_RUN_ATTESTATION_INVENTORY",
          ],
        },
        disabledCapabilities: {
          node: false,
          readOnlyCometRpc: false,
          userTransactions: false,
          wallet: false,
          signingClient: false,
          cosmosSdk: false,
          cosmosEvm: false,
          geth: false,
          ibc: false,
          precompiles: false,
          stakingActions: false,
          governanceActions: false,
          bridge: false,
        },
        externalAuthorities: {
          publicRpc: false,
          publicP2p: false,
          publicTestnet: false,
          mainnet: false,
          realValue: false,
          cloudToAen: false,
          phase6bBridge: false,
          custody: false,
          sale: false,
          airdrop: false,
        },
      });
      expect(() =>
        resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, manifest),
      ).toThrow(/AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED/u);
    } finally {
      await fixture.cleanup();
    }
  });

  it.each([
    ["missing", { omitPath: ROLE_PATHS.toolchainEvidence }],
    ["extra", { extraPath: "rogue/uninventoried.json" }],
  ] as const)(
    "rejects a %s filesystem entry relative to the closed inventory",
    async (_name, options) => {
      const fixture = await createFixture(options);
      try {
        await expect(
          verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
            evidenceRootPolicy: policy(fixture),
          }),
        ).rejects.toSatisfy(hasCode("AEN_A2_INVENTORY_MISMATCH"));
      } finally {
        await fixture.cleanup();
      }
    },
  );

  it("rejects symlink and hardlink substitutions before semantic use", async () => {
    const symlinkFixture = await createFixture({ symlinkRole: "supervisorEvidence" });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(symlinkFixture.candidate, {
          evidenceRootPolicy: policy(symlinkFixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_TYPE_INVALID"));
    } finally {
      await symlinkFixture.cleanup();
    }

    const hardlinkFixture = await createFixture({
      hardlinkRoles: ["licenseClosure", "supervisorEvidence"],
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(hardlinkFixture.candidate, {
          evidenceRootPolicy: policy(hardlinkFixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_LINK_INVALID"));
    } finally {
      await hardlinkFixture.cleanup();
    }
  });

  it("rejects owner-evidence mode drift even when bytes and digest still match", async () => {
    const fixture = await createFixture({
      modeOverride: { path: ROLE_PATHS.supervisorEvidence, mode: 0o644 },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_MODE_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a node binary whose inventory type is only a digest-shaped assertion", async () => {
    const fixture = await createFixture({ nodeKind: "RECEIPT" });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_INVENTORY_MISMATCH"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a semantic receipt whose inventory type is unrelated to its role", async () => {
    const fixture = await createFixture({
      roleKindOverride: { builderImageAcquisition: "NODE_BINARY" },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_INVENTORY_MISMATCH"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects non-Mach-O bytes even when every hash, size, mode, and inventory field matches", async () => {
    const fixture = await createFixture({ nodeBody: Buffer.alloc(32, 0x41) });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_TYPE_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a header-shaped Mach-O with no structurally valid load-command table", async () => {
    const headerOnly = Buffer.alloc(32);
    headerOnly.writeUInt32LE(0xfeedfacf, 0);
    headerOnly.writeInt32LE(0x0100000c, 4);
    headerOnly.writeUInt32LE(2, 12);
    const fixture = await createFixture({ nodeBody: headerOnly });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_TYPE_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects semantically false receipts even when candidate and inventory digest-bind their bytes", async () => {
    const fixture = await createFixture({
      overrideBody: {
        builderImageAcquisition: json({
          schemaVersion: 1,
          kind: "agng.aen.d1a.builder-image-acquisition.v1",
          status: "LOOKS_HASHED_BUT_NOT_CLOSED",
          builderImageSubject: { digest: AEN_A2_PINNED_BUILDER_IMAGE_DIGEST },
          activationAuthority: "NONE",
        }),
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("independently reproduces and rejects a tampered release-security closure identity", async () => {
    const fixture = await createFixture({
      mutateBodies(bodies) {
        const closure = JSON.parse(bodies.releaseSecurityClosure.toString("utf8")) as Record<
          string,
          unknown
        >;
        closure.releaseSecurityClosureSha256 = "f".repeat(64);
        bodies.releaseSecurityClosure = json(closure);
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects cross-receipt source identity drift even when every individual receipt is digest-bound", async () => {
    const fixture = await createFixture({
      overrideBody: {
        cleanTreeEvidence: json({
          schemaVersion: 1,
          kind: "agng.aen.d1a.source-binding.v1",
          status: "CLEAN_COMMITTED_SOURCE_BOUND",
          sourceCommit: SOURCE_COMMIT,
          sourceTree: SOURCE_TREE,
          sourceSetSha256: "f".repeat(64),
          sourceLockSha256: "e".repeat(64),
          contextArchiveSha256: "5".repeat(64),
          dockerfileSha256: "6".repeat(64),
          releaseContractSha256: "7".repeat(64),
          releaseVerifierSha256: "8".repeat(64),
          scannerPolicySha256: "9".repeat(64),
          goModSha256: "a".repeat(64),
          goSumSha256: "d".repeat(64),
          builderPlatform: "linux/arm64/v8",
          runtimePlatform: "darwin/arm64",
          cgoEnabled: false,
          activationAuthority: "NONE",
        }),
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects duplicate JSON keys instead of accepting the parser's last value", async () => {
    const fixture = await createFixture({
      overrideBody: {
        supervisorEvidence: Buffer.from(
          '{"schemaVersion":1,"kind":"agng.aen.d1a.supervisor-prelaunch-evidence.v1","inheritedProtocol":"FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2","pathOrArgumentActivationAuthority":false,"activationAuthority":"START","activationAuthority":"NONE"}\n',
          "utf8",
        ),
      },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects receipts whose JSON nesting exceeds the reviewed semantic bound", async () => {
    const deeplyNested = `${'{"x":'.repeat(130)}null${"}".repeat(130)}\n`;
    const fixture = await createFixture({
      overrideBody: { supervisorEvidence: Buffer.from(deeplyNested, "utf8") },
    });
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_RECEIPT_SEMANTICS_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("detects byte drift between semantic verification and final descriptor recapture", async () => {
    const fixture = await createFixture();
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseForTestOnly(
          fixture.candidate,
          { evidenceRootPolicy: policy(fixture) },
          {
            async beforeFinalStability() {
              const target = path.join(
                fixture.evidenceRoot,
                ...ROLE_PATHS.supervisorEvidence.split("/"),
              );
              const original = await readFile(target);
              await writeFile(target, Buffer.concat([original, Buffer.from(" ")]), { mode: 0o600 });
            },
          },
        ),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_RACE_DETECTED"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("detects pathname substitution after a file descriptor is opened", async () => {
    const fixture = await createFixture();
    let substituted = false;
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseForTestOnly(
          fixture.candidate,
          { evidenceRootPolicy: policy(fixture) },
          {
            async afterFileOpened(relativePath) {
              if (relativePath !== ROLE_PATHS.supervisorEvidence || substituted) return;
              substituted = true;
              const target = path.join(fixture.evidenceRoot, ...relativePath.split("/"));
              const body = await readFile(target);
              await rename(target, `${target}.opened`);
              await writeOwnerFile(target, body);
            },
          },
        ),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_RACE_DETECTED"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("detects evidence-root relocation while descriptors remain open", async () => {
    const fixture = await createFixture();
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUseForTestOnly(
          fixture.candidate,
          { evidenceRootPolicy: policy(fixture) },
          {
            async beforeFinalStability() {
              await rename(fixture.evidenceRoot, `${fixture.evidenceRoot}-moved`);
            },
          },
        ),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_RACE_DETECTED"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("requires an explicitly supplied prior root binding to match exactly", async () => {
    const fixture = await createFixture();
    try {
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(fixture.candidate, {
          evidenceRootPolicy: policy(fixture),
          expectedEvidenceRootBindingSha256: "f".repeat(64),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_EVIDENCE_ROOT_BINDING_MISMATCH"));
    } finally {
      await fixture.cleanup();
    }
  });

  it("rejects a traversal reference through the strict existing candidate schema", async () => {
    const fixture = await createFixture();
    try {
      const invalid = structuredClone(fixture.candidate) as {
        releaseIdentity: { cleanTreeEvidence: { path: string } };
      };
      invalid.releaseIdentity.cleanTreeEvidence.path = "../source-binding.json";
      await expect(
        verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse(invalid, {
          evidenceRootPolicy: policy(fixture),
        }),
      ).rejects.toSatisfy(hasCode("AEN_A2_CANDIDATE_SCHEMA_INVALID"));
    } finally {
      await fixture.cleanup();
    }
  });
});
