import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import {
  BUILDER_IMAGE_PLATFORM,
  BUILDER_IMAGE_REFERENCE,
  CLOSED_BUILDER_IMAGE_BOUNDED_FINDINGS_STATUS,
  CLOSED_BUILDER_IMAGE_ZERO_FINDINGS_STATUS,
  deriveBuilderImageProjections,
  verifyBuilderImageProjections,
} from "../scripts/builder-image-projections.mjs";
import {
  PINNED_GO_DISTRIBUTION_LICENSE_INPUTS,
  PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256,
} from "../scripts/builder-image-license-inventory.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
  OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
} from "../scripts/scanner-database-capsule.mjs";
import { sha256 } from "../scripts/lib.mjs";

const PINNED_DIGEST = BUILDER_IMAGE_REFERENCE.split("@sha256:")[1];
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);
const SHA_F = "f".repeat(64);
const SHA_1 = "1".repeat(64);
const SHA_2 = "2".repeat(64);
const SHA_3 = "3".repeat(64);
const GO_ARTIFACT_PATHS = [
  "/usr/local/go/bin/go",
  "/usr/local/go/bin/gofmt",
  "/usr/local/go/pkg/tool/linux_arm64/asm",
  "/usr/local/go/pkg/tool/linux_arm64/cgo",
  "/usr/local/go/pkg/tool/linux_arm64/compile",
  "/usr/local/go/pkg/tool/linux_arm64/cover",
  "/usr/local/go/pkg/tool/linux_arm64/link",
  "/usr/local/go/pkg/tool/linux_arm64/preprofile",
  "/usr/local/go/pkg/tool/linux_arm64/vet",
];
const GO_COMMAND_PATHS = new Map([
  ["asm", GO_ARTIFACT_PATHS[2]],
  ["cgo", GO_ARTIFACT_PATHS[3]],
  ["compile", GO_ARTIFACT_PATHS[4]],
  ["cover", GO_ARTIFACT_PATHS[5]],
  ["go", GO_ARTIFACT_PATHS[0]],
  ["gofmt", GO_ARTIFACT_PATHS[1]],
  ["link", GO_ARTIFACT_PATHS[6]],
  ["preprofile", GO_ARTIFACT_PATHS[7]],
  ["vet", GO_ARTIFACT_PATHS[8]],
]);
const EMBEDDED_LAYERS = [
  {
    mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
    digest: `sha256:${SHA_F}`,
    compressedBytes: 101,
    uncompressedBytes: 1001,
    diffId: `sha256:${SHA_A}`,
  },
  {
    mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
    digest: `sha256:${SHA_3}`,
    compressedBytes: 202,
    uncompressedBytes: 2002,
    diffId: `sha256:${SHA_B}`,
  },
];
const EMBEDDED_CONFIG_BODY = Buffer.from(
  JSON.stringify({
    architecture: "arm64",
    config: { Env: ["GOLANG_VERSION=1.25.12"] },
    created: "2026-07-07T22:11:56.564146993Z",
    history: [],
    os: "linux",
    rootfs: { type: "layers", diff_ids: EMBEDDED_LAYERS.map((entry) => entry.diffId) },
    variant: "v8",
  }),
  "utf8",
);
const EMBEDDED_CONFIG_IDENTITY = {
  bytes: EMBEDDED_CONFIG_BODY.byteLength,
  sha256: sha256(EMBEDDED_CONFIG_BODY),
};
const EMBEDDED_MANIFEST_BODY = Buffer.from(
  JSON.stringify({
    schemaVersion: 2,
    mediaType: "application/vnd.docker.distribution.manifest.v2+json",
    config: {
      mediaType: "application/vnd.docker.container.image.v1+json",
      size: EMBEDDED_CONFIG_IDENTITY.bytes,
      digest: `sha256:${EMBEDDED_CONFIG_IDENTITY.sha256}`,
    },
    layers: EMBEDDED_LAYERS.map((entry) => ({
      mediaType: entry.mediaType,
      size: entry.compressedBytes,
      digest: entry.digest,
    })),
  }),
  "utf8",
);
const EMBEDDED_MANIFEST_IDENTITY = {
  bytes: EMBEDDED_MANIFEST_BODY.byteLength,
  sha256: sha256(EMBEDDED_MANIFEST_BODY),
};

