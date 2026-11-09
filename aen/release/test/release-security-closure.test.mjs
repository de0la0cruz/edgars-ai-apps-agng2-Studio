import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import test from "node:test";

import {
  BINARY_SECURITY_EVIDENCE_PATHS,
  BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
  deriveReleaseSecurityClosure,
  deriveReleaseSecurityClosureFromComponents,
  verifyReleaseSecurityClosure,
} from "../scripts/release-security-closure.mjs";
import { sha256 } from "../scripts/lib.mjs";

const structuredClone = globalThis.structuredClone;

const sha = (character) => character.repeat(64);
const evidence = (paths, offset) =>
  paths.map((path, index) => ({
    path,
    bytes: index + 1,
    sha256: (offset + index).toString(16).padStart(64, "0"),
  }));

function fixture() {
  return {
    source: {
      sourceCommit: "a".repeat(40),
      sourceTree: "b".repeat(40),
      sourceSetSha256: sha("c"),
    },
    build: {
      binarySha256: sha("d"),
      buildLineageSha256: sha("e"),
      buildPlanSha256: sha("f"),
      builderImageArchiveBindingSha256: sha("1"),
      builderImageSubjectSha256: sha("2"),
    },
    scannerPolicySha256: sha("3"),
    databases: {
      alpinePolicyAdoptionSha256: sha("4"),
      alpineReviewSha256: sha("5"),
      goVulnerabilityArchiveSha256: sha("6"),
      goVulnerabilityTreeSha256: sha("7"),
      osvAlpineArchiveSha256: sha("8"),
      osvGoArchiveSha256: sha("9"),
    },
    binaryEvidence: evidence(BINARY_SECURITY_EVIDENCE_PATHS, 16),
    builderImageEvidence: evidence(BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS, 32),
    closure: {
      binaryUnresolvedLicenseCount: 0,
      builderUnresolvedLicenseCount: 0,
      binaryBlockedFindingCount: 0,
      builderBlockedFindingCount: 0,
      binaryDetectedSecretCount: 0,
      globalZeroAdvisoryClaim: false,
      rawOutputsPublished: false,
    },
  };
}

test("release security closure cross-binds exact binary and builder evidence", () => {
  const input = fixture();
  const candidate = deriveReleaseSecurityClosure(input);
  assert.equal(candidate.status, "BINARY_AND_BUILDER_SECURITY_DOMAINS_CROSS_BOUND_NON_ACTIVATING");
  assert.match(candidate.releaseSecurityClosureSha256, /^[a-f0-9]{64}$/u);
  assert.equal(candidate.activationAuthority, "NONE");
  assert.deepEqual(verifyReleaseSecurityClosure(candidate, input), candidate);
});

