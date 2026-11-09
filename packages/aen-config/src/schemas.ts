import { z } from "zod";

export const AEN_DEVNET_LABEL = "DEVNET / NO EXTERNAL VALUE INTENDED" as const;
export const AEN_LOCAL_CLAIM = "AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET" as const;
export const AEN_LOCAL_DISPLAY_LABEL =
  "Single-operator development network — not decentralized" as const;

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const gitCommitSchema = z.string().regex(/^[a-f0-9]{40}$/u);
const positiveBaseUnitAmountSchema = z.string().regex(/^[1-9][0-9]*$/u);
const nonnegativeBaseUnitAmountSchema = z.string().regex(/^(0|[1-9][0-9]*)$/u);

export const stackManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-stack-v0"),
    stage: z.literal("A1_PINNED_NOT_EXECUTABLE"),
    selectedAt: z.iso.date(),
    target: z.literal("SOVEREIGN_POS_COSMOS_EVM"),
    publicNetworkAllowed: z.literal(false),
    upstream: z
      .object({
        repository: z.literal("https://github.com/cosmos/evm"),
        release: z.string().min(1),
        commit: gitCommitSchema,
        tree: gitCommitSchema,
        licenseSpdx: z.literal("Apache-2.0"),
        sourceAcquisitionManifestPath: z.literal("aen/manifests/build-toolchain.v1.json"),
        preOneStabilityWarning: z.literal(true),
      })
      .strict(),
    toolchain: z
      .object({
        go: z.string().min(1),
        cgoRequired: z.literal(true),
        node: z.literal("24.18.0"),
        pnpm: z.literal("11.13.0"),
        hostGoInstalled: z.boolean(),
        buildIsolation: z.enum([
          "PINNED_CONTAINER_PLANNED",
          "PINNED_CONTAINER_EVIDENCED",
          "BASE_TOOLCHAIN_IMAGE_PINNED_EXECUTABLE_COMPOSITION_REQUIRED",
          "PINNED_HOST_TOOLCHAIN",
        ]),
        buildToolchainManifestPath: z.literal("aen/manifests/build-toolchain.v1.json"),
      })
      .strict(),
    dependencies: z
      .array(
        z
          .object({
            name: z.string().min(1),
            version: z.string().min(1),
            source: z.url(),
            commit: gitCommitSchema,
            licenseSpdx: z.string().min(1),
            compiledIntoNode: z.boolean(),
          })
          .strict(),
      )
      .min(4),
    goModuleReplacements: z.array(
      z
        .object({
          from: z.string().min(1),
          to: z.string().min(1),
          version: z.string().min(1),
          securityCritical: z.boolean(),
        })
        .strict(),
    ),
    advisories: z.array(
      z
        .object({
          id: z.string().min(1),
          severity: z.enum(["critical", "high", "moderate", "low"]),
          disposition: z.enum([
            "OUTSIDE_AFFECTED_RANGE",
            "PATCHED_BY_SELECTED_RELEASE",
            "CONTROL_REQUIRED_BEFORE_ACTIVATION",
          ]),
          url: z.url(),
          control: z.string().min(1),
        })
        .strict(),
    ),
    referenceChainRestrictions: z
      .object({
        mayRunUnmodified: z.literal(false),
        reason: z.string().min(1),
        forbiddenCompiledModules: z.array(z.string().min(1)).min(3),
        forbiddenPrecompiles: z.array(z.string().min(1)).min(3),
      })
      .strict(),
    activationBlockers: z.array(z.string().min(1)).min(1),
  })
  .strict();

export const runtimeProfileManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-runtime-profile-v0"),
    selector: z.literal("AGNG_AEN_PROFILE"),
    architectureBuildMarker: z.literal(true),
    defaultProfile: z.literal("disabled"),
    allowedProfiles: z.tuple([z.literal("disabled"), z.literal("local_devnet")]),
    localDevnetActivation: z
      .object({
        state: z.literal("BLOCKED_A1"),
        testAttestationSha256: z.null(),
        nodeBinarySha256: z.null(),
        instanceGenesisSha256: z.null(),
      })
      .strict(),
    implementationStage: z.literal("A1_POLICY_PIN_PARTIAL"),
    effectiveCapabilities: z
      .object({
        node: z.literal(false),
        rpc: z.literal(false),
        wallet: z.literal(false),
        externalWallet: z.literal(false),
        signing: z.literal(false),
        nativePos: z.literal(false),
        stakingActions: z.literal(false),
        stakingUi: z.literal(false),
        governanceActions: z.literal(false),
        governanceUi: z.literal(false),
        tokenFactory: z.literal(false),
        onChainArt: z.literal(false),
        dex: z.literal(false),
        artifactExchange: z.literal(false),
        exactOutputSwap: z.literal(false),
        nativeEvmRepresentation: z.literal(false),
        stark: z.literal(false),
      })
      .strict(),
    externalAuthoritiesEnabled: z
      .object({
        publicRpc: z.literal(false),
        publicTestnet: z.literal(false),
        mainnet: z.literal(false),
        realValue: z.literal(false),
        bridge: z.literal(false),
        custody: z.literal(false),
        hostedWallet: z.literal(false),
        sale: z.literal(false),
        airdrop: z.literal(false),
        externalLiquidity: z.literal(false),
        cloudLoopbackProxy: z.literal(false),
      })
      .strict(),
    runtimeRootPolicy: z
      .object({
        requiredAtA2: z.literal(true),
        absolutePathRequired: z.literal(true),
        ownerOnlyPermissionsRequired: z.literal(true),
        outsideRepositoryRequired: z.literal(true),
        outsideSyncedRootsRequired: z.literal(true),
      })
      .strict(),
  })
  .strict();

