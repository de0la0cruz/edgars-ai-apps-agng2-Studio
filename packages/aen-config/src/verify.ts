import {
  AEN_DEVNET_LABEL,
  AEN_LOCAL_CLAIM,
  AEN_LOCAL_DISPLAY_LABEL,
  allocationClassSchema,
} from "./schemas.js";
import {
  AEN_A1_BUILD_POLICY_PATHS,
  AEN_A1_EVIDENCE_PATHS,
  AEN_MANIFEST_INVENTORY_PATHS,
  AEN_MANIFEST_DIRECTORY_PATHS,
  AEN_MANIFEST_PATHS,
  type AenManifestBundle,
  type AenManifestEvidence,
} from "./manifests.js";
import { assertAen, type AenVerificationErrorCode } from "./errors.js";

const REQUIRED_STACK_UPSTREAM = {
  release: "v0.7.0",
  commit: "f4ab9a3e3fbe353468327d5cacda94b33b41ed11",
  tree: "b92397783999d67d210c7577498fa4cffce9fe5b",
} as const;

const REQUIRED_RATCHET_INSTRUCTIONS = {
  parent: "06da620ee6e93f6f76e9ca1cf4feb8f5ea82997e2b5e64db5b81c23e5b190546",
  addendum: "6c52268ed086d987a544eda6b7c1b7ed9deebc7b3eb50b7d8cae23481be99d42",
} as const;

const REQUIRED_LOCK_IDENTITIES = {
  baselineCommit: "317276acc64276da9a688213591de5f36a1acac5",
  historical: "e993a2bfca0b0e363a4cfe7bafbc3dcd80ebdb52d2b941d8bd81317e56aec7de",
  historicalBytes: 493_776,
  current: "c28129f1c2ae5b21350ac0fdcc954e6983e336ffe6005739d1288c88fc745faf",
  currentBytes: 493_877,
} as const;

const REQUIRED_SOURCE_ACQUISITIONS = [
  {
    identity: "CURRENT_OBSERVED_CODELOAD_TAG_ARCHIVE",
    locator: "https://codeload.github.com/cosmos/evm/tar.gz/refs/tags/v0.7.0",
    reproductionCommand: null,
    sha256: "cfa98e8715db1108ef2c58359d2a0814049136d54681e876235fd4a4c4a7caa1",
    bytes: 5_384_362,
    reproducibility: "SINGLE_OBSERVATION_NOT_REPRODUCIBILITY_PROOF",
    trustedForBuild: false,
    disposition: "OBSERVED_CURRENT_CODELOAD_NOT_BUILD_AUTHORITY",
  },
  {
    identity: "DETERMINISTIC_GIT_ARCHIVE",
    locator: "git+https://github.com/cosmos/evm#f4ab9a3e3fbe353468327d5cacda94b33b41ed11",
    reproductionCommand:
      "git -C $SOURCE_DIR archive --format=tar.gz --prefix=cosmos-evm-v0.7.0/ f4ab9a3e3fbe353468327d5cacda94b33b41ed11 > cosmos-evm-v0.7.0.tar.gz",
    sha256: "7b6d27609679749510546bdb637ea3ecfa9edf282e842ccb1bbb06c0d050d2d2",
    bytes: 5_386_624,
    reproducibility: "THREE_BYTE_IDENTICAL_ARCHIVE_RUNS",
    trustedForBuild: true,
    disposition: "TRUSTED_REPRODUCIBLE_BUILD_SOURCE",
  },
  {
    identity: "PRIOR_PACKAGING_OBSERVATION",
    locator: "https://codeload.github.com/cosmos/evm/tar.gz/refs/tags/v0.7.0",
    reproductionCommand: null,
    sha256: "28726510565700a2cf857c3daef6c9f9d25dfe07533661a57c39a3993ccf64de",
    bytes: null,
    reproducibility: "HISTORICAL_BYTES_NOT_REPRODUCED",
    trustedForBuild: false,
    disposition: "HISTORICAL_UNREPRODUCED_SUPERSEDED_PACKAGING_OBSERVATION",
  },
] as const;

const REQUIRED_GO_TOOLCHAIN = {
  version: "1.25.12",
  imageRepository: "docker.io/library/golang",
  imageTag: "1.25.12-alpine",
  imageVersionAnnotation: "1.25.12-alpine3.24",
  platform: "linux/arm64/v8",
  imageIndexSha256: "56961d79ea8129efddcc0b8643fd8a5416b4e6228cfd477e3fd61deb2672c587",
  platformManifestSha256: "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777",
  officialImagesRevision: "294097713ad2eaf9ee4c5e9dc57e040ac4b402d6",
  arm64BaseManifestSha256: "e7a1a92a5bfeee40966aea60f0796b0e7917cc35591542701834f03a68fa3d18",
} as const;

const REQUIRED_REJECTED_BOOKWORM_TOOLCHAIN = {
  imageIndexSha256: "ea341baa9bd5ba6784f6d7161ace70544349a6242d54d34a0fbfd2c4d51c9d58",
  platformManifestSha256: "43ac7bf28ec749959ecd79550d08b800506ce1b47743d20486a854107358256d",
  baseManifestSha256: "adc99e0a8a54d56743fdc04ed201ce0e4f0b79f1126f9ff71f95edb82034b4af",
} as const;

const REQUIRED_A1_BUILD_POLICY = [
  {
    path: "aen/build/Dockerfile.a1-toolchain",
    kind: "BASE_TOOLCHAIN_DOCKERFILE",
    bytes: 1_360,
    sha256: "c00b71ffe2e54e225d08b32eee577fbde6a58ceb18661218046c76df6bc9db75",
  },
  {
    path: "aen/build/README.md",
    kind: "BUILD_POLICY_DOCUMENT",
    bytes: 3_574,
    sha256: "39dbe62cbda5b778f99f8ddc5f04a3dfa3887c7a242a3d8c5735f6b399e9b6b0",
  },
] as const;

