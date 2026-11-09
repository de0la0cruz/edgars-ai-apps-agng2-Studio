import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  inventoryRegularFiles,
  inventoryRegularFilesWithBodies,
  gitObjectSha1,
  sha256,
  sourceSetDigest,
} from "../scripts/lib.mjs";
import { materializeContexts } from "../scripts/materialize-contexts.mjs";
import {
  classifyEvidenceSourceForTestOnly,
  completeEvidencePublicationForTestOnly,
  materializePositiveEvidence,
  parseMaterializeEvidenceArguments,
} from "../scripts/materialize-evidence.mjs";
import { assertBuildPlanCurrent, planBuilds } from "../scripts/plan-builds.mjs";
import {
  assertNoEvidencePublicationState,
  readGoBuildIdFromMachO,
  verifyCommittedBuilderImageProjectionCopies,
  verifyCommittedScannerProjectionCopies,
  verifyDurableScannerBuildLineage,
  verifyEvidence,
  verifyEvidenceInventory,
  verifyMachO,
  parseVerifyEvidenceArguments,
  verifyTrustedBinaryCompiledGraphForTestOnly,
} from "../scripts/verify-evidence.mjs";
import {
  BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES,
  BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS,
  BUILDER_IMAGE_PUBLIC_RESULT_FILES as NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES,
} from "../scripts/builder-image-public-result-files.mjs";
import { BUILDER_IMAGE_PUBLIC_RESULT_FILES as LANE_BUILDER_IMAGE_PUBLIC_RESULT_FILES } from "../scripts/builder-image-scanner-lane.mjs";
import {
  deriveBuilderImageSubject,
  verifyBuilderNodeInspect,
  verifyBuildkitMetadata,
  verifyBuildxInspect,
  verifyIndependentBuildLineage,
} from "../scripts/execute-builds.mjs";
import { parseGitTreeBody, verifySourceLock } from "../scripts/verify-source-lock.mjs";
import { verifyStaticContract } from "../scripts/verify-static.mjs";
import {
  RELEASE_BINARIES,
  RELEASE_LANE_SUBJECT_OUTPUTS,
  releaseBinary,
} from "../scripts/release-binaries.mjs";

const RELEASE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const structuredClone = globalThis.structuredClone;
const HEX_40_A = "a".repeat(40);
const HEX_40_B = "b".repeat(40);
const HEX_64_A = "a".repeat(64);
const HEX_64_B = "b".repeat(64);
const HEX_64_C = "c".repeat(64);

const SELECTED_COMPILED_DEPENDENCY_VERSIONS = new Map([
  ["github.com/cometbft/cometbft", "v1.0.1"],
  ["github.com/cometbft/cometbft/api", "v1.0.0"],
  ["golang.org/x/crypto", "v0.53.0"],
  ["golang.org/x/net", "v0.55.0"],
  ["golang.org/x/sys", "v0.46.0"],
  ["google.golang.org/grpc", "v1.79.3"],
]);

function compiledGraphMetadata(root, dependencies) {
  return `${[
    "binary: go1.25.12",
    `\tpath\t${root}`,
    "\tmod\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node\t(devel)",
    ...dependencies.map(([dependency, version]) => `\tdep\t${dependency}\t${version}`),
  ].join("\n")}\n`;
}

function descriptorCompiledDependencies(descriptor) {
  return descriptor.compiledDependencyProfile.map((dependency) => [
    dependency,
    SELECTED_COMPILED_DEPENDENCY_VERSIONS.get(dependency),
  ]);
}

test("trusted compiled-graph verification uses each release binary's exact profile", () => {
  for (const descriptor of RELEASE_BINARIES) {
    assert.doesNotThrow(() =>
      verifyTrustedBinaryCompiledGraphForTestOnly(
        compiledGraphMetadata(descriptor.root, descriptorCompiledDependencies(descriptor)),
        descriptor.name,
      ),
    );
  }

  const aend = releaseBinary("aend");
  const probe = releaseBinary("aen-process-probe");
  const provision = releaseBinary("aen-provision");
  assert.throws(
    () =>
      verifyTrustedBinaryCompiledGraphForTestOnly(
        compiledGraphMetadata(aend.root, descriptorCompiledDependencies(probe)),
        probe.name,
      ),
    /AEN_D1A_BINARY_METADATA_INVALID/u,
  );
  assert.throws(
    () =>
      verifyTrustedBinaryCompiledGraphForTestOnly(
        compiledGraphMetadata(probe.root, descriptorCompiledDependencies(aend)),
        probe.name,
      ),
    /AEN_D1A_BINARY_METADATA_INVALID/u,
  );
  assert.throws(
    () =>
      verifyTrustedBinaryCompiledGraphForTestOnly(
        compiledGraphMetadata(
          provision.root,
          descriptorCompiledDependencies(provision).filter(
            ([dependency]) => dependency !== "google.golang.org/grpc",
          ),
        ),
        provision.name,
      ),
    /AEN_D1A_BINARY_METADATA_INVALID/u,
  );
  assert.throws(
    () =>
      verifyTrustedBinaryCompiledGraphForTestOnly(
        compiledGraphMetadata(probe.root, [["golang.org/x/sys", "v0.45.0"]]),
        probe.name,
      ),
    /AEN_D1A_BINARY_METADATA_INVALID/u,
  );
});

test("builder image subject is derived only from four exact provenance occurrences", () => {
  const digest = "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777";
  const uri = `pkg:docker/golang?digest=sha256:${digest}&platform=linux%2Farm64`;
  const frontendDigest = "87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89";
  const frontendUri = `pkg:docker/docker/dockerfile@1?digest=sha256:${frontendDigest}`;
  const lane = (name, claimedMaterialsSha256) => {
    const provenanceMaterials = [
      {
        role: "DOCKERFILE_FRONTEND",
        uri: `${frontendUri}&platform=linux%2Farm64`,
        sha256: frontendDigest,
      },
      { role: "DOCKERFILE_FRONTEND", uri: frontendUri, sha256: frontendDigest },
      { role: "GO_BUILDER", uri, sha256: digest },
      { role: "GO_BUILDER", uri, sha256: digest },
      { role: "CONTEXT_ARCHIVE", uri: "buildkit-session://context-archive", sha256: HEX_64_B },
    ];
    return {
      lane: name,
      provenanceSha256: name === "A" ? HEX_64_A : HEX_64_C,
      provenanceMaterialsSha256:
        claimedMaterialsSha256 ?? sha256(Buffer.from(JSON.stringify(provenanceMaterials), "utf8")),
      provenanceMaterials,
    };
  };
  const laneA = lane("A");
  const laneB = lane("B");
  const laneAIdentity = sha256(
    Buffer.from(
      JSON.stringify({
        lane: "A",
        provenanceSha256: laneA.provenanceSha256,
        provenanceMaterials: laneA.provenanceMaterials,
      }),
      "utf8",
    ),
  );
  const laneBIdentity = sha256(
    Buffer.from(
      JSON.stringify({
        lane: "B",
        provenanceSha256: laneB.provenanceSha256,
        provenanceMaterials: laneB.provenanceMaterials,
      }),
      "utf8",
    ),
  );
  const subject = deriveBuilderImageSubject([lane("A"), lane("B")]);
  assert.deepEqual(subject, {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-provenance-subject.v1",
    status: "BUILDER_IMAGE_PROVENANCE_BOUND",
    repository: "docker.io/library/golang",
    digestAlgorithm: "sha256",
    digest,
    reference: `docker.io/library/golang@sha256:${digest}`,
    platform: "linux/arm64/v8",
    provenanceUri: uri,
    occurrenceCount: 4,
    lanes: [
      { lane: "A", count: 2, provenanceMaterialsSha256: laneAIdentity },
      { lane: "B", count: 2, provenanceMaterialsSha256: laneBIdentity },
    ],
    activationAuthority: "NONE",
  });
  assert.notEqual(
    subject.lanes[0].provenanceMaterialsSha256,
    subject.lanes[1].provenanceMaterialsSha256,
  );
  const hostile = lane("A");
  hostile.provenanceMaterials[3] = { ...hostile.provenanceMaterials[3], sha256: HEX_64_C };
  assert.throws(
    () => deriveBuilderImageSubject([hostile, lane("B")]),
    /AEN_D1A_BUILDER_IMAGE_SUBJECT_INVALID/u,
  );
  assert.throws(
    () => deriveBuilderImageSubject([lane("A", HEX_64_A), lane("B")]),
    /provenance material-set identity is not derived/u,
  );
  const missingFrontend = lane("A");
  missingFrontend.provenanceMaterials.pop();
  assert.throws(
    () => deriveBuilderImageSubject([missingFrontend, lane("B")]),
    /material cardinality is not exact/u,
  );
  const substitutedRole = lane("A");
  substitutedRole.provenanceMaterials[0].role = "UNREVIEWED";
  assert.throws(
    () => deriveBuilderImageSubject([substitutedRole, lane("B")]),
    /unknown role or URI/u,
  );
  const replayedProvenance = lane("B");
  replayedProvenance.provenanceSha256 = lane("A").provenanceSha256;
  assert.throws(
    () => deriveBuilderImageSubject([lane("A"), replayedProvenance]),
    /two distinct verified BuildKit provenance identities/u,
  );
});

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function put(root, relative, body, mode = 0o600) {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, body, { mode });
}