export const networkManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-network-v0"),
    domain: z.literal("AEN"),
    profile: z.literal("local-one"),
    environmentLabel: z.literal(AEN_DEVNET_LABEL),
    claim: z.literal(AEN_LOCAL_CLAIM),
    displayLabel: z.literal(AEN_LOCAL_DISPLAY_LABEL),
    operatorFailureDomains: z.literal(1),
    validatorCount: z.literal(1),
    physicalHostCount: z.literal(1),
    bftClaim: z.literal(false),
    decentralizedClaim: z.literal(false),
    chainIds: z
      .object({
        cosmosDevnet: z.literal("agng-aen-devnet-1"),
        evmDevnet: z.literal(462_001),
        cosmosCaip2: z.string().regex(/^cosmos:[a-z][a-z0-9-]{2,47}$/u),
        evmCaip2: z.string().regex(/^eip155:[1-9][0-9]*$/u),
      })
      .strict(),
    addressIdentity: z
      .object({
        accountBech32Prefix: z.literal("agng"),
        validatorOperatorBech32Prefix: z.literal("agngvaloper"),
        validatorConsensusBech32Prefix: z.literal("agngvalcons"),
        bip44CoinType: z.literal(60),
        accountAlgorithm: z.literal("eth_secp256k1"),
        cosmosEvmMapping: z.literal("SAME_20_BYTE_ACCOUNT_ID_DIFFERENT_ENCODINGS"),
        mappingVersion: z.literal("AGNG_AEN_DEVNET_ADDRESS_MAPPING_V1"),
        accountDerivationPath: z.literal("m/44'/60'/0'/0/0"),
        validatorConsensusKeyPolicy: z.literal(
          "RUNTIME_GENERATED_COMET_ED25519_OUTSIDE_REPOSITORY",
        ),
        collisionCheckState: z.literal("PENDING_A2_REAL_KEYS"),
        collisionCheckEvidenceSha256: z.null(),
      })
      .strict(),
    endpoints: z.array(
      z
        .object({
          kind: z.enum(["comet_rpc", "p2p", "rest", "grpc", "evm_http", "evm_ws", "metrics"]),
          host: z.literal("127.0.0.1"),
          port: z.number().int().min(1024).max(65_535),
          public: z.literal(false),
          unsafe: z.literal(false),
        })
        .strict(),
    ),
    separation: z
      .object({
        sharesChainIdWithUol: z.literal(false),
        sharesChainIdWithOcl: z.literal(false),
        sharesKeysWithUol: z.literal(false),
        sharesKeysWithOcl: z.literal(false),
        sharesStateWithUol: z.literal(false),
        sharesStateWithOcl: z.literal(false),
        uolBridge: z.literal(false),
        oclBridge: z.literal(false),
        phase6bBridge: z.literal(false),
        sacredInputReachable: z.literal(false),
        drilReachable: z.literal(false),
        externalValueIntended: z.literal(false),
        ibcEnabled: z.literal(false),
        externalBridgeEnabled: z.literal(false),
        publicRpcEnabled: z.literal(false),
      })
      .strict(),
  })
  .strict();

