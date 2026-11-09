import { createHash } from "node:crypto";

import { z } from "zod";

import { AEN_DEVNET_LABEL, AEN_LOCAL_CLAIM, AEN_LOCAL_DISPLAY_LABEL } from "./schemas.js";

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const gitObjectSchema = z.string().regex(/^[a-f0-9]{40}$/u);

export const AEN_A2_PINNED_BUILDER_IMAGE_DIGEST =
  "sha256:6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777" as const;
const safeRelativePathSchema = z
  .string()
  .min(1)
  .max(240)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/u)
  .refine(
    (value) =>
      !value.startsWith("/") &&
      !value.includes("//") &&
      value.split("/").every((component) => component !== "." && component !== ".."),
    { message: "path must be normalized, relative, and traversal-free" },
  );

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("A2 canonical JSON rejects non-finite numbers");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new Error("A2 canonical JSON accepts JSON values only");
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

const CANONICAL_RPC_ROUTES_INTERNAL = deepFreeze([
  { name: "subscribe", classification: "EVENT_SUBSCRIPTION_CONTROL_READ_ONLY" },
  { name: "unsubscribe", classification: "EVENT_SUBSCRIPTION_CONTROL_READ_ONLY" },
  { name: "unsubscribe_all", classification: "EVENT_SUBSCRIPTION_CONTROL_READ_ONLY" },
  { name: "health", classification: "READ_ONLY" },
  { name: "status", classification: "READ_ONLY" },
  { name: "net_info", classification: "READ_ONLY" },
  { name: "blockchain", classification: "READ_ONLY" },
  { name: "genesis", classification: "READ_ONLY" },
  { name: "genesis_chunked", classification: "READ_ONLY" },
  { name: "block", classification: "READ_ONLY" },
  { name: "block_by_hash", classification: "READ_ONLY" },
  { name: "block_results", classification: "READ_ONLY" },
  { name: "commit", classification: "READ_ONLY" },
  { name: "header", classification: "READ_ONLY" },
  { name: "header_by_hash", classification: "READ_ONLY" },
  { name: "check_tx", classification: "TRANSACTION_INGRESS_REJECTED_BY_APPLICATION" },
  { name: "tx", classification: "READ_ONLY" },
  { name: "tx_search", classification: "READ_ONLY" },
  { name: "block_search", classification: "READ_ONLY" },
  { name: "validators", classification: "READ_ONLY" },
  { name: "dump_consensus_state", classification: "READ_ONLY_DIAGNOSTIC" },
  { name: "consensus_state", classification: "READ_ONLY_DIAGNOSTIC" },
  { name: "consensus_params", classification: "READ_ONLY" },
  { name: "unconfirmed_txs", classification: "READ_ONLY" },
  { name: "num_unconfirmed_txs", classification: "READ_ONLY" },
  {
    name: "broadcast_tx_commit",
    classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
  },
  {
    name: "broadcast_tx_sync",
    classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
  },
  {
    name: "broadcast_tx_async",
    classification: "TRANSACTION_INGRESS_REJECTED_BY_NOP_MEMPOOL",
  },
  { name: "abci_query", classification: "READ_ONLY" },
  { name: "abci_info", classification: "READ_ONLY" },
  {
    name: "broadcast_evidence",
    classification: "CONSENSUS_EVIDENCE_INGRESS_PRESENT_NON_TRANSACTION",
  },
] as const);

const ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_INTERNAL = deepFreeze([
  "dial_seeds",
  "dial_peers",
  "unsafe_flush_mempool",
] as const);

const CANONICAL_RPC_ROUTES_JSON = canonicalJson(CANONICAL_RPC_ROUTES_INTERNAL);
const ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_JSON = canonicalJson(
  ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_INTERNAL,
);
const RPC_SURFACE_CANONICAL_BYTES = Buffer.from(
  canonicalJson({
    cometbftVersion: "v1.0.1",
    routes: CANONICAL_RPC_ROUTES_INTERNAL,
    absentUnsafeOrAdminRoutes: ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_INTERNAL,
  }),
  "utf8",
);

export const AEN_A2_CANONICAL_RPC_ROUTES = CANONICAL_RPC_ROUTES_INTERNAL;
export const AEN_A2_ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES = ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_INTERNAL;

export const AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256 = createHash("sha256")
  .update("AGNG_AEN_COMETBFT_V1_0_1_D1A_RPC_SURFACE_V1\0", "utf8")
  .update(RPC_SURFACE_CANONICAL_BYTES)
  .digest("hex");

export function calculateA2CandidateIdentitySha256(candidate: unknown): string {
  if (candidate === null || typeof candidate !== "object" || Array.isArray(candidate)) {
    throw new Error("A2 candidate identity requires one object");
  }
  const identityInput = { ...(candidate as Record<string, unknown>) };
  delete identityInput.candidateIdentitySha256;
  return createHash("sha256")
    .update("AGNG_AEN_A2_PRELAUNCH_CANDIDATE_V1\0", "utf8")
    .update(canonicalJson(identityInput), "utf8")
    .digest("hex");
}