function temporaryDirectory(t, prefix) {
  const directory = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

function builderProjectionFixture(tag) {
  const captured = new Map();
  const publicByPath = {};
  for (const [index, filePath] of NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES.entries()) {
    const body = Buffer.from(
      `${JSON.stringify({ schemaVersion: 1, kind: `test.builder.${index}`, tag })}\n`,
      "utf8",
    );
    const entry = Object.freeze({
      path: filePath,
      body,
      bytes: body.byteLength,
      sha256: sha256(body),
    });
    captured.set(filePath, entry);
    publicByPath[filePath] = Object.freeze({
      body: Buffer.from(body),
      bytes: body.byteLength,
      sha256: sha256(body),
    });
  }
  const markerBody = Buffer.from(
    `${JSON.stringify({ schemaVersion: 1, kind: "test.builder.completed", tag })}\n`,
    "utf8",
  );
  publicByPath["completed-builder-image-state.v1.json"] = Object.freeze({
    body: markerBody,
    bytes: markerBody.byteLength,
    sha256: sha256(markerBody),
  });
  return {
    captured,
    verification: Object.freeze({
      status: BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES[0],
      completedStatus: BUILDER_IMAGE_COMPLETED_STATE_CLOSED_STATUS,
      evidence: { status: BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES[0] },
      activationAuthority: "NONE",
      publicByPath,
    }),
  };
}

test("static Dockerfile and release contract remain fail-closed", () => {
  const result = verifyStaticContract(RELEASE_ROOT);
  assert.equal(result.status, "STATIC_CONTRACT_VALID_EXECUTION_NOT_CLAIMED");
  assert.equal(result.activationAuthority, "NONE");
  const dockerfile = readFileSync(path.join(RELEASE_ROOT, "Dockerfile.d1a"), "utf8");
  assert.doesNotMatch(dockerfile, /go tool buildid/u);
  assert.match(dockerfile, /-o \/opt\/aen\/bin\/buildid cmd\/buildid/u);
  assert.ok(
    dockerfile.indexOf("sha256sum /opt/aen/release/source-verify.go") <
      dockerfile.indexOf("-o /opt/aen/bin/source-verify"),
  );
  assert.match(dockerfile, /test -z "\$\(\/opt\/aen\/bin\/buildid \/out\/aend\)"/u);
});

test("release runbook preserves the cross-capsule lifecycle order and exact evidence arities", () => {
  const readme = readFileSync(path.join(RELEASE_ROOT, "README.md"), "utf8");
  const builderPrepare = readme.indexOf(
    "node aen/release/scripts/builder-image-scanner-lane.mjs prepare",
  );
  const binaryUnmount = readme.indexOf(
    "/private/tmp/agng-aen-scanner-parent/unmount-image-command.v1.json",
    builderPrepare,
  );
  const binaryFinalize = readme.indexOf(
    "node aen/release/scripts/finalize-scanner-state.mjs",
    binaryUnmount,
  );
  const builderCreate = readme.indexOf(
    "/private/tmp/agng-aen-builder-scanner-parent/create-image-command.v1.json",
    binaryFinalize,
  );
  const builderFinalize = readme.indexOf(
    "node aen/release/scripts/finalize-builder-image-state.mjs finalize",
    builderCreate,
  );
  const builderUnmount = readme.indexOf(
    "/private/tmp/agng-aen-builder-scanner-parent/unmount-image-command.v1.json",
    builderFinalize,
  );
  const builderVerify = readme.indexOf(
    "node aen/release/scripts/finalize-builder-image-state.mjs verify",
    builderUnmount,
  );
  assert.equal(
    [
      builderPrepare,
      binaryUnmount,
      binaryFinalize,
      builderCreate,
      builderFinalize,
      builderUnmount,
      builderVerify,
    ].every((entry) => entry >= 0),
    true,
  );
  assert.deepEqual(
    [
      builderPrepare,
      binaryUnmount,
      binaryFinalize,
      builderCreate,
      builderFinalize,
      builderUnmount,
      builderVerify,
    ],
    [
      ...[
        builderPrepare,
        binaryUnmount,
        binaryFinalize,
        builderCreate,
        builderFinalize,
        builderUnmount,
        builderVerify,
      ],
    ].sort((left, right) => left - right),
  );
  assert.match(readme, /materialize-evidence\.mjs \\\n+(?:[ ]{2}\/[^\n]+ \\\n+){4}[ ]{2}\/[^\n]+/u);
  assert.match(readme, /verify-evidence\.mjs \\\n+(?:[ ]{2}\/[^\n]+ \\\n+){4}[ ]{2}\/[^\n]+/u);
});

test("positive evidence materializer classifies only reviewed scanner projections", () => {
  assert.deepEqual(classifyEvidenceSourceForTestOnly("binary.sbom.spdx.json"), {
    source: "scanner",
    evidenceAuthority: "NONE_TEST_ONLY_SOURCE_CLASSIFICATION",
    activationAuthority: "NONE",
  });
  assert.equal(classifyEvidenceSourceForTestOnly("build-a/aend").source, "build");
  for (const filePath of [
    "builder-image-acquisition.v1.json",
    "builder-image.sbom.v1.json",
    "builder-image-license-inventory.v1.json",
    "builder-image-advisory-closure.v1.json",
    "builder-image-closed-scanner-evidence.v1.json",
    "builder-image-scanner-capsule.v1.json",
    "builder-image-scanner-execution.v1.json",
    "invocation-builder-image-sbom.v1.json",
    "invocation-builder-image-advisory-scan.v1.json",
  ]) {
    assert.equal(
      classifyEvidenceSourceForTestOnly(filePath).source,
      "builder-image-scanner",
      `${filePath} must come only from the completed builder-image scanner state`,
    );
  }
  for (const hostile of [
    "raw-syft-spdx.json",
    "raw/secret.json",
    "scanner-private/raw.json",
    "completed-builder-image-state.v1.json",
    "builder-scanner-results/builder-image.sbom.v1.json",
    "builder-scanner-state/preparation/receipt.json",
    "../raw-osv.json",
    "/private/tmp/raw-osv.json",
  ]) {
    assert.throws(
      () => classifyEvidenceSourceForTestOnly(hostile),
      /AEN_(?:D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN|RELEASE_PATH_INVALID)/u,
    );
  }
});

test("builder public allowlist is import-order neutral and matches the scanner lane", () => {
  assert.deepEqual(
    NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES,
    LANE_BUILDER_IMAGE_PUBLIC_RESULT_FILES,
  );
  const repository = path.resolve(RELEASE_ROOT, "../..");
  for (const source of [
    'await import("./aen/release/scripts/builder-image-scanner-lane.mjs"); await import("./aen/release/scripts/verify-evidence.mjs");',
    'await import("./aen/release/scripts/verify-evidence.mjs"); await import("./aen/release/scripts/builder-image-scanner-lane.mjs");',
  ]) {
    assert.doesNotThrow(() =>
      execFileSync(process.execPath, ["--input-type=module", "-e", source], {
        cwd: repository,
        stdio: "pipe",
      }),
    );
  }
});

test("builder projection copies are exact, public-only, and single-run", () => {
  const first = builderProjectionFixture("first");
  const second = builderProjectionFixture("second");
  assert.equal(
    verifyCommittedBuilderImageProjectionCopies(first.captured, first.verification).size,
    9,
  );
  const moderate = {
    ...first.verification,
    status: BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES[1],
    evidence: { status: BUILDER_IMAGE_CLOSED_PROJECTION_STATUSES[1] },
  };
  assert.equal(verifyCommittedBuilderImageProjectionCopies(first.captured, moderate).size, 9);

  const inImageLocator = builderProjectionFixture("in-image-locator");
  const inImagePath = NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES[3];
  const inImageBody = Buffer.from('{"imageRoot":"/usr/local/go"}\n', "utf8");
  const inImageEntry = {
    path: inImagePath,
    body: inImageBody,
    bytes: inImageBody.byteLength,
    sha256: sha256(inImageBody),
  };
  inImageLocator.captured.set(inImagePath, inImageEntry);
  inImageLocator.verification.publicByPath[inImagePath] = { ...inImageEntry };
  assert.equal(
    verifyCommittedBuilderImageProjectionCopies(
      inImageLocator.captured,
      inImageLocator.verification,
    ).size,
    9,
  );

  const unreviewedInImageLocator = builderProjectionFixture("unreviewed-in-image-locator");
  const unreviewedBody = Buffer.from('{"imageRoot":"/usr/local/go/bin/unreviewed"}\n', "utf8");
  const unreviewedEntry = {
    path: inImagePath,
    body: unreviewedBody,
    bytes: unreviewedBody.byteLength,
    sha256: sha256(unreviewedBody),
  };
  unreviewedInImageLocator.captured.set(inImagePath, unreviewedEntry);
  unreviewedInImageLocator.verification.publicByPath[inImagePath] = { ...unreviewedEntry };
  assert.throws(
    () =>
      verifyCommittedBuilderImageProjectionCopies(
        unreviewedInImageLocator.captured,
        unreviewedInImageLocator.verification,
      ),
    /AEN_D1A_COMMITTED_SCANNER_PATH_LEAK/u,
  );

  const missing = new Map(first.captured);
  missing.delete(NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES[0]);
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(missing, first.verification),
    /AEN_D1A_COMMITTED_BUILDER_PROJECTION_DRIFT/u,
  );

  const replay = new Map(first.captured);
  const replayPath = NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES[1];
  replay.set(replayPath, second.captured.get(replayPath));
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(replay, first.verification),
    /AEN_D1A_COMMITTED_BUILDER_PROJECTION_DRIFT/u,
  );

  const extra = new Map(first.captured);
  extra.set("builder-image-unreviewed.v1.json", first.captured.values().next().value);
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(extra, first.verification),
    /AEN_D1A_COMMITTED_BUILDER_PROJECTION_EXTRA/u,
  );

  const raw = new Map(first.captured);
  raw.set("raw-builder-syft.json", first.captured.values().next().value);
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(raw, first.verification),
    /AEN_D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN/u,
  );

  const privateArchive = new Map(first.captured);
  privateArchive.set("builder-image.tar", first.captured.values().next().value);
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(privateArchive, first.verification),
    /AEN_D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN/u,
  );

  const marker = new Map(first.captured);
  marker.set(
    "completed-builder-image-state.v1.json",
    first.verification.publicByPath["completed-builder-image-state.v1.json"],
  );
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(marker, first.verification),
    /AEN_D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN/u,
  );

  const incompletePrivate = {
    ...first.verification,
    publicByPath: { ...first.verification.publicByPath },
  };
  delete incompletePrivate.publicByPath[NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES[2]];
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(first.captured, incompletePrivate),
    /AEN_D1A_PRIVATE_BUILDER_STATE_INVALID/u,
  );

  const pending = {
    ...first.verification,
    status: "PROJECTED_EXACT_SCAN_ZERO_FINDINGS_LICENSE_BINDING_PENDING_NON_ACTIVATING",
    completedStatus: "COMPLETED_BUILDER_IMAGE_STATE_AUDIT_PENDING_NON_ACTIVATING",
    evidence: {
      status: "PROJECTED_EXACT_SCAN_ZERO_FINDINGS_LICENSE_BINDING_PENDING_NON_ACTIVATING",
    },
  };
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(first.captured, pending),
    /AEN_D1A_PRIVATE_BUILDER_STATE_INVALID/u,
  );

  const leaking = builderProjectionFixture("path-leak");
  const leakingPath = NEUTRAL_BUILDER_IMAGE_PUBLIC_RESULT_FILES[3];
  const leakingBody = Buffer.from('{"path":"/private/tmp/owner-only"}\n', "utf8");
  const leakingEntry = {
    path: leakingPath,
    body: leakingBody,
    bytes: leakingBody.byteLength,
    sha256: sha256(leakingBody),
  };
  leaking.captured.set(leakingPath, leakingEntry);
  leaking.verification.publicByPath[leakingPath] = { ...leakingEntry };
  assert.throws(
    () => verifyCommittedBuilderImageProjectionCopies(leaking.captured, leaking.verification),
    /AEN_D1A_COMMITTED_SCANNER_PATH_LEAK/u,
  );
});