export const nativeAssetManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-native-asset-v0"),
    assetClass: z.literal("NativeAGNG"),
    identity: z
      .object({
        domain: z.literal("AEN"),
        cosmosChainId: z.string().min(1),
        baseDenom: z.literal("aagng"),
        displayDenom: z.literal("AGNG"),
        exponent: z.literal(18),
        version: z.literal(1),
        canonicalId: z.string().min(1),
        canonicalIdDerivation: z.literal("aen:<cosmos_chain_id>:native:<base_denom>:v<version>"),
      })
      .strict(),
    denominationBindings: z
      .object({
        gasDenom: z.literal("aagng"),
        bondDenom: z.literal("aagng"),
        governanceDepositDenom: z.literal("aagng"),
        mintDenom: z.literal("aagng"),
      })
      .strict(),
    activationBindings: z
      .object({
        walletDerivationScheme: z.literal("BIP44_60_ETH_SECP256K1_V1"),
        executionAllowlistSha256: sha256Schema,
        governanceVoteCalculator: z.null(),
        feeHandler: z.null(),
        distributionHandler: z.null(),
        mintHandler: z.null(),
        state: z.literal("UNWIRED_BLOCKED_A1"),
      })
      .strict(),
    soleProtocolAuthorityFor: z.tuple([
      z.literal("gas"),
      z.literal("bond"),
      z.literal("delegation"),
      z.literal("slashing"),
      z.literal("rewards"),
      z.literal("issuance"),
      z.literal("protocol_governance"),
    ]),
    nonnativeAuthority: z.literal("NONE"),
    evmRepresentation: z
      .object({
        mode: z.enum(["UNSELECTED_BLOCKED", "WERC20_INTERFACE", "WAGNG_ESCROW"]),
        enabled: z.boolean(),
        selectionRequiredBeforeNodeActivation: z.literal(true),
      })
      .strict(),
    feeOnTransfer: z.literal(false),
    activationAllowed: z.boolean(),
  })
  .strict();

export const executionAllowlistManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-execution-allowlist-v0"),
    status: z.enum(["TARGET_NOT_WIRED", "WIRED_AND_VERIFIED"]),
    defaultDeny: z.literal(true),
    targetModules: z.array(
      z
        .object({
          name: z.string().min(1),
          purpose: z.string().min(1),
          sourcePackage: z.string().min(1),
        })
        .strict(),
    ),
    activatedModules: z.array(
      z
        .object({
          name: z.string().min(1),
          wiringSha256: sha256Schema,
        })
        .strict(),
    ),
    deniedModules: z.array(z.string().min(1)),
    activatedPrecompiles: z.array(
      z
        .object({
          name: z.string().min(1),
          address: z.string().regex(/^0x[a-fA-F0-9]{40}$/u),
          bytecodeSha256: sha256Schema,
        })
        .strict(),
    ),
    deniedPrecompiles: z.array(z.string().min(1)),
    activatedMessages: z.array(
      z
        .object({
          typeUrl: z.string().startsWith("/"),
          module: z.string().min(1),
        })
        .strict(),
    ),
    moduleAccounts: z.array(
      z
        .object({
          name: z.string().min(1),
          permissions: z.array(z.string().min(1)),
        })
        .strict(),
    ),
    governance: z
      .object({
        defaultDeny: z.literal(true),
        allowedProposalTypeUrls: z.array(z.string().startsWith("/")),
      })
      .strict(),
    dynamicTokenPairs: z
      .object({
        enabled: z.literal(false),
        allowedPairs: z.tuple([]),
      })
      .strict(),
    bridgeRoutes: z.tuple([]),
    activationBlockedUntilNodeWiringVerified: z.boolean(),
  })
  .strict();

export const allocationClassSchema = z.enum([
  "FOUNDER_ORIGINATOR_ALLOCATION",
  "GENESIS_VALIDATOR_BOOTSTRAP_STAKE",
  "PROTOCOL_TREASURY_ALLOCATION",
  "COMMUNITY_ECOSYSTEM_ALLOCATION",
  "FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION",
  "DEVELOPER_CONTRIBUTOR_ALLOCATION",
  "DEVNET_LIQUIDITY_FIXTURE",
]);

