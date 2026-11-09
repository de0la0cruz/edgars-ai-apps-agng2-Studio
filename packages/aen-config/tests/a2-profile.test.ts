import { utimesSync } from "node:fs";
import {
  copyFile,
  link,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Worker } from "node:worker_threads";

import { describe, expect, it } from "vitest";

import {
  AEN_DERIVED_OVERRIDE_KEYS,
  AEN_LEGACY_FALSE_ONLY_KEYS,
  AEN_BUILD_MARKER_KEY,
  AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES,
  AEN_A2_CANONICAL_RPC_ROUTES,
  AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256,
  AEN_A2_PINNED_BUILDER_IMAGE_DIGEST,
  a2RuntimeProfileManifestSchema,
  a2WorkspaceLockManifestSchema,
  calculateA2CandidateIdentitySha256,
  calculateA2PostRunIdentitySha256,
  calculateA2SupervisorRunIdentitySha256,
  findAenRepositoryRoot,
  loadA2RuntimeProfileManifest,
  loadA2WorkspaceLockManifest,
  resolveAenRuntimeProfileV1,
  verifyA2WorkspaceLock,
} from "../src/index.js";

const SOURCE_COMMIT = "b".repeat(40);
const SOURCE_TREE = "c".repeat(40);
const BINARY_SHA256 = "d".repeat(64);

const PENDING_POST_RUN_EVIDENCE = [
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
] as const;

function sha256(ordinal: number): string {
  return ordinal.toString(16).padStart(64, "0");
}

function evidence(name: string, ordinal: number) {
  return { path: `evidence/${name}.json`, bytes: ordinal, sha256: sha256(ordinal) };
}