test("positive evidence materializer CLI is exact and path-only", () => {
  assert.deepEqual(
    parseMaterializeEvidenceArguments([
      "/private/tmp/repository",
      "/private/tmp/builds",
      "/private/tmp/scanners",
      "/private/tmp/builder-scanners",
      "/private/tmp/evidence",
    ]),
    {
      repository: "/private/tmp/repository",
      buildOutputRoot: "/private/tmp/builds",
      scannerStateRoot: "/private/tmp/scanners",
      builderScannerStateRoot: "/private/tmp/builder-scanners",
      evidenceRoot: "/private/tmp/evidence",
    },
  );
  for (const hostile of [
    [],
    [
      "/private/tmp/repository",
      "/private/tmp/builds",
      "/private/tmp/scanners",
      "/private/tmp/builder-scanners",
    ],
    [
      "/private/tmp/repository",
      "/private/tmp/builds",
      "/private/tmp/scanners",
      "/private/tmp/builder-scanners",
      "/private/tmp/evidence",
      "/private/tmp/extra",
    ],
    [
      "relative",
      "/private/tmp/builds",
      "/private/tmp/scanners",
      "/private/tmp/builder-scanners",
      "/private/tmp/evidence",
    ],
    [
      "/private/tmp/repository\0x",
      "/private/tmp/builds",
      "/private/tmp/scanners",
      "/private/tmp/builder-scanners",
      "/private/tmp/evidence",
    ],
    [
      { callback: true },
      "/private/tmp/builds",
      "/private/tmp/scanners",
      "/private/tmp/builder-scanners",
      "/private/tmp/evidence",
    ],
  ]) {
    assert.throws(
      () => parseMaterializeEvidenceArguments(hostile),
      /AEN_D1A_EVIDENCE_(?:ARGUMENTS|PATH)_INVALID/u,
    );
  }
  assert.throws(
    () =>
      materializePositiveEvidence({
        repository: "/private/tmp/repository",
        buildOutputRoot: "/private/tmp/builds",
        scannerStateRoot: "/private/tmp/scanners",
        builderScannerStateRoot: "/private/tmp/builder-scanners",
        evidenceRoot: "/private/tmp/evidence",
        verifyPublished: () => {},
      }),
    /AEN_RELEASE_SCHEMA_INVALID/u,
  );
});

test("evidence verifier requires both authoritative build and completed builder state", () => {
  const evidence = "/private/tmp/agng-nonexistent-evidence";
  assert.throws(
    () => verifyEvidence(evidence, { repository: "/private/tmp/repository" }),
    /AEN_D1A_PRIVATE_BUILDER_STATE_REQUIRED/u,
  );
  assert.throws(
    () =>
      verifyEvidence(evidence, {
        repository: "/private/tmp/repository",
        builderScannerStateRoot: "/private/tmp/builder-scanners",
      }),
    /AEN_D1A_BUILD_OUTPUT_REQUIRED/u,
  );
});

test("evidence verifier CLI requires all five canonical path arguments", () => {
  const expected = {
    evidenceDirectory: "/private/tmp/evidence",
    repository: "/private/tmp/repository",
    buildOutputRoot: "/private/tmp/builds",
    scannerStateRoot: "/private/tmp/scanners",
    builderScannerStateRoot: "/private/tmp/builder-scanners",
  };
  assert.deepEqual(parseVerifyEvidenceArguments(Object.values(expected)), expected);
  for (const hostile of [
    [],
    Object.values(expected).slice(0, 4),
    [...Object.values(expected), "/private/tmp/extra"],
    ["relative", ...Object.values(expected).slice(1)],
    ["/private/tmp/evidence\0x", ...Object.values(expected).slice(1)],
    [{ callback: true }, ...Object.values(expected).slice(1)],
  ]) {
    assert.throws(
      () => parseVerifyEvidenceArguments(hostile),
      /AEN_D1A_EVIDENCE_ARGUMENTS_INVALID/u,
    );
  }
});

test("materializer releases publication state before invoking its verifier", (t) => {
  const parent = realpathSync(temporaryDirectory(t, "agng-aen-materialize-verify-"));
  chmodSync(parent, 0o700);
  const evidenceRoot = path.join(parent, "evidence");
  const pendingRoot = path.join(parent, ".evidence.pending");
  const claimPath = path.join(parent, ".evidence.claim.v1.json");
  mkdirSync(pendingRoot, { mode: 0o700 });
  put(pendingRoot, "receipt.v1.json", "{}\n");
  let verified = false;
  const result = completeEvidencePublicationForTestOnly({
    pendingRoot,
    evidenceRoot,
    verifyPublished: (published) => {
      assert.equal(published, evidenceRoot);
      assert.equal(existsSync(published), true);
      assert.equal(existsSync(pendingRoot), false);
      assert.equal(existsSync(claimPath), false);
      assert.doesNotThrow(() => assertNoEvidencePublicationState(published));
      verified = true;
      return Object.freeze({
        status: "TEST_VERIFIED",
        evidenceInventorySha256: sourceSetDigest(inventoryRegularFiles(published)),
      });
    },
  });
  assert.equal(verified, true);
  assert.deepEqual(result, {
    status: "TEST_ONLY_PUBLICATION_AND_VERIFIER_ORDER_EXERCISED",
    evidenceAuthority: "NONE_TEST_ONLY_INJECTED_VERIFIER",
    activationAuthority: "NONE",
  });
});

test("materializer rejects published-directory substitution during semantic verification", (t) => {
  const parent = realpathSync(temporaryDirectory(t, "agng-aen-materialize-substitution-"));
  chmodSync(parent, 0o700);
  const evidenceRoot = path.join(parent, "evidence");
  const pendingRoot = path.join(parent, ".evidence.pending");
  const displacedRoot = path.join(parent, "displaced");
  mkdirSync(pendingRoot, { mode: 0o700 });
  put(pendingRoot, "receipt.v1.json", "{}\n");
  assert.throws(
    () =>
      completeEvidencePublicationForTestOnly({
        pendingRoot,
        evidenceRoot,
        verifyPublished: (published) => {
          renameSync(published, displacedRoot);
          mkdirSync(published, { mode: 0o700 });
          put(published, "receipt.v1.json", "{}\n");
          return Object.freeze({
            evidenceInventorySha256: sourceSetDigest(inventoryRegularFiles(published)),
          });
        },
      }),
    /AEN_D1A_EVIDENCE_PUBLICATION_RACE/u,
  );
});

test("evidence acceptance rejects publication claim and pending crash windows", (t) => {
  const root = temporaryDirectory(t, "agng-aen-publication-state-");
  const parent = path.dirname(root);
  const basename = path.basename(root);
  const claim = path.join(parent, `.${basename}.claim.v1.json`);
  const pending = path.join(parent, `.${basename}.pending`);
  t.after(() => {
    rmSync(claim, { force: true });
    rmSync(pending, { force: true, recursive: true });
  });
  assert.doesNotThrow(() => assertNoEvidencePublicationState(root));
  writeFileSync(claim, "{}\n", { mode: 0o600 });
  assert.throws(
    () => assertNoEvidencePublicationState(root),
    /AEN_D1A_EVIDENCE_PUBLICATION_ACTIVE/u,
  );
  rmSync(claim);
  mkdirSync(pending, { mode: 0o700 });
  assert.throws(
    () => assertNoEvidencePublicationState(root),
    /AEN_D1A_EVIDENCE_PUBLICATION_ACTIVE/u,
  );
  assert.throws(
    () => assertNoEvidencePublicationState(pending),
    /AEN_D1A_EVIDENCE_PUBLICATION_ACTIVE/u,
  );
  rmSync(pending, { recursive: true });
  symlinkSync(path.join(parent, "missing-claim-target"), claim);
  assert.throws(
    () => assertNoEvidencePublicationState(root),
    /AEN_D1A_EVIDENCE_PUBLICATION_ACTIVE/u,
  );
});