test("release security closure rejects cross-release replay and path substitution", () => {
  const input = fixture();
  const candidate = deriveReleaseSecurityClosure(input);
  const replay = fixture();
  replay.build.buildLineageSha256 = sha("a");
  assert.throws(
    () => verifyReleaseSecurityClosure(candidate, replay),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
  const substituted = fixture();
  substituted.builderImageEvidence[0] = {
    ...substituted.builderImageEvidence[0],
    path: "binary.sbom.spdx.json",
  };
  assert.throws(
    () => deriveReleaseSecurityClosure(substituted),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
});

test("release security closure rejects every unresolved or overbroad disposition", () => {
  for (const key of [
    "binaryUnresolvedLicenseCount",
    "builderUnresolvedLicenseCount",
    "binaryBlockedFindingCount",
    "builderBlockedFindingCount",
    "binaryDetectedSecretCount",
  ]) {
    const input = fixture();
    input.closure[key] = 1;
    assert.throws(
      () => deriveReleaseSecurityClosure(input),
      /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
    );
  }
  for (const key of ["globalZeroAdvisoryClaim", "rawOutputsPublished"]) {
    const input = fixture();
    input.closure[key] = true;
    assert.throws(
      () => deriveReleaseSecurityClosure(input),
      /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
    );
  }
});

test("release security closure rejects duplicate evidence identities and review/adoption collapse", () => {
  const duplicate = fixture();
  duplicate.binaryEvidence[1] = {
    ...duplicate.binaryEvidence[1],
    sha256: duplicate.binaryEvidence[0].sha256,
  };
  assert.throws(
    () => deriveReleaseSecurityClosure(duplicate),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
  const crossDomainDuplicate = fixture();
  crossDomainDuplicate.builderImageEvidence[0] = {
    ...crossDomainDuplicate.builderImageEvidence[0],
    sha256: crossDomainDuplicate.binaryEvidence[0].sha256,
  };
  assert.throws(
    () => deriveReleaseSecurityClosure(crossDomainDuplicate),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
  const collapsed = fixture();
  collapsed.databases.alpinePolicyAdoptionSha256 = collapsed.databases.alpineReviewSha256;
  assert.throws(
    () => deriveReleaseSecurityClosure(collapsed),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
});

test("release security closure rejects candidate drift", () => {
  const input = fixture();
  const candidate = structuredClone(deriveReleaseSecurityClosure(input));
  candidate.runtimeAuthority = "LOCAL_DEVNET";
  assert.throws(
    () => verifyReleaseSecurityClosure(candidate, input),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
});

function componentFixture() {
  const captured = new Map();
  const put = (filePath, value) => {
    const body = Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
    const entry = { path: filePath, body, bytes: body.byteLength, sha256: sha256(body) };
    captured.set(filePath, entry);
    return entry;
  };
  for (const filePath of [
    ...BINARY_SECURITY_EVIDENCE_PATHS,
    ...BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS,
  ]) {
    put(filePath, { kind: filePath, activationAuthority: "NONE" });
  }
  const sourceBinding = put("source-binding.v1.json", {
    sourceCommit: "a".repeat(40),
    sourceTree: "b".repeat(40),
    sourceSetSha256: sha("c"),
    scannerPolicySha256: sha("3"),
  });
  const buildPlan = put("build-plan.v1.json", { kind: "fixture-build-plan" });
  put("build-a.v1.json", { binarySha256: sha("d") });
  put("scanner-execution.v1.json", { buildLineageSha256: sha("e") });
  const adoptionSha = sha("4");
  const reviewSha = sha("5");
  put("closed-scanner-evidence.v1.json", {
    receipts: {
      osvAlpinePolicyAdoption: { bytes: 100, sha256: adoptionSha },
      osvAlpineReview: { bytes: 101, sha256: reviewSha },
    },
  });
  put("license-closure.v1.json", { unresolvedCount: 0 });
  put("scanner-security-evidence.v1.json", {
    databases: {
      osv: { archive: { sha256: sha("9") } },
      govuln: {
        archive: { sha256: sha("6") },
        tree: { sourceSetSha256: sha("7") },
      },
    },
    secretScan: { projection: { findingCount: 0 } },
  });
  const publicByPath = Object.fromEntries(
    BUILDER_IMAGE_SECURITY_EVIDENCE_PATHS.map((filePath) => [filePath, captured.get(filePath)]),
  );
  const builderVerification = {
    activationAuthority: "NONE",
    publicByPath,
    acquisition: {
      value: {
        activationAuthority: "NONE",
        sourceBindingSha256: sourceBinding.sha256,
        buildPlanSha256: buildPlan.sha256,
        buildLineageSha256: sha("e"),
        builderImageSubjectSha256: sha("2"),
        archiveEvidence: { imageBindingSha256: sha("1") },
      },
    },
    archiveEvidence: {
      builderImageSubjectSha256: sha("2"),
      imageBindingSha256: sha("1"),
    },
    evidence: {
      activationAuthority: "NONE",
      buildLineageSha256: sha("e"),
      databases: {
        go: { sha256: sha("9") },
        alpine: { sha256: sha("8") },
      },
      projectionDocuments: {
        syft: {
          licenseCoverage: {
            unresolvedPackageLicenseObservationCount: 0,
            unresolvedToolchainObservationCount: 0,
          },
        },
        osv: { findings: [] },
      },
    },
    databases: {
      go: { sha256: sha("9") },
      alpine: { sha256: sha("8") },
    },
    databasePolicyAdoption: {
      sha256: adoptionSha,
      value: {
        candidateReview: { sha256: reviewSha },
        globalZeroAdvisoryClaim: false,
        activationAuthority: "NONE",
      },
    },
  };
  return { captured, builderVerification };
}

test("component derivation admits only one byte-bound binary and builder run", () => {
  const components = componentFixture();
  const closure = deriveReleaseSecurityClosureFromComponents(components);
  assert.equal(closure.status, "BINARY_AND_BUILDER_SECURITY_DOMAINS_CROSS_BOUND_NON_ACTIVATING");
  const replay = componentFixture();
  replay.builderVerification.acquisition.value.buildLineageSha256 = sha("f");
  assert.throws(
    () => deriveReleaseSecurityClosureFromComponents(replay),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
  const drift = componentFixture();
  drift.builderVerification.publicByPath["builder-image.sbom.v1.json"] = {
    ...drift.builderVerification.publicByPath["builder-image.sbom.v1.json"],
    body: Buffer.from("{}\n", "utf8"),
  };
  assert.throws(
    () => deriveReleaseSecurityClosureFromComponents(drift),
    /AEN_D1A_RELEASE_SECURITY_CLOSURE_INVALID/u,
  );
});