const REQUIRED_A1_EVIDENCE = [
  {
    path: "aen/evidence/a1/policy-pin-v1/build-image.sbom.cdx.json.gz",
    kind: "BUILD_IMAGE_SBOM",
    mediaType: "application/vnd.cyclonedx+json+gzip",
    bytes: 7_773,
    sha256: "34f98b538effe55dd162bf8dec8b722d1b135a568d64d1037782a4ead3f28c96",
    generator: { name: "docker-scout", version: "1.23.1" },
    subject: {
      identity: "GO_BUILD_IMAGE_LINUX_ARM64_V8",
      digestAlgorithm: "SHA256",
      digest: "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/builder-security-summary.v1.json",
    kind: "BUILDER_SECURITY_SUMMARY",
    mediaType: "application/json",
    bytes: 5_643,
    sha256: "7c8250ac641775e9e8a391fc477c0093dea1228bb2682592cce0dbc4d579f823",
    generator: { name: "docker-scout-projection", version: "1.23.1" },
    subject: {
      identity: "GO_BUILD_IMAGE_LINUX_ARM64_V8",
      digestAlgorithm: "SHA256",
      digest: "6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/evidence-manifest.v1.json",
    kind: "EVIDENCE_MANIFEST",
    mediaType: "application/json",
    bytes: 3_191,
    sha256: "ab9660751ea3a1de15ec34d4e88d9b117135447652bdcaf9aa475b3327d6eaad",
    generator: { name: "a1-policy-evidence-workflow", version: "1" },
    subject: {
      identity: "A1_POLICY_EVIDENCE_SET",
      digestAlgorithm: "SHA256",
      digest: "ab9660751ea3a1de15ec34d4e88d9b117135447652bdcaf9aa475b3327d6eaad",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/license-summary.v1.json",
    kind: "LICENSE_INVENTORY",
    mediaType: "application/json",
    bytes: 3_191,
    sha256: "870c8ed70a8fa14a7c1783af1d34cfa502bad0c1753e2546ac8944514a5f4876",
    generator: { name: "a1-license-projection", version: "1" },
    subject: {
      identity: "COSMOS_EVM_SOURCE_TREE",
      digestAlgorithm: "GIT_SHA1",
      digest: "b92397783999d67d210c7577498fa4cffce9fe5b",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/reproducibility-receipt.v1.json",
    kind: "REPRODUCIBILITY_RECEIPT",
    mediaType: "application/json",
    bytes: 3_905,
    sha256: "a395f36f9f6a638b78abc857f25944259b6bc2b3ce3975477eaadfa89550fa00",
    generator: { name: "a1-policy-evidence-workflow", version: "1" },
    subject: {
      identity: "COSMOS_EVM_DETERMINISTIC_SOURCE_ARCHIVE",
      digestAlgorithm: "SHA256",
      digest: "7b6d27609679749510546bdb637ea3ecfa9edf282e842ccb1bbb06c0d050d2d2",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/source-acquisition-receipt.v1.json",
    kind: "SOURCE_ACQUISITION_RECEIPT",
    mediaType: "application/json",
    bytes: 2_736,
    sha256: "96ea44e8b1d13c3a863aff9e40bc371250a76bfebb8517c4ba8ee16b4de938b5",
    generator: { name: "git-archive-reconciliation", version: "2.50.1" },
    subject: {
      identity: "COSMOS_EVM_SOURCE_TREE",
      digestAlgorithm: "GIT_SHA1",
      digest: "b92397783999d67d210c7577498fa4cffce9fe5b",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/source-security-summary.v1.json",
    kind: "SOURCE_SECURITY_SUMMARY",
    mediaType: "application/json",
    bytes: 7_319,
    sha256: "9e3925bb89e3e8aba10b8285bc29079d1583f733328eda0a9238c90e16887592",
    generator: { name: "docker-scout-projection", version: "1.23.1" },
    subject: {
      identity: "COSMOS_EVM_SOURCE_TREE",
      digestAlgorithm: "GIT_SHA1",
      digest: "b92397783999d67d210c7577498fa4cffce9fe5b",
    },
  },
  {
    path: "aen/evidence/a1/policy-pin-v1/upstream-source.sbom.spdx.json.gz",
    kind: "UPSTREAM_SOURCE_SBOM",
    mediaType: "application/spdx+json+gzip",
    bytes: 191_400,
    sha256: "c8d3063228497d493d53fd912f96855e5b66e2cc833406474be47e323a0e82e8",
    generator: { name: "docker-scout", version: "1.23.1" },
    subject: {
      identity: "COSMOS_EVM_SOURCE_TREE",
      digestAlgorithm: "GIT_SHA1",
      digest: "b92397783999d67d210c7577498fa4cffce9fe5b",
    },
  },
] as const;

const REQUIRED_DEPENDENCIES = {
  "Cosmos EVM": {
    version: "v0.7.0",
    source: "https://github.com/cosmos/evm/releases/tag/v0.7.0",
    commit: "f4ab9a3e3fbe353468327d5cacda94b33b41ed11",
    licenseSpdx: "Apache-2.0",
  },
  "Cosmos SDK": {
    version: "v0.54.3",
    source: "https://github.com/cosmos/cosmos-sdk/releases/tag/v0.54.3",
    commit: "046046a6731ddc00bca29193f5f0529d7017b3e3",
    licenseSpdx: "Apache-2.0",
  },
  CometBFT: {
    version: "v0.39.3",
    source: "https://github.com/cometbft/cometbft/releases/tag/v0.39.3",
    commit: "49b82838fcca442b2445f76605c101609ed04130",
    licenseSpdx: "Apache-2.0",
  },
  "Cosmos go-ethereum fork": {
    version: "v1.17.2-cosmos-0",
    source: "https://github.com/cosmos/go-ethereum/releases/tag/v1.17.2-cosmos-0",
    commit: "d99d6fa2c8d98b7cd653de4a9386d2da3db8f25c",
    licenseSpdx: "LGPL-3.0-only AND GPL-3.0-only",
  },
} as const;

const REQUIRED_CLOUD_LESSONS = {
  VERSIONED_SAFE_BASELINE_AND_ROLLBACK_REHEARSAL: {
    lifecycle: "IMPLEMENTED_NOT_LIVE",
    category: "TRANSFERABLE_CONTROL",
  },
  ENVIRONMENT_DELETION_IS_NOT_CREDENTIAL_REVOCATION: {
    lifecycle: "LIVE_VERIFIED",
    category: "TRANSFERABLE_CONTROL",
  },
  LITERAL_FUNCTION_METADATA_AND_PROVIDER_MANIFEST_PARITY: {
    lifecycle: "IMPLEMENTED_NOT_LIVE",
    category: "CLOUD_SPECIFIC_DEFERRED",
  },
  PROVIDER_GENERATED_SKEW_CONFIGURATION: {
    lifecycle: "IMPLEMENTED_NOT_LIVE",
    category: "CLOUD_SPECIFIC_DEFERRED",
  },
  ALLOWLISTED_PROVIDER_RESPONSE_PROJECTION: {
    lifecycle: "IMPLEMENTED_NOT_LIVE",
    category: "CLOUD_SPECIFIC_DEFERRED",
  },
  PERSISTENT_WORKLOAD_TOPOLOGY_EXCLUSION: {
    lifecycle: "IMPLEMENTED_NOT_LIVE",
    category: "TRANSFERABLE_CONTROL",
  },
  LIVE_RATCHET_BATCH_SIZE_AND_PROXY_LAPSE: {
    lifecycle: "LIVE_VERIFIED",
    category: "TRANSFERABLE_CONTROL",
  },
} as const;

const REQUIRED_BLOCKCHAIN_INSTRUCTION_STACK = [
  {
    precedence: 1,
    identity: "Sacred Input Derivative Artifact Dual Ledger Parallel Integration v1",
    sha256: "de5f746685e821ccc0e8dd999974497448b66a559f0efb583a1cb87133f6af4c",
  },
  {
    precedence: 2,
    identity: "Derivative Rhizomic Index Library Addendum v1",
    sha256: "7adb580596bb917b34448cef21e868df7a2ad07f27649e6387ffae5b2d0500cc",
  },
  {
    precedence: 3,
    identity: "STARK and Architecture Completion Addendum v1",
    sha256: "8fb73cf16b8d33905cb71a55f480f4c9705043c37eb732a537f8c97be2892251",
  },
  {
    precedence: 4,
    identity: "PoS and Tokenomics Architecture Addendum v1",
    sha256: "08e9a80aafc3d767d195cb7ef8e9bf7243c1656e05ae680856eb45f8e23f02f3",
  },
  {
    precedence: 5,
    identity: "Sovereign Devnet Wallet DEX Typed Assets and On-Chain Art Addendum v1",
    sha256: "837e565169fcf50ba75e1776b363bcd6e5bdeda5fc00db6118a1ec0ec0a90572",
  },
] as const;

const REQUIRED_RESOURCE_ALLOCATION_CORRECTION_SHA256 =
  "99b4e9afee1fbcae190e0ed72076e53d0c73284e40cabc62cf76420348e78166";

const REQUIRED_STARK_STATEMENT_INPUT_POLICIES = {
  AGNG_PUBLIC_MINT_STRUCTURAL_COMPLIANCE_V1: "DECLASSIFIED_PUBLIC_ARTIFACT",
  AGNG_SUPPLY_TRANSITION_V1: "PUBLIC_AEN_CHAIN_STATE",
  AGNG_MARKET_BATCH_SETTLEMENT_V1: "PUBLIC_AEN_CHAIN_STATE",
  AGNG_AEN_GENESIS_RECONCILIATION_V1: "PUBLIC_AEN_CHAIN_STATE",
  AGNG_AEN_AMM_ARITHMETIC_V1: "PUBLIC_AEN_CHAIN_STATE",
  AGNG_AEN_ARTIFACT_CHUNK_ROOT_V1: "DECLASSIFIED_PUBLIC_ARTIFACT",
} as const;

const REQUIRED_DENIED_MODULES = ["authz", "feegrant", "ibc", "ibc-transfer"];
const REQUIRED_DENIED_PRECOMPILES = ["ics02", "ics20", "callbacks"];
const REQUIRED_ENDPOINT_KINDS = [
  "comet_rpc",
  "p2p",
  "rest",
  "grpc",
  "evm_http",
  "evm_ws",
  "metrics",
] as const;

function assert(
  condition: boolean,
  message: string,
  code: AenVerificationErrorCode = "AEN_MANIFEST_INVARIANT_FAILED",
): asserts condition {
  assertAen(condition, code, `AEN manifest invariant failed: ${message}`);
}

function assertUnique(
  values: readonly (string | number)[],
  label: string,
  code: AenVerificationErrorCode = "AEN_MANIFEST_INVARIANT_FAILED",
): void {
  assert(new Set(values).size === values.length, `${label} must not contain duplicates`, code);
}

export function verifyAenManifestBundle(bundle: AenManifestBundle): void {
  assert(
    bundle.checkpoint.baselineCommit === REQUIRED_LOCK_IDENTITIES.baselineCommit,
    "A0 baseline commit mismatch",
  );
  assert(
    bundle.checkpoint.pnpmLockSha256 === REQUIRED_LOCK_IDENTITIES.historical &&
      bundle.checkpoint.pnpmLockIdentity === "HISTORICAL_PRE_AEN_BASELINE_ONLY" &&
      bundle.checkpoint.currentReleasePnpmLockSha256 === REQUIRED_LOCK_IDENTITIES.current &&
      bundle.buildToolchain.lockfiles.historicalBaseline.repositoryCommit ===
        REQUIRED_LOCK_IDENTITIES.baselineCommit &&
      bundle.buildToolchain.lockfiles.historicalBaseline.sha256 ===
        REQUIRED_LOCK_IDENTITIES.historical &&
      bundle.buildToolchain.lockfiles.historicalBaseline.bytes ===
        REQUIRED_LOCK_IDENTITIES.historicalBytes &&
      bundle.buildToolchain.lockfiles.currentRelease.sha256 === REQUIRED_LOCK_IDENTITIES.current &&
      bundle.buildToolchain.lockfiles.currentRelease.bytes ===
        REQUIRED_LOCK_IDENTITIES.currentBytes &&
      bundle.buildToolchain.lockfiles.identitiesDistinct,
    "historical baseline and current release lock identities must remain exact and distinct",
    "AEN_LOCK_IDENTITY_MISMATCH",
  );
  assert(
    bundle.deploymentRatchet.instruction.parent.sha256 === REQUIRED_RATCHET_INSTRUCTIONS.parent &&
      bundle.deploymentRatchet.instruction.addendum.sha256 ===
        REQUIRED_RATCHET_INSTRUCTIONS.addendum &&
      bundle.deploymentRatchet.instruction.addendum.reviewedParentSha256 ===
        REQUIRED_RATCHET_INSTRUCTIONS.parent &&
      bundle.deploymentRatchet.instruction.precedence === "ADDENDUM_NARROWLY_CORRECTS_PARENT",
    "the parent and narrowly correcting addendum identities must remain exact",
    "AEN_RATCHET_IDENTITY_MISMATCH",
  );
  assert(
    bundle.deploymentRatchet.observedState.aen ===
      "A1_POLICY_PIN_PARTIAL_IMPLEMENTED_NOT_RUNNABLE" &&
      bundle.deploymentRatchet.observedState.d0.milestone === "LIVE_PROXY_UNPRIVILEGED" &&
      bundle.deploymentRatchet.observedState.d0.evidence === "LIVE_VERIFIED" &&
      bundle.deploymentRatchet.observedState.d0.lessonState === "OPEN" &&
      bundle.deploymentRatchet.observedState.d1a === "NOT_DEPLOYED" &&
      bundle.deploymentRatchet.observedState.d1 === "NOT_DEPLOYED" &&
      bundle.deploymentRatchet.observedState.i1 === "NOT_DEPLOYED" &&
      bundle.deploymentRatchet.observedState.d2 === "NOT_DEPLOYED" &&
      !bundle.deploymentRatchet.executionBoundary.nodeMayLaunchFromA1 &&
      !bundle.deploymentRatchet.executionBoundary.userTransactionsMayActivateAtD1a &&
      bundle.deploymentRatchet.executionBoundary.d1aCompositionPolicy ===
        "SEPARATELY_VERSIONED_COMETBFT_ONLY_CGO_DISABLED_ALLOWED" &&
      bundle.deploymentRatchet.executionBoundary.stackV0Target ===
        "LATER_D1_COSMOS_SDK_EVM_TARGET" &&
      !bundle.deploymentRatchet.executionBoundary.d1aMayClaimLiveVerified &&
      !bundle.deploymentRatchet.executionBoundary.i1MayClaimD2Acceptance,
    "the addendum-corrected deployment truth must remain fail-closed",
    "AEN_RATCHET_IDENTITY_MISMATCH",
  );

  assert(
    bundle.buildToolchain.source.repository === "https://github.com/cosmos/evm" &&
      bundle.buildToolchain.source.release === REQUIRED_STACK_UPSTREAM.release &&
      bundle.buildToolchain.source.tagCommit === REQUIRED_STACK_UPSTREAM.commit &&
      bundle.buildToolchain.source.tree === REQUIRED_STACK_UPSTREAM.tree,
    "the upstream tag commit and Git tree identity must remain exact",
    "AEN_SOURCE_IDENTITY_MISMATCH",
  );
  assert(
    bundle.buildToolchain.source.acquisitions.length === REQUIRED_SOURCE_ACQUISITIONS.length,
    "the exact three source packaging observations are required",
    "AEN_SOURCE_ACQUISITION_MISMATCH",
  );
  for (const [index, expected] of REQUIRED_SOURCE_ACQUISITIONS.entries()) {
    const actual = bundle.buildToolchain.source.acquisitions[index];
    assert(
      actual?.identity === expected.identity &&
        actual.locator === expected.locator &&
        actual.reproductionCommand === expected.reproductionCommand &&
        actual.mediaType === "application/gzip" &&
        actual.sha256 === expected.sha256 &&
        actual.bytes === expected.bytes &&
        actual.reproducibility === expected.reproducibility &&
        actual.trustedForBuild === expected.trustedForBuild &&
        actual.disposition === expected.disposition,
      `source acquisition ${expected.identity} must retain its exact observed bytes and disposition`,
      "AEN_SOURCE_ACQUISITION_MISMATCH",
    );
  }
  const trustedAcquisitions = bundle.buildToolchain.source.acquisitions.filter(
    (acquisition) => acquisition.trustedForBuild,
  );
  assert(
    trustedAcquisitions.length === 1 &&
      trustedAcquisitions[0]?.identity === "DETERMINISTIC_GIT_ARCHIVE" &&
      trustedAcquisitions[0].reproducibility === "THREE_BYTE_IDENTICAL_ARCHIVE_RUNS" &&
      bundle.buildToolchain.source.trustedAcquisitionIdentity === "DETERMINISTIC_GIT_ARCHIVE" &&
      bundle.buildToolchain.source.currentEnvelopeContentComparison ===
        "BYTE_IDENTICAL_SOURCE_CONTENT_AFTER_TOP_LEVEL_PREFIX_NORMALIZATION" &&
      !bundle.buildToolchain.source.historicalObservationBytesReproduced,
    "only the reproducible Git archive may authorize build input bytes",
    "AEN_SOURCE_TRUST_BOUNDARY_INVALID",
  );
  const go = bundle.buildToolchain.go;
  assert(
    go.version === REQUIRED_GO_TOOLCHAIN.version &&
      go.imageRepository === REQUIRED_GO_TOOLCHAIN.imageRepository &&
      go.imageTag === REQUIRED_GO_TOOLCHAIN.imageTag &&
      go.imageVersionAnnotation === REQUIRED_GO_TOOLCHAIN.imageVersionAnnotation &&
      go.platform === REQUIRED_GO_TOOLCHAIN.platform &&
      go.imageIndexSha256 === REQUIRED_GO_TOOLCHAIN.imageIndexSha256 &&
      go.platformManifestSha256 === REQUIRED_GO_TOOLCHAIN.platformManifestSha256 &&
      go.officialImagesRevision === REQUIRED_GO_TOOLCHAIN.officialImagesRevision &&
      go.arm64Base.repository === "docker.io/library/alpine" &&
      go.arm64Base.tag === "3.24" &&
      go.arm64Base.manifestSha256 === REQUIRED_GO_TOOLCHAIN.arm64BaseManifestSha256,
    "the selected Go image index, arm64 manifest, official-images revision, and base must remain exact",
    "AEN_TOOLCHAIN_IDENTITY_MISMATCH",
  );
  assert(
    bundle.buildToolchain.policyFiles.length === REQUIRED_A1_BUILD_POLICY.length &&
      REQUIRED_A1_BUILD_POLICY.every((expected, index) => {
        const actual = bundle.buildToolchain.policyFiles[index];
        return (
          actual?.path === expected.path &&
          actual.kind === expected.kind &&
          actual.bytes === expected.bytes &&
          actual.sha256 === expected.sha256
        );
      }),
    "the exact base-toolchain policy file inventory must remain bound",
    "AEN_TOOLCHAIN_IDENTITY_MISMATCH",
  );
  assert(
    bundle.buildToolchain.dockerfileFrontend.reference === "docker/dockerfile:1" &&
      bundle.buildToolchain.dockerfileFrontend.sha256 ===
        "87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89",
    "the Dockerfile frontend must remain digest-pinned",
    "AEN_TOOLCHAIN_IDENTITY_MISMATCH",
  );
  assert(
    bundle.buildToolchain.securityReview.state ===
      "BASE_IMAGE_SCAN_OBSERVED_COMPOSITION_EVIDENCE_REQUIRED" &&
      bundle.buildToolchain.securityReview.selectedImageScan.indexedPackageCount === 31 &&
      bundle.buildToolchain.securityReview.selectedImageScan.vulnerablePackageCount === 0 &&
      !bundle.buildToolchain.securityReview.scannerDatabaseIdentityAvailable &&
      bundle.buildToolchain.securityReview.sourceSecurityState ===
        "SECURITY_BLOCKED_PENDING_REACHABILITY_AND_DEPENDENCY_UPDATE" &&
      bundle.buildToolchain.securityReview.blockerId ===
        "AEN_EXECUTABLE_COMPOSITION_EVIDENCE_REQUIRED" &&
      !bundle.buildToolchain.securityReview.approvedForNodeBuild &&
      !bundle.buildToolchain.securityReview.compositionBuildEvidenceAvailable &&
      bundle.buildToolchain.securityReview.cgoBuilderPolicy.requiredWhenCosmosEvmEnabled &&
      !bundle.buildToolchain.securityReview.cgoBuilderPolicy.pinned &&
      bundle.buildToolchain.securityReview.cgoBuilderPolicy
        .d1aCometOnlyCompositionMayRemainCgoDisabled &&
      bundle.buildToolchain.securityReview.rejectedCandidates.length === 1 &&
      bundle.buildToolchain.securityReview.rejectedCandidates[0]?.identity ===
        "GO_1_25_12_BOOKWORM_ARM64" &&
      bundle.buildToolchain.securityReview.rejectedCandidates[0].imageIndexSha256 ===
        REQUIRED_REJECTED_BOOKWORM_TOOLCHAIN.imageIndexSha256 &&
      bundle.buildToolchain.securityReview.rejectedCandidates[0].platformManifestSha256 ===
        REQUIRED_REJECTED_BOOKWORM_TOOLCHAIN.platformManifestSha256 &&
      bundle.buildToolchain.securityReview.rejectedCandidates[0].baseManifestSha256 ===
        REQUIRED_REJECTED_BOOKWORM_TOOLCHAIN.baseManifestSha256 &&
      bundle.buildToolchain.securityReview.rejectedCandidates[0].criticalFindingId ===
        "CVE-2026-12087" &&
      bundle.buildToolchain.claims.baseToolchainImagePinned &&
      bundle.buildToolchain.claims.selectedBaseImageScanGreen &&
      !bundle.buildToolchain.claims.cosmosEvmCgoBuildContainerPinned &&
      !bundle.buildToolchain.claims.buildContainerSecurityApproved &&
      !bundle.buildToolchain.claims.nodeBinaryBuilt &&
      !bundle.buildToolchain.claims.nodeImageBuilt &&
      !bundle.buildToolchain.claims.runtimeActivationAllowed,
    "the selected base observation must not authorize a node build; executable composition evidence is required and CGO remains conditional on Cosmos EVM",
    "AEN_A1_EVIDENCE_CLAIM_INVALID",
  );

  const a1EvidencePaths = bundle.a1Evidence.entries.map((entry) => entry.path);
  assertUnique(a1EvidencePaths, "A1 evidence manifest paths");
  assert(
    bundle.a1Evidence.entries.length === REQUIRED_A1_EVIDENCE.length &&
      REQUIRED_A1_EVIDENCE.every((expected) => a1EvidencePaths.includes(expected.path)),
    "the A1 evidence manifest must contain the exact closed payload inventory",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  for (const expected of REQUIRED_A1_EVIDENCE) {
    const actual = bundle.a1Evidence.entries.find((entry) => entry.path === expected.path);
    assert(
      actual?.kind === expected.kind &&
        actual.mediaType === expected.mediaType &&
        actual.bytes === expected.bytes &&
        actual.sha256 === expected.sha256 &&
        actual.generator.name === expected.generator.name &&
        actual.generator.version === expected.generator.version &&
        actual.subject.identity === expected.subject.identity &&
        actual.subject.digestAlgorithm === expected.subject.digestAlgorithm &&
        actual.subject.digest === expected.subject.digest,
      `A1 evidence metadata mismatch for ${expected.path}`,
      "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
    );
  }
  assert(
    bundle.a1Evidence.claims.sbomArtifactsGenerated &&
      bundle.a1Evidence.claims.licenseInventoryGenerated &&
      !bundle.a1Evidence.claims.licenseReviewApproved &&
      bundle.a1Evidence.claims.reproducibleSourceArchiveVerified &&
      bundle.a1Evidence.claims.selectedBaseImageNoFindingsObserved &&
      !bundle.a1Evidence.claims.vulnerabilityDatabaseIdentityAvailable &&
      !bundle.a1Evidence.claims.sourceSecurityApproved &&
      !bundle.a1Evidence.claims.compiledReachabilityEstablished &&
      !bundle.a1Evidence.claims.buildImageSecurityApproved &&
      !bundle.a1Evidence.claims.reproducibleNodeBuildExecuted &&
      !bundle.a1Evidence.claims.nodeBinaryDigestAvailable &&
      !bundle.a1Evidence.claims.nodeImageDigestAvailable &&
      !bundle.a1Evidence.claims.runtimeActivationAllowed,
    "A1 evidence may not be promoted into node-build or runtime evidence",
    "AEN_A1_EVIDENCE_CLAIM_INVALID",
  );
  assert(
    bundle.checkpoint.blockchainInstructionStack.length ===
      REQUIRED_BLOCKCHAIN_INSTRUCTION_STACK.length,
    "the exact five-document blockchain instruction stack is required",
  );
  for (const [index, expected] of REQUIRED_BLOCKCHAIN_INSTRUCTION_STACK.entries()) {
    const actual = bundle.checkpoint.blockchainInstructionStack[index];
    assert(
      actual?.precedence === expected.precedence &&
        actual.identity === expected.identity &&
        actual.sha256 === expected.sha256,
      `blockchain instruction ${expected.precedence} must retain its exact identity and SHA-256`,
    );
  }
  assert(
    bundle.checkpoint.correctionSha256 === REQUIRED_RESOURCE_ALLOCATION_CORRECTION_SHA256,
    "the resource-allocation correction SHA-256 must remain exact",
  );
  assert(bundle.checkpoint.cloudLessons.open === 7, "all seven cloud lessons must remain OPEN");
  assert(bundle.checkpoint.cloudLessons.closed === 0, "AEN must not close a cloud incident row");
  const cloudLessons = bundle.checkpoint.cloudLessons.lessons;
  const cloudLessonIds = cloudLessons.map((lesson) => lesson.id);
  const requiredCloudLessonIds = Object.keys(REQUIRED_CLOUD_LESSONS);
  assertUnique(cloudLessonIds, "cloud lesson IDs");
  assert(
    cloudLessons.length === requiredCloudLessonIds.length &&
      requiredCloudLessonIds.every((id) => cloudLessonIds.includes(id)),
    "the exact seven cloud lesson IDs must be preserved",
  );
  for (const lesson of cloudLessons) {
    const expected = REQUIRED_CLOUD_LESSONS[lesson.id as keyof typeof REQUIRED_CLOUD_LESSONS];
    assert(expected !== undefined, `unexpected cloud lesson ID: ${lesson.id}`);
    assert(
      lesson.lifecycle === expected.lifecycle,
      `${lesson.id} lifecycle must remain ${expected.lifecycle}`,
    );
    assert(
      lesson.category === expected.category,
      `${lesson.id} category must remain ${expected.category}`,
    );
  }
  const implementedNotLiveCount = cloudLessons.filter(
    (lesson) => lesson.lifecycle === "IMPLEMENTED_NOT_LIVE",
  ).length;
  const liveVerifiedCount = cloudLessons.filter(
    (lesson) => lesson.lifecycle === "LIVE_VERIFIED",
  ).length;
  assert(
    bundle.checkpoint.cloudLessons.open === cloudLessons.length,
    "cloud lesson OPEN count must equal the preserved row count",
  );
  assert(
    bundle.checkpoint.cloudLessons.implementedNotLive === implementedNotLiveCount,
    "IMPLEMENTED_NOT_LIVE summary must equal the preserved rows",
  );
  assert(
    bundle.checkpoint.cloudLessons.liveVerified === liveVerifiedCount,
    "LIVE_VERIFIED summary must equal the preserved rows",
  );
  assert(
    bundle.checkpoint.capacityAllocation.aenPercent +
      bundle.checkpoint.capacityAllocation.cloudLedgerPercent +
      bundle.checkpoint.capacityAllocation.crossLaneAuditPercent ===
      100,
    "planning allocation must reconcile to 100 percent",
  );
  assert(bundle.profile.defaultProfile === "disabled", "the default profile must remain disabled");
  assert(
    bundle.profile.localDevnetActivation.state === "BLOCKED_A1",
    "A1 must not claim an executable local devnet",
  );
  assert(bundle.profile.implementationStage === "A1_POLICY_PIN_PARTIAL", "A1 stage mismatch");
  assert(
    Object.values(bundle.profile.effectiveCapabilities).every((enabled) => !enabled),
    "every A1 capability must be false",
  );
  assert(
    Object.values(bundle.profile.externalAuthoritiesEnabled).every((enabled) => !enabled),
    "every external AEN authority must remain disabled",
  );
  assert(!bundle.stack.publicNetworkAllowed, "the pre-1.0 stack is local-only");
  assert(
    bundle.stack.upstream.release === REQUIRED_STACK_UPSTREAM.release &&
      bundle.stack.upstream.commit === REQUIRED_STACK_UPSTREAM.commit &&
      bundle.stack.upstream.tree === REQUIRED_STACK_UPSTREAM.tree &&
      bundle.stack.upstream.sourceAcquisitionManifestPath === AEN_MANIFEST_PATHS.buildToolchain,
    "the reviewed upstream release, commit, tree, and acquisition contract must remain exact",
    "AEN_SOURCE_IDENTITY_MISMATCH",
  );
  assert(
    bundle.stack.toolchain.go === REQUIRED_GO_TOOLCHAIN.version &&
      bundle.stack.toolchain.buildIsolation ===
        "BASE_TOOLCHAIN_IMAGE_PINNED_EXECUTABLE_COMPOSITION_REQUIRED" &&
      bundle.stack.toolchain.buildToolchainManifestPath === AEN_MANIFEST_PATHS.buildToolchain,
    "the reviewed Go toolchain must remain exact and evidence-bound",
    "AEN_TOOLCHAIN_IDENTITY_MISMATCH",
  );
  assert(bundle.stack.advisories.length >= 4, "the reviewed advisory register must not be empty");
  assert(
    bundle.stack.goModuleReplacements.length === 1,
    "the exact security-critical Go replacement inventory is required",
  );
  const gethReplacement = bundle.stack.goModuleReplacements[0];
  assert(
    gethReplacement?.from === "github.com/ethereum/go-ethereum" &&
      gethReplacement.to === "github.com/cosmos/go-ethereum" &&
      gethReplacement.version === "v1.17.2-cosmos-0" &&
      gethReplacement.securityCritical,
    "the security-critical Cosmos go-ethereum replacement must remain pinned",
  );

  const dependencyNames = bundle.stack.dependencies.map((dependency) => dependency.name);
  const requiredDependencyNames = Object.keys(REQUIRED_DEPENDENCIES);
  assertUnique(dependencyNames, "stack dependency names");
  assert(
    dependencyNames.length === requiredDependencyNames.length &&
      requiredDependencyNames.every((name) => dependencyNames.includes(name)),
    "the exact reviewed stack dependency inventory is required",
  );
  for (const dependency of bundle.stack.dependencies) {
    const expected = REQUIRED_DEPENDENCIES[dependency.name as keyof typeof REQUIRED_DEPENDENCIES];
    assert(expected !== undefined, `unexpected stack dependency: ${dependency.name}`);
    assert(
      dependency.version === expected.version &&
        dependency.source === expected.source &&
        dependency.commit === expected.commit &&
        dependency.licenseSpdx === expected.licenseSpdx &&
        dependency.compiledIntoNode,
      `${dependency.name} must match the exact reviewed version/source/commit/license tuple and compile into the node`,
    );
  }

  assert(bundle.network.environmentLabel === AEN_DEVNET_LABEL, "environment label mismatch");
  assert(bundle.network.claim === AEN_LOCAL_CLAIM, "single-operator claim mismatch");
  assert(bundle.network.displayLabel === AEN_LOCAL_DISPLAY_LABEL, "display label mismatch");
  assert(!bundle.network.bftClaim, "one-validator mode cannot claim BFT");
  assert(!bundle.network.decentralizedClaim, "one-validator mode cannot claim decentralization");
  assert(
    bundle.network.chainIds.cosmosDevnet !== String(bundle.network.chainIds.evmDevnet),
    "chain IDs must differ",
  );
  assertUnique(
    bundle.network.endpoints.map((endpoint) => endpoint.kind),
    "endpoint kinds",
  );
  assert(
    REQUIRED_ENDPOINT_KINDS.every((kind) =>
      bundle.network.endpoints.some((endpoint) => endpoint.kind === kind),
    ) && bundle.network.endpoints.length === REQUIRED_ENDPOINT_KINDS.length,
    "the exact local-one endpoint inventory is required",
  );
  assertUnique(
    bundle.network.endpoints.map((endpoint) => endpoint.port),
    "endpoint ports",
  );
  assert(
    bundle.network.chainIds.cosmosCaip2 === `cosmos:${bundle.network.chainIds.cosmosDevnet}`,
    "Cosmos CAIP-2 identity mismatch",
  );
  assert(
    bundle.network.chainIds.evmCaip2 === `eip155:${bundle.network.chainIds.evmDevnet}`,
    "EVM CAIP-2 identity mismatch",
  );
  assert(
    bundle.network.endpoints.every(
      (endpoint) => endpoint.host === "127.0.0.1" && !endpoint.public && !endpoint.unsafe,
    ),
    "all A1 endpoint reservations must be safe loopback endpoints",
  );

  assert(
    bundle.nativeAsset.identity.cosmosChainId === bundle.network.chainIds.cosmosDevnet,
    "native asset chain identity must match the network",
  );
  assert(
    bundle.nativeAsset.identity.canonicalId ===
      `aen:${bundle.network.chainIds.cosmosDevnet}:native:${bundle.nativeAsset.identity.baseDenom}:v${bundle.nativeAsset.identity.version}`,
    "native canonical ID must derive from the closed identity tuple",
  );
  assert(
    Object.values(bundle.nativeAsset.denominationBindings).every(
      (denom) => denom === bundle.nativeAsset.identity.baseDenom,
    ),
    "gas, bond, governance, and mint denominations must bind to native AGNG",
  );
  assert(
    bundle.nativeAsset.evmRepresentation.mode === "UNSELECTED_BLOCKED",
    "EVM representation must be blocked in A1",
  );
  assert(
    !bundle.nativeAsset.evmRepresentation.enabled,
    "EVM representation must be disabled in A1",
  );
  assert(
    !bundle.nativeAsset.activationAllowed,
    "native asset activation must remain blocked in A1",
  );
  const allowlistInventoryEntry = bundle.manifestSet.entries.find(
    (entry) => entry.path === AEN_MANIFEST_PATHS.allowlist,
  );
  assert(allowlistInventoryEntry !== undefined, "execution allowlist inventory entry is required");
  assert(
    bundle.nativeAsset.activationBindings.executionAllowlistSha256 ===
      allowlistInventoryEntry.sha256,
    "native activation binding must match the inventoried execution allowlist digest",
  );
  assert(
    bundle.nativeAsset.activationBindings.state === "UNWIRED_BLOCKED_A1" &&
      bundle.nativeAsset.activationBindings.governanceVoteCalculator === null &&
      bundle.nativeAsset.activationBindings.feeHandler === null &&
      bundle.nativeAsset.activationBindings.distributionHandler === null &&
      bundle.nativeAsset.activationBindings.mintHandler === null,
    "native activation handlers must remain explicitly unwired and blocked in A1",
  );

  assert(bundle.allowlist.status === "TARGET_NOT_WIRED", "allowlist must disclose its A1 state");
  assert(bundle.allowlist.activatedModules.length === 0, "A1 cannot activate modules");
  assert(bundle.allowlist.activatedPrecompiles.length === 0, "A1 cannot activate precompiles");
  assert(bundle.allowlist.activatedMessages.length === 0, "A1 cannot activate messages");
  assert(
    bundle.allowlist.moduleAccounts.length === 0,
    "A1 cannot grant module-account permissions",
  );
  assert(
    bundle.allowlist.governance.allowedProposalTypeUrls.length === 0,
    "A1 cannot activate governance execution messages",
  );
  assert(!bundle.allowlist.dynamicTokenPairs.enabled, "dynamic token pairs must remain disabled");
  assert(
    bundle.allowlist.dynamicTokenPairs.allowedPairs.length === 0,
    "token-pair registry must be empty",
  );
  assert(bundle.allowlist.bridgeRoutes.length === 0, "A1 cannot define a bridge route");
  assert(
    bundle.allowlist.activationBlockedUntilNodeWiringVerified,
    "node wiring must gate activation",
  );
  const targetModuleNames = bundle.allowlist.targetModules.map((module) => module.name);
  assertUnique(targetModuleNames, "target modules");
  assertUnique(bundle.allowlist.deniedModules, "denied modules");
  assertUnique(bundle.allowlist.deniedPrecompiles, "denied precompiles");
  for (const moduleName of REQUIRED_DENIED_MODULES) {
    assert(bundle.allowlist.deniedModules.includes(moduleName), `${moduleName} must be denied`);
  }
  for (const precompile of REQUIRED_DENIED_PRECOMPILES) {
    assert(bundle.allowlist.deniedPrecompiles.includes(precompile), `${precompile} must be denied`);
  }
  assert(
    targetModuleNames.every((moduleName) => !bundle.allowlist.deniedModules.includes(moduleName)),
    "target and denied modules must not overlap",
  );

  const expectedClasses = allocationClassSchema.options;
  const actualClasses = bundle.genesis.allocations.map((allocation) => allocation.allocationClass);
  const symbolicRoles = bundle.genesis.allocations.map((allocation) => allocation.symbolicRole);
  assertUnique(actualClasses, "genesis allocation classes");
  assert(
    expectedClasses.every((allocationClass) => actualClasses.includes(allocationClass)),
    "every required allocation class must appear exactly once",
  );
  const allocationTotal = bundle.genesis.allocations.reduce(
    (sum, allocation) => sum + BigInt(allocation.amountBaseUnits),
    0n,
  );
  const basisPointTotal = bundle.genesis.allocations.reduce(
    (sum, allocation) => sum + allocation.basisPoints,
    0,
  );
  assert(
    allocationTotal === BigInt(bundle.genesis.supply.mintedGenesisSupply),
    "allocations must sum to minted genesis supply",
  );
  assert(basisPointTotal === 10_000, "allocation basis points must sum to 10,000");
  for (const allocation of bundle.genesis.allocations) {
    assert(
      BigInt(allocation.amountBaseUnits) * 10_000n ===
        BigInt(bundle.genesis.supply.mintedGenesisSupply) * BigInt(allocation.basisPoints),
      `${allocation.allocationClass} basis points must derive from its atomic amount`,
    );
  }
  assert(
    BigInt(bundle.genesis.supply.authorizedGenesisAmount) ===
      BigInt(bundle.genesis.supply.mintedGenesisSupply),
    "authorized and minted genesis supply must match in the v0 fixture",
  );
  assert(
    BigInt(bundle.genesis.supply.postGenesisTotalSupply) ===
      BigInt(bundle.genesis.supply.mintedGenesisSupply) -
        BigInt(bundle.genesis.supply.burnedAtGenesis),
    "post-genesis supply must reconcile",
  );
  const founder = bundle.genesis.allocations.find(
    (allocation) => allocation.allocationClass === "FOUNDER_ORIGINATOR_ALLOCATION",
  );
  const validator = bundle.genesis.allocations.find(
    (allocation) => allocation.allocationClass === "GENESIS_VALIDATOR_BOOTSTRAP_STAKE",
  );
  assert(
    founder !== undefined && BigInt(founder.amountBaseUnits) > 0n,
    "founder fixture must be nonzero",
  );
  assert(validator !== undefined, "validator bootstrap stake must be present");
  assert(
    founder.symbolicRole !== validator.symbolicRole,
    "founder and validator roles must be separate",
  );
  assertUnique(symbolicRoles, "genesis symbolic roles");
  assert(validator.status === "bonded", "validator bootstrap allocation must be bonded");

  assert(
    !bundle.economic.productionParametersApproved,
    "production economics must remain unapproved",
  );
  assert(bundle.economic.productionParameters === null, "production economics must remain unset");
  assert(
    !bundle.economic.discretionaryPostGenesisMint,
    "discretionary post-genesis mint is forbidden",
  );
  assert(!bundle.economic.externalBridge, "economic bridge accounting is forbidden");
  assert(
    bundle.economic.nativeBaseDenom === bundle.nativeAsset.identity.baseDenom,
    "economic parameters must bind to native AGNG",
  );
  assert(
    bundle.economic.baseFee.burnBasisPointsRequired === 10_000,
    "included user-transaction base fees must be 100 percent burned",
  );
  assert(
    !bundle.economic.baseFee.implementationVerified,
    "A1 must disclose that base-fee handlers are not yet verified",
  );

  assert(bundle.stark.mode === "DISABLED", "STARK mode must remain disabled in A1");
  assert(bundle.stark.selectedProofSystem === null, "A1 cannot select an unaudited proof system");
  assert(!bundle.stark.privateWitnessesAllowed, "private STARK witnesses must remain forbidden");
  assert(bundle.stark.registryDomain === "AEN_ONLY", "STARK registry must remain AEN-only");
  assert(
    Object.values(bundle.stark.sharedRegistryWith).every((shared) => !shared),
    "AEN cannot share a proof registry with UOL, OCL, or DRIL",
  );
  const statementIds = bundle.stark.reservedStatements.map((statement) => statement.id);
  const statementIdSet = new Set<string>(statementIds);
  const requiredStatementIds = Object.keys(REQUIRED_STARK_STATEMENT_INPUT_POLICIES);
  assertUnique(statementIds, "AEN STARK statement IDs");
  assert(
    statementIds.length === requiredStatementIds.length &&
      requiredStatementIds.every((id) => statementIdSet.has(id)),
    "the exact AEN STARK statement inventory is required",
  );
  for (const statement of bundle.stark.reservedStatements) {
    const expectedInputPolicy = REQUIRED_STARK_STATEMENT_INPUT_POLICIES[statement.id];
    assert(expectedInputPolicy !== undefined, `unexpected AEN STARK statement: ${statement.id}`);
    assert(
      statement.inputPolicy === expectedInputPolicy,
      `${statement.id} must retain its exact STARK input policy`,
    );
  }
  for (const forbiddenId of [
    "ArtifactBatchPolicyStatementV1",
    "ArchiveStatusTransitionStatementV1",
    "DrilAdmissionPolicyStatementV1",
  ]) {
    assert(!statementIdSet.has(forbiddenId), `${forbiddenId} belongs outside AEN`);
  }
}

export function verifyAenManifestInventory(
  bundle: AenManifestBundle,
  evidence: AenManifestEvidence[],
): void {
  const expectedPaths = [...AEN_MANIFEST_INVENTORY_PATHS];
  const inventoryPaths = bundle.manifestSet.entries.map((entry) => entry.path);
  const evidencePaths = evidence.map((entry) => entry.relativePath);
  assertUnique(inventoryPaths, "manifest-set paths", "AEN_MANIFEST_INVENTORY_MISMATCH");
  assertUnique(evidencePaths, "manifest evidence paths", "AEN_MANIFEST_INVENTORY_MISMATCH");
  assert(
    inventoryPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath) => inventoryPaths.includes(expectedPath)),
    "manifest-set inventory must be exact",
    "AEN_MANIFEST_INVENTORY_MISMATCH",
  );
  assert(
    evidencePaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath) => evidencePaths.includes(expectedPath)),
    "observed manifest inventory must be exact",
    "AEN_MANIFEST_INVENTORY_MISMATCH",
  );
  for (const expected of bundle.manifestSet.entries) {
    const observed = evidence.find((entry) => entry.relativePath === expected.path);
    assert(
      observed?.sha256 === expected.sha256,
      `digest mismatch for ${expected.path}`,
      "AEN_MANIFEST_INVENTORY_MISMATCH",
    );
    assert(
      observed?.bytes === expected.bytes,
      `byte-count mismatch for ${expected.path}`,
      "AEN_MANIFEST_INVENTORY_MISMATCH",
    );
  }
}

export function verifyAenA1EvidenceInventory(
  bundle: AenManifestBundle,
  evidence: AenManifestEvidence[],
): void {
  const expectedPaths = [...AEN_A1_EVIDENCE_PATHS];
  const inventoryPaths = bundle.a1Evidence.entries.map((entry) => entry.path);
  const observedPaths = evidence.map((entry) => entry.relativePath);
  assertUnique(inventoryPaths, "A1 evidence manifest paths", "AEN_A1_EVIDENCE_INVENTORY_MISMATCH");
  assertUnique(observedPaths, "observed A1 evidence paths", "AEN_A1_EVIDENCE_INVENTORY_MISMATCH");
  assert(
    inventoryPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath) => inventoryPaths.includes(expectedPath)),
    "A1 evidence manifest paths must match the compiled closed inventory",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  assert(
    observedPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath) => observedPaths.includes(expectedPath)),
    "observed A1 evidence paths must match the compiled closed inventory",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  for (const entry of bundle.a1Evidence.entries) {
    const observed = evidence.find((item) => item.relativePath === entry.path);
    assert(
      observed?.sha256 === entry.sha256,
      `A1 evidence digest mismatch for ${entry.path}`,
      "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
    );
    assert(
      observed?.bytes === entry.bytes,
      `A1 evidence byte-count mismatch for ${entry.path}`,
      "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
    );
  }
}

export function verifyAenA1BuildPolicyInventory(
  bundle: AenManifestBundle,
  evidence: AenManifestEvidence[],
): void {
  const expectedPaths = [...AEN_A1_BUILD_POLICY_PATHS];
  const inventoryPaths = bundle.buildToolchain.policyFiles.map((entry) => entry.path);
  const observedPaths = evidence.map((entry) => entry.relativePath);
  assertUnique(
    inventoryPaths,
    "A1 build-policy manifest paths",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  assertUnique(
    observedPaths,
    "observed A1 build-policy paths",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  assert(
    inventoryPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath) => inventoryPaths.includes(expectedPath)) &&
      observedPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath) => observedPaths.includes(expectedPath)),
    "A1 build-policy files must match the compiled closed inventory",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  for (const entry of bundle.buildToolchain.policyFiles) {
    const observed = evidence.find((item) => item.relativePath === entry.path);
    assert(
      observed?.sha256 === entry.sha256 && observed.bytes === entry.bytes,
      `A1 build-policy byte identity mismatch for ${entry.path}`,
      "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
    );
  }
}