test("Buildx local provenance binds both surfaces to exact materials and output bytes", () => {
  const dockerfile = Buffer.from("FROM scratch\n", "utf8");
  const source = {
    sourceCommit: HEX_40_A,
    sourceTree: HEX_40_B,
    sourceSetSha256: HEX_64_A,
    sourceLockSha256: HEX_64_B,
    contextArchiveSha256: "3".repeat(64),
    dockerfileSha256: HEX_64_C,
    releaseContractSha256: "d".repeat(64),
    releaseVerifierSha256: "e".repeat(64),
    scannerPolicySha256: "f".repeat(64),
    goModSha256: "1".repeat(64),
    goSumSha256: "2".repeat(64),
  };
  const build = { lane: "A", builder: "agng-aen-d1a-a-fixture" };
  const frontendSha = "87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89";
  const builderSha = "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777";
  const frontendUri = `pkg:docker/docker/dockerfile@1?digest=sha256:${frontendSha}`;
  const builderUri = `pkg:docker/golang?digest=sha256:${builderSha}&platform=linux%2Farm64`;
  const sessionUri = `http://buildkit-session/${"s".repeat(25)}`;
  const metadataConfig = {
    digest: { sha256: source.contextArchiveSha256 },
    entryPoint: "aen/release/Dockerfile.d1a",
    uri: sessionUri,
  };
  const statementConfig = {
    digest: { sha256: source.contextArchiveSha256 },
    path: "aen/release/Dockerfile.d1a",
    uri: sessionUri,
  };
  const argumentsMap = {
    "build-arg:AEN_BUILDER_PLATFORM": "linux/arm64/v8",
    "build-arg:CONTEXT_ARCHIVE_SHA256": source.contextArchiveSha256,
    "build-arg:GO_MOD_SHA256": source.goModSha256,
    "build-arg:GO_SUM_SHA256": source.goSumSha256,
    "build-arg:RELEASE_CONTRACT_SHA256": source.releaseContractSha256,
    "build-arg:RELEASE_DOCKERFILE_SHA256": source.dockerfileSha256,
    "build-arg:RELEASE_VERIFIER_SHA256": source.releaseVerifierSha256,
    "build-arg:SCANNER_POLICY_SHA256": source.scannerPolicySha256,
    "build-arg:SOURCE_COMMIT": source.sourceCommit,
    "build-arg:SOURCE_DATE_EPOCH": "0",
    "build-arg:SOURCE_LOCK_SHA256": source.sourceLockSha256,
    "build-arg:SOURCE_SET_SHA256": source.sourceSetSha256,
    "build-arg:SOURCE_TREE": source.sourceTree,
    cmdline: `docker/dockerfile:1@sha256:${frontendSha}`,
    "no-cache": "",
    source: `docker/dockerfile:1@sha256:${frontendSha}`,
    target: "artifact",
  };
  const rootArguments = Object.fromEntries(
    Object.entries(argumentsMap).filter(([key]) => !["cmdline", "source"].includes(key)),
  );
  const request = {
    args: argumentsMap,
    compatibilityVersion: 30,
    frontend: "gateway.v0",
    root: { configSource: statementConfig, request: { args: rootArguments } },
  };
  const materials = [
    {
      uri: `${frontendUri}&platform=linux%2Farm64`,
      digest: { sha256: frontendSha },
    },
    { uri: frontendUri, digest: { sha256: frontendSha } },
    { uri: builderUri, digest: { sha256: builderSha } },
    { uri: builderUri, digest: { sha256: builderSha } },
    { uri: sessionUri, digest: { sha256: source.contextArchiveSha256 } },
  ];
  const outputFiles = RELEASE_LANE_SUBJECT_OUTPUTS.map((filePath, index) => ({
    path: filePath,
    bytes: index + 1,
    sha256: ((index + 4) % 16).toString(16).repeat(64),
  }));
  const sourceDetails = {
    source: {
      infos: [
        {
          data: dockerfile.toString("base64"),
          digestMapping: { "sha256:dockerfile": "step0" },
          filename: "aen/release/Dockerfile.d1a",
          language: "Dockerfile",
          llbDefinition: [{ id: "step0", op: {} }],
        },
      ],
      locations: {},
    },
  };
  const metadataBuildConfig = {
    digestMapping: { "sha256:fixture": "step0" },
    llbDefinition: [{ id: "step0", op: {}, resourceUsage: { cpu: 1 } }],
  };
  const statementBuildConfig = {
    digestMapping: { "sha256:fixture": "step0" },
    llbDefinition: [{ id: "step0", op: {} }],
  };
  const metadataValue = {
    "buildx.build.ref": `${build.builder}/${build.builder}0/${"r".repeat(25)}`,
    "buildx.build.provenance": {
      builder: { id: "" },
      buildType: "https://mobyproject.org/buildkit@v1",
      materials,
      invocation: {
        configSource: metadataConfig,
        environment: { platform: "linux/arm64" },
        parameters: request,
      },
      buildConfig: metadataBuildConfig,
      metadata: {
        buildFinishedOn: "2026-07-20T00:01:00.000000000Z",
        buildInvocationID: "i".repeat(25),
        buildStartedOn: "2026-07-20T00:00:00.000000000Z",
        completeness: { environment: true, materials: true, parameters: true },
        "https://mobyproject.org/buildkit@v1#metadata": {
          layers: {},
          ...sourceDetails,
          sysUsage: [],
        },
        reproducible: false,
      },
    },
  };
  const statementValue = {
    _type: "https://in-toto.io/Statement/v1",
    predicateType: "https://slsa.dev/provenance/v1",
    subject: outputFiles.map((entry) => ({
      name: entry.path,
      digest: { sha256: entry.sha256 },
    })),
    predicate: {
      buildDefinition: {
        buildType:
          "https://github.com/moby/buildkit/blob/master/docs/attestations/slsa-definitions.md",
        externalParameters: { configSource: statementConfig, request },
        internalParameters: {
          buildConfig: statementBuildConfig,
          builderPlatform: "linux/arm64",
        },
        resolvedDependencies: structuredClone(materials),
      },
      runDetails: {
        builder: { id: "" },
        metadata: {
          buildkit_completeness: { request: true, resolvedDependencies: true },
          buildkit_metadata: { layers: {}, ...sourceDetails },
          finishedOn: "2026-07-20T00:01:00.000000000Z",
          invocationId: "i".repeat(25),
          startedOn: "2026-07-20T00:00:00.000000000Z",
        },
      },
    },
  };
  const metadata = Buffer.from(JSON.stringify(metadataValue), "utf8");
  const sidecar = Buffer.from(JSON.stringify(statementValue), "utf8");
  const verify = (metadataInput, statementInput, files = outputFiles) =>
    verifyBuildkitMetadata(
      Buffer.from(JSON.stringify(metadataInput), "utf8"),
      Buffer.from(JSON.stringify(statementInput), "utf8"),
      build,
      source,
      dockerfile,
      files,
    );
  const result = verifyBuildkitMetadata(metadata, sidecar, build, source, dockerfile, outputFiles);
  assert.equal(result.buildRef, `${build.builder}/${build.builder}0/${"r".repeat(25)}`);
  assert.equal(result.metadataSha256, sha256(metadata));
  assert.equal(result.provenanceSidecarSha256, sha256(sidecar));
  assert.deepEqual(
    result.provenanceMaterials.map((entry) => entry.role),
    ["DOCKERFILE_FRONTEND", "DOCKERFILE_FRONTEND", "GO_BUILDER", "GO_BUILDER", "CONTEXT_ARCHIVE"],
  );
  assert.deepEqual(
    result.provenanceSubjects.map((entry) => entry.name),
    outputFiles.map((entry) => entry.path),
  );
  assert.equal(result.provenanceMaterials.at(-1).uri, "buildkit-session://context-archive");

  const hostile = [];
  const missingDuplicate = structuredClone(metadataValue);
  missingDuplicate["buildx.build.provenance"].materials.pop();
  hostile.push([missingDuplicate, statementValue, outputFiles]);
  const splitMaterial = structuredClone(statementValue);
  splitMaterial.predicate.buildDefinition.resolvedDependencies[0].digest.sha256 = "9".repeat(64);
  hostile.push([metadataValue, splitMaterial, outputFiles]);
  const splitInvocation = structuredClone(statementValue);
  splitInvocation.predicate.buildDefinition.externalParameters.request.args[
    "build-arg:SOURCE_COMMIT"
  ] = HEX_40_B;
  hostile.push([metadataValue, splitInvocation, outputFiles]);
  const splitBuildGraph = structuredClone(statementValue);
  splitBuildGraph.predicate.buildDefinition.internalParameters.buildConfig.llbDefinition[0].op = {
    attacker: true,
  };
  hostile.push([metadataValue, splitBuildGraph, outputFiles]);
  const splitBuildkitDetails = structuredClone(statementValue);
  splitBuildkitDetails.predicate.runDetails.metadata.buildkit_metadata.attacker = true;
  hostile.push([metadataValue, splitBuildkitDetails, outputFiles]);
  const wrongSubject = structuredClone(statementValue);
  wrongSubject.subject[0].digest.sha256 = "9".repeat(64);
  hostile.push([metadataValue, wrongSubject, outputFiles]);
  const driftedOutput = structuredClone(outputFiles);
  driftedOutput[0].sha256 = "9".repeat(64);
  hostile.push([metadataValue, statementValue, driftedOutput]);
  const injectedMetadata = structuredClone(metadataValue);
  injectedMetadata.attacker = true;
  hostile.push([injectedMetadata, statementValue, outputFiles]);
  const detachedContextMetadata = structuredClone(metadataValue);
  const detachedContextStatement = structuredClone(statementValue);
  detachedContextMetadata["buildx.build.provenance"].materials[4].uri =
    `http://buildkit-session/${"x".repeat(25)}`;
  detachedContextStatement.predicate.buildDefinition.resolvedDependencies[4].uri = `http://buildkit-session/${"x".repeat(25)}`;
  hostile.push([detachedContextMetadata, detachedContextStatement, outputFiles]);
  const sidecarSystemUsage = structuredClone(statementValue);
  sidecarSystemUsage.predicate.runDetails.metadata.buildkit_metadata.sysUsage = {};
  hostile.push([metadataValue, sidecarSystemUsage, outputFiles]);
  const sidecarResourceUsage = structuredClone(statementValue);
  sidecarResourceUsage.predicate.buildDefinition.internalParameters.buildConfig.llbDefinition[0].resourceUsage =
    {};
  hostile.push([metadataValue, sidecarResourceUsage, outputFiles]);
  const extraSourceMetadata = structuredClone(metadataValue);
  const extraSourceStatement = structuredClone(statementValue);
  extraSourceMetadata["buildx.build.provenance"].metadata[
    "https://mobyproject.org/buildkit@v1#metadata"
  ].source.infos.push(
    structuredClone(
      extraSourceMetadata["buildx.build.provenance"].metadata[
        "https://mobyproject.org/buildkit@v1#metadata"
      ].source.infos[0],
    ),
  );
  extraSourceStatement.predicate.runDetails.metadata.buildkit_metadata.source.infos.push(
    structuredClone(
      extraSourceStatement.predicate.runDetails.metadata.buildkit_metadata.source.infos[0],
    ),
  );
  hostile.push([extraSourceMetadata, extraSourceStatement, outputFiles]);
  const noncanonicalMetadata = structuredClone(metadataValue);
  const noncanonicalStatement = structuredClone(statementValue);
  noncanonicalMetadata["buildx.build.provenance"].metadata[
    "https://mobyproject.org/buildkit@v1#metadata"
  ].source.infos[0].data += "\n";
  noncanonicalStatement.predicate.runDetails.metadata.buildkit_metadata.source.infos[0].data +=
    "\n";
  hostile.push([noncanonicalMetadata, noncanonicalStatement, outputFiles]);
  const equalTimeMetadata = structuredClone(metadataValue);
  const equalTimeStatement = structuredClone(statementValue);
  equalTimeMetadata["buildx.build.provenance"].metadata.buildFinishedOn =
    equalTimeMetadata["buildx.build.provenance"].metadata.buildStartedOn;
  equalTimeStatement.predicate.runDetails.metadata.finishedOn =
    equalTimeStatement.predicate.runDetails.metadata.startedOn;
  hostile.push([equalTimeMetadata, equalTimeStatement, outputFiles]);
  const weakRef = structuredClone(metadataValue);
  weakRef["buildx.build.ref"] = `${build.builder}/attacker`;
  hostile.push([weakRef, statementValue, outputFiles]);
  const shortSessionMetadata = structuredClone(metadataValue);
  const shortSessionStatement = structuredClone(statementValue);
  const shortSessionUri = "http://buildkit-session/x";
  shortSessionMetadata["buildx.build.provenance"].invocation.configSource.uri = shortSessionUri;
  shortSessionMetadata["buildx.build.provenance"].invocation.parameters.root.configSource.uri =
    shortSessionUri;
  shortSessionMetadata["buildx.build.provenance"].materials[4].uri = shortSessionUri;
  shortSessionStatement.predicate.buildDefinition.externalParameters.configSource.uri =
    shortSessionUri;
  shortSessionStatement.predicate.buildDefinition.externalParameters.request.root.configSource.uri =
    shortSessionUri;
  shortSessionStatement.predicate.buildDefinition.resolvedDependencies[4].uri = shortSessionUri;
  hostile.push([shortSessionMetadata, shortSessionStatement, outputFiles]);
  for (const [metadataInput, statementInput, files] of hostile) {
    assert.throws(
      () => verify(metadataInput, statementInput, files),
      /AEN_(?:D1A_BUILDKIT_LINEAGE|RELEASE_SCHEMA)_INVALID/u,
    );
  }
});