export const genesisAllocationManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-genesis-allocation-v0"),
    state: z.literal("DEVNET_FIXTURE_UNRESOLVED"),
    fixtureId: z.literal("AGNG_DEVNET_GENESIS_ALLOCATION_V0"),
    environmentLabel: z.literal(AEN_DEVNET_LABEL),
    productionParametersApproved: z.literal(false),
    productionManifest: z.null(),
    productionDecisionState: z.literal("OWNER_DECISION_REQUIRED"),
    resolvedAddresses: z.null(),
    instanceGenesisSha256: z.null(),
    activationAllowed: z.literal(false),
    baseDenom: z.literal("aagng"),
    displayExponent: z.literal(18),
    supply: z
      .object({
        authorizedGenesisAmount: positiveBaseUnitAmountSchema,
        mintedGenesisSupply: positiveBaseUnitAmountSchema,
        burnedAtGenesis: nonnegativeBaseUnitAmountSchema,
        postGenesisTotalSupply: positiveBaseUnitAmountSchema,
      })
      .strict(),
    allocations: z
      .array(
        z
          .object({
            allocationClass: allocationClassSchema,
            symbolicRole: z.string().regex(/^role:[a-z][a-z0-9_-]+$/u),
            moduleAccount: z.string().nullable(),
            amountBaseUnits: positiveBaseUnitAmountSchema,
            basisPoints: z.number().int().positive().max(10_000),
            purpose: z.string().min(1),
            status: z.enum(["liquid", "locked", "bonded", "treasury"]),
            cliffSeconds: z.number().int().nonnegative(),
            vestingSeconds: z.number().int().nonnegative(),
            stakingEligible: z.boolean(),
            governanceEligible: z.boolean(),
            transferRestriction: z.string().min(1),
            controlModel: z.string().min(1),
            conflictDisclosure: z.string().min(1),
            sourceDecision: z.literal("AGNG_DEVNET_TEST_FIXTURE_ONLY"),
          })
          .strict(),
      )
      .length(7),
  })
  .strict();

export const starkReservationManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-stark-reservation-v0"),
    mode: z.literal("DISABLED"),
    selectedProofSystem: z.null(),
    selectedVerifier: z.null(),
    registryDomain: z.literal("AEN_ONLY"),
    directStarkObjective: z.literal(true),
    silentWrapperFallbackAllowed: z.literal(false),
    zeroKnowledgeApproved: z.literal(false),
    privateWitnessesAllowed: z.literal(false),
    inputPolicies: z
      .object({
        publicChainState: z.literal("PUBLIC_AEN_CHAIN_STATE_ONLY"),
        declassifiedArtifact: z.literal("PUBLIC_S2_OR_LATER_AFTER_RECORDED_APPROVAL_AND_MIXING"),
        privateOrForeignDomains: z.literal("ALWAYS_FORBIDDEN"),
      })
      .strict(),
    sharedRegistryWith: z
      .object({
        uol: z.literal(false),
        ocl: z.literal(false),
        dril: z.literal(false),
      })
      .strict(),
    forbiddenInputs: z.tuple([
      z.literal("S0"),
      z.literal("S1"),
      z.literal("PRIVATE_S2"),
      z.literal("PRIVATE_ARCHIVE_IDENTIFIER"),
      z.literal("UOL_IDENTIFIER"),
      z.literal("OCL_IDENTIFIER"),
      z.literal("DRIL_IDENTIFIER"),
      z.literal("WALLET_SECRET"),
      z.literal("IDENTITY_LINK"),
    ]),
    reservedStatements: z.array(
      z
        .object({
          id: z.enum([
            "AGNG_PUBLIC_MINT_STRUCTURAL_COMPLIANCE_V1",
            "AGNG_SUPPLY_TRANSITION_V1",
            "AGNG_MARKET_BATCH_SETTLEMENT_V1",
            "AGNG_AEN_GENESIS_RECONCILIATION_V1",
            "AGNG_AEN_AMM_ARITHMETIC_V1",
            "AGNG_AEN_ARTIFACT_CHUNK_ROOT_V1",
          ]),
          status: z.literal("RESERVED_INACTIVE"),
          inputPolicy: z.enum(["PUBLIC_AEN_CHAIN_STATE", "DECLASSIFIED_PUBLIC_ARTIFACT"]),
        })
        .strict(),
    ),
    nonClaims: z.tuple([
      z.literal("truth"),
      z.literal("authorship"),
      z.literal("identity"),
      z.literal("consent"),
      z.literal("rights"),
      z.literal("legal_compliance"),
      z.literal("safety_or_clinical_validity"),
      z.literal("canonical_status"),
      z.literal("market_fairness_or_value"),
      z.literal("pos_consensus"),
      z.literal("whole_system_post_quantum_security"),
    ]),
  })
  .strict();

export const economicParametersManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-economic-parameters-v0"),
    fixtureId: z.literal("AGNG_TEST_ECONOMY_V0"),
    environmentLabel: z.literal(AEN_DEVNET_LABEL),
    productionParametersApproved: z.literal(false),
    productionParameters: z.null(),
    nativeBaseDenom: z.literal("aagng"),
    supplyTransition: z.literal(
      "S_next=S_current+issuance-base_fee_burn-slashing_burn-explicit_burn",
    ),
    discretionaryPostGenesisMint: z.literal(false),
    externalBridge: z.literal(false),
    baseFee: z
      .object({
        requiredPositiveForIncludedUserTransactions: z.literal(true),
        burnBasisPointsRequired: z.literal(10_000),
        implementationVerified: z.literal(false),
        preInclusionRejectionPaysOrBurns: z.literal(false),
      })
      .strict(),
    issuance: z
      .object({
        enabled: z.literal(false),
        annualCapBasisPoints: z.null(),
        perEpochCapBaseUnits: z.null(),
        adminBypassMint: z.literal(false),
      })
      .strict(),
    productionAllocation: z
      .object({
        totalSupplyBaseUnits: z.null(),
        founderBasisPoints: z.null(),
        validatorBootstrapBasisPoints: z.null(),
        vestingDecision: z.null(),
      })
      .strict(),
  })
  .strict();