export interface A2SupervisorRunIdentityInput {
  readonly candidateIdentitySha256: string;
  readonly activationNonceSha256: string;
  readonly verifierChallengeSha256: string;
  readonly supervisorJournalStartEventSha256: string;
}

export function calculateA2SupervisorRunIdentitySha256(
  input: A2SupervisorRunIdentityInput,
): string {
  for (const value of [
    input.candidateIdentitySha256,
    input.activationNonceSha256,
    input.verifierChallengeSha256,
    input.supervisorJournalStartEventSha256,
  ]) {
    if (!/^[a-f0-9]{64}$/u.test(value)) throw new Error("invalid supervisor run identity input");
  }
  return createHash("sha256")
    .update("AGNG_AEN_D1A_SUPERVISOR_RUN_IDENTITY_V1\0", "utf8")
    .update(canonicalJson(input), "utf8")
    .digest("hex");
}

export function calculateA2PostRunIdentitySha256(postRun: unknown): string {
  if (postRun === null || typeof postRun !== "object" || Array.isArray(postRun)) {
    throw new Error("A2 post-run identity requires one object");
  }
  const identityInput = { ...(postRun as Record<string, unknown>) };
  delete identityInput.postRunIdentitySha256;
  return createHash("sha256")
    .update("AGNG_AEN_D1A_POST_RUN_EVIDENCE_V1\0", "utf8")
    .update(canonicalJson(identityInput), "utf8")
    .digest("hex");
}

export const a2EvidenceReferenceSchema = z
  .object({
    path: safeRelativePathSchema,
    bytes: z.number().int().positive().max(67_108_864),
    sha256: sha256Schema,
  })
  .strict();

function a2EvidenceReferenceAtPath<const Path extends string>(path: Path) {
  return a2EvidenceReferenceSchema.extend({ path: z.literal(path) });
}

const a2DisabledCapabilitiesSchema = z
  .object({
    node: z.literal(false),
    readOnlyCometRpc: z.literal(false),
    userTransactions: z.literal(false),
    wallet: z.literal(false),
    signingClient: z.literal(false),
    cosmosSdk: z.literal(false),
    cosmosEvm: z.literal(false),
    geth: z.literal(false),
    ibc: z.literal(false),
    precompiles: z.literal(false),
    stakingActions: z.literal(false),
    governanceActions: z.literal(false),
    bridge: z.literal(false),
  })
  .strict();

const a2BootstrapCapabilitiesSchema = a2DisabledCapabilitiesSchema.extend({
  node: z.literal(true),
  readOnlyCometRpc: z.literal(true),
});

const a2ExternalAuthoritySchema = z
  .object({
    publicRpc: z.literal(false),
    publicP2p: z.literal(false),
    publicTestnet: z.literal(false),
    mainnet: z.literal(false),
    realValue: z.literal(false),
    cloudToAen: z.literal(false),
    phase6bBridge: z.literal(false),
    custody: z.literal(false),
    sale: z.literal(false),
    airdrop: z.literal(false),
  })
  .strict();