test("independent build lineage rejects metadata or provenance replay", () => {
  const laneA = {
    lane: "A",
    outputSetSha256: "1".repeat(64),
    buildRef: "build-a/ref",
    metadataSha256: "2".repeat(64),
    provenanceSha256: "3".repeat(64),
    provenanceSidecarSha256: "4".repeat(64),
  };
  const laneB = {
    lane: "B",
    outputSetSha256: laneA.outputSetSha256,
    buildRef: "build-b/ref",
    metadataSha256: "5".repeat(64),
    provenanceSha256: "6".repeat(64),
    provenanceSidecarSha256: "7".repeat(64),
  };
  assert.deepEqual(verifyIndependentBuildLineage([laneA, laneB]), [laneA, laneB]);
  for (const field of [
    "buildRef",
    "metadataSha256",
    "provenanceSha256",
    "provenanceSidecarSha256",
  ]) {
    assert.throws(
      () => verifyIndependentBuildLineage([laneA, { ...laneB, [field]: laneA[field] }]),
      /AEN_D1A_BUILD_LINEAGE_REPLAY/u,
    );
  }
  assert.throws(
    () => verifyIndependentBuildLineage([laneA, { ...laneB, outputSetSha256: "8".repeat(64) }]),
    /AEN_D1A_BUILD_LINEAGE_REPLAY/u,
  );
  assert.throws(
    () => verifyIndependentBuildLineage([laneA, { ...laneB, provenanceSidecarSha256: undefined }]),
    /AEN_D1A_BUILD_LINEAGE_REPLAY/u,
  );
});

test("durable scanner execution rejects an old build-lineage receipt", () => {
  const current = "a".repeat(64);
  assert.equal(verifyDurableScannerBuildLineage(current, current), current);
  assert.throws(
    () => verifyDurableScannerBuildLineage("b".repeat(64), current),
    /AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID/u,
  );
  assert.throws(
    () => verifyDurableScannerBuildLineage(undefined, current),
    /AEN_D1A_SCANNER_EXECUTION_RECEIPT_INVALID/u,
  );
});

test("release contract exports only positive scanner evidence and raw identities", () => {
  const contract = JSON.parse(
    readFileSync(path.join(RELEASE_ROOT, "contracts/d1a-release-contract.v1.json"), "utf8"),
  );
  const required = new Set(contract.mandatoryEvidence);
  for (const filePath of [
    "build-a/provenance.json",
    "build-b/provenance.json",
    "binary.sbom.spdx.json",
    "license-closure.v1.json",
    "scanner-security-evidence.v1.json",
    "closed-scanner-evidence.v1.json",
    "scanner-execution.v1.json",
    "builder-image-acquisition.v1.json",
    "builder-image.sbom.v1.json",
    "builder-image-license-inventory.v1.json",
    "builder-image-advisory-closure.v1.json",
    "builder-image-closed-scanner-evidence.v1.json",
    "builder-image-scanner-capsule.v1.json",
    "builder-image-scanner-execution.v1.json",
    "invocation-builder-image-sbom.v1.json",
    "invocation-builder-image-advisory-scan.v1.json",
    "release-security-closure.v1.json",
  ]) {
    assert.equal(required.has(filePath), true, `${filePath} must be committed evidence`);
  }
  assert.equal(
    contract.mandatoryEvidence.some(
      (filePath) => filePath.startsWith("raw/") || path.posix.basename(filePath).startsWith("raw-"),
    ),
    false,
  );
  assert.equal(contract.evidenceRules.rawScannerOutputMustRemainOwnerPrivate, true);
  assert.equal(contract.evidenceRules.rawScannerOutputAllowedInCommittedEvidence, false);
  assert.equal(contract.evidenceRules.buildkitMetadataProvenancePredicateV02Required, true);
  assert.equal(contract.evidenceRules.localExporterProvenanceStatementV1Required, true);
  assert.equal(contract.evidenceRules.dualProvenanceSurfacesMustCrossBindExactly, true);
  assert.equal(
    contract.evidenceRules.provenanceMaterialMultiplicityMustBeTwoDockerfileTwoGoOneContext,
    true,
  );
  assert.equal(
    contract.evidenceRules.provenanceStatementSubjectsMustBijectivelyBindExactPayloadOutputCount,
    18,
  );
  assert.equal(contract.evidenceRules.provenanceSidecarExcludedFromDeterministicOutputSet, true);
  assert.equal(contract.evidenceRules.scannerRecaptureMustBindCompleteBuildLineage, true);
  assert.equal(contract.evidenceRules.scannerExecutionReceiptMustBindCompleteBuildLineage, true);
  assert.equal(
    contract.evidenceRules.committedScannerExecutionReceiptMustBindRawOutputIdentities,
    true,
  );
  for (const rule of [
    "builderImageSubjectMustBindProvenanceArchiveAndRegistryManifest",
    "builderImageScannerManifestMustBeIndependentlyDerivedFromArchive",
    "builderImageScannerExecutionMustBindExactReadOnlyArchiveAndDenyNetwork",
    "builderImageScannerExecutionMustBindCompleteBuildLineage",
    "builderImageScannerRawOutputIdentityMustBindStdoutAndStderr",
    "builderImageProjectionsMustBeRecomputedFromExactPrivateRawOutputs",
    "builderImageToolchainLicenseMustBindPinnedCapsule",
    "builderImageLicenseInputSetMustBindExactFinalFilesystem",
    "binaryAndBuilderSecurityDomainsMustCrossBind",
  ]) {
    assert.equal(contract.evidenceRules[rule], true, `${rule} must remain enabled`);
  }
  for (const rule of [
    "builderImageUnresolvedLicenseAllowedForActivation",
    "builderImageUnresolvedCriticalHighOrUnknownAdvisoryAllowedForActivation",
    "builderImageGlobalZeroAdvisoryClaimAllowed",
    "builderImageSingleSpdxExpressionClaimAllowed",
    "builderImageArtifactSpdxConjunctionClaimAllowed",
    "builderImageLegalConclusionAllowed",
    "builderImageDistributionAuthorizationAllowed",
    "rawBuilderImageScannerOutputAllowedInCommittedEvidence",
  ]) {
    assert.equal(contract.evidenceRules[rule], false, `${rule} must remain disabled`);
  }
  assert.equal(contract.evidenceRules.builderImageLicenseInputCountMustEqual, 35);
  assert.equal(contract.evidenceRules.builderImageLicenseInputBytesMustEqual, 67_124);
  assert.equal(
    contract.evidenceRules.builderImageLicenseInputSetSha256,
    "ae22947fda273c9c469a6b33ffbb68f234f1fc4100595b9b9c8dad5119f42f42",
  );
  assert.equal(
    contract.currentGaps.some((gap) =>
      gap.includes("exact pinned builder archive and raw registry manifest acquisition"),
    ),
    true,
  );
  const manifestSchema = JSON.parse(
    readFileSync(path.join(RELEASE_ROOT, "schemas/evidence-manifest.v1.schema.json"), "utf8"),
  );
  const manifestedPathCount = contract.mandatoryEvidence.length - 1;
  assert.equal(manifestedPathCount, 77);
  assert.equal(manifestSchema.properties.files.minItems, manifestedPathCount);
  assert.equal(manifestSchema.properties.files.maxItems, manifestedPathCount);
});

test("Git identities and raw tree entries are recomputed without trusting object names", () => {
  const blob = Buffer.from("hello\n", "utf8");
  const blobId = "ce013625030ba8dba906f756967f9e9ca394464a";
  assert.equal(gitObjectSha1("blob", blob), blobId);
  assert.notEqual(gitObjectSha1("blob", Buffer.from("hello", "utf8")), blobId);

  const treeBody = Buffer.concat([
    Buffer.from("100644 greeting.txt\0", "ascii"),
    Buffer.from(blobId, "hex"),
  ]);
  assert.deepEqual(parseGitTreeBody(treeBody), [
    { mode: "100644", name: "greeting.txt", object: blobId },
  ]);
  assert.match(gitObjectSha1("tree", treeBody), /^[a-f0-9]{40}$/u);
  assert.throws(
    () => parseGitTreeBody(Buffer.from("100644 broken\0", "binary")),
    /AEN_RELEASE_GIT_OBJECT_INVALID/u,
  );
});