export function verifyAenCurrentReleaseLock(
  bundle: AenManifestBundle,
  evidence: AenManifestEvidence,
): void {
  assert(
    evidence.relativePath === bundle.buildToolchain.lockfiles.currentRelease.path &&
      evidence.sha256 === bundle.buildToolchain.lockfiles.currentRelease.sha256 &&
      evidence.bytes === bundle.buildToolchain.lockfiles.currentRelease.bytes &&
      evidence.sha256 === REQUIRED_LOCK_IDENTITIES.current &&
      evidence.bytes === REQUIRED_LOCK_IDENTITIES.currentBytes,
    "current release lock bytes must match the exact A1 release input",
    "AEN_LOCK_IDENTITY_MISMATCH",
  );
}

export function verifyAenManifestDirectory(discoveredPaths: string[]): void {
  const expectedPaths = [...AEN_MANIFEST_DIRECTORY_PATHS].sort();
  const observedPaths = [...discoveredPaths].sort();
  assertUnique(observedPaths, "discovered manifest paths", "AEN_MANIFEST_INVENTORY_MISMATCH");
  assert(
    observedPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath, index) => observedPaths[index] === expectedPath),
    "manifest directory contains a missing or untracked file",
    "AEN_MANIFEST_INVENTORY_MISMATCH",
  );
}

export function verifyAenA1EvidenceDirectory(discoveredPaths: string[]): void {
  const expectedPaths = [...AEN_A1_EVIDENCE_PATHS].sort();
  const observedPaths = [...discoveredPaths].sort();
  assertUnique(observedPaths, "discovered A1 evidence paths", "AEN_A1_EVIDENCE_INVENTORY_MISMATCH");
  assert(
    observedPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath, index) => observedPaths[index] === expectedPath),
    "A1 evidence directory contains a missing or untracked file",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
}

export function verifyAenA1BuildPolicyDirectory(discoveredPaths: string[]): void {
  const expectedPaths = [...AEN_A1_BUILD_POLICY_PATHS].sort();
  const observedPaths = [...discoveredPaths].sort();
  assertUnique(
    observedPaths,
    "discovered A1 build-policy paths",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
  assert(
    observedPaths.length === expectedPaths.length &&
      expectedPaths.every((expectedPath, index) => observedPaths[index] === expectedPath),
    "A1 build-policy directory contains a missing or untracked file",
    "AEN_A1_EVIDENCE_INVENTORY_MISMATCH",
  );
}