function json(value) {
  return `${JSON.stringify(value)}\n`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function canonicalJson(value) {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
    .join(",")}}`;
}

function licenseScope(image) {
  const licenseInputs = clone(PINNED_GO_DISTRIBUTION_LICENSE_INPUTS);
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-go-license-input-inventory.v1",
    status: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
    evidencePurpose: "ENGINEERING_LICENSE_INPUT_INVENTORY_ONLY",
    builderImage: {
      reference: BUILDER_IMAGE_REFERENCE,
      platform: BUILDER_IMAGE_PLATFORM,
      digest: PINNED_DIGEST,
      builderImageSubjectSha256: sha256(Buffer.from(canonicalJson(image.subject), "utf8")),
      imageBindingSha256: SHA_F,
      archive: clone(image.archive),
      registryManifest: clone(image.provenanceManifest),
      config: clone(image.config),
      rootfs: {
        layerCount: image.rootfsDiffIds.length,
        diffIds: clone(image.rootfsDiffIds),
        diffIdsSha256: sha256(Buffer.from(canonicalJson(image.rootfsDiffIds), "utf8")),
        totalUncompressedBytes: image.layers.reduce(
          (sum, entry) => sum + entry.uncompressedBytes,
          0,
        ),
      },
    },
    goVersion: "1.25.12",
    scope: {
      imageRoot: "/usr/local/go",
      filenameFamily:
        "CASE_INSENSITIVE_LICENSE_LICENCE_COPYING_NOTICE_PATENTS_WITH_OPTIONAL_DOT_DASH_UNDERSCORE_SUFFIX",
      filesystemModel: "ORDERED_OCI_LAYER_FINAL_FILESYSTEM_WITH_REGULAR_WHITEOUTS_V1",
      completeness: "EXACT_FINAL_IMAGE_FILESYSTEM_SCOPE_COMPLETE",
      licenseInputPathEncoding: "DIRECT_USTAR_ONLY_NO_PAX_OR_GNU_ALIAS",
    },
    engineeringClassification: {
      commandObservationEligibility: "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
      distributionLicenseInputsCompleteForExactFinalImageFilesystem: true,
      thirdPartyLicenseInputsCompleteForExactFinalImageFilesystem: true,
      singleSpdxExpressionAssigned: false,
    },
    rootLicense: clone(licenseInputs[0]),
    rootCompanionInputs: licenseInputs.filter(
      (entry) =>
        entry.classification === "GO_DISTRIBUTION_ROOT_LICENSE_INPUT" &&
        entry.relativePath !== "LICENSE",
    ),
    thirdPartyLicenseInputs: licenseInputs.filter(
      (entry) => entry.classification !== "GO_DISTRIBUTION_ROOT_LICENSE_INPUT",
    ),
    licenseInputs,
    licenseInputCount: licenseInputs.length,
    licenseInputBytes: licenseInputs.reduce((sum, entry) => sum + entry.bytes, 0),
    licenseInputSetSha256: PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256,
    bodiesPublished: false,
    legalAdvice: false,
    legalConclusion: false,
    distributionAuthorized: false,
    artifactSpdxConjunctionClaim: false,
    activationAuthority: "NONE",
  };
}

function bindings() {
  const image = {
    subject: {
      schemaVersion: 1,
      kind: "agng.aen.d1a.builder-image-provenance-subject.v1",
      status: "BUILDER_IMAGE_PROVENANCE_BOUND",
      repository: "docker.io/library/golang",
      digestAlgorithm: "sha256",
      digest: PINNED_DIGEST,
      reference: BUILDER_IMAGE_REFERENCE,
      platform: BUILDER_IMAGE_PLATFORM,
      provenanceUri: `pkg:docker/golang?digest=sha256:${PINNED_DIGEST}&platform=linux%2Farm64`,
      occurrenceCount: 4,
      lanes: [
        { lane: "A", count: 2, provenanceMaterialsSha256: SHA_1 },
        { lane: "B", count: 2, provenanceMaterialsSha256: SHA_2 },
      ],
      activationAuthority: "NONE",
    },
    archive: { bytes: 1000000, sha256: SHA_1 },
    provenanceManifest: { bytes: 1000, sha256: PINNED_DIGEST },
    scannerSourceManifest: { ...EMBEDDED_MANIFEST_IDENTITY },
    config: { ...EMBEDDED_CONFIG_IDENTITY },
    layers: clone(EMBEDDED_LAYERS),
    rootfsDiffIds: [`sha256:${SHA_A}`, `sha256:${SHA_B}`],
  };
  return {
    buildLineageSha256: SHA_A,
    tools: {
      syft: {
        name: "syft",
        version: "1.48.0",
        bytes: 80879890,
        sha256: "8aa2a637690b66781f5a238f98871cfb1115c62a46ea9b8d8428d7a1801dd018",
      },
      osv: {
        name: "osv-scanner",
        version: "2.4.0",
        bytes: 52915506,
        sha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
      },
    },
    databases: {
      alpine: {
        id: "osv-alpine-all",
        ecosystem: "Alpine",
        bytes: 3992825,
        sha256: "634f9a6e040ca2867dca6e6bf92a64a0f5840f7e48a02fe6aed7ea1cce6e8fb4",
      },
      go: {
        id: "osv-go-all",
        ecosystem: "Go",
        bytes: 10940978,
        sha256: "bb5942417f351850cbaaae97002a98014af362448c9109d1350826a26cc541ca",
      },
    },
    databasePolicyAdoption: {
      bytes: 2048,
      sha256: SHA_2,
      kind: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
      status: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
      purpose: OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
      eligibleForBoundedD1aSnapshotScan: true,
      globalZeroAdvisoryClaim: false,
      candidateReview: {
        bytes: 1024,
        sha256: SHA_3,
        status: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
        trustedProductionPin: false,
      },
      activationAuthority: "NONE",
    },
    invocations: {
      syft: { bytes: 811, sha256: SHA_F },
      osv: { bytes: 922, sha256: SHA_1 },
    },
    toolchainLicense: {
      ecosystem: "Go",
      version: "1.25.12",
      spdxExpression: "BSD-3-Clause",
      sourceClassification: "PINNED_D1A_LICENSE_CAPSULE_STDLIB",
      bytes: 1453,
      sha256: "911f8f5782931320f5b8d1160a76365b83aea6447ee6c04fa6d5591467db9dad",
    },
    toolchainLicenseScope: licenseScope(image),
    toolchainLicenseScopeReceipt: { bytes: 8192, sha256: SHA_B },
    image,
  };
}

function syftDocument() {
  const document = {
    artifacts: [
      {
        id: "apk-musl-1",
        name: "musl",
        version: "1.2.5-r10",
        type: "apk",
        foundBy: "apk-db-cataloger",
        locations: [
          {
            path: "/lib/apk/db/installed",
            accessPath: "/lib/apk/db/installed",
            annotations: { evidence: "primary" },
          },
        ],
        licenses: [
          {
            value: "MIT",
            spdxExpression: "MIT",
            type: "declared",
            urls: [],
            locations: [{ path: "/lib/apk/db/installed", layerID: `sha256:${SHA_B}` }],
          },
        ],
        language: "",
        cpes: [],
        purl: "pkg:apk/alpine/musl@1.2.5-r10?arch=aarch64",
        metadataType: "apk-db-entry",
        metadata: {
          package: "musl",
          originPackage: "musl",
          version: "1.2.5-r10",
          gitCommitOfApkPort: "a".repeat(40),
        },
      },
      {
        id: "go-stdlib-1",
        name: "stdlib",
        version: "go1.25.12",
        type: "go-module",
        foundBy: "go-module-binary-cataloger",
        locations: [
          {
            path: "/usr/local/go/bin/go",
            layerID: `sha256:${SHA_B}`,
            accessPath: "/usr/local/go/bin/go",
            annotations: { evidence: "primary" },
          },
        ],
        licenses: [
          {
            value: "BSD-3-Clause",
            spdxExpression: "BSD-3-Clause",
            type: "declared",
            urls: [],
            locations: [],
          },
        ],
        language: "go",
        cpes: [],
        purl: "pkg:golang/stdlib@1.25.12",
        metadataType: "go-module-buildinfo-entry",
        metadata: { goCompiledVersion: "go1.25.12", architecture: "arm64" },
      },
    ],
    artifactRelationships: [],
    files: [],
    source: {
      id: EMBEDDED_MANIFEST_IDENTITY.sha256,
      name: "/private/tmp/builder-image.tar",
      version: `sha256:${EMBEDDED_MANIFEST_IDENTITY.sha256}`,
      type: "image",
      metadata: {
        userInput: "/private/tmp/builder-image.tar",
        manifestDigest: `sha256:${EMBEDDED_MANIFEST_IDENTITY.sha256}`,
        imageID: `sha256:${EMBEDDED_CONFIG_IDENTITY.sha256}`,
        mediaType: "application/vnd.docker.distribution.manifest.v2+json",
        tags: [],
        imageSize: EMBEDDED_LAYERS.reduce((sum, entry) => sum + entry.uncompressedBytes, 0),
        layers: EMBEDDED_LAYERS.map((entry) => ({
          mediaType: entry.mediaType,
          digest: entry.digest,
          size: entry.uncompressedBytes,
        })),
        manifest: EMBEDDED_MANIFEST_BODY.toString("base64"),
        config: EMBEDDED_CONFIG_BODY.toString("base64"),
        repoDigests: [],
        architecture: "",
        os: "",
      },
    },
    distro: {
      prettyName: "Alpine Linux v3.24",
      name: "Alpine Linux",
      id: "alpine",
      version: "3.24.0",
      versionID: "3.24.0",
      homeURL: "https://alpinelinux.org/",
      bugReportURL: "https://gitlab.alpinelinux.org/alpine/aports/-/issues",
    },
    descriptor: {
      name: "syft",
      version: "1.48.0",
      configuration: { source: { path: "/private/tmp/builder-image.tar" } },
    },
    schema: {
      version: "16.1.10",
      url: "https://raw.githubusercontent.com/anchore/syft/main/schema/json/schema-16.1.10.json",
    },
  };
  for (let index = 2; index <= 9; index += 1) {
    const stdlib = clone(document.artifacts[1]);
    stdlib.id = `go-stdlib-${index}`;
    stdlib.locations[0].path = GO_ARTIFACT_PATHS[index - 1];
    stdlib.locations[0].accessPath = GO_ARTIFACT_PATHS[index - 1];
    document.artifacts.push(stdlib);
  }
  for (const [index, command] of [
    "asm",
    "cgo",
    "compile",
    "cover",
    "go",
    "gofmt",
    "link",
    "preprofile",
    "vet",
  ].entries()) {
    document.artifacts.push({
      id: `go-command-${index}`,
      name: `cmd/${command}`,
      version: "UNKNOWN",
      type: "go-module",
      foundBy: "go-module-binary-cataloger",
      locations: [
        {
          path: GO_COMMAND_PATHS.get(command),
          layerID: `sha256:${SHA_B}`,
          accessPath: GO_COMMAND_PATHS.get(command),
          annotations: { evidence: "primary" },
        },
      ],
      licenses: [],
      language: "go",
      cpes: [],
      purl: `pkg:golang/cmd/${command}`,
      metadataType: "go-module-buildinfo-entry",
      metadata: {
        goCompiledVersion: "go1.25.12",
        architecture: "arm64",
        mainModule: `cmd/${command}`,
      },
    });
  }
  document.artifacts.push({
    id: "go-binary-1",
    name: "go",
    version: "1.25.12",
    type: "binary",
    foundBy: "binary-classifier-cataloger",
    locations: [
      {
        path: "/usr/local/go/bin/go",
        layerID: `sha256:${SHA_B}`,
        accessPath: "/usr/local/go/bin/go",
        annotations: { evidence: "primary" },
      },
    ],
    licenses: [],
    language: "",
    cpes: [],
    purl: "pkg:generic/go@1.25.12",
    metadataType: "binary-signature",
    metadata: {
      matches: [
        {
          classifier: "go-binary",
          location: {
            path: "/usr/local/go/bin/go",
            layerID: `sha256:${SHA_B}`,
            accessPath: "/usr/local/go/bin/go",
            annotations: { evidence: "primary" },
          },
        },
      ],
    },
  });
  return document;
}

function osvVulnerability({
  id = "CVE-2026-1000",
  severity = [{ type: "CVSS_V3", score: "CVSS:3.1/AV:L/AC:H/PR:H/UI:R/S:U/C:L/I:N/A:N" }],
} = {}) {
  const value = {
    schema_version: "1.7.5",
    id,
    published: "2026-01-01T00:00:00Z",
    modified: "2026-07-20T00:00:00Z",
    aliases: ["GHSA-aaaa-bbbb-cccc"],
    details: "fixture",
    affected: [
      {
        package: { ecosystem: "Alpine:v3.24", name: "musl" },
        ranges: [{ type: "ECOSYSTEM", events: [{ introduced: "0" }] }],
        ecosystem_specific: {},
        database_specific: { source: "https://example.invalid/advisory.json" },
      },
    ],
    references: [],
    database_specific: { source: "https://example.invalid/advisory.json" },
  };
  if (severity !== undefined) value.severity = severity;
  return value;
}

function osvDocument({ finding = null, groupSeverity = "" } = {}) {
  const musl = {
    package: {
      name: "musl",
      os_package_name: "musl",
      version: "1.2.5-r10",
      ecosystem: "Alpine:v3.24",
      commit: "a".repeat(40),
      image_origin_details: { index: 0 },
    },
  };
  if (finding) {
    musl.groups = [
      {
        ids: [finding.id],
        aliases: [finding.id, ...(finding.aliases ?? [])],
        max_severity: groupSeverity,
      },
    ];
    musl.vulnerabilities = [finding];
  }
  return {
    results: [
      { source: { path: "/lib/apk/db/installed", type: "os" }, packages: [musl] },
      ...GO_ARTIFACT_PATHS.map((sourcePath) => ({
        source: { path: sourcePath, type: "artifact" },
        packages: [
          {
            package: {
              name: "stdlib",
              version: "1.25.12",
              ecosystem: "Go",
              image_origin_details: { index: 7 },
            },
          },
        ],
      })),
    ],
    experimental_config: { licenses: { summary: false, allowlist: null } },
    image_metadata: {
      os: "Alpine Linux v3.24",
      base_images: [[]],
      layer_metadata: [
        {
          diff_id: `sha256:${SHA_A}`,
          command: "ADD rootfs /",
          is_empty: false,
          base_image_index: 0,
        },
        {
          diff_id: "",
          command: 'ENV GOLANG_VERSION="1.25.12"',
          is_empty: true,
          base_image_index: 0,
        },
        {
          diff_id: `sha256:${SHA_B}`,
          command: "COPY toolchain /usr/local/go",
          is_empty: false,
          base_image_index: 0,
        },
      ],
    },
  };
}

function context(overrides = {}) {
  return {
    rawSyft: json(syftDocument()),
    rawOsv: json(osvDocument()),
    bindings: bindings(),
    ...overrides,
  };
}

test("derives path-neutral zero-finding evidence solely from raw scanner outputs", () => {
  const input = context();
  const evidence = deriveBuilderImageProjections(input);
  assert.equal(evidence.status, CLOSED_BUILDER_IMAGE_ZERO_FINDINGS_STATUS);
  assert.equal(evidence.packageCount, 2);
  assert.equal(evidence.findingCount, 0);
  assert.equal(evidence.projectionDocuments.syft.packageCount, 2);
  assert.equal(evidence.projectionDocuments.syft.packageObservationCount, 10);
  assert.equal(evidence.projectionDocuments.syft.toolchain.observationCount, 10);
  assert.equal(evidence.projectionDocuments.syft.toolchain.derivedCoObservedLicenseCount, 0);
  assert.equal(evidence.projectionDocuments.syft.toolchain.derivedDuplicateBinaryLicenseCount, 0);
  assert.equal(evidence.projectionDocuments.syft.toolchain.unresolvedLicenseObservationCount, 0);
  const commands = evidence.projectionDocuments.syft.toolchain.observations.filter(
    (entry) => entry.kind === "GO_TOOLCHAIN_COMMAND",
  );
  assert.equal(commands.length, 9);
  assert.ok(
    commands.every(
      (entry) =>
        entry.licenseStatus ===
          "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND_NO_PER_BINARY_SPDX_INFERENCE" &&
        entry.derivedLicense === null &&
        entry.scopeEvidence.artifactClass === "GO_TOOLCHAIN_COMMAND" &&
        entry.scopeEvidence.inventoryStatus === "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND" &&
        entry.scopeEvidence.licenseInputCount === 35,
    ),
  );
  assert.equal(
    evidence.projectionDocuments.syft.licenseCoverage.status,
    "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
  );
  assert.equal(
    evidence.projectionDocuments.syft.licenseCoverage.unresolvedToolchainObservationCount,
    0,
  );
  assert.equal(
    evidence.projectionDocuments.syft.toolchain.distributionLicenseInputInventory.status,
    "COMPLETE_DISTRIBUTION_LICENSE_INPUT_SET_BOUND",
  );
  assert.equal(
    evidence.projectionDocuments.syft.toolchain.distributionLicenseInputInventory
      .licenseInputSetSha256,
    PINNED_GO_DISTRIBUTION_LICENSE_INPUT_SET_SHA256,
  );
  assert.deepEqual(evidence.projectionDocuments.syft.observedPlatformSentinels, {
    alpineRelease: "3.24",
    goVersion: "1.25.12",
  });
  assert.match(evidence.builderImageClosureSha256, /^[a-f0-9]{64}$/u);
  assert.equal(evidence.globalZeroAdvisoryClaim, false);
  assert.equal(evidence.activationAuthority, "NONE");
  const serialized = JSON.stringify(evidence);
  assert.match(serialized, /CLOSED_EXACT_BUILDER_IMAGE_SCAN/u);
  assert.doesNotMatch(serialized, /LICENSE_BINDING_PENDING|INDEPENDENT_REVIEW_REQUIRED/u);
  assert.doesNotMatch(
    serialized,
    /\/private\/tmp|docker-archive:|\/usr\/share\/licenses|\/usr\/local\/go\/LICENSE/u,
  );
  assert.doesNotMatch(serialized, /fixture (?:MIT|BSD) license body/u);
  for (const pkg of evidence.projectionDocuments.syft.packages) {
    assert.equal(pkg.licenses.length, 1);
    assert.match(pkg.licenseSetSha256, /^[a-f0-9]{64}$/u);
    assert.match(pkg.licenses[0].sourceLocatorSetSha256, /^[a-f0-9]{64}$/u);
    assert.match(pkg.licenses[0].locationSetSha256, /^[a-f0-9]{64}$/u);
  }
  assert.equal(
    evidence.licenseClosureAuthority,
    "ENGINEERING_LICENSE_INPUT_SET_BOUND_NO_LEGAL_OR_DISTRIBUTION_AUTHORITY",
  );
  assert.deepEqual(verifyBuilderImageProjections(evidence, input), evidence);
});

test("accepts only derived LOW/MODERATE findings and rejects HIGH or CRITICAL findings", () => {
  const low = osvVulnerability();
  const lowEvidence = deriveBuilderImageProjections(
    context({ rawOsv: json(osvDocument({ finding: low })) }),
  );
  assert.equal(lowEvidence.projectionDocuments.osv.findings[0].severity, "LOW");
  assert.equal(lowEvidence.status, CLOSED_BUILDER_IMAGE_BOUNDED_FINDINGS_STATUS);

  const moderate = osvVulnerability({
    severity: [{ type: "CVSS_V3", score: "5.5" }],
  });
  const moderateEvidence = deriveBuilderImageProjections(
    context({ rawOsv: json(osvDocument({ finding: moderate })) }),
  );
  assert.equal(moderateEvidence.projectionDocuments.osv.findings[0].severity, "MODERATE");

  for (const [label, vector] of [
    ["HIGH", "CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:U/C:H/I:H/A:N"],
    ["CRITICAL", "CVSS:3.1/AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H"],
  ]) {
    const finding = osvVulnerability({ severity: [{ type: "CVSS_V3", score: vector }] });
    assert.throws(
      () => deriveBuilderImageProjections(context({ rawOsv: json(osvDocument({ finding })) })),
      new RegExp(
        `AEN_D1A_BUILDER_IMAGE_CLOSURE_REJECTED.*${label === "HIGH" ? "HIGH" : "HIGH"}`,
        "u",
      ),
    );
  }
});

test("normalizes missing, conflicting, and unrecognized severity to UNKNOWN and rejects closure", () => {
  const missing = osvVulnerability();
  delete missing.severity;
  const conflicting = osvVulnerability();
  const unknown = osvVulnerability({
    severity: [{ type: "CVSS_V4", score: "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N" }],
  });
  const unknownType = osvVulnerability({
    severity: [{ type: "CALLER_SCORE", score: "3.1" }],
  });
  const lowWithUnhandledCvssField = osvVulnerability();
  lowWithUnhandledCvssField.database_specific.severity = "LOW";
  lowWithUnhandledCvssField.database_specific.cvss_v4_vector = "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N";
  const deeplyNestedUnhandledSeverity = [32, 33, 96].map((depth) => {
    const finding = osvVulnerability();
    finding.database_specific.severity = "LOW";
    let nested = {
      cvss_v4_vector: "CVSS:4.0/AV:N/AC:L/AT:N/PR:N/UI:N",
    };
    for (let index = 0; index < depth; index += 1) nested = { metadata: nested };
    finding.database_specific.nested = nested;
    return osvDocument({ finding });
  });
  for (const document of [
    osvDocument({ finding: missing }),
    osvDocument({ finding: conflicting, groupSeverity: "9.8" }),
    osvDocument({ finding: unknown }),
    osvDocument({ finding: unknownType }),
    osvDocument({ finding: lowWithUnhandledCvssField }),
    ...deeplyNestedUnhandledSeverity,
  ]) {
    assert.throws(
      () => deriveBuilderImageProjections(context({ rawOsv: json(document) })),
      /AEN_D1A_BUILDER_IMAGE_CLOSURE_REJECTED.*UNKNOWN/u,
    );
  }
});

test("rejects empty and caller-spoofed inventories", () => {
  const empty = syftDocument();
  empty.artifacts = [];
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(empty) })),
    /bounded nonempty array/u,
  );

  const spoofed = osvDocument();
  spoofed.packageCount = 2;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(spoofed) })),
    /keys are not exact/u,
  );
  assert.throws(
    () => deriveBuilderImageProjections({ ...context(), claimedCounts: { packageCount: 2 } }),
    /context keys are not exact/u,
  );
});

test("requires independently observed Alpine 3.24 and Go 1.25.12 sentinels", () => {
  const wrongAlpine = syftDocument();
  wrongAlpine.distro.version = "3.23.0";
  wrongAlpine.distro.versionID = "3.23.0";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(wrongAlpine) })),
    /independently observe Alpine 3\.24/u,
  );

  const wrongGo = syftDocument();
  wrongGo.artifacts[1].metadata.goCompiledVersion = "go1.25.11";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(wrongGo) })),
    /does not bind the pinned toolchain version/u,
  );
});

test("derives bounded path-neutral licenses and rejects absent, unknown, malformed, or duplicate entries", () => {
  const absent = syftDocument();
  absent.artifacts[0].licenses = [];
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(absent) })),
    /licenses must be a bounded nonempty array/u,
  );

  const unknown = syftDocument();
  unknown.artifacts[0].licenses[0].value = "NOASSERTION";
  unknown.artifacts[0].licenses[0].spdxExpression = "NOASSERTION";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(unknown) })),
    /unknown or invalid SPDX identifier/u,
  );

  const malformed = syftDocument();
  malformed.artifacts[0].licenses[0].callerApproved = true;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(malformed) })),
    /missing or unknown keys/u,
  );

  const noncanonical = syftDocument();
  noncanonical.artifacts[0].licenses[0].value = "Apache License";
  noncanonical.artifacts[0].licenses[0].spdxExpression = "Apache-2.0";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(noncanonical) })),
    /differs from its canonical SPDX expression/u,
  );

  const invented = syftDocument();
  invented.artifacts[0].licenses[0].value = "TotallyMadeUp-1.0";
  invented.artifacts[0].licenses[0].spdxExpression = "TotallyMadeUp-1.0";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(invented) })),
    /outside the reviewed pinned-builder SPDX allowlist/u,
  );

  const duplicate = syftDocument();
  duplicate.artifacts[0].licenses.push(clone(duplicate.artifacts[0].licenses[0]));
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(duplicate) })),
    /duplicate license entry/u,
  );
});

test("binds exact command/stdlib co-observations without inferring distribution license scope", () => {
  const layerMismatch = syftDocument();
  layerMismatch.artifacts[3].locations[0].layerID = `sha256:${SHA_A}`;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(layerMismatch) })),
    /lacks one exact path\/layer stdlib license co-observation/u,
  );

  const ambiguous = syftDocument();
  ambiguous.artifacts[2].locations[0].path = GO_ARTIFACT_PATHS[0];
  ambiguous.artifacts[2].locations[0].accessPath = GO_ARTIFACT_PATHS[0];
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(ambiguous) })),
    /ambiguous duplicate path\/layer observation/u,
  );

  const wrongStdlibPurl = syftDocument();
  wrongStdlibPurl.artifacts[1].purl = "pkg:golang/stdlib@go1.25.12";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(wrongStdlibPurl) })),
    /stdlib co-observation differs/u,
  );

  const unpinnedCommand = syftDocument();
  unpinnedCommand.artifacts[10].name = "cmd/unreviewed";
  unpinnedCommand.artifacts[10].purl = "pkg:golang/cmd/unreviewed";
  unpinnedCommand.artifacts[10].metadata.mainModule = "cmd/unreviewed";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(unpinnedCommand) })),
    /not one unique pinned Go toolchain command/u,
  );

  const outsideRootfs = syftDocument();
  for (const artifact of outsideRootfs.artifacts.filter(
    (entry) => entry.type === "go-module" || entry.type === "binary",
  )) {
    artifact.locations[0].layerID = `sha256:${SHA_F}`;
    if (artifact.type === "binary")
      artifact.metadata.matches[0].location.layerID = `sha256:${SHA_F}`;
  }
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(outsideRootfs) })),
    /outside the bound rootfs/u,
  );
});

test("rejects package mismatches and ecosystems outside the sealed Alpine/Go databases", () => {
  const mismatch = osvDocument();
  mismatch.results[0].packages[0].package.version = "1.2.5-r9";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(mismatch) })),
    /inventory differs/u,
  );

  const foreign = osvDocument();
  foreign.results[0].packages[0].package.ecosystem = "Debian:13";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(foreign) })),
    /outside the pinned Alpine\/Go databases/u,
  );

  const installedNameSpoof = osvDocument();
  installedNameSpoof.results[0].packages[0].package.os_package_name = "musl-spoof";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(installedNameSpoof) })),
    /inventory differs/u,
  );

  const originSpoof = osvDocument();
  originSpoof.results[0].packages[0].package.name = "unbound-origin";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(originSpoof) })),
    /inventory differs/u,
  );
});

test("rejects scanner-source, rootfs, and ordered result-set substitutions", () => {
  const scannerSource = syftDocument();
  scannerSource.source.version = `sha256:${SHA_A}`;
  scannerSource.source.metadata.manifestDigest = `sha256:${SHA_A}`;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(scannerSource) })),
    /embedded source bytes differ/u,
  );

  const rootfs = osvDocument();
  rootfs.image_metadata.layer_metadata[0].diff_id = `sha256:${SHA_F}`;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(rootfs) })),
    /diff IDs differ/u,
  );

  const reordered = osvDocument();
  [reordered.results[1], reordered.results[2]] = [reordered.results[2], reordered.results[1]];
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(reordered) })),
    /pinned source class and identity/u,
  );
});

test("decodes and binds embedded Syft manifest, config, layer sizes, and diff IDs", () => {
  const noncanonicalBase64 = syftDocument();
  noncanonicalBase64.source.metadata.manifest += "=";
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(noncanonicalBase64) })),
    /not canonical base64/u,
  );

  const observedLayerDrift = syftDocument();
  observedLayerDrift.source.metadata.layers[0].digest = `sha256:${SHA_1}`;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(observedLayerDrift) })),
    /split-view drift/u,
  );

  const semanticLayerObservation = syftDocument();
  semanticLayerObservation.source.metadata.layers[0].size = 997;
  semanticLayerObservation.source.metadata.layers[1].size = 1997;
  semanticLayerObservation.source.metadata.imageSize = 2994;
  const semanticLayerEvidence = deriveBuilderImageProjections(
    context({ rawSyft: json(semanticLayerObservation) }),
  );
  assert.deepEqual(semanticLayerEvidence.projectionDocuments.syft.embeddedSource.layers[0], {
    mediaType: EMBEDDED_LAYERS[0].mediaType,
    digest: EMBEDDED_LAYERS[0].digest,
    compressedBytes: EMBEDDED_LAYERS[0].compressedBytes,
    uncompressedBytes: EMBEDDED_LAYERS[0].uncompressedBytes,
    observedBytes: 997,
    diffId: EMBEDDED_LAYERS[0].diffId,
  });

  const observedImageSizeDrift = syftDocument();
  observedImageSizeDrift.source.metadata.imageSize += 1;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(observedImageSizeDrift) })),
    /image size differs/u,
  );

  const embeddedLayerDrift = syftDocument();
  const alteredManifest = JSON.parse(
    Buffer.from(embeddedLayerDrift.source.metadata.manifest, "base64").toString("utf8"),
  );
  alteredManifest.layers[0].size += 1;
  const alteredManifestBody = Buffer.from(JSON.stringify(alteredManifest), "utf8");
  const alteredManifestSha256 = sha256(alteredManifestBody);
  embeddedLayerDrift.source.metadata.manifest = alteredManifestBody.toString("base64");
  embeddedLayerDrift.source.metadata.manifestDigest = `sha256:${alteredManifestSha256}`;
  embeddedLayerDrift.source.id = alteredManifestSha256;
  embeddedLayerDrift.source.version = `sha256:${alteredManifestSha256}`;
  const alteredManifestBindings = bindings();
  alteredManifestBindings.image.scannerSourceManifest = {
    bytes: alteredManifestBody.byteLength,
    sha256: alteredManifestSha256,
  };
  assert.throws(
    () =>
      deriveBuilderImageProjections(
        context({ bindings: alteredManifestBindings, rawSyft: json(embeddedLayerDrift) }),
      ),
    /split-view drift/u,
  );

  const rootfsDrift = syftDocument();
  const alteredConfig = JSON.parse(
    Buffer.from(rootfsDrift.source.metadata.config, "base64").toString("utf8"),
  );
  alteredConfig.rootfs.diff_ids[0] = `sha256:${SHA_F}`;
  const alteredConfigBody = Buffer.from(JSON.stringify(alteredConfig), "utf8");
  const alteredConfigSha256 = sha256(alteredConfigBody);
  rootfsDrift.source.metadata.config = alteredConfigBody.toString("base64");
  rootfsDrift.source.metadata.imageID = `sha256:${alteredConfigSha256}`;
  const rootfsManifest = JSON.parse(
    Buffer.from(rootfsDrift.source.metadata.manifest, "base64").toString("utf8"),
  );
  rootfsManifest.config.size = alteredConfigBody.byteLength;
  rootfsManifest.config.digest = `sha256:${alteredConfigSha256}`;
  const rootfsManifestBody = Buffer.from(JSON.stringify(rootfsManifest), "utf8");
  const rootfsManifestSha256 = sha256(rootfsManifestBody);
  rootfsDrift.source.metadata.manifest = rootfsManifestBody.toString("base64");
  rootfsDrift.source.metadata.manifestDigest = `sha256:${rootfsManifestSha256}`;
  rootfsDrift.source.id = rootfsManifestSha256;
  rootfsDrift.source.version = `sha256:${rootfsManifestSha256}`;
  const rootfsBindings = bindings();
  rootfsBindings.image.config = {
    bytes: alteredConfigBody.byteLength,
    sha256: alteredConfigSha256,
  };
  rootfsBindings.toolchainLicenseScope.builderImage.config = clone(rootfsBindings.image.config);
  rootfsBindings.image.scannerSourceManifest = {
    bytes: rootfsManifestBody.byteLength,
    sha256: rootfsManifestSha256,
  };
  assert.throws(
    () =>
      deriveBuilderImageProjections(
        context({ bindings: rootfsBindings, rawSyft: json(rootfsDrift) }),
      ),
    /embedded config rootfs differs/u,
  );
});

test("rejects duplicate JSON keys, artifact ids, vulnerability ids, and invalid UTF-8", () => {
  const duplicateKey = json(osvDocument()).replace('"results":', '"results":[],"results":');
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: duplicateKey })),
    /duplicate JSON object key/u,
  );
  const escapedDuplicate = '{"results":[],"r\\u0065sults":[],"experimental_config":{}}';
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: escapedDuplicate })),
    /duplicate JSON object key/u,
  );

  const duplicateArtifact = syftDocument();
  duplicateArtifact.artifacts.push(clone(duplicateArtifact.artifacts[0]));
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(duplicateArtifact) })),
    /artifact id .* duplicated/u,
  );

  const finding = osvVulnerability();
  const duplicateFinding = osvDocument({ finding });
  duplicateFinding.results[0].packages[0].vulnerabilities.push(clone(finding));
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: json(duplicateFinding) })),
    /vulnerability id .* duplicated/u,
  );

  assert.throws(
    () =>
      deriveBuilderImageProjections(
        context({ rawOsv: Buffer.from([0x7b, 0x22, 0x78, 0x22, 0x3a, 0xff, 0x7d]) }),
      ),
    /not valid UTF-8/u,
  );

  const tooDeep = `${"[".repeat(130)}0${"]".repeat(130)}`;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: tooDeep })),
    /exceeds the JSON complexity bound/u,
  );

  assert.throws(
    () => deriveBuilderImageProjections(context({ rawOsv: `${json(osvDocument())}{}` })),
    /trailing JSON data/u,
  );
});

test("verification rejects raw drift, projection drift, local path injection, and lineage replay", () => {
  const original = context();
  const evidence = deriveBuilderImageProjections(original);

  const rawDrift = syftDocument();
  rawDrift.descriptor.configuration.nonce = "different-raw-bytes";
  assert.throws(
    () => verifyBuilderImageProjections(evidence, context({ rawSyft: json(rawDrift) })),
    /differs from the exact raw-derived projection/u,
  );

  const projectionDrift = clone(evidence);
  projectionDrift.projectionDocuments.syft.packageCount = 99;
  assert.throws(
    () => verifyBuilderImageProjections(projectionDrift, original),
    /differs from the exact raw-derived projection/u,
  );

  const pathLeak = clone(evidence);
  pathLeak.debugPath = "/Users/owner/private/image.tar";
  assert.throws(
    () => verifyBuilderImageProjections(pathLeak, original),
    /contains a local locator/u,
  );

  const replayBindings = bindings();
  replayBindings.buildLineageSha256 = SHA_2;
  assert.throws(
    () => verifyBuilderImageProjections(evidence, context({ bindings: replayBindings })),
    /differs from the exact raw-derived projection/u,
  );

  const adoptionReplay = bindings();
  adoptionReplay.databasePolicyAdoption.sha256 = SHA_F;
  assert.throws(
    () => verifyBuilderImageProjections(evidence, context({ bindings: adoptionReplay })),
    /differs from the exact raw-derived projection/u,
  );
});

test("rejects provenance subject substitution and duplicated builder lanes", () => {
  const substitution = bindings();
  substitution.image.subject.digest = SHA_A;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: substitution })),
    /exact four BuildKit provenance bindings/u,
  );

  const duplicatedLane = bindings();
  duplicatedLane.image.subject.lanes[1].lane = "A";
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: duplicatedLane })),
    /two ordered occurrences/u,
  );

  const replayedMaterialIdentity = bindings();
  replayedMaterialIdentity.image.subject.lanes[1].provenanceMaterialsSha256 = SHA_1;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: replayedMaterialIdentity })),
    /distinct A\/B material-set identities/u,
  );

  const substitutedConfig = syftDocument();
  substitutedConfig.source.metadata.imageID = `sha256:${SHA_A}`;
  assert.throws(
    () => deriveBuilderImageProjections(context({ rawSyft: json(substitutedConfig) })),
    /embedded source bytes differ/u,
  );

  const substitutedTool = bindings();
  substitutedTool.tools.syft.sha256 = SHA_A;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: substitutedTool })),
    /committed scanner capsule pin/u,
  );

  const substitutedDatabase = bindings();
  substitutedDatabase.databases.alpine.sha256 = SHA_A;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: substitutedDatabase })),
    /committed offline archive pin/u,
  );

  const substitutedLicense = bindings();
  substitutedLicense.toolchainLicense.sha256 = SHA_A;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: substitutedLicense })),
    /pinned D1a stdlib license capsule/u,
  );

  const absentLicense = bindings();
  delete absentLicense.toolchainLicense;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: absentLicense })),
    /bindings keys are not exact/u,
  );

  const callerClaimedReview = bindings();
  callerClaimedReview.toolchainLicenseScope.status = "INDEPENDENTLY_REVIEWED_SCOPE_BOUND";
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: callerClaimedReview })),
    /exact engineering-only input inventory/u,
  );

  const hostPathScope = bindings();
  hostPathScope.toolchainLicenseScope.scope.imageRoot = "/private/tmp/go";
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: hostPathScope })),
    /exact engineering-only input inventory/u,
  );

  const substitutedInventory = bindings();
  substitutedInventory.toolchainLicenseScope.licenseInputs[0].sha256 = SHA_A;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: substitutedInventory })),
    /exact engineering-only input inventory/u,
  );

  const substitutedScopeImage = bindings();
  substitutedScopeImage.toolchainLicenseScope.builderImage.archive.sha256 = SHA_A;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: substitutedScopeImage })),
    /exact builder image graph/u,
  );

  const absentScope = bindings();
  delete absentScope.toolchainLicenseScope;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: absentScope })),
    /bindings keys are not exact/u,
  );

  const absentScopeReceipt = bindings();
  delete absentScopeReceipt.toolchainLicenseScopeReceipt;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: absentScopeReceipt })),
    /bindings keys are not exact/u,
  );

  const reviewOnlyDatabase = bindings();
  reviewOnlyDatabase.databasePolicyAdoption = {
    ...reviewOnlyDatabase.databasePolicyAdoption.candidateReview,
  };
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: reviewOnlyDatabase })),
    /databasePolicyAdoption keys are not exact/u,
  );

  const globalClaim = bindings();
  globalClaim.databasePolicyAdoption.globalZeroAdvisoryClaim = true;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: globalClaim })),
    /not the exact bounded D1A receipt/u,
  );

  const collapsedReview = bindings();
  collapsedReview.databasePolicyAdoption.candidateReview.sha256 =
    collapsedReview.databasePolicyAdoption.sha256;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: collapsedReview })),
    /collapses into its nonauthorizing review/u,
  );

  const absentAdoption = bindings();
  delete absentAdoption.databasePolicyAdoption;
  assert.throws(
    () => deriveBuilderImageProjections(context({ bindings: absentAdoption })),
    /bindings keys are not exact/u,
  );
});