const a2PrelaunchCandidateShape = z
  .object({
    milestone: z.literal("A2_PRELAUNCH_TRANSACTION_DISABLED_CANDIDATE"),
    candidateScope: z.literal("NONAUTHORIZING_EXACT_BYTES_POINT_OF_USE_VERIFICATION_REQUIRED"),
    candidateIdentitySha256: sha256Schema,
    releaseIdentity: z
      .object({
        sourceCommit: gitObjectSchema,
        sourceTree: gitObjectSchema,
        cleanTreeEvidence: a2EvidenceReferenceSchema,
        sourceSet: a2EvidenceReferenceSchema,
        releaseRootIdentity: z.string().regex(/^agng-aen-d1a-[a-z0-9][a-z0-9._-]{0,95}$/u),
      })
      .strict(),
    build: z
      .object({
        goVersion: z.literal("1.25.12"),
        builderPlatform: z.literal("linux/arm64/v8"),
        targetPlatform: z.literal("darwin/arm64"),
        runtimeMode: z.literal("NATIVE_MACOS_BINARY"),
        cgoEnabled: z.literal(false),
        builderImageDigest: z.literal(AEN_A2_PINNED_BUILDER_IMAGE_DIGEST),
        builderImageAcquisition: a2EvidenceReferenceAtPath(
          "release/builder-image-acquisition.v1.json",
        ),
        toolchainEvidence: a2EvidenceReferenceSchema,
        moduleGraph: a2EvidenceReferenceSchema,
        goSum: a2EvidenceReferenceSchema,
        builderImageSbom: a2EvidenceReferenceAtPath("release/builder-image.sbom.v1.json"),
        builderImageLicenseInventory: a2EvidenceReferenceAtPath(
          "release/builder-image-license-inventory.v1.json",
        ),
        builderImageAdvisoryClosure: a2EvidenceReferenceAtPath(
          "release/builder-image-advisory-closure.v1.json",
        ),
        binarySbom: a2EvidenceReferenceSchema,
        licenseClosure: a2EvidenceReferenceSchema,
        advisoryClosure: a2EvidenceReferenceAtPath("release/scanner-security-evidence.v1.json"),
        releaseSecurityClosure: a2EvidenceReferenceAtPath(
          "release/release-security-closure.v1.json",
        ),
        twoBuildReceipt: a2EvidenceReferenceSchema,
      })
      .strict(),
    node: z
      .object({
        binaryPath: safeRelativePathSchema,
        binaryBytes: z.number().int().positive().max(536_870_912),
        binarySha256: sha256Schema,
        binaryFormat: z.literal("MACH_O_ARM64"),
        composition: z.literal("COMETBFT_ONLY_ABCI_BOOTSTRAP"),
        cometbftVersion: z.literal("v1.0.1"),
        cosmosSdkCompiled: z.literal(false),
        cosmosEvmCompiled: z.literal(false),
        gethCompiled: z.literal(false),
        ibcCompiled: z.literal(false),
      })
      .strict(),
    genesis: z
      .object({
        template: a2EvidenceReferenceSchema,
        resolvedInstance: a2EvidenceReferenceSchema,
        cosmosChainId: z.literal("agng-aen-devnet-1"),
        evmChainIdReservedNotActive: z.literal(462_001),
        nativeAssetCanonicalId: z.literal("aen:agng-aen-devnet-1:native:aagng:v1"),
        addressMappingVersionReservedNotActive: z.literal("AGNG_AEN_DEVNET_ADDRESS_MAPPING_V1"),
        networkManifest: a2EvidenceReferenceSchema,
        nativeAssetManifest: a2EvidenceReferenceSchema,
        addressMappingEvidence: a2EvidenceReferenceSchema,
        economicManifest: a2EvidenceReferenceSchema,
        validatorIdentityCommitment: z
          .object({
            mode: z.literal("NATIVE_AGNG_SELF_BOND_IDENTITY_COMMITMENT_ONLY"),
            consensusPower: z.literal(1),
            bankBalanceCreated: z.literal(false),
            stakingValidatorCreated: z.literal(false),
            delegationCreated: z.literal(false),
            tokenWeightedPower: z.literal(false),
            spendable: z.literal(false),
          })
          .strict(),
      })
      .strict(),
    compiledSurface: z
      .object({
        modules: z.tuple([z.literal("agng-aen-bootstrap-abci")]),
        messages: z.array(z.never()).length(0),
        precompiles: z.array(z.never()).length(0),
        moduleAccounts: z.array(z.never()).length(0),
        governanceMessages: z.array(z.never()).length(0),
        rpcSurface: z
          .object({
            cometbftVersion: z.literal("v1.0.1"),
            routeSource: z.literal(
              "github.com/cometbft/cometbft@v1.0.1/rpc/core/routes.go#Environment.GetRoutes",
            ),
            unsafeRouteSource: z.literal(
              "github.com/cometbft/cometbft@v1.0.1/rpc/core/routes.go#Environment.AddUnsafeRoutes",
            ),
            transactionRejectionBoundary: z.literal("CHECK_TX_APPLICATION_AND_NOP_MEMPOOL"),
            routes: z.custom<typeof CANONICAL_RPC_ROUTES_INTERNAL>(
              (value) => canonicalJson(value) === CANONICAL_RPC_ROUTES_JSON,
              { message: "RPC routes must equal the canonical CometBFT v1.0.1 D1A route tuple" },
            ),
            absentUnsafeOrAdminRoutes: z.custom<typeof ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_INTERNAL>(
              (value) => canonicalJson(value) === ABSENT_UNSAFE_OR_ADMIN_RPC_ROUTES_JSON,
              { message: "unsafe/admin route absence tuple must remain exact" },
            ),
            allTransactionIngressRejected: z.literal(true),
            routeFingerprintSha256: z.literal(AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256),
          })
          .strict(),
        allowlistEvidence: a2EvidenceReferenceSchema,
      })
      .strict(),
    prelaunchSecurity: z
      .object({
        secretScanReceipt: a2EvidenceReferenceAtPath("release/scanner-security-evidence.v1.json"),
      })
      .strict(),
    operatorBoundary: z
      .object({
        supervisorEvidence: a2EvidenceReferenceSchema,
        runtimeRootPolicyEvidence: a2EvidenceReferenceSchema,
        inheritedProtocol: z.literal("FD3_FD4_FD6_CAPSULE_GATE_LIFETIME_AND_STOPPED_ACK_V2"),
        pathOrArgumentActivationAuthority: z.literal(false),
        pointOfUseMustConsumeAttestedBytes: z.literal(true),
      })
      .strict(),
    prelaunchEvidenceRoot: z
      .object({
        inventory: a2EvidenceReferenceSchema,
        inventoryClosed: z.literal(true),
        boundToSourceCommit: gitObjectSchema,
        boundToSourceTree: gitObjectSchema,
        boundToBinarySha256: sha256Schema,
        boundToResolvedGenesisSha256: sha256Schema,
        evidenceBindings: z
          .object({
            cleanTreeEvidenceSha256: sha256Schema,
            sourceSetSha256: sha256Schema,
            builderImageAcquisitionSha256: sha256Schema,
            toolchainEvidenceSha256: sha256Schema,
            moduleGraphSha256: sha256Schema,
            goSumSha256: sha256Schema,
            builderImageSbomSha256: sha256Schema,
            builderImageLicenseInventorySha256: sha256Schema,
            builderImageAdvisoryClosureSha256: sha256Schema,
            binarySbomSha256: sha256Schema,
            licenseClosureSha256: sha256Schema,
            advisoryClosureSha256: sha256Schema,
            releaseSecurityClosureSha256: sha256Schema,
            twoBuildReceiptSha256: sha256Schema,
            genesisTemplateSha256: sha256Schema,
            networkManifestSha256: sha256Schema,
            nativeAssetManifestSha256: sha256Schema,
            addressMappingEvidenceSha256: sha256Schema,
            economicManifestSha256: sha256Schema,
            compiledSurfaceSha256: sha256Schema,
            prelaunchSecretScanReceiptSha256: sha256Schema,
            supervisorEvidenceSha256: sha256Schema,
            runtimeRootPolicyEvidenceSha256: sha256Schema,
          })
          .strict(),
        boundToRpcRouteFingerprintSha256: z.literal(AEN_A2_CANONICAL_RPC_ROUTE_FINGERPRINT_SHA256),
        runtimeImageNotUsed: z.literal(true),
      })
      .strict(),
    capabilities: a2BootstrapCapabilitiesSchema,
    externalAuthorities: a2ExternalAuthoritySchema,
  })
  .strict();