export const deploymentRatchetManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-deployment-ratchet-v1"),
    recordedAt: z.iso.datetime({ offset: true }),
    instruction: z
      .object({
        parent: z
          .object({
            identity: z.literal("agng-three-deployment-live-ratchet-v1"),
            sha256: sha256Schema,
          })
          .strict(),
        addendum: z
          .object({
            identity: z.literal("agng-three-deployment-live-ratchet-source-correction-v1"),
            sha256: sha256Schema,
            reviewedParentSha256: sha256Schema,
          })
          .strict(),
        precedence: z.literal("ADDENDUM_NARROWLY_CORRECTS_PARENT"),
      })
      .strict(),
    observedState: z
      .object({
        aen: z.literal("A1_POLICY_PIN_PARTIAL_IMPLEMENTED_NOT_RUNNABLE"),
        d0: z
          .object({
            milestone: z.literal("LIVE_PROXY_UNPRIVILEGED"),
            evidence: z.literal("LIVE_VERIFIED"),
            lessonState: z.literal("OPEN"),
          })
          .strict(),
        d1a: z.literal("NOT_DEPLOYED"),
        d1: z.literal("NOT_DEPLOYED"),
        i1: z.literal("NOT_DEPLOYED"),
        d2: z.literal("NOT_DEPLOYED"),
      })
      .strict(),
    milestoneVocabulary: z
      .object({
        d1a: z.literal("AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING"),
        d1: z.literal("BLOCKCHAIN_LOCAL_DEVNET_LIVE_VERIFIED_OPEN"),
        i1: z.literal("INTEGRATION_CANARY_DEPLOYED_AUDIT_PENDING"),
        d2: z.literal("FULL_APPLICATION_PREVIEW_LIVE_VERIFIED_OPEN"),
      })
      .strict(),
    d1aEntryGate: z.tuple([
      z.literal("EXACT_SOURCE_COMMITTED"),
      z.literal("REPRODUCIBLE_BUILD_AND_SBOM_GREEN"),
      z.literal("BINARY_OR_IMAGE_AND_SANITIZED_GENESIS_BOUND_TO_COMMIT"),
      z.literal("RUNTIME_KEYS_AND_STATE_OUTSIDE_SYNCHRONIZED_ROOTS"),
      z.literal("ACTUAL_SOCKETS_LOOPBACK_ONLY"),
      z.literal("ALL_USER_TRANSACTION_AND_SIGNING_AUTHORITY_DISABLED"),
    ]),
    executionBoundary: z
      .object({
        nodeMayLaunchFromA1: z.literal(false),
        userTransactionsMayActivateAtD1a: z.literal(false),
        d1aCompositionPolicy: z.literal("SEPARATELY_VERSIONED_COMETBFT_ONLY_CGO_DISABLED_ALLOWED"),
        stackV0Target: z.literal("LATER_D1_COSMOS_SDK_EVM_TARGET"),
        d1aMayClaimLiveVerified: z.literal(false),
        i1MayClaimD2Acceptance: z.literal(false),
        publicAenAllowed: z.literal(false),
        realValueAllowed: z.literal(false),
        cloudToAenTransactionPathAllowed: z.literal(false),
      })
      .strict(),
  })
  .strict();

const sourceAcquisitionSchema = z
  .object({
    identity: z.enum([
      "CURRENT_OBSERVED_CODELOAD_TAG_ARCHIVE",
      "DETERMINISTIC_GIT_ARCHIVE",
      "PRIOR_PACKAGING_OBSERVATION",
    ]),
    locator: z.string().min(1),
    reproductionCommand: z.string().min(1).nullable(),
    mediaType: z.literal("application/gzip"),
    sha256: sha256Schema,
    bytes: z.number().int().positive().nullable(),
    reproducibility: z.enum([
      "SINGLE_OBSERVATION_NOT_REPRODUCIBILITY_PROOF",
      "THREE_BYTE_IDENTICAL_ARCHIVE_RUNS",
      "HISTORICAL_BYTES_NOT_REPRODUCED",
    ]),
    trustedForBuild: z.boolean(),
    disposition: z.enum([
      "OBSERVED_CURRENT_CODELOAD_NOT_BUILD_AUTHORITY",
      "TRUSTED_REPRODUCIBLE_BUILD_SOURCE",
      "HISTORICAL_UNREPRODUCED_SUPERSEDED_PACKAGING_OBSERVATION",
    ]),
  })
  .strict();