test("worktree source mode does not mislabel an uncommitted candidate as HEAD", (t) => {
  const root = temporaryDirectory(t, "agng-aen-uncommitted-source-");
  execFileSync("git", ["init", "--quiet", root]);
  execFileSync("git", ["-C", root, "config", "user.name", "AEN portable fixture"]);
  execFileSync("git", ["-C", root, "config", "user.email", "aen-portable@invalid.local"]);
  put(root, "README.md", "base HEAD intentionally has no AEN source\n");
  execFileSync("git", ["-C", root, "add", "README.md"]);
  execFileSync("git", ["-C", root, "commit", "--quiet", "-m", "base"]);

  for (const entry of inventoryRegularFilesWithBodies(RELEASE_ROOT)) {
    put(root, `aen/release/${entry.path}`, entry.body, Number(entry.mode & 0o777n));
  }
  put(
    root,
    "aen/node/go.mod",
    [
      "module github.com/de0la0cruz/agng-corpus-architect/aen/node",
      "",
      "go 1.25.0",
      "",
      "toolchain go1.25.12",
      "",
      "require (",
      "\tgithub.com/cometbft/cometbft v1.0.1",
      "\tgithub.com/cometbft/cometbft/api v1.0.0",
      "\tgolang.org/x/sys v0.46.0",
      ")",
      "",
      "require (",
      "\tgolang.org/x/crypto v0.53.0 // indirect",
      "\tgolang.org/x/net v0.55.0 // indirect",
      "\tgoogle.golang.org/grpc v1.79.3 // indirect",
      ")",
      "",
    ].join("\n"),
  );
  put(
    root,
    "aen/node/go.sum",
    [
      "github.com/cometbft/cometbft v1.0.1 h1:fixture",
      "github.com/cometbft/cometbft/api v1.0.0 h1:fixture",
      "golang.org/x/crypto v0.53.0 h1:fixture",
      "golang.org/x/net v0.55.0 h1:fixture",
      "golang.org/x/sys v0.46.0 h1:fixture",
      "google.golang.org/grpc v1.79.3 h1:fixture",
      "",
    ].join("\n"),
  );
  put(root, "aen/node/cmd/aend/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-process-probe/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-provision/main.go", "package main\n\nfunc main() {}\n");
  const files = inventoryRegularFiles(path.join(root, "aen/node"));
  put(
    root,
    "aen/node/source-lock.v1.json",
    json({
      schemaVersion: 1,
      kind: "agng.aen.node.source-lock.v1",
      entrypointPackages: ["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"],
      sourceSetSha256: sourceSetDigest(files),
      files,
    }),
  );

  const candidate = verifySourceLock(root, { requireCommitted: false });
  assert.equal(candidate.status, "WORKTREE_SOURCE_BOUND_ONLY");
  assert.equal(Object.hasOwn(candidate, "sourceCommit"), false);
  assert.equal(Object.hasOwn(candidate, "sourceTree"), false);
  assert.match(candidate.repositoryHeadCommit, /^[a-f0-9]{40}$/u);
  assert.match(candidate.repositoryHeadTree, /^[a-f0-9]{40}$/u);
  assert.throws(() => verifySourceLock(root), /AEN_A2_SOURCE_NOT_COMMITTED/u);
});

test("source lock enforces exact direct and remediation module selections", (t) => {
  const root = temporaryDirectory(t, "agng-aen-module-contract-");
  execFileSync("git", ["init", "--quiet", root]);
  execFileSync("git", ["-C", root, "config", "user.name", "AEN portable fixture"]);
  execFileSync("git", ["-C", root, "config", "user.email", "aen-portable@invalid.local"]);
  put(root, "README.md", "base HEAD intentionally has no AEN source\n");
  execFileSync("git", ["-C", root, "add", "README.md"]);
  execFileSync("git", ["-C", root, "commit", "--quiet", "-m", "base"]);
  for (const entry of inventoryRegularFilesWithBodies(RELEASE_ROOT)) {
    put(root, `aen/release/${entry.path}`, entry.body, Number(entry.mode & 0o777n));
  }
  put(root, "aen/node/cmd/aend/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-process-probe/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-provision/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/go.sum", "module checksum evidence is nonempty\n");

  const validGoMod = [
    "module github.com/de0la0cruz/agng-corpus-architect/aen/node",
    "",
    "go 1.25.0",
    "",
    "toolchain go1.25.12",
    "",
    "require (",
    "\tgithub.com/cometbft/cometbft v1.0.1",
    "\tgithub.com/cometbft/cometbft/api v1.0.0",
    "\tgolang.org/x/sys v0.46.0",
    ")",
    "",
    "require (",
    "\tgolang.org/x/crypto v0.53.0 // indirect",
    "\tgolang.org/x/net v0.55.0 // indirect",
    "\tgoogle.golang.org/grpc v1.79.3 // indirect",
    ")",
    "",
  ].join("\n");
  const writeBoundModule = (goMod) => {
    put(root, "aen/node/go.mod", goMod);
    const files = inventoryRegularFiles(path.join(root, "aen/node")).filter(
      (entry) => entry.path !== "source-lock.v1.json",
    );
    put(
      root,
      "aen/node/source-lock.v1.json",
      json({
        schemaVersion: 1,
        kind: "agng.aen.node.source-lock.v1",
        entrypointPackages: ["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"],
        sourceSetSha256: sourceSetDigest(files),
        files,
      }),
    );
  };

  writeBoundModule(validGoMod);
  assert.doesNotThrow(() => verifySourceLock(root, { requireCommitted: false }));

  for (const [label, candidate] of [
    ["CometBFT", validGoMod.replace("cometbft v1.0.1", "cometbft v1.0.0")],
    ["CometBFT API", validGoMod.replace("\tgithub.com/cometbft/cometbft/api v1.0.0\n", "")],
    ["x/sys", validGoMod.replace("x/sys v0.46.0", "x/sys v0.45.0")],
    ["x/crypto", validGoMod.replace("x/crypto v0.53.0", "x/crypto v0.52.0")],
    ["x/net", validGoMod.replace("x/net v0.55.0", "x/net v0.54.0")],
    ["gRPC", validGoMod.replace("grpc v1.79.3", "grpc v1.79.2")],
    [
      "indirect remediation status",
      validGoMod.replace("x/crypto v0.53.0 // indirect", "x/crypto v0.53.0"),
    ],
    [
      "replacement",
      `${validGoMod}replace github.com/cometbft/cometbft => github.com/cometbft/cometbft v1.0.0\n`,
    ],
    ["exclusion", `${validGoMod}exclude github.com/cometbft/cometbft v0.38.0\n`],
  ]) {
    writeBoundModule(candidate);
    assert.throws(
      () => verifySourceLock(root, { requireCommitted: false }),
      /AEN_A2_GO_LOCK_INVALID/u,
      label,
    );
  }

  writeBoundModule(validGoMod);
  put(root, "aen/node/vendor/modules.txt", "vendored override\n");
  writeBoundModule(validGoMod);
  assert.throws(
    () => verifySourceLock(root, { requireCommitted: false }),
    /AEN_A2_GO_LOCK_INVALID/u,
  );
});

test("builder bootstrap and node image use closed deterministic projections", () => {
  const build = { lane: "A", builder: "agng-aen-d1a-a-fixture" };
  const projection = verifyBuildxInspect(
    Buffer.from(
      JSON.stringify({
        Current: false,
        Name: build.builder,
        Driver: "docker-container",
        LastActivity: "ignored-dynamic-field",
        Dynamic: false,
        Nodes: [
          {
            Name: `${build.builder}0`,
            Endpoint: "desktop-linux",
            DriverOpts: {
              image:
                "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783",
            },
            Status: "running",
            Version: "v0.31.2",
            Platforms: ["linux/arm64/v8", "linux/amd64"],
            Flags: ["--allow-insecure-entitlement=network.host"],
            GCPolicy: [],
            IDs: ["worker-a"],
            Labels: { "org.mobyproject.buildkit.worker.executor": "oci" },
          },
        ],
      }),
      "utf8",
    ),
    build,
  );
  assert.deepEqual(Object.keys(projection), ["name", "driver", "nodes"]);
  assert.deepEqual(projection.nodes[0].platforms, ["linux/amd64", "linux/arm64/v8"]);

  const node = {
    name: `/buildx_buildkit_${build.builder}0`,
    containerId: "5".repeat(64),
    imageId: "sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783",
    configuredImage:
      "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783",
  };
  assert.deepEqual(
    verifyBuilderNodeInspect(Buffer.from(JSON.stringify(node), "utf8"), build),
    node,
  );
  assert.throws(
    () =>
      verifyBuilderNodeInspect(
        Buffer.from(JSON.stringify({ ...node, configuredImage: "moby/buildkit:latest" }), "utf8"),
        build,
      ),
    /AEN_D1A_BUILDER_NODE_INVALID/u,
  );
});

test("Go 1.25.12 can build and use the deterministic build-ID helper", (t) => {
  const root = temporaryDirectory(t, "agng-aen-buildid-");
  const go = process.env.AEN_RELEASE_TEST_GO ?? "go";
  const hostEnvironment = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: root,
    GOCACHE: path.join(root, "go-cache"),
    GOENV: "off",
    GO111MODULE: "off",
    GOTOOLCHAIN: "local",
    GOPROXY: "off",
    GOSUMDB: "off",
    CGO_ENABLED: "0",
  };
  const darwinEnvironment = {
    ...hostEnvironment,
    GOOS: "darwin",
    GOARCH: "arm64",
  };
  const version = execFileSync(go, ["version"], {
    encoding: "utf8",
    env: hostEnvironment,
  }).trim();
  assert.match(version, /^go version go1\.25\.12 /u);

  const helper = path.join(root, "buildid");
  const withBuildId = path.join(root, "with-build-id");
  const withoutBuildId = path.join(root, "without-build-id");
  put(root, "main.go", "package main\n\nfunc main() {}\n");
  execFileSync(go, ["build", "-trimpath", "-ldflags=-buildid=", "-o", helper, "cmd/buildid"], {
    cwd: root,
    env: hostEnvironment,
  });
  execFileSync(go, ["build", "-buildvcs=false", "-trimpath", "-o", withBuildId, "main.go"], {
    cwd: root,
    env: darwinEnvironment,
  });
  execFileSync(
    go,
    [
      "build",
      "-buildvcs=false",
      "-trimpath",
      "-ldflags=-buildid=",
      "-o",
      withoutBuildId,
      "main.go",
    ],
    { cwd: root, env: darwinEnvironment },
  );
  assert.notEqual(
    execFileSync(helper, [withBuildId], { encoding: "utf8", env: hostEnvironment }).trim(),
    "",
  );
  assert.equal(
    execFileSync(helper, [withoutBuildId], { encoding: "utf8", env: hostEnvironment }),
    "\n",
  );
  assert.notEqual(readGoBuildIdFromMachO(readFileSync(withBuildId), "with-build-id"), "");
  assert.equal(readGoBuildIdFromMachO(readFileSync(withoutBuildId), "without-build-id"), "");
});