function candidateEvidenceReferences(
  candidate: z.infer<typeof a2PrelaunchCandidateShape>,
): z.infer<typeof a2EvidenceReferenceSchema>[] {
  return [
    candidate.releaseIdentity.cleanTreeEvidence,
    candidate.releaseIdentity.sourceSet,
    candidate.build.builderImageAcquisition,
    candidate.build.toolchainEvidence,
    candidate.build.moduleGraph,
    candidate.build.goSum,
    candidate.build.builderImageSbom,
    candidate.build.builderImageLicenseInventory,
    candidate.build.builderImageAdvisoryClosure,
    candidate.build.binarySbom,
    candidate.build.licenseClosure,
    candidate.build.advisoryClosure,
    candidate.build.releaseSecurityClosure,
    candidate.build.twoBuildReceipt,
    candidate.genesis.template,
    candidate.genesis.resolvedInstance,
    candidate.genesis.networkManifest,
    candidate.genesis.nativeAssetManifest,
    candidate.genesis.addressMappingEvidence,
    candidate.genesis.economicManifest,
    candidate.compiledSurface.allowlistEvidence,
    candidate.prelaunchSecurity.secretScanReceipt,
    candidate.operatorBoundary.supervisorEvidence,
    candidate.operatorBoundary.runtimeRootPolicyEvidence,
    candidate.prelaunchEvidenceRoot.inventory,
  ];
}

function addBindingIssue(context: z.RefinementCtx, path: (string | number)[]): void {
  context.addIssue({
    code: "custom",
    path,
    message: "A2 evidence-root binding must equal the attested candidate identity",
  });
}