function prelaunchCandidateFixture() {
  const cleanTreeEvidence = evidence("clean-tree", 1);
  const sourceSet = evidence("source-set", 2);
  const toolchainEvidence = evidence("toolchain", 3);
  const moduleGraph = evidence("module-graph", 4);
  const goSum = evidence("go-sum", 5);
  const builderImageSbom = {
    ...evidence("builder-sbom", 6),
    path: "release/builder-image.sbom.v1.json",
  };
  const binarySbom = evidence("binary-sbom", 7);
  const licenseClosure = evidence("license-closure", 8);
  const advisoryClosure = {
    ...evidence("scanner-security-evidence", 9),
    path: "release/scanner-security-evidence.v1.json",
  };
  const twoBuildReceipt = evidence("two-build-receipt", 10);
  const template = evidence("genesis-template", 11);
  const resolvedInstance = evidence("resolved-genesis", 12);
  const networkManifest = evidence("network-manifest", 13);
  const nativeAssetManifest = evidence("native-asset-manifest", 14);
  const addressMappingEvidence = evidence("address-mapping", 15);
  const economicManifest = evidence("economic-manifest", 16);
  const allowlistEvidence = evidence("compiled-surface", 17);
  const supervisorEvidence = evidence("supervisor", 18);
  const runtimeRootPolicyEvidence = evidence("runtime-root-policy", 19);
  const inventory = evidence("prelaunch-inventory", 20);
  const secretScanReceipt = advisoryClosure;
  const builderImageAcquisition = {
    ...evidence("builder-image-acquisition", 41),
    path: "release/builder-image-acquisition.v1.json",
  };
  const builderImageLicenseInventory = {
    ...evidence("builder-image-license-inventory", 42),
    path: "release/builder-image-license-inventory.v1.json",
  };
  const builderImageAdvisoryClosure = {
    ...evidence("builder-image-advisory-closure", 43),
    path: "release/builder-image-advisory-closure.v1.json",
  };
  const releaseSecurityClosure = {
    ...evidence("release-security-closure", 44),
    path: "release/release-security-closure.v1.json",
  };

  const candidate = {
    milestone: "A2_PRELAUNCH_TRANSACTION_DISABLED_CANDIDATE",
    candidateScope: "NONAUTHORIZING_EXACT_BYTES_POINT_OF_USE_VERIFICATION_REQUIRED",
    candidateIdentitySha256: "0".repeat(64),
    releaseIdentity: {
      sourceCommit: SOURCE_COMMIT,
      sourceTree: SOURCE_TREE,
      cleanTreeEvidence,
      sourceSet,
      releaseRootIdentity: "agng-aen-d1a-test",
    },
    build: {
      goVersion: "1.25.12",
      builderPlatform: "linux/arm64/v8",
      targetPlatform: "darwin/arm64",
      runtimeMode: "NATIVE_MACOS_BINARY",
      cgoEnabled: false,
      builderImageDigest: AEN_A2_PINNED_BUILDER_IMAGE_DIGEST,
      builderImageAcquisition,
      toolchainEvidence,
      moduleGraph,
      goSum,
      builderImageSbom,
      builderImageLicenseInventory,
      builderImageAdvisoryClosure,
      binarySbom,
      licenseClosure,
      advisoryClosure,
      releaseSecurityClosure,
      twoBuildReceipt,
    },
    node: {
      binaryPath: "bin/agng-aen-node",
      binaryBytes: 1,
      binarySha256: BINARY_SHA256,
      binaryFormat: "MACH_O_ARM64",
      composition: "COMETBFT_ONLY_ABCI_BOOTSTRAP",
      cometbftVersion: "v1.0.1",
      cosmosSdkCompiled: false,
      cosmosEvmCompiled: false,
      gethCompiled: false,
      ibcCompiled: false,
    },
    genesis: {
      template,
      resolvedInstance,
      cosmosChainId: "agng-aen-devnet-1",
      evmChainIdReservedNotActive: 462001,
      nativeAssetCanonicalId: "aen:agng-aen-devnet-1:native:aagng:v1",
      addressMappingVersionReservedNotActive: "AGNG_AEN_DEVNET_ADDRESS_MAPPING_V1",
      networkManifest,
      nativeAssetManifest,
      addressMappingEvidence,
      economicManifest,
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
      allowlistEvidence,
    },
    prelaunchSecurity: {
      secretScanReceipt,
    },
    operatorBoundary: {
      supervisorEvidence,
      runtimeRootPolicyEvidence,
      inheritedProtocol: "FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2",
      pathOrArgumentActivationAuthority: false,
      pointOfUseMustConsumeAttestedBytes: true,
    },
    prelaunchEvidenceRoot: {
      inventory,
      inventoryClosed: true,
      boundToSourceCommit: SOURCE_COMMIT,
      boundToSourceTree: SOURCE_TREE,
      boundToBinarySha256: BINARY_SHA256,
      boundToResolvedGenesisSha256: resolvedInstance.sha256,
      evidenceBindings: {
        cleanTreeEvidenceSha256: cleanTreeEvidence.sha256,
        sourceSetSha256: sourceSet.sha256,
        builderImageAcquisitionSha256: builderImageAcquisition.sha256,
        toolchainEvidenceSha256: toolchainEvidence.sha256,
        moduleGraphSha256: moduleGraph.sha256,
        goSumSha256: goSum.sha256,
        builderImageSbomSha256: builderImageSbom.sha256,
        builderImageLicenseInventorySha256: builderImageLicenseInventory.sha256,
        builderImageAdvisoryClosureSha256: builderImageAdvisoryClosure.sha256,
        binarySbomSha256: binarySbom.sha256,
        licenseClosureSha256: licenseClosure.sha256,
        advisoryClosureSha256: advisoryClosure.sha256,
        releaseSecurityClosureSha256: releaseSecurityClosure.sha256,
        twoBuildReceiptSha256: twoBuildReceipt.sha256,
        genesisTemplateSha256: template.sha256,
        networkManifestSha256: networkManifest.sha256,
        nativeAssetManifestSha256: nativeAssetManifest.sha256,
        addressMappingEvidenceSha256: addressMappingEvidence.sha256,
        economicManifestSha256: economicManifest.sha256,
        compiledSurfaceSha256: allowlistEvidence.sha256,
        prelaunchSecretScanReceiptSha256: secretScanReceipt.sha256,
        supervisorEvidenceSha256: supervisorEvidence.sha256,
        runtimeRootPolicyEvidenceSha256: runtimeRootPolicyEvidence.sha256,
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
  candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
  return candidate;
}

function manifestFixture(localDevnetActivation: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: "agng-aen-runtime-profile-v1",
    selector: "AGNG_AEN_PROFILE",
    contract: "A2_D1A_COMET_ONLY_BOOTSTRAP",
    defaultProfile: "disabled",
    allowedProfiles: ["disabled", "local_devnet"],
    environmentLabel: "DEVNET / NO EXTERNAL VALUE INTENDED",
    networkClaim: "AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET",
    displayLabel: "Single-operator development network — not decentralized",
    localDevnetActivation,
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
  };
}

function prelaunchManifestFixture() {
  return manifestFixture({
    state: "A2_PRELAUNCH_CANDIDATE",
    candidate: prelaunchCandidateFixture(),
    postRun: null,
    missingPrelaunchEvidence: [],
    pendingPostRunEvidence: PENDING_POST_RUN_EVIDENCE,
  });
}

function deployedAuditPendingManifestFixture() {
  const candidate = prelaunchCandidateFixture();
  const exclusiveActivationClaimReceipt = evidence("exclusive-activation-claim", 22);
  const verifierChallengeReceipt = evidence("verifier-challenge", 23);
  const supervisorJournalStartReceipt = evidence("supervisor-journal-start", 24);
  const consumedOnceNonceReceipt = evidence("consumed-once-nonce", 25);
  const activationNonceSha256 = sha256(101);
  const verifierChallengeSha256 = sha256(102);
  const supervisorRunIdentitySha256 = calculateA2SupervisorRunIdentitySha256({
    candidateIdentitySha256: candidate.candidateIdentitySha256,
    activationNonceSha256,
    verifierChallengeSha256,
    supervisorJournalStartEventSha256: supervisorJournalStartReceipt.sha256,
  });
  const postRun = {
    milestone: "AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING",
    evidenceScope: "NONAUTHORIZING_AUDIT_PENDING_SCHEMA_PROJECTION",
    postRunIdentitySha256: "0".repeat(64),
    runtime: {
      rootPolicy: "OWNER_ONLY_NONSYNCHRONIZED_RUNTIME_ROOT_V1",
      rootContainsNoReadableAbsolutePathInEvidence: true,
      freshnessContract: {
        exclusiveActivationClaimReceipt,
        verifierChallengeReceipt,
        verifierChallengeSha256,
        verifierGeneratedChallenge: true,
        verifierChallengeIssuedAfterExclusiveClaim: true,
        activationNonceSha256,
        supervisorJournalStartReceipt,
        consumedOnceNonceReceipt,
        nonceConsumptionJournaledBeforeNodeStart: true,
        consumedOnceEnforcementAtPointOfUseRequired: true,
        futurePointOfUseVerifierRequired: true,
        parseTimeAntiReplayAuthority: false,
      },
      supervisorRunIdentitySha256,
      launchedBinaryIdentityReceipt: evidence("launched-binary", 26),
      socketInventory: evidence("socket-inventory", 27),
      transactionRejectionReceipt: evidence("transaction-rejection", 28),
      finalizedBlockReceipt: evidence("finalized-block", 29),
      restartReceipt: evidence("restart", 30),
      stateBackupReceipt: evidence("state-backup", 31),
      validatorKeyBackupReceipt: evidence("validator-key-backup", 32),
      restoreReceipt: evidence("restore", 33),
      signerFencingReceipt: evidence("signer-fencing", 34),
      secretScanReceipt: evidence("runtime-secret-scan", 35),
    },
    postRunEvidenceRoot: {
      inventory: evidence("post-run-inventory", 36),
      inventoryClosed: true,
      boundToCandidateIdentitySha256: candidate.candidateIdentitySha256,
      boundToPrelaunchInventorySha256: candidate.prelaunchEvidenceRoot.inventory.sha256,
      boundToSourceCommit: candidate.releaseIdentity.sourceCommit,
      boundToSourceTree: candidate.releaseIdentity.sourceTree,
      boundToBinarySha256: candidate.node.binarySha256,
      boundToResolvedGenesisSha256: candidate.genesis.resolvedInstance.sha256,
      boundToSupervisorRunIdentitySha256: supervisorRunIdentitySha256,
      boundToActivationNonceSha256: activationNonceSha256,
      boundToVerifierChallengeSha256: verifierChallengeSha256,
      receiptBindings: {
        exclusiveActivationClaimReceiptSha256: exclusiveActivationClaimReceipt.sha256,
        verifierChallengeReceiptSha256: verifierChallengeReceipt.sha256,
        supervisorJournalStartReceiptSha256: supervisorJournalStartReceipt.sha256,
        consumedOnceNonceReceiptSha256: consumedOnceNonceReceipt.sha256,
        launchedBinaryIdentityReceiptSha256: sha256(26),
        socketInventorySha256: sha256(27),
        transactionRejectionReceiptSha256: sha256(28),
        finalizedBlockReceiptSha256: sha256(29),
        restartReceiptSha256: sha256(30),
        stateBackupReceiptSha256: sha256(31),
        validatorKeyBackupReceiptSha256: sha256(32),
        restoreReceiptSha256: sha256(33),
        signerFencingReceiptSha256: sha256(34),
        secretScanReceiptSha256: sha256(35),
      },
    },
  };
  postRun.postRunIdentitySha256 = calculateA2PostRunIdentitySha256(postRun);
  return manifestFixture({
    state: "AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING",
    candidate,
    postRun,
    missingPrelaunchEvidence: [],
    pendingPostRunEvidence: [],
  });
}

describe("AEN A2 versioned runtime profile", () => {
  it("loads the checked profile through a no-follow single-link reader", async () => {
    const manifest = await loadA2RuntimeProfileManifest(await findAenRepositoryRoot());
    expect(manifest.schemaVersion).toBe("agng-aen-runtime-profile-v1");
    expect(manifest.localDevnetActivation.state).toBe("BLOCKED_A2_EVIDENCE");
    if (manifest.localDevnetActivation.state !== "BLOCKED_A2_EVIDENCE") {
      throw new Error("checked fixture unexpectedly advanced");
    }
    expect(manifest.localDevnetActivation.missingPrelaunchEvidence).toContain(
      "COMPATIBLE_OPERATOR_SUPERVISOR",
    );
    expect(manifest.localDevnetActivation.pendingPostRunEvidence).toContain(
      "FINALIZED_BLOCK_RECEIPT",
    );
  });

  it("binds the current A2 workspace lock separately from immutable A1 evidence", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const manifest = await loadA2WorkspaceLockManifest(repositoryRoot);

    expect(manifest.parentA1.authority).toBe("IMMUTABLE_A1_RELEASE_INPUT");
    expect(manifest.currentA2.authority).toBe("A2_SOURCE_CHECKPOINT_INPUT");
    expect(manifest.currentA2.sha256).not.toBe(manifest.parentA1.pnpmLockSha256);
    await expect(verifyA2WorkspaceLock(repositoryRoot, manifest)).resolves.toBeUndefined();
  });

  it("rejects mutated or collapsed A2 workspace-lock identities", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const manifest = await loadA2WorkspaceLockManifest(repositoryRoot);
    const mutated = a2WorkspaceLockManifestSchema.parse({
      ...manifest,
      currentA2: { ...manifest.currentA2, sha256: "f".repeat(64) },
    });

    await expect(verifyA2WorkspaceLock(repositoryRoot, mutated)).rejects.toThrow(
      /AEN_A2_WORKSPACE_LOCK_MISMATCH/u,
    );
    expect(
      a2WorkspaceLockManifestSchema.safeParse({
        ...manifest,
        currentA2: {
          ...manifest.currentA2,
          sha256: manifest.parentA1.pnpmLockSha256,
        },
      }).success,
    ).toBe(false);
  });

  it("defaults to disabled without creating executable authority", async () => {
    const manifest = await loadA2RuntimeProfileManifest(await findAenRepositoryRoot());
    expect(resolveAenRuntimeProfileV1({}, manifest)).toEqual({
      profile: "disabled",
      executable: false,
      capabilities: manifest.disabledCapabilities,
    });
  });

  it("fails closed before any A2 evidence exists", async () => {
    const manifest = await loadA2RuntimeProfileManifest(await findAenRepositoryRoot());
    expect(() =>
      resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, manifest),
    ).toThrow(/AEN_A2_PRELAUNCH_EVIDENCE_REQUIRED/u);
  });

  it("accepts only CometBFT v1.0.1 in a cross-bound prelaunch candidate", () => {
    const manifest = a2RuntimeProfileManifestSchema.parse(prelaunchManifestFixture());
    if (manifest.localDevnetActivation.state !== "A2_PRELAUNCH_CANDIDATE") {
      throw new Error("fixture did not parse as a prelaunch candidate");
    }
    expect(manifest.localDevnetActivation.candidate.node.cometbftVersion).toBe("v1.0.1");

    const stale = prelaunchManifestFixture();
    const activation = stale.localDevnetActivation as {
      candidate: { node: { cometbftVersion: string } };
    };
    activation.candidate.node.cometbftVersion = "v0.39.3";
    expect(a2RuntimeProfileManifestSchema.safeParse(stale).success).toBe(false);
  });

  it("keeps parsed prelaunch candidate bytes nonauthorizing", () => {
    const manifest = a2RuntimeProfileManifestSchema.parse(prelaunchManifestFixture());
    expect(() =>
      resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, manifest),
    ).toThrow(/AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED/u);
  });

  it("separates post-run deployed-audit-pending receipts and still grants no authority", () => {
    const manifest = a2RuntimeProfileManifestSchema.parse(deployedAuditPendingManifestFixture());
    expect(manifest.localDevnetActivation.state).toBe("AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING");
    expect(() =>
      resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, manifest),
    ).toThrow(/AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED/u);
  });

  it("rejects manifest-level cross-binding drift and evidence-path reuse", () => {
    const drifted = prelaunchManifestFixture();
    const activation = drifted.localDevnetActivation as {
      candidate: {
        prelaunchEvidenceRoot: { boundToBinarySha256: string };
        build: { moduleGraph: { path: string } };
        releaseIdentity: { sourceSet: { path: string } };
      };
    };
    activation.candidate.prelaunchEvidenceRoot.boundToBinarySha256 = "f".repeat(64);
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);

    const reused = prelaunchManifestFixture();
    const reusedActivation = reused.localDevnetActivation as {
      candidate: {
        build: { moduleGraph: { path: string } };
        releaseIdentity: { sourceSet: { path: string } };
      };
    };
    reusedActivation.candidate.build.moduleGraph.path =
      reusedActivation.candidate.releaseIdentity.sourceSet.path;
    expect(a2RuntimeProfileManifestSchema.safeParse(reused).success).toBe(false);
  });

  it("hashes every candidate field into one canonical candidate identity", () => {
    const drifted = prelaunchManifestFixture();
    const activation = drifted.localDevnetActivation as {
      candidate: { node: { binaryBytes: number } };
    };
    activation.candidate.node.binaryBytes += 1;
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
  });

  it("requires the complete builder-image and release-security evidence set", () => {
    const evidenceBindings = [
      ["builderImageAcquisition", "builderImageAcquisitionSha256"],
      ["builderImageLicenseInventory", "builderImageLicenseInventorySha256"],
      ["builderImageAdvisoryClosure", "builderImageAdvisoryClosureSha256"],
      ["releaseSecurityClosure", "releaseSecurityClosureSha256"],
    ] as const;
    type ReferenceKey = (typeof evidenceBindings)[number][0];
    type BindingKey = (typeof evidenceBindings)[number][1];
    type Candidate = {
      candidateIdentitySha256: string;
      build: Record<ReferenceKey, ReturnType<typeof evidence>>;
      prelaunchEvidenceRoot: { evidenceBindings: Record<BindingKey, string> };
    };

    const complete = prelaunchManifestFixture();
    const completeCandidate = (complete.localDevnetActivation as { candidate: Candidate })
      .candidate;
    for (const [referenceKey, bindingKey] of evidenceBindings) {
      expect(completeCandidate.prelaunchEvidenceRoot.evidenceBindings[bindingKey]).toBe(
        completeCandidate.build[referenceKey].sha256,
      );

      const missing = prelaunchManifestFixture();
      const missingCandidate = (missing.localDevnetActivation as { candidate: Candidate })
        .candidate;
      delete (missingCandidate.build as Partial<Record<ReferenceKey, unknown>>)[referenceKey];
      missingCandidate.candidateIdentitySha256 =
        calculateA2CandidateIdentitySha256(missingCandidate);
      expect(a2RuntimeProfileManifestSchema.safeParse(missing).success).toBe(false);
    }
  });

  it("rejects drift in every builder-image and release-security root binding", () => {
    const evidenceBindings = [
      "builderImageAcquisitionSha256",
      "builderImageLicenseInventorySha256",
      "builderImageAdvisoryClosureSha256",
      "releaseSecurityClosureSha256",
    ] as const;
    type BindingKey = (typeof evidenceBindings)[number];
    type Candidate = {
      candidateIdentitySha256: string;
      prelaunchEvidenceRoot: { evidenceBindings: Record<BindingKey, string> };
    };

    for (const bindingKey of evidenceBindings) {
      const drifted = prelaunchManifestFixture();
      const candidate = (drifted.localDevnetActivation as { candidate: Candidate }).candidate;
      candidate.prelaunchEvidenceRoot.evidenceBindings[bindingKey] = "f".repeat(64);
      candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
      expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
    }
  });

  it("rejects a shape-valid but unpinned builder image digest", () => {
    const drifted = prelaunchManifestFixture();
    const candidate = (
      drifted.localDevnetActivation as {
        candidate: { candidateIdentitySha256: string; build: { builderImageDigest: string } };
      }
    ).candidate;
    candidate.build.builderImageDigest = `sha256:${sha256(99)}`;
    candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
  });

  it("keeps builder-image and release-security evidence paths distinct", () => {
    const references = [
      "builderImageAcquisition",
      "builderImageLicenseInventory",
      "builderImageAdvisoryClosure",
      "releaseSecurityClosure",
    ] as const;
    type ReferenceKey = (typeof references)[number];
    type Candidate = {
      candidateIdentitySha256: string;
      build: Record<ReferenceKey | "builderImageSbom", ReturnType<typeof evidence>>;
    };

    for (const referenceKey of references) {
      const reused = prelaunchManifestFixture();
      const candidate = (reused.localDevnetActivation as { candidate: Candidate }).candidate;
      candidate.build[referenceKey].path = candidate.build.builderImageSbom.path;
      candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
      expect(a2RuntimeProfileManifestSchema.safeParse(reused).success).toBe(false);
    }
  });

  it("uses one exact scanner-security artifact for advisory and prelaunch secret evidence", () => {
    const manifest = prelaunchManifestFixture();
    const candidate = (
      manifest.localDevnetActivation as {
        candidate: {
          candidateIdentitySha256: string;
          build: { advisoryClosure: ReturnType<typeof evidence> };
          prelaunchSecurity: { secretScanReceipt: ReturnType<typeof evidence> };
        };
      }
    ).candidate;
    expect(candidate.build.advisoryClosure).toEqual(candidate.prelaunchSecurity.secretScanReceipt);
    expect(candidate.build.advisoryClosure.path).toBe("release/scanner-security-evidence.v1.json");

    candidate.prelaunchSecurity.secretScanReceipt = evidence("invented-secret-scan", 99);
    candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
    expect(a2RuntimeProfileManifestSchema.safeParse(manifest).success).toBe(false);
  });

  it("binds every builder-image and cross-domain role to its mandatory filename", () => {
    const expectedPaths = {
      builderImageAcquisition: "release/builder-image-acquisition.v1.json",
      builderImageSbom: "release/builder-image.sbom.v1.json",
      builderImageLicenseInventory: "release/builder-image-license-inventory.v1.json",
      builderImageAdvisoryClosure: "release/builder-image-advisory-closure.v1.json",
      releaseSecurityClosure: "release/release-security-closure.v1.json",
    } as const;
    type ReferenceKey = keyof typeof expectedPaths;
    type Candidate = {
      candidateIdentitySha256: string;
      build: Record<ReferenceKey, ReturnType<typeof evidence>>;
    };

    const complete = prelaunchManifestFixture();
    const completeCandidate = (complete.localDevnetActivation as { candidate: Candidate })
      .candidate;
    for (const [key, expectedPath] of Object.entries(expectedPaths) as [ReferenceKey, string][]) {
      expect(completeCandidate.build[key].path).toBe(expectedPath);
    }

    const swapped = prelaunchManifestFixture();
    const candidate = (swapped.localDevnetActivation as { candidate: Candidate }).candidate;
    const first = candidate.build.builderImageAcquisition.path;
    candidate.build.builderImageAcquisition.path =
      candidate.build.builderImageLicenseInventory.path;
    candidate.build.builderImageLicenseInventory.path = first;
    candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(candidate);
    expect(a2RuntimeProfileManifestSchema.safeParse(swapped).success).toBe(false);
  });

  it("requires the exact CometBFT v1.0.1 D1A RPC tuple and fingerprint", () => {
    expect(AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256).toBe(
      "c596f352500a02b7efee8d468853981ec6ca5c8b7cd094731c46f6bf85286698",
    );
    const reordered = prelaunchManifestFixture();
    const activation = reordered.localDevnetActivation as {
      candidate: { compiledSurface: { rpcSurface: { routes: unknown[] } } };
    };
    activation.candidate.compiledSurface.rpcSurface.routes = [
      ...activation.candidate.compiledSurface.rpcSurface.routes,
    ].reverse();
    expect(a2RuntimeProfileManifestSchema.safeParse(reordered).success).toBe(false);

    const widened = prelaunchManifestFixture();
    const widenedActivation = widened.localDevnetActivation as {
      candidate: {
        compiledSurface: { rpcSurface: { absentUnsafeOrAdminRoutes: unknown[] } };
      };
    };
    widenedActivation.candidate.compiledSurface.rpcSurface.absentUnsafeOrAdminRoutes = [];
    expect(a2RuntimeProfileManifestSchema.safeParse(widened).success).toBe(false);
  });

  it("keeps exported RPC constants deeply immutable and validation independent of callers", () => {
    const fingerprint = AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256;
    expect(Object.isFrozen(AEN_A2_CANONICAL_RPC_ROUTES)).toBe(true);
    expect(Object.isFrozen(AEN_A2_CANONICAL_RPC_ROUTES[0])).toBe(true);
    expect(Object.isFrozen(AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES)).toBe(true);
    expect(() =>
      Object.assign(AEN_A2_CANONICAL_RPC_ROUTES[0] as object, { name: "dial_seeds" }),
    ).toThrow(TypeError);
    expect(() =>
      (AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES as unknown as string[]).push("hidden_admin"),
    ).toThrow(TypeError);
    expect(AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256).toBe(fingerprint);
    expect(a2RuntimeProfileManifestSchema.safeParse(prelaunchManifestFixture()).success).toBe(true);
  });

  it("allows equal evidence bytes at different paths while preserving canonical identity", () => {
    const fixture = prelaunchManifestFixture();
    const activation = fixture.localDevnetActivation as {
      candidate: {
        candidateIdentitySha256: string;
        build: { moduleGraph: { sha256: string }; goSum: { sha256: string } };
        prelaunchEvidenceRoot: {
          evidenceBindings: { moduleGraphSha256: string; goSumSha256: string };
        };
      };
    };
    activation.candidate.build.goSum.sha256 = activation.candidate.build.moduleGraph.sha256;
    activation.candidate.prelaunchEvidenceRoot.evidenceBindings.goSumSha256 =
      activation.candidate.prelaunchEvidenceRoot.evidenceBindings.moduleGraphSha256;
    activation.candidate.candidateIdentitySha256 = calculateA2CandidateIdentitySha256(
      activation.candidate,
    );
    expect(a2RuntimeProfileManifestSchema.safeParse(fixture).success).toBe(true);
  });

  it("rejects post-run evidence bound to a different prelaunch candidate", () => {
    const drifted = deployedAuditPendingManifestFixture();
    const activation = drifted.localDevnetActivation as {
      postRun: { postRunEvidenceRoot: { boundToPrelaunchInventorySha256: string } };
    };
    activation.postRun.postRunEvidenceRoot.boundToPrelaunchInventorySha256 = "f".repeat(64);
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
  });

  it("binds supervisor run identity, activation nonce, and journal into post-run evidence", () => {
    const drifted = deployedAuditPendingManifestFixture();
    const activation = drifted.localDevnetActivation as {
      postRun: { runtime: { freshnessContract: { activationNonceSha256: string } } };
    };
    activation.postRun.runtime.freshnessContract.activationNonceSha256 = "f".repeat(64);
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
  });

  it("rejects fresh-challenge drift even when shallow run bindings are recomputed", () => {
    const drifted = deployedAuditPendingManifestFixture();
    const activation = drifted.localDevnetActivation as {
      candidate: { candidateIdentitySha256: string };
      postRun: {
        postRunIdentitySha256: string;
        runtime: {
          supervisorRunIdentitySha256: string;
          freshnessContract: {
            activationNonceSha256: string;
            verifierChallengeSha256: string;
            supervisorJournalStartReceipt: { sha256: string };
          };
        };
        postRunEvidenceRoot: {
          boundToCandidateIdentitySha256: string;
          boundToVerifierChallengeSha256: string;
          boundToSupervisorRunIdentitySha256: string;
        };
      };
    };
    const challenge = sha256(150);
    activation.postRun.runtime.freshnessContract.verifierChallengeSha256 = challenge;
    activation.postRun.postRunEvidenceRoot.boundToVerifierChallengeSha256 = challenge;
    const runIdentity = calculateA2SupervisorRunIdentitySha256({
      candidateIdentitySha256: activation.candidate.candidateIdentitySha256,
      activationNonceSha256: activation.postRun.runtime.freshnessContract.activationNonceSha256,
      verifierChallengeSha256: challenge,
      supervisorJournalStartEventSha256:
        activation.postRun.runtime.freshnessContract.supervisorJournalStartReceipt.sha256,
    });
    activation.postRun.runtime.supervisorRunIdentitySha256 = runIdentity;
    activation.postRun.postRunEvidenceRoot.boundToSupervisorRunIdentitySha256 = runIdentity;
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
  });

  it("binds every post-run receipt path, size, and digest into the post-run identity", () => {
    const drifted = deployedAuditPendingManifestFixture();
    const activation = drifted.localDevnetActivation as {
      postRun: {
        runtime: { finalizedBlockReceipt: { bytes: number } };
      };
    };
    activation.postRun.runtime.finalizedBlockReceipt.bytes += 1;
    expect(a2RuntimeProfileManifestSchema.safeParse(drifted).success).toBe(false);
  });

  it("treats whole-envelope replay as parseable evidence but never anti-replay authority", () => {
    const fixture = deployedAuditPendingManifestFixture();
    const first = a2RuntimeProfileManifestSchema.parse(fixture);
    const replay = a2RuntimeProfileManifestSchema.parse(structuredClone(fixture));
    if (
      first.localDevnetActivation.state !== "AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING" ||
      replay.localDevnetActivation.state !== "AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING"
    ) {
      throw new Error("fixture did not parse as audit-pending evidence");
    }
    expect(first.localDevnetActivation.postRun.runtime.freshnessContract).toMatchObject({
      verifierGeneratedChallenge: true,
      verifierChallengeIssuedAfterExclusiveClaim: true,
      nonceConsumptionJournaledBeforeNodeStart: true,
      consumedOnceEnforcementAtPointOfUseRequired: true,
      futurePointOfUseVerifierRequired: true,
      parseTimeAntiReplayAuthority: false,
    });
    expect(() => resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, first)).toThrow(
      /AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED/u,
    );
    expect(() => resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, replay)).toThrow(
      /AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED/u,
    );
  });

  it("represents rejected candidates as explicitly nonauthorizing", () => {
    const candidate = prelaunchCandidateFixture();
    const manifest = a2RuntimeProfileManifestSchema.parse(
      manifestFixture({
        state: "A2_PRELAUNCH_CANDIDATE_REJECTED",
        candidate: null,
        postRun: null,
        rejection: {
          candidateIdentitySha256: candidate.candidateIdentitySha256,
          reason: "SUPERVISOR_UNAVAILABLE",
          receipt: evidence("candidate-rejection", 40),
          outcome: "NO_NODE_START_NO_RUNTIME_AUTHORITY",
        },
        missingPrelaunchEvidence: [],
        pendingPostRunEvidence: PENDING_POST_RUN_EVIDENCE,
      }),
    );
    expect(() =>
      resolveAenRuntimeProfileV1({ AGNG_AEN_PROFILE: "local_devnet" }, manifest),
    ).toThrow(/AEN_A2_CANDIDATE_REJECTED/u);
  });

  it("rejects unknown fields instead of trusting a profile discriminator", async () => {
    const manifest = await loadA2RuntimeProfileManifest(await findAenRepositoryRoot());
    expect(
      a2RuntimeProfileManifestSchema.safeParse({ ...manifest, executable: true }).success,
    ).toBe(false);
  });

  it("rejects a hard-linked checked profile", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "agng-a2-profile-hardlink-"));
    try {
      const profileDirectory = path.join(temporaryRoot, "aen", "a2", "manifests");
      await mkdir(profileDirectory, { recursive: true });
      const profilePath = path.join(profileDirectory, "runtime-profile.v1.json");
      await copyFile(
        path.join(repositoryRoot, "aen", "a2", "manifests", "runtime-profile.v1.json"),
        profilePath,
      );
      await link(profilePath, path.join(temporaryRoot, "duplicate-profile.json"));
      await expect(loadA2RuntimeProfileManifest(temporaryRoot)).rejects.toThrow(
        /AEN_A2_PROFILE_READ_INVALID/u,
      );
    } finally {
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects a symbolic-link directory component", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "agng-a2-profile-symlink-"));
    const externalRoot = await mkdtemp(path.join(os.tmpdir(), "agng-a2-profile-external-"));
    try {
      const externalDirectory = path.join(externalRoot, "a2", "manifests");
      await mkdir(externalDirectory, { recursive: true });
      await copyFile(
        path.join(repositoryRoot, "aen", "a2", "manifests", "runtime-profile.v1.json"),
        path.join(externalDirectory, "runtime-profile.v1.json"),
      );
      await symlink(externalRoot, path.join(temporaryRoot, "aen"), "dir");
      await expect(loadA2RuntimeProfileManifest(temporaryRoot)).rejects.toThrow(
        /AEN_A2_PROFILE_READ_INVALID/u,
      );
    } finally {
      await Promise.all([
        rm(temporaryRoot, { recursive: true, force: true }),
        rm(externalRoot, { recursive: true, force: true }),
      ]);
    }
  });

  it("rejects duplicate JSON keys including escape-equivalent spellings", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "agng-a2-profile-duplicate-key-"));
    try {
      const profileDirectory = path.join(temporaryRoot, "aen", "a2", "manifests");
      await mkdir(profileDirectory, { recursive: true });
      const checked = await readFile(
        path.join(repositoryRoot, "aen", "a2", "manifests", "runtime-profile.v1.json"),
        "utf8",
      );
      await writeFile(
        path.join(profileDirectory, "runtime-profile.v1.json"),
        checked.replace(
          "{",
          '{"schemaVersion":"agng-aen-runtime-profile-v1","schemaV\\u0065rsion":"agng-aen-runtime-profile-v1",',
        ),
        { mode: 0o600 },
      );
      await expect(loadA2RuntimeProfileManifest(temporaryRoot)).rejects.toThrow(
        /AEN_A2_PROFILE_READ_INVALID/u,
      );
    } finally {
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("rejects a same-inode same-size rewrite even when mtime is restored", async () => {
    const repositoryRoot = await findAenRepositoryRoot();
    const temporaryRoot = await mkdtemp(path.join(os.tmpdir(), "agng-a2-profile-ctime-race-"));
    let writer: Worker | undefined;
    try {
      const profileDirectory = path.join(temporaryRoot, "aen", "a2", "manifests");
      await mkdir(profileDirectory, { recursive: true });
      const profilePath = path.join(profileDirectory, "runtime-profile.v1.json");
      const checked = await readFile(
        path.join(repositoryRoot, "aen", "a2", "manifests", "runtime-profile.v1.json"),
        "utf8",
      );
      const padded = checked + " ".repeat(240_000 - checked.length);
      await writeFile(profilePath, padded, { mode: 0o600 });
      const fixedTimestamp = new Date("2026-01-01T00:00:00.000Z");
      utimesSync(profilePath, fixedTimestamp, fixedTimestamp);
      const initial = await stat(profilePath, { bigint: true });
      const initialMtime = fixedTimestamp;
      const initialAtime = fixedTimestamp;
      const controlBuffer = new SharedArrayBuffer(Int32Array.BYTES_PER_ELEMENT * 3);
      const control = new Int32Array(controlBuffer);
      writer = new Worker(
        String.raw`
          const { closeSync, futimesSync, openSync, writeSync } = require("node:fs");
          const { parentPort, workerData } = require("node:worker_threads");
          const control = new Int32Array(workerData.controlBuffer);
          const handle = openSync(workerData.profilePath, "r+");
          let tab = true;
          Atomics.store(control, 0, 1);
          Atomics.notify(control, 0);
          parentPort.postMessage("ready");
          while (Atomics.load(control, 1) === 0) {
            const byte = Buffer.from(tab ? "\t" : " ", "utf8");
            writeSync(handle, byte, 0, 1, workerData.offset);
            futimesSync(handle, workerData.atimeSeconds, workerData.mtimeSeconds);
            tab = !tab;
            Atomics.add(control, 2, 1);
            Atomics.notify(control, 2);
          }
          closeSync(handle);
        `,
        {
          eval: true,
          workerData: {
            atimeSeconds: initialAtime.getTime() / 1000,
            controlBuffer,
            mtimeSeconds: initialMtime.getTime() / 1000,
            offset: padded.length - 1,
            profilePath,
          },
        },
      );
      let writerFailure: Error | undefined;
      writer.on("error", (error) => {
        writerFailure = error;
      });
      const writerExit = new Promise<number>((resolve) => {
        writer?.once("exit", resolve);
      });
      await new Promise<void>((resolve, reject) => {
        writer?.once("message", () => resolve());
        writer?.once("error", reject);
      });
      expect(Atomics.load(control, 0)).toBe(1);
      const mutationCountBeforeLoad = Atomics.load(control, 2);
      const requiredMutationCount = mutationCountBeforeLoad + 32;
      const loadResult = loadA2RuntimeProfileManifest(temporaryRoot).then(
        () => ({ status: "fulfilled" as const, error: undefined }),
        (error: unknown) => ({ status: "rejected" as const, error }),
      );

      const mutationDeadline = Date.now() + 5_000;
      while (Atomics.load(control, 2) < requiredMutationCount) {
        if (Date.now() >= mutationDeadline) throw new Error("writer did not mutate during load");
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      expect(Atomics.load(control, 2)).toBeGreaterThanOrEqual(requiredMutationCount);
      const result = await loadResult;
      expect(result.status).toBe("rejected");
      expect(result.error).toBeInstanceOf(Error);
      expect((result.error as Error).message).toMatch(/AEN_A2_PROFILE_READ_INVALID/u);

      Atomics.store(control, 1, 1);
      Atomics.notify(control, 1);
      const writerExitCode = await writerExit;
      if (writerFailure) throw writerFailure;
      if (writerExitCode !== 0) throw new Error(`writer exited with code ${writerExitCode}`);
      writer = undefined;
      utimesSync(profilePath, initialAtime, initialMtime);
      const after = await stat(profilePath, { bigint: true });
      expect(after.ino).toBe(initial.ino);
      expect(after.size).toBe(initial.size);
      expect(after.mtimeNs / 1_000_000n).toBe(initial.mtimeNs / 1_000_000n);
    } finally {
      await writer?.terminate();
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  });

  it("preserves every legacy and derived override denial", async () => {
    const manifest = await loadA2RuntimeProfileManifest(await findAenRepositoryRoot());
    for (const key of AEN_DERIVED_OVERRIDE_KEYS) {
      expect(() => resolveAenRuntimeProfileV1({ [key]: "false" }, manifest)).toThrow(
        /AEN_DERIVED_OVERRIDE_FORBIDDEN/u,
      );
    }
    for (const key of AEN_LEGACY_FALSE_ONLY_KEYS) {
      expect(resolveAenRuntimeProfileV1({ [key]: "false" }, manifest).executable).toBe(false);
      expect(() => resolveAenRuntimeProfileV1({ [key]: "true" }, manifest)).toThrow(
        /AEN_FORBIDDEN_PUBLIC_FLAG/u,
      );
    }
    expect(() => resolveAenRuntimeProfileV1({ [AEN_BUILD_MARKER_KEY]: "false" }, manifest)).toThrow(
      /AEN_BUILD_MARKER_INVALID/u,
    );
  });
});