test.skip("owner-Mac source integration is exercised by release-owner-mac.integration.test.mjs", (t) => {
  const root = temporaryDirectory(t, "agng-aen-source-");
  for (const entry of inventoryRegularFilesWithBodies(RELEASE_ROOT)) {
    put(root, `aen/release/${entry.path}`, entry.body, Number(entry.mode & 0o777n));
  }
  put(
    root,
    "aen/node/go.mod",
    [
      "module github.com/de0la0cruz/agng-corpus-architect/aen/node",
      "",
      "go 1.25.0",
      "",
      "toolchain go1.25.12",
      "",
      "require (",
      "\tgithub.com/cometbft/cometbft v1.0.1",
      "\tgithub.com/cometbft/cometbft/api v1.0.0",
      "\tgolang.org/x/sys v0.46.0",
      ")",
      "",
      "require (",
      "\tgolang.org/x/crypto v0.53.0 // indirect",
      "\tgolang.org/x/net v0.55.0 // indirect",
      "\tgoogle.golang.org/grpc v1.79.3 // indirect",
      ")",
      "",
    ].join("\n"),
  );
  put(
    root,
    "aen/node/go.sum",
    [
      "github.com/cometbft/cometbft v1.0.1 h1:fixture",
      "github.com/cometbft/cometbft/api v1.0.0 h1:fixture",
      "golang.org/x/crypto v0.53.0 h1:fixture",
      "golang.org/x/net v0.55.0 h1:fixture",
      "golang.org/x/sys v0.46.0 h1:fixture",
      "google.golang.org/grpc v1.79.3 h1:fixture",
      "",
    ].join("\n"),
  );
  put(root, "aen/node/cmd/aend/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-process-probe/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-provision/main.go", "package main\n\nfunc main() {}\n");

  const nodeRoot = path.join(root, "aen/node");
  const files = inventoryRegularFiles(nodeRoot);
  put(
    root,
    "aen/node/source-lock.v1.json",
    json({
      schemaVersion: 1,
      kind: "agng.aen.node.source-lock.v1",
      entrypointPackages: ["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"],
      sourceSetSha256: sourceSetDigest(files),
      files,
    }),
  );

  execFileSync("git", ["init", "--quiet", root]);
  execFileSync("git", ["-C", root, "config", "user.name", "AEN fixture"]);
  execFileSync("git", ["-C", root, "config", "user.email", "aen-fixture@invalid.local"]);
  execFileSync("git", ["-C", root, "add", "aen"]);
  execFileSync("git", ["-C", root, "commit", "--quiet", "-m", "fixture"]);

  const result = verifySourceLock(root, { requireCommitted: false });
  assert.equal(result.status, "WORKTREE_SOURCE_BOUND_ONLY");
  assert.equal(result.sourceSetSha256, sourceSetDigest(files));

  const outputRoot = temporaryDirectory(t, "agng-aen-build-output-");
  const plan = planBuilds(root, outputRoot);
  assert.equal(plan.status, "PLAN_ONLY_NOT_EXECUTED");
  assert.equal(plan.builds.length, 2);
  assert.notEqual(plan.builds[0].builder, plan.builds[1].builder);
  assert.notEqual(plan.builds[0].output, plan.builds[1].output);
  assert.equal(plan.invariants.cacheSharingAllowed, false);
  assert.equal(plan.invariants.canonicalArchivePassedOnStdin, true);
  assert.equal(plan.invariants.ownerPrivateExecutorCopies, true);
  assert.equal(plan.invariants.activationAuthority, "NONE");
  assert.match(plan.invariants.buildkitImage, /^docker\.io\/moby\/buildkit@sha256:[a-f0-9]{64}$/u);
  for (const build of plan.builds) {
    for (const argv of [
      build.createArgv,
      build.bootstrapArgv,
      build.inventoryArgv,
      build.nodeInspectArgv,
      build.buildArgv,
      build.removeArgv,
    ]) {
      assert.deepEqual(argv.slice(1, 3), ["--context", "desktop-linux"]);
      assert.equal(argv[0], path.join(plan.outputRoot, "host-runtime/bin/docker"));
    }
    assert.equal(build.createArgv.includes(`image=${plan.invariants.buildkitImage}`), true);
    assert.deepEqual(build.nodeInspectArgv.slice(3, 5), ["container", "inspect"]);
    assert.equal(build.nodeInspectArgv.includes("--type"), false);
    assert.equal(build.buildArgv.includes("--provenance=mode=max,version=v1"), true);
    assert.equal(build.buildArgv.at(-1), "-");
    assert.equal(path.basename(build.archive), `context-${build.lane.toLowerCase()}.tar`);
  }

  const tampered = JSON.parse(JSON.stringify(plan));
  tampered.builds[0].buildArgv.splice(-1, 0, "--secret", "id=forbidden");
  assert.throws(() => assertBuildPlanCurrent(tampered, root), /AEN_D1A_BUILD_PLAN_TAMPERED/u);

  const receipt = materializeContexts(plan, root);
  assert.equal(receipt.status, "TWO_CLOSED_CONTEXTS_MATERIALIZED_NOT_BUILT");
  assert.equal(receipt.contexts.length, 2);
  assert.equal(receipt.contexts[0].contextSetSha256, receipt.contexts[1].contextSetSha256);
  assert.equal(receipt.contexts[0].archiveSha256, receipt.contexts[1].archiveSha256);
  assert.equal(receipt.contexts[0].archiveBytes, receipt.contexts[1].archiveBytes);
  assert.deepEqual(receipt.contexts[0].files, receipt.contexts[1].files);
  assert.equal(
    receipt.contexts.some((context) =>
      context.files.some(
        (entry) => entry.path === ".git" || entry.path === ".env" || entry.path.startsWith(".git/"),
      ),
    ),
    false,
  );

  const originalCommit = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const originalTree = execFileSync("git", ["-C", root, "rev-parse", "HEAD^{tree}"], {
    encoding: "utf8",
  }).trim();
  const replacementCommit = execFileSync("git", ["-C", root, "commit-tree", originalTree], {
    encoding: "utf8",
    input: "replacement fixture\n",
  }).trim();
  execFileSync("git", ["-C", root, "replace", originalCommit, replacementCommit]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_REPLACEMENT_FORBIDDEN/u);
  execFileSync("git", ["-C", root, "replace", "-d", originalCommit]);

  put(root, ".git/info/grafts", `${originalCommit}\n`);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_GRAFT_FORBIDDEN/u);
  rmSync(path.join(root, ".git/info/grafts"));

  const verifierPath = "aen/release/scripts/verify-source-lock.mjs";
  execFileSync("git", ["-C", root, "update-index", "--skip-worktree", verifierPath]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_INDEX_FLAGS_FORBIDDEN/u);
  execFileSync("git", ["-C", root, "update-index", "--no-skip-worktree", verifierPath]);
  execFileSync("git", ["-C", root, "update-index", "--assume-unchanged", verifierPath]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_INDEX_FLAGS_FORBIDDEN/u);
  execFileSync("git", ["-C", root, "update-index", "--no-assume-unchanged", verifierPath]);

  put(root, ".git/info/exclude", "aen/release/ignored-uncommitted.txt\n");
  put(root, "aen/release/ignored-uncommitted.txt", "must not escape the complete release gate\n");
  assert.throws(() => verifySourceLock(root), /AEN_A2_SOURCE_NOT_COMMITTED/u);
  rmSync(path.join(root, "aen/release/ignored-uncommitted.txt"));

  put(root, "aen/node/unlocked.go", "package aennode\n");
  assert.throws(
    () => verifySourceLock(root, { requireCommitted: false }),
    /AEN_A2_SOURCE_INVENTORY_MISMATCH/u,
  );
  assert.throws(() => assertBuildPlanCurrent(plan, root), /AEN_A2_SOURCE_INVENTORY_MISMATCH/u);
});

function scanner(kind, status, subjects, summary) {
  return {
    schemaVersion: 1,
    kind,
    status,
    scanner: {
      name: "fixture-scanner",
      version: "1.0.0",
      databaseIdentity: "sha256:fixture-database-snapshot",
    },
    subjects,
    summary,
    activationAuthority: "NONE",
  };
}

function buildRecord(buildId, isolationId, binaryBody, compilerOutputs) {
  const binaryDigest = sha256(binaryBody);
  return {
    schemaVersion: 1,
    kind: "agng.aen.d1a.build-record.v1",
    status: "BUILD_COMPLETED_EVIDENCE_ONLY",
    buildId,
    builderIsolationId: isolationId,
    sourceCommit: HEX_40_A,
    sourceTree: HEX_40_B,
    sourceSetSha256: HEX_64_A,
    builderPlatform: "linux/arm64/v8",
    runtimePlatform: "darwin/arm64",
    artifactKind: "NATIVE_MACH_O_BINARY",
    cgoEnabled: false,
    dependencyNetwork: "default",
    compileNetwork: "none",
    sharedCache: false,
    binarySha256: binaryDigest,
    binaryBytes: binaryBody.byteLength,
    goBuildIdSha256: sha256(compilerOutputs.goBuildId),
    goModulesSha256: sha256(compilerOutputs.goModules),
    goPackagesSha256: sha256(compilerOutputs.goPackages),
    goVersionMSha256: sha256(compilerOutputs.goVersionM),
    activationAuthority: "NONE",
  };
}