export const a2PrelaunchCandidateSchema = a2PrelaunchCandidateShape.superRefine(
  (candidate, context) => {
    if (candidate.candidateIdentitySha256 !== calculateA2CandidateIdentitySha256(candidate)) {
      context.addIssue({
        code: "custom",
        path: ["candidateIdentitySha256"],
        message: "candidate identity must equal the canonical complete candidate projection",
      });
    }

    if (candidate.releaseIdentity.sourceCommit === candidate.releaseIdentity.sourceTree) {
      context.addIssue({
        code: "custom",
        path: ["releaseIdentity", "sourceTree"],
        message: "source commit and source tree must remain distinct Git object identities",
      });
    }

    if (
      canonicalJson(candidate.prelaunchSecurity.secretScanReceipt) !==
      canonicalJson(candidate.build.advisoryClosure)
    ) {
      context.addIssue({
        code: "custom",
        path: ["prelaunchSecurity", "secretScanReceipt"],
        message:
          "prelaunch secret-scan and advisory closure must bind the one combined scanner-security evidence artifact",
      });
    }

    const references = candidateEvidenceReferences(candidate).filter(
      (reference) => reference !== candidate.prelaunchSecurity.secretScanReceipt,
    );
    const paths = references.map((reference) => reference.path);
    if (new Set(paths).size !== paths.length) {
      context.addIssue({
        code: "custom",
        path: ["prelaunchEvidenceRoot", "inventory"],
        message:
          "prelaunch evidence categories other than the exact combined scanner-security roles must use distinct inventoried paths",
      });
    }

    if (candidate.genesis.template.sha256 === candidate.genesis.resolvedInstance.sha256) {
      context.addIssue({
        code: "custom",
        path: ["genesis", "resolvedInstance", "sha256"],
        message: "resolved instance genesis must remain distinct from its sanitized template",
      });
    }

    const root = candidate.prelaunchEvidenceRoot;
    const bindings: [boolean, (string | number)[]][] = [
      [
        root.boundToSourceCommit === candidate.releaseIdentity.sourceCommit,
        ["prelaunchEvidenceRoot", "boundToSourceCommit"],
      ],
      [
        root.boundToSourceTree === candidate.releaseIdentity.sourceTree,
        ["prelaunchEvidenceRoot", "boundToSourceTree"],
      ],
      [
        root.boundToBinarySha256 === candidate.node.binarySha256,
        ["prelaunchEvidenceRoot", "boundToBinarySha256"],
      ],
      [
        root.boundToResolvedGenesisSha256 === candidate.genesis.resolvedInstance.sha256,
        ["prelaunchEvidenceRoot", "boundToResolvedGenesisSha256"],
      ],
    ];
    for (const [matches, path] of bindings) {
      if (!matches) addBindingIssue(context, path);
    }

    const evidenceBindings: [keyof typeof root.evidenceBindings, string][] = [
      ["cleanTreeEvidenceSha256", candidate.releaseIdentity.cleanTreeEvidence.sha256],
      ["sourceSetSha256", candidate.releaseIdentity.sourceSet.sha256],
      ["builderImageAcquisitionSha256", candidate.build.builderImageAcquisition.sha256],
      ["toolchainEvidenceSha256", candidate.build.toolchainEvidence.sha256],
      ["moduleGraphSha256", candidate.build.moduleGraph.sha256],
      ["goSumSha256", candidate.build.goSum.sha256],
      ["builderImageSbomSha256", candidate.build.builderImageSbom.sha256],
      ["builderImageLicenseInventorySha256", candidate.build.builderImageLicenseInventory.sha256],
      ["builderImageAdvisoryClosureSha256", candidate.build.builderImageAdvisoryClosure.sha256],
      ["binarySbomSha256", candidate.build.binarySbom.sha256],
      ["licenseClosureSha256", candidate.build.licenseClosure.sha256],
      ["advisoryClosureSha256", candidate.build.advisoryClosure.sha256],
      ["releaseSecurityClosureSha256", candidate.build.releaseSecurityClosure.sha256],
      ["twoBuildReceiptSha256", candidate.build.twoBuildReceipt.sha256],
      ["genesisTemplateSha256", candidate.genesis.template.sha256],
      ["networkManifestSha256", candidate.genesis.networkManifest.sha256],
      ["nativeAssetManifestSha256", candidate.genesis.nativeAssetManifest.sha256],
      ["addressMappingEvidenceSha256", candidate.genesis.addressMappingEvidence.sha256],
      ["economicManifestSha256", candidate.genesis.economicManifest.sha256],
      ["compiledSurfaceSha256", candidate.compiledSurface.allowlistEvidence.sha256],
      ["prelaunchSecretScanReceiptSha256", candidate.prelaunchSecurity.secretScanReceipt.sha256],
      ["supervisorEvidenceSha256", candidate.operatorBoundary.supervisorEvidence.sha256],
      [
        "runtimeRootPolicyEvidenceSha256",
        candidate.operatorBoundary.runtimeRootPolicyEvidence.sha256,
      ],
    ];
    for (const [key, expected] of evidenceBindings) {
      if (root.evidenceBindings[key] !== expected) {
        addBindingIssue(context, ["prelaunchEvidenceRoot", "evidenceBindings", key]);
      }
    }
  },
);