export const buildToolchainManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-build-toolchain-v1"),
    stage: z.literal("A1_BASE_TOOLCHAIN_PINNED_EXECUTABLE_COMPOSITION_REQUIRED"),
    source: z
      .object({
        repository: z.literal("https://github.com/cosmos/evm"),
        release: z.literal("v0.7.0"),
        tagCommit: gitCommitSchema,
        tree: gitCommitSchema,
        acquisitions: z.tuple([
          sourceAcquisitionSchema,
          sourceAcquisitionSchema,
          sourceAcquisitionSchema,
        ]),
        trustedAcquisitionIdentity: z.literal("DETERMINISTIC_GIT_ARCHIVE"),
        currentEnvelopeContentComparison: z.literal(
          "BYTE_IDENTICAL_SOURCE_CONTENT_AFTER_TOP_LEVEL_PREFIX_NORMALIZATION",
        ),
        historicalObservationBytesReproduced: z.literal(false),
      })
      .strict(),
    go: z
      .object({
        version: z.literal("1.25.12"),
        imageRepository: z.literal("docker.io/library/golang"),
        imageTag: z.literal("1.25.12-alpine"),
        imageVersionAnnotation: z.literal("1.25.12-alpine3.24"),
        platform: z.literal("linux/arm64/v8"),
        imageIndexSha256: sha256Schema,
        platformManifestSha256: sha256Schema,
        officialImagesRepository: z.literal("https://github.com/docker-library/official-images"),
        officialImagesRevision: gitCommitSchema,
        arm64Base: z
          .object({
            repository: z.literal("docker.io/library/alpine"),
            tag: z.literal("3.24"),
            manifestSha256: sha256Schema,
          })
          .strict(),
      })
      .strict(),
    policyFiles: z.tuple([
      z
        .object({
          path: z.literal("aen/build/Dockerfile.a1-toolchain"),
          kind: z.literal("BASE_TOOLCHAIN_DOCKERFILE"),
          bytes: z.number().int().positive(),
          sha256: sha256Schema,
        })
        .strict(),
      z
        .object({
          path: z.literal("aen/build/README.md"),
          kind: z.literal("BUILD_POLICY_DOCUMENT"),
          bytes: z.number().int().positive(),
          sha256: sha256Schema,
        })
        .strict(),
    ]),
    dockerfileFrontend: z
      .object({
        reference: z.literal("docker/dockerfile:1"),
        sha256: sha256Schema,
      })
      .strict(),
    securityReview: z
      .object({
        state: z.literal("BASE_IMAGE_SCAN_OBSERVED_COMPOSITION_EVIDENCE_REQUIRED"),
        selectedImageScan: z
          .object({
            indexedPackageCount: z.literal(31),
            vulnerablePackageCount: z.literal(0),
          })
          .strict(),
        scannerDatabaseIdentityAvailable: z.literal(false),
        sourceSecurityState: z.literal(
          "SECURITY_BLOCKED_PENDING_REACHABILITY_AND_DEPENDENCY_UPDATE",
        ),
        blockerId: z.literal("AEN_EXECUTABLE_COMPOSITION_EVIDENCE_REQUIRED"),
        approvedForNodeBuild: z.literal(false),
        compositionBuildEvidenceAvailable: z.literal(false),
        cgoBuilderPolicy: z
          .object({
            requiredWhenCosmosEvmEnabled: z.literal(true),
            pinned: z.literal(false),
            d1aCometOnlyCompositionMayRemainCgoDisabled: z.literal(true),
          })
          .strict(),
        rejectedCandidates: z.tuple([
          z
            .object({
              identity: z.literal("GO_1_25_12_BOOKWORM_ARM64"),
              imageTag: z.literal("1.25.12-bookworm"),
              imageIndexSha256: sha256Schema,
              platformManifestSha256: sha256Schema,
              baseManifestSha256: sha256Schema,
              disposition: z.literal("SECURITY_BLOCKED_NON_EXECUTABLE"),
              criticalFindingId: z.literal("CVE-2026-12087"),
            })
            .strict(),
        ]),
      })
      .strict(),
    lockfiles: z
      .object({
        historicalBaseline: z
          .object({
            repositoryCommit: gitCommitSchema,
            path: z.literal("pnpm-lock.yaml"),
            sha256: sha256Schema,
            bytes: z.number().int().positive(),
            authority: z.literal("HISTORICAL_PRE_AEN_BASELINE_ONLY"),
          })
          .strict(),
        currentRelease: z
          .object({
            path: z.literal("pnpm-lock.yaml"),
            sha256: sha256Schema,
            bytes: z.number().int().positive(),
            authority: z.literal("CURRENT_A1_RELEASE_INPUT"),
          })
          .strict(),
        identitiesDistinct: z.literal(true),
      })
      .strict(),
    claims: z
      .object({
        sourceIdentityReconciled: z.literal(true),
        baseToolchainImagePinned: z.literal(true),
        selectedBaseImageScanGreen: z.literal(true),
        cosmosEvmCgoBuildContainerPinned: z.literal(false),
        buildContainerSecurityApproved: z.literal(false),
        nodeBinaryBuilt: z.literal(false),
        nodeImageBuilt: z.literal(false),
        runtimeActivationAllowed: z.literal(false),
      })
      .strict(),
  })
  .strict();