function createEvidenceFixture(t) {
  const root = temporaryDirectory(t, "agng-aen-evidence-");
  const binary = Buffer.alloc(64);
  binary.writeUInt32LE(0xfeedfacf, 0);
  binary.writeUInt32LE(0x0100000c, 4);
  binary.writeUInt32LE(0, 8);
  binary.writeUInt32LE(2, 12);
  const compilerOutputs = {
    goBuildId: Buffer.alloc(0),
    goModules: Buffer.from(
      '{"Path": "github.com/cometbft/cometbft", "Version": "v0.39.3"}\n',
      "utf8",
    ),
    goPackages: Buffer.from(
      '{"ImportPath": "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend"}\n',
      "utf8",
    ),
    goVersionM: Buffer.from(
      "path\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend\n" +
        "build\tCGO_ENABLED=0\n" +
        "build\tGOARCH=arm64\n" +
        "build\tGOOS=darwin\n",
      "utf8",
    ),
  };
  for (const lane of ["a", "b"]) {
    put(root, `build-${lane}/aend`, binary, 0o700);
    put(root, `build-${lane}/go-build-id.txt`, compilerOutputs.goBuildId);
    put(root, `build-${lane}/go-modules.json`, compilerOutputs.goModules);
    put(root, `build-${lane}/go-packages.json`, compilerOutputs.goPackages);
    put(root, `build-${lane}/go-version-m.txt`, compilerOutputs.goVersionM);
  }

  const sourceBinding = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.source-binding.v1",
    status: "CLEAN_COMMITTED_SOURCE_BOUND",
    sourceCommit: HEX_40_A,
    sourceTree: HEX_40_B,
    sourceSetSha256: HEX_64_A,
    sourceLockSha256: HEX_64_B,
    dockerfileSha256: HEX_64_C,
    releaseContractSha256: HEX_64_A,
    goModSha256: HEX_64_B,
    goSumSha256: HEX_64_C,
    builderPlatform: "linux/arm64/v8",
    runtimePlatform: "darwin/arm64",
    cgoEnabled: false,
    activationAuthority: "NONE",
  };
  const buildA = buildRecord("A", "isolated-builder-a", binary, compilerOutputs);
  const buildB = buildRecord("B", "isolated-builder-b", binary, compilerOutputs);
  put(root, "source-binding.v1.json", json(sourceBinding));
  put(root, "build-a.v1.json", json(buildA));
  put(root, "build-b.v1.json", json(buildB));
  put(
    root,
    "binary-comparison.v1.json",
    json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.binary-comparison.v1",
      status: "BYTE_IDENTICAL",
      buildAId: "A",
      buildBId: "B",
      binarySha256: buildA.binarySha256,
      binaryBytes: buildA.binaryBytes,
      goBuildIdSha256: buildA.goBuildIdSha256,
      goModulesSha256: buildA.goModulesSha256,
      goPackagesSha256: buildA.goPackagesSha256,
      goVersionMSha256: buildA.goVersionMSha256,
      activationAuthority: "NONE",
    }),
  );
  put(
    root,
    "binary.sbom.spdx.json",
    json({
      spdxVersion: "SPDX-2.3",
      dataLicense: "CC0-1.0",
      SPDXID: "SPDXRef-DOCUMENT",
      name: "aend-fixture",
      documentNamespace: "https://invalid.local/aend-fixture",
      packages: [
        {
          name: "aend-fixture",
          SPDXID: "SPDXRef-Package-aend",
          checksums: [{ algorithm: "SHA256", checksumValue: buildA.binarySha256 }],
        },
      ],
    }),
  );
  put(
    root,
    "license-closure.v1.json",
    json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.license-closure.v1",
      status: "COMPLETE_NO_UNRESOLVED_LICENSE",
      moduleCount: 1,
      unresolvedCount: 0,
      binarySha256: buildA.binarySha256,
      goModulesSha256: buildA.goModulesSha256,
      activationAuthority: "NONE",
    }),
  );
  put(
    root,
    "advisory-scan.v1.json",
    json(
      scanner(
        "agng.aen.d1a.advisory-scan.v1",
        "NO_UNRESOLVED_ACTIVATION_BLOCKERS",
        [
          { kind: "AEND_BINARY", sha256: buildA.binarySha256 },
          { kind: "GO_MODULE_GRAPH", sha256: buildA.goModulesSha256 },
        ],
        { criticalUnresolved: 0, highUnresolved: 0 },
      ),
    ),
  );
  put(
    root,
    "reachability-scan.v1.json",
    json(
      scanner(
        "agng.aen.d1a.reachability-scan.v1",
        "NO_REACHABLE_ACTIVATION_BLOCKERS",
        [
          { kind: "AEND_BINARY", sha256: buildA.binarySha256 },
          { kind: "GO_PACKAGE_GRAPH", sha256: buildA.goPackagesSha256 },
        ],
        { reachableBlockers: 0, unknownReachability: 0 },
      ),
    ),
  );
  put(
    root,
    "secret-scan.v1.json",
    json(
      scanner(
        "agng.aen.d1a.secret-scan.v1",
        "NO_DETECTED_SECRETS",
        [
          { kind: "AEND_BINARY", sha256: buildA.binarySha256 },
          { kind: "SOURCE_SET", sha256: sourceBinding.sourceSetSha256 },
        ],
        { detectedSecrets: 0 },
      ),
    ),
  );

  const inventory = inventoryRegularFiles(root).map((entry) => ({
    ...entry,
    kind: "FIXTURE_EVIDENCE",
  }));
  put(
    root,
    "evidence-manifest.v1.json",
    json({
      schemaVersion: 1,
      kind: "agng.aen.d1a.evidence-manifest.v1",
      status: "CLOSED_DIRECTORY_INVENTORY_EXCLUDING_SELF",
      releaseId: "fixture-release-v1",
      sourceCommit: HEX_40_A,
      sourceTree: HEX_40_B,
      sourceSetSha256: HEX_64_A,
      files: inventory,
      activationAuthority: "NONE_UNTIL_HIGHER_LEVEL_ATTESTATION",
    }),
  );
  return {
    root,
    sourceBinding,
    contract: {
      mandatoryEvidence: [...inventory.map((entry) => entry.path), "evidence-manifest.v1.json"],
    },
  };
}

test("a fabricated 64-byte Mach-O header cannot pass the binary gate", () => {
  const fake = Buffer.alloc(64);
  fake.writeUInt32LE(0xfeedfacf, 0);
  fake.writeUInt32LE(0x0100000c, 4);
  fake.writeUInt32LE(2, 12);
  assert.throws(
    () => verifyMachO(fake, { mode: 0o700n }, "fake-aend"),
    /AEN_D1A_BINARY_FORMAT_INVALID/u,
  );
});

test("evidence verifier rejects an unmanifested extra file", (t) => {
  const { root, contract } = createEvidenceFixture(t);
  put(root, "unexpected.txt", "not inventoried\n");
  assert.throws(
    () => verifyEvidenceInventory(root, contract.mandatoryEvidence),
    /AEN_D1A_EVIDENCE_INVENTORY_MISMATCH/u,
  );
});

const COMMITTED_SCANNER_FIXTURE_FILES = [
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
];

const PRIVATE_RAW_SCANNER_FIXTURE_FILES = [
  "raw-gitleaks.json",
  "raw-govuln.json",
  "raw-govuln-aen-process-probe.json",
  "raw-govuln-aen-provision.json",
  "raw-osv.json",
  "raw-syft-spdx.json",
  "raw-syft-aen-process-probe-spdx.json",
  "raw-syft-aen-provision-spdx.json",
];

function committedScannerCopyFixture(t, overrides = {}) {
  const privateRoot = temporaryDirectory(t, "agng-aen-private-scanner-result-");
  const captured = new Map();
  for (const filePath of COMMITTED_SCANNER_FIXTURE_FILES) {
    const body = Buffer.from(
      `${JSON.stringify(overrides[filePath] ?? { kind: filePath, activationAuthority: "NONE" })}\n`,
      "utf8",
    );
    put(privateRoot, filePath, body);
    captured.set(filePath, {
      path: filePath,
      body: Buffer.from(body),
      bytes: body.byteLength,
      sha256: sha256(body),
    });
  }
  for (const filePath of PRIVATE_RAW_SCANNER_FIXTURE_FILES) {
    put(privateRoot, filePath, `${JSON.stringify({ raw: filePath })}\n`);
  }
  return { privateRoot: realpathSync(privateRoot), captured };
}

test("committed scanner evidence rejects raw private outputs", (t) => {
  const { privateRoot, captured } = committedScannerCopyFixture(t);
  const body = Buffer.from("{}\n", "utf8");
  captured.set("raw/raw-osv.json", {
    path: "raw/raw-osv.json",
    body,
    bytes: body.byteLength,
    sha256: sha256(body),
  });
  assert.throws(
    () => verifyCommittedScannerProjectionCopies(captured, privateRoot),
    /AEN_D1A_COMMITTED_RAW_SCANNER_OUTPUT_FORBIDDEN/u,
  );
});

test("committed scanner evidence rejects missing and drifted positive projections", (t) => {
  const missing = committedScannerCopyFixture(t);
  missing.captured.delete("license-closure.v1.json");
  assert.throws(
    () => verifyCommittedScannerProjectionCopies(missing.captured, missing.privateRoot),
    /AEN_D1A_COMMITTED_SCANNER_PROJECTION_DRIFT/u,
  );

  const drifted = committedScannerCopyFixture(t);
  const body = Buffer.from('{"status":"DRIFTED"}\n', "utf8");
  drifted.captured.set("scanner-security-evidence.v1.json", {
    path: "scanner-security-evidence.v1.json",
    body,
    bytes: body.byteLength,
    sha256: sha256(body),
  });
  assert.throws(
    () => verifyCommittedScannerProjectionCopies(drifted.captured, drifted.privateRoot),
    /AEN_D1A_COMMITTED_SCANNER_PROJECTION_DRIFT/u,
  );
});

test("committed scanner evidence rejects owner-private path disclosure", (t) => {
  const fixture = committedScannerCopyFixture(t, {
    "scanner-security-evidence.v1.json": {
      status: "DRIFT_FREE_BUT_PRIVATE_PATH_PRESENT",
      database: "file:///Users/owner/private/scanner/db",
    },
  });
  assert.throws(
    () => verifyCommittedScannerProjectionCopies(fixture.captured, fixture.privateRoot),
    /AEN_D1A_COMMITTED_SCANNER_PATH_LEAK/u,
  );
});