const a2PostRunShape = z
  .object({
    milestone: z.literal("AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING"),
    evidenceScope: z.literal("NONAUTHORIZING_AUDIT_PENDING_SCHEMA_PROJECTION"),
    postRunIdentitySha256: sha256Schema,
    runtime: z
      .object({
        rootPolicy: z.literal("OWNER_ONLY_NONSYNCHRONIZED_RUNTIME_ROOT_V1"),
        rootContainsNoReadableAbsolutePathInEvidence: z.literal(true),
        freshnessContract: z
          .object({
            exclusiveActivationClaimReceipt: a2EvidenceReferenceSchema,
            verifierChallengeReceipt: a2EvidenceReferenceSchema,
            verifierChallengeSha256: sha256Schema,
            verifierGeneratedChallenge: z.literal(true),
            verifierChallengeIssuedAfterExclusiveClaim: z.literal(true),
            activationNonceSha256: sha256Schema,
            supervisorJournalStartReceipt: a2EvidenceReferenceSchema,
            consumedOnceNonceReceipt: a2EvidenceReferenceSchema,
            nonceConsumptionJournaledBeforeNodeStart: z.literal(true),
            consumedOnceEnforcementAtPointOfUseRequired: z.literal(true),
            futurePointOfUseVerifierRequired: z.literal(true),
            parseTimeAntiReplayAuthority: z.literal(false),
          })
          .strict(),
        supervisorRunIdentitySha256: sha256Schema,
        launchedBinaryIdentityReceipt: a2EvidenceReferenceSchema,
        socketInventory: a2EvidenceReferenceSchema,
        transactionRejectionReceipt: a2EvidenceReferenceSchema,
        finalizedBlockReceipt: a2EvidenceReferenceSchema,
        restartReceipt: a2EvidenceReferenceSchema,
        stateBackupReceipt: a2EvidenceReferenceSchema,
        validatorKeyBackupReceipt: a2EvidenceReferenceSchema,
        restoreReceipt: a2EvidenceReferenceSchema,
        signerFencingReceipt: a2EvidenceReferenceSchema,
        secretScanReceipt: a2EvidenceReferenceSchema,
      })
      .strict(),
    postRunEvidenceRoot: z
      .object({
        inventory: a2EvidenceReferenceSchema,
        inventoryClosed: z.literal(true),
        boundToCandidateIdentitySha256: sha256Schema,
        boundToPrelaunchInventorySha256: sha256Schema,
        boundToSourceCommit: gitObjectSchema,
        boundToSourceTree: gitObjectSchema,
        boundToBinarySha256: sha256Schema,
        boundToResolvedGenesisSha256: sha256Schema,
        boundToSupervisorRunIdentitySha256: sha256Schema,
        boundToActivationNonceSha256: sha256Schema,
        boundToVerifierChallengeSha256: sha256Schema,
        receiptBindings: z
          .object({
            exclusiveActivationClaimReceiptSha256: sha256Schema,
            verifierChallengeReceiptSha256: sha256Schema,
            supervisorJournalStartReceiptSha256: sha256Schema,
            consumedOnceNonceReceiptSha256: sha256Schema,
            launchedBinaryIdentityReceiptSha256: sha256Schema,
            socketInventorySha256: sha256Schema,
            transactionRejectionReceiptSha256: sha256Schema,
            finalizedBlockReceiptSha256: sha256Schema,
            restartReceiptSha256: sha256Schema,
            stateBackupReceiptSha256: sha256Schema,
            validatorKeyBackupReceiptSha256: sha256Schema,
            restoreReceiptSha256: sha256Schema,
            signerFencingReceiptSha256: sha256Schema,
            secretScanReceiptSha256: sha256Schema,
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export const a2PostRunAuditSchema = a2PostRunShape.superRefine((postRun, context) => {
  if (postRun.postRunIdentitySha256 !== calculateA2PostRunIdentitySha256(postRun)) {
    context.addIssue({
      code: "custom",
      path: ["postRunIdentitySha256"],
      message: "post-run identity must cover the complete canonical post-run projection",
    });
  }

  const freshness = postRun.runtime.freshnessContract;
  const root = postRun.postRunEvidenceRoot;
  const expectedRunIdentity = calculateA2SupervisorRunIdentitySha256({
    candidateIdentitySha256: root.boundToCandidateIdentitySha256,
    activationNonceSha256: freshness.activationNonceSha256,
    verifierChallengeSha256: freshness.verifierChallengeSha256,
    supervisorJournalStartEventSha256: freshness.supervisorJournalStartReceipt.sha256,
  });
  const bindings: [boolean, (string | number)[]][] = [
    [
      postRun.runtime.supervisorRunIdentitySha256 === expectedRunIdentity,
      ["runtime", "supervisorRunIdentitySha256"],
    ],
    [
      root.boundToSupervisorRunIdentitySha256 === postRun.runtime.supervisorRunIdentitySha256,
      ["postRunEvidenceRoot", "boundToSupervisorRunIdentitySha256"],
    ],
    [
      root.boundToActivationNonceSha256 === freshness.activationNonceSha256,
      ["postRunEvidenceRoot", "boundToActivationNonceSha256"],
    ],
    [
      root.boundToVerifierChallengeSha256 === freshness.verifierChallengeSha256,
      ["postRunEvidenceRoot", "boundToVerifierChallengeSha256"],
    ],
  ];
  for (const [matches, path] of bindings) {
    if (!matches) addBindingIssue(context, path);
  }

  const receiptBindings: [keyof typeof root.receiptBindings, string][] = [
    ["exclusiveActivationClaimReceiptSha256", freshness.exclusiveActivationClaimReceipt.sha256],
    ["verifierChallengeReceiptSha256", freshness.verifierChallengeReceipt.sha256],
    ["supervisorJournalStartReceiptSha256", freshness.supervisorJournalStartReceipt.sha256],
    ["consumedOnceNonceReceiptSha256", freshness.consumedOnceNonceReceipt.sha256],
    ["launchedBinaryIdentityReceiptSha256", postRun.runtime.launchedBinaryIdentityReceipt.sha256],
    ["socketInventorySha256", postRun.runtime.socketInventory.sha256],
    ["transactionRejectionReceiptSha256", postRun.runtime.transactionRejectionReceipt.sha256],
    ["finalizedBlockReceiptSha256", postRun.runtime.finalizedBlockReceipt.sha256],
    ["restartReceiptSha256", postRun.runtime.restartReceipt.sha256],
    ["stateBackupReceiptSha256", postRun.runtime.stateBackupReceipt.sha256],
    ["validatorKeyBackupReceiptSha256", postRun.runtime.validatorKeyBackupReceipt.sha256],
    ["restoreReceiptSha256", postRun.runtime.restoreReceipt.sha256],
    ["signerFencingReceiptSha256", postRun.runtime.signerFencingReceipt.sha256],
    ["secretScanReceiptSha256", postRun.runtime.secretScanReceipt.sha256],
  ];
  for (const [key, expected] of receiptBindings) {
    if (root.receiptBindings[key] !== expected) {
      addBindingIssue(context, ["postRunEvidenceRoot", "receiptBindings", key]);
    }
  }
});

const prelaunchEvidenceNameSchema = z.enum([
  "EXACT_COMMITTED_SOURCE",
  "ACTUAL_DEPENDENCY_CLOSURE",
  "TWO_BUILD_BINARY_IDENTITY",
  "BUILDER_AND_BINARY_SBOM",
  "LICENSE_AND_ADVISORY_CLOSURE",
  "RESOLVED_GENESIS",
  "COMPILED_SURFACE_ALLOWLIST",
  "COMPATIBLE_OPERATOR_SUPERVISOR",
  "OWNER_ONLY_RUNTIME_ROOT_POLICY",
  "PRELAUNCH_SECRET_SCAN_RECEIPT",
  "CLOSED_PRELAUNCH_ATTESTATION_INVENTORY",
]);

const pendingPostRunEvidenceSchema = z.tuple([
  z.literal("POINT_OF_USE_FRESH_CHALLENGE_AFTER_EXCLUSIVE_CLAIM"),
  z.literal("CONSUMED_ONCE_NONCE_JOURNAL_RECEIPT"),
  z.literal("LAUNCHED_BINARY_IDENTITY_RECEIPT"),
  z.literal("LOOPBACK_SOCKET_INVENTORY"),
  z.literal("TRANSACTION_REJECTION_RECEIPT"),
  z.literal("FINALIZED_BLOCK_RECEIPT"),
  z.literal("RESTART_RECEIPT"),
  z.literal("BACKUP_RESTORE_RECEIPTS"),
  z.literal("SIGNER_FENCING_RECEIPT"),
  z.literal("RUNTIME_SECRET_SCAN_RECEIPT"),
  z.literal("CLOSED_POST_RUN_ATTESTATION_INVENTORY"),
]);

const blockedActivationSchema = z
  .object({
    state: z.literal("BLOCKED_A2_EVIDENCE"),
    candidate: z.null(),
    postRun: z.null(),
    missingPrelaunchEvidence: z.array(prelaunchEvidenceNameSchema).min(1),
    pendingPostRunEvidence: pendingPostRunEvidenceSchema,
  })
  .strict();

const prelaunchActivationSchema = z
  .object({
    state: z.literal("A2_PRELAUNCH_CANDIDATE"),
    candidate: a2PrelaunchCandidateSchema,
    postRun: z.null(),
    missingPrelaunchEvidence: z.array(z.never()).length(0),
    pendingPostRunEvidence: pendingPostRunEvidenceSchema,
  })
  .strict();

const rejectedCandidateSchema = z
  .object({
    state: z.literal("A2_PRELAUNCH_CANDIDATE_REJECTED"),
    candidate: z.null(),
    postRun: z.null(),
    rejection: z
      .object({
        candidateIdentitySha256: sha256Schema,
        reason: z.enum([
          "POINT_OF_USE_BYTE_MISMATCH",
          "SUPERVISOR_UNAVAILABLE",
          "RUNTIME_ROOT_INVALID",
          "LISTENER_PREFLIGHT_FAILED",
          "CONCURRENT_ACTIVATION_REJECTED",
          "OPERATOR_ABORTED",
        ]),
        receipt: a2EvidenceReferenceSchema,
        outcome: z.literal("NO_NODE_START_NO_RUNTIME_AUTHORITY"),
      })
      .strict(),
    missingPrelaunchEvidence: z.array(z.never()).length(0),
    pendingPostRunEvidence: pendingPostRunEvidenceSchema,
  })
  .strict();

export const a2DeployedAuditPendingSchema = z
  .object({
    state: z.literal("AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING"),
    candidate: a2PrelaunchCandidateSchema,
    postRun: a2PostRunAuditSchema,
    missingPrelaunchEvidence: z.array(z.never()).length(0),
    pendingPostRunEvidence: z.array(z.never()).length(0),
  })
  .strict()
  .superRefine((envelope, context) => {
    const candidate = envelope.candidate;
    const root = envelope.postRun.postRunEvidenceRoot;
    const bindings: [boolean, (string | number)[]][] = [
      [
        root.boundToCandidateIdentitySha256 === candidate.candidateIdentitySha256,
        ["postRun", "postRunEvidenceRoot", "boundToCandidateIdentitySha256"],
      ],
      [
        root.boundToPrelaunchInventorySha256 === candidate.prelaunchEvidenceRoot.inventory.sha256,
        ["postRun", "postRunEvidenceRoot", "boundToPrelaunchInventorySha256"],
      ],
      [
        root.boundToSourceCommit === candidate.releaseIdentity.sourceCommit,
        ["postRun", "postRunEvidenceRoot", "boundToSourceCommit"],
      ],
      [
        root.boundToSourceTree === candidate.releaseIdentity.sourceTree,
        ["postRun", "postRunEvidenceRoot", "boundToSourceTree"],
      ],
      [
        root.boundToBinarySha256 === candidate.node.binarySha256,
        ["postRun", "postRunEvidenceRoot", "boundToBinarySha256"],
      ],
      [
        root.boundToResolvedGenesisSha256 === candidate.genesis.resolvedInstance.sha256,
        ["postRun", "postRunEvidenceRoot", "boundToResolvedGenesisSha256"],
      ],
    ];
    for (const [matches, path] of bindings) {
      if (!matches) addBindingIssue(context, path);
    }

    const postRunReferences = [
      envelope.postRun.runtime.freshnessContract.exclusiveActivationClaimReceipt,
      envelope.postRun.runtime.freshnessContract.verifierChallengeReceipt,
      envelope.postRun.runtime.freshnessContract.supervisorJournalStartReceipt,
      envelope.postRun.runtime.freshnessContract.consumedOnceNonceReceipt,
      envelope.postRun.runtime.launchedBinaryIdentityReceipt,
      envelope.postRun.runtime.socketInventory,
      envelope.postRun.runtime.transactionRejectionReceipt,
      envelope.postRun.runtime.finalizedBlockReceipt,
      envelope.postRun.runtime.restartReceipt,
      envelope.postRun.runtime.stateBackupReceipt,
      envelope.postRun.runtime.validatorKeyBackupReceipt,
      envelope.postRun.runtime.restoreReceipt,
      envelope.postRun.runtime.signerFencingReceipt,
      envelope.postRun.runtime.secretScanReceipt,
      envelope.postRun.postRunEvidenceRoot.inventory,
    ];
    const postRunPaths = postRunReferences.map((reference) => reference.path);
    const prelaunchPaths = new Set(
      candidateEvidenceReferences(candidate).map((reference) => reference.path),
    );
    if (
      new Set(postRunPaths).size !== postRunPaths.length ||
      postRunPaths.some((path) => prelaunchPaths.has(path))
    ) {
      context.addIssue({
        code: "custom",
        path: ["postRun", "postRunEvidenceRoot", "inventory"],
        message: "post-run evidence paths must be distinct from each other and prelaunch evidence",
      });
    }
  });

export const a2RuntimeProfileManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-runtime-profile-v1"),
    selector: z.literal("AGNG_AEN_PROFILE"),
    contract: z.literal("A2_D1A_COMET_ONLY_BOOTSTRAP"),
    defaultProfile: z.literal("disabled"),
    allowedProfiles: z.tuple([z.literal("disabled"), z.literal("local_devnet")]),
    environmentLabel: z.literal(AEN_DEVNET_LABEL),
    networkClaim: z.literal(AEN_LOCAL_CLAIM),
    displayLabel: z.literal(AEN_LOCAL_DISPLAY_LABEL),
    localDevnetActivation: z.discriminatedUnion("state", [
      blockedActivationSchema,
      prelaunchActivationSchema,
      rejectedCandidateSchema,
      a2DeployedAuditPendingSchema,
    ]),
    disabledCapabilities: a2DisabledCapabilitiesSchema,
    externalAuthorities: a2ExternalAuthoritySchema,
  })
  .strict();

export const a2WorkspaceLockManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-workspace-lock-v1"),
    kind: z.literal("agng.aen.workspace-lock.v1"),
    parentA1: z
      .object({
        commit: z.literal("26787cc9719564393a564510c2a5482f0944669c"),
        pnpmLockSha256: z.literal(
          "c28129f1c2ae5b21350ac0fdcc954e6983e336ffe6005739d1288c88fc745faf",
        ),
        pnpmLockBytes: z.literal(493_877),
        authority: z.literal("IMMUTABLE_A1_RELEASE_INPUT"),
      })
      .strict(),
    currentA2: z
      .object({
        path: z.literal("pnpm-lock.yaml"),
        sha256: sha256Schema,
        bytes: z.number().int().positive(),
        packageManager: z.literal("pnpm@11.13.0"),
        nodeVersion: z.literal("24.18.0"),
        authority: z.literal("A2_SOURCE_CHECKPOINT_INPUT"),
      })
      .strict(),
    identitiesDistinct: z.literal(true),
    activationAuthority: z.literal("NONE"),
  })
  .strict()
  .superRefine((manifest, context) => {
    if (manifest.currentA2.sha256 === manifest.parentA1.pnpmLockSha256) {
      context.addIssue({
        code: "custom",
        path: ["currentA2", "sha256"],
        message: "A2 workspace lock must remain distinct from its immutable A1 parent",
      });
    }
  });

export type A2EvidenceReference = z.infer<typeof a2EvidenceReferenceSchema>;
export type A2PrelaunchCandidate = z.infer<typeof a2PrelaunchCandidateSchema>;
export type A2PostRunAudit = z.infer<typeof a2PostRunAuditSchema>;
export type A2DeployedAuditPending = z.infer<typeof a2DeployedAuditPendingSchema>;
export type A2RuntimeProfileManifest = z.infer<typeof a2RuntimeProfileManifestSchema>;
export type A2WorkspaceLockManifest = z.infer<typeof a2WorkspaceLockManifestSchema>;