export const a1EvidenceManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-a1-evidence-v1"),
    stage: z.literal("A1_POLICY_PIN_EVIDENCE_NOT_RUNTIME"),
    evidenceRoot: z.literal("aen/evidence/a1/policy-pin-v1"),
    closedInventory: z.literal(true),
    entries: z
      .array(
        z
          .object({
            path: z.string().startsWith("aen/evidence/a1/policy-pin-v1/"),
            kind: z.enum([
              "BUILD_IMAGE_SBOM",
              "BUILDER_SECURITY_SUMMARY",
              "EVIDENCE_MANIFEST",
              "LICENSE_INVENTORY",
              "REPRODUCIBILITY_RECEIPT",
              "SOURCE_ACQUISITION_RECEIPT",
              "SOURCE_SECURITY_SUMMARY",
              "UPSTREAM_SOURCE_SBOM",
            ]),
            mediaType: z.enum([
              "application/vnd.cyclonedx+json+gzip",
              "application/spdx+json+gzip",
              "application/json",
            ]),
            bytes: z.number().int().positive().max(16_777_216),
            sha256: sha256Schema,
            generator: z
              .object({
                name: z.string().min(1),
                version: z.string().min(1),
              })
              .strict(),
            subject: z
              .object({
                identity: z.enum([
                  "GO_BUILD_IMAGE_LINUX_ARM64_V8",
                  "COSMOS_EVM_SOURCE_TREE",
                  "COSMOS_EVM_DETERMINISTIC_SOURCE_ARCHIVE",
                  "A1_POLICY_EVIDENCE_SET",
                ]),
                digestAlgorithm: z.enum(["SHA256", "GIT_SHA1"]),
                digest: z.union([sha256Schema, gitCommitSchema]),
              })
              .strict(),
          })
          .strict(),
      )
      .min(2),
    claims: z
      .object({
        sbomArtifactsGenerated: z.literal(true),
        licenseInventoryGenerated: z.literal(true),
        licenseReviewApproved: z.literal(false),
        reproducibleSourceArchiveVerified: z.literal(true),
        selectedBaseImageNoFindingsObserved: z.literal(true),
        vulnerabilityDatabaseIdentityAvailable: z.literal(false),
        sourceSecurityApproved: z.literal(false),
        compiledReachabilityEstablished: z.literal(false),
        buildImageSecurityApproved: z.literal(false),
        reproducibleNodeBuildExecuted: z.literal(false),
        nodeBinaryDigestAvailable: z.literal(false),
        nodeImageDigestAvailable: z.literal(false),
        runtimeActivationAllowed: z.literal(false),
      })
      .strict(),
  })
  .strict();

export const a0CheckpointManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-a0-checkpoint-v0"),
    baselineCommit: gitCommitSchema,
    branch: z.literal("codex/aen-sovereign-devnet"),
    worktreeCleanBeforeAenWrite: z.literal(true),
    worktreeCount: z.literal(1),
    pnpmLockSha256: sha256Schema,
    pnpmLockIdentity: z.literal("HISTORICAL_PRE_AEN_BASELINE_ONLY"),
    currentReleasePnpmLockSha256: sha256Schema,
    blockchainInstructionStack: z.tuple([
      z
        .object({ precedence: z.literal(1), identity: z.string().min(1), sha256: sha256Schema })
        .strict(),
      z
        .object({ precedence: z.literal(2), identity: z.string().min(1), sha256: sha256Schema })
        .strict(),
      z
        .object({ precedence: z.literal(3), identity: z.string().min(1), sha256: sha256Schema })
        .strict(),
      z
        .object({ precedence: z.literal(4), identity: z.string().min(1), sha256: sha256Schema })
        .strict(),
      z
        .object({ precedence: z.literal(5), identity: z.string().min(1), sha256: sha256Schema })
        .strict(),
    ]),
    correctionSha256: sha256Schema,
    activeAenNodeProcesses: z.literal(0),
    databaseMigrationsChanged: z.literal(false),
    acceptedCloudProxyPreserved: z.literal(true),
    cloudLessons: z
      .object({
        open: z.literal(7),
        implementedNotLive: z.literal(5),
        liveVerified: z.literal(2),
        closed: z.literal(0),
        lessons: z
          .array(
            z
              .object({
                id: z.string().min(1),
                lifecycle: z.enum(["IMPLEMENTED_NOT_LIVE", "LIVE_VERIFIED"]),
                category: z.enum([
                  "SHARED_CRITICAL",
                  "TRANSFERABLE_CONTROL",
                  "CLOUD_SPECIFIC_DEFERRED",
                ]),
                affectedAuthority: z.string().min(1),
                evidenceEarned: z.string().min(1),
                futureTrigger: z.string().min(1),
                smallestRemainingProof: z.string().min(1),
                eligibleDeployment: z.string().min(1),
              })
              .strict(),
          )
          .length(7),
      })
      .strict(),
    capacityAllocation: z
      .object({
        policy: z.literal("PLANNING_DEFAULT_NOT_RUNTIME"),
        aenPercent: z.literal(85),
        cloudLedgerPercent: z.literal(10),
        crossLaneAuditPercent: z.literal(5),
      })
      .strict(),
    collisionStatus: z.literal("NO_AEN_WRITER_OR_RUNTIME_COLLISION_AT_BASELINE"),
    importedControls: z.tuple([
      z.literal("DETERMINISTIC_GENESIS_SNAPSHOT_RESTART_BACKUP_RESTORE_ROLLBACK"),
      z.literal("KEY_DELETION_IS_NOT_REVOCATION"),
      z.literal("PERSISTENT_NODE_IS_NOT_A_NETLIFY_FUNCTION"),
      z.literal("SMALL_GREEN_CHECKPOINTS_AND_EARLY_RUNNABLE_EVIDENCE"),
    ]),
    ethosCheckpoint: z
      .object({
        increment: z.literal("A0_RECONCILED_A1_PINNING"),
        minimumAuthority: z.literal("LOCAL_REPOSITORY_ONLY"),
        temporalEvidenceState: z.literal("IMPLEMENTED_NOT_RUNNABLE"),
        criticalSignal: z.literal("UNMAINTAINED_OR_NONCOMPLIANT_UPSTREAM_STACK"),
        deferredCloudLessons: z.literal(7),
        nextRunnableAction: z.literal("A2_LOOPBACK_ONE_VALIDATOR_FINALIZED_BLOCK"),
      })
      .strict(),
  })
  .strict();

export const manifestSetManifestSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-manifest-set-v0"),
    inventoryExcludesSelf: z.literal(true),
    entries: z.array(
      z
        .object({
          path: z.string().startsWith("aen/manifests/"),
          kind: z.enum(["MANIFEST", "JSON_SCHEMA", "HUMAN_DOCUMENT"]),
          schemaVersion: z.string().min(1).nullable(),
          semanticId: z.string().regex(/^[A-Z0-9_]+$/u),
          bytes: z.number().int().positive().max(262_144),
          sha256: sha256Schema,
        })
        .strict(),
    ),
  })
  .strict();

export type StackManifest = z.infer<typeof stackManifestSchema>;
export type RuntimeProfileManifest = z.infer<typeof runtimeProfileManifestSchema>;
export type NetworkManifest = z.infer<typeof networkManifestSchema>;
export type NativeAssetManifest = z.infer<typeof nativeAssetManifestSchema>;
export type ExecutionAllowlistManifest = z.infer<typeof executionAllowlistManifestSchema>;
export type GenesisAllocationManifest = z.infer<typeof genesisAllocationManifestSchema>;
export type StarkReservationManifest = z.infer<typeof starkReservationManifestSchema>;
export type EconomicParametersManifest = z.infer<typeof economicParametersManifestSchema>;
export type A0CheckpointManifest = z.infer<typeof a0CheckpointManifestSchema>;
export type ManifestSetManifest = z.infer<typeof manifestSetManifestSchema>;
export type DeploymentRatchetManifest = z.infer<typeof deploymentRatchetManifestSchema>;
export type BuildToolchainManifest = z.infer<typeof buildToolchainManifestSchema>;
export type A1EvidenceManifest = z.infer<typeof a1EvidenceManifestSchema>;
