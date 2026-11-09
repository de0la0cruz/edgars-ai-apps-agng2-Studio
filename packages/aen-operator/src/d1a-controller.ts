import { createHash } from "node:crypto";
import path from "node:path";

import {
  type A2PrelaunchPointOfUseMaterialization,
  verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse,
} from "./a2-point-of-use.js";
import {
  acquireActivationClaim,
  completeActivationClaim,
  initializeActivationJournal,
  type ActivationJournalPolicy,
  type CompletedActivationClaimReceipt,
  type PreparedActivationClaimHandle,
} from "./activation-journal.js";
import {
  superviseInheritedD1ANodeWithFixedLiveObservation,
  type D1AFixedLiveObservation,
  type D1AFixedRuntimeAuditBinding,
  type InheritedSupervisorObservedRun,
} from "./inherited-supervisor.js";
import { type ProvisionReceiptV2, verifyProvisionReceiptV2 } from "./provision-receipt.js";
import {
  acquireSignerLease,
  currentProcessIdentity,
  initializeSignerRegistry,
  releaseSignerLease,
  type SignerLeaseHandle,
} from "./signer-lease.js";
import {
  ConsensusPublicKeyFingerprintSchema,
  IdentifierSchema,
  RuntimeRootPolicySchema,
  Sha256HexSchema,
  type RuntimeRootPolicy,
  type SignerProcessIdentity,
  type SignerRegistryPolicy,
} from "./schemas.js";

const CONTROLLER_COMPLETION_DOMAIN = "AGNG_AEN_D1A_CONTROLLER_SUPERVISOR_COMPLETION_V2\0";

export const D1A_CONTROLLER_STATES = [
  "INPUT_VALIDATED",
  "PROVISION_RECEIPT_VERIFIED",
  "A2_MATERIALIZED",
  "CONTROL_REGISTRIES_READY",
  "SIGNER_LEASE_HELD",
  "ACTIVATION_CLAIM_PREPARED",
  "SUPERVISOR_SESSION_CLOSED",
  "ACTIVATION_CLAIM_COMPLETED",
  "SIGNER_LEASE_RELEASED",
  "MATERIALIZATION_CLOSED",
] as const;

export type D1AControllerState = (typeof D1A_CONTROLLER_STATES)[number];

export interface D1AControllerTransition {
  readonly sequence: number;
  readonly from: D1AControllerState | "NOT_STARTED";
  readonly to: D1AControllerState;
}

export interface D1AControllerRoots {
  readonly evidenceRootPolicy: RuntimeRootPolicy;
  readonly nodeRuntimeRootPolicy: RuntimeRootPolicy;
  readonly lifecycleRoot: string;
  readonly signerAuthorityRoot: string;
  readonly socketRoot: string;
}

/**
 * D1A accepts only the transaction-disabled, loopback-only local-one profile.
 * The explicit negative authorities are deliberate runtime inputs rather than
 * documentation defaults.
 */
export interface RunD1AControllerInput {
  readonly candidate: unknown;
  /** Exact canonical provision-receipt bytes without a transport newline. */
  readonly provisionReceiptBytes: Uint8Array;
  readonly expectedEvidenceRootBindingSha256: string;
  readonly roots: D1AControllerRoots;
  readonly operationId: string;
  readonly fencingAuthorityPublicKeySha256: string;
  readonly minimumSignerStaleMs: number;
  readonly action: "START" | "RESTART";
  readonly profile: "local-one";
  readonly transactionAuthority: "DISABLED";
  readonly publicNetworkAuthority: "NONE";
  readonly realValueAuthority: "NONE";
  readonly providerAuthority: "NONE";
  readonly signal: AbortSignal;
}

export type D1AControllerRuntimeBinding = D1AFixedRuntimeAuditBinding;

export interface D1AControllerClosedResult {
  readonly schemaVersion: 2;
  readonly kind: "agng.aen.d1a.controller-closed-result.v2";
  readonly status: "D1A_SUPERVISOR_SESSION_CLOSED_NONAUTHORIZING";
  readonly action: "START" | "RESTART";
  readonly profile: "local-one";
  readonly transactionAuthority: "DISABLED";
  readonly publicNetworkAuthority: "NONE";
  readonly realValueAuthority: "NONE";
  readonly providerAuthority: "NONE";
  readonly activationAuthority: "NONE";
  readonly runtimeAcceptance: "NOT_AUDITED";
  readonly runtimeBinding: D1AControllerRuntimeBinding;
  readonly controllerRunIdentitySha256: string;
  readonly liveObservationTranscriptSha256: string;
  readonly supervisorReceipt: InheritedSupervisorObservedRun["receipt"];
  readonly activationCompletion: CompletedActivationClaimReceipt;
  readonly transitions: readonly D1AControllerTransition[];
  readonly cleanup: Readonly<{
    signerLease: "RELEASED";
    materialization: "CLOSED";
  }>;
}

export interface D1AControllerObservedRun {
  readonly controller: D1AControllerClosedResult;
  readonly liveObservation: D1AFixedLiveObservation;
  readonly activationAuthority: "NONE";
  readonly runtimeAcceptance: "NOT_AUDITED";
}

export type D1AControllerCleanupStatus = Readonly<{
  signerLease: "NOT_ACQUIRED" | "RELEASED" | "RELEASE_FAILED";
  materialization: "NOT_MATERIALIZED" | "CLOSED" | "CLOSE_FAILED";
}>;

export class D1AControllerError extends Error {
  readonly code:
    | "AEN_D1A_CONTROLLER_INPUT_INVALID"
    | "AEN_D1A_CONTROLLER_OPERATION_FAILED"
    | "AEN_D1A_CONTROLLER_CLEANUP_FAILED";
  readonly lastState: D1AControllerState | "NOT_STARTED";
  readonly activationClaimDisposition:
    | "NOT_ACQUIRED"
    | "PRESERVED_FOR_EXACT_MANUAL_RECONCILIATION"
    | "COMPLETED";
  readonly cleanup: D1AControllerCleanupStatus;
  readonly transitions: readonly D1AControllerTransition[];
  readonly activationAuthority = "NONE" as const;

  constructor(input: {
    readonly code: D1AControllerError["code"];
    readonly lastState: D1AControllerError["lastState"];
    readonly activationClaimDisposition: D1AControllerError["activationClaimDisposition"];
    readonly cleanup: D1AControllerCleanupStatus;
    readonly transitions: readonly D1AControllerTransition[];
  }) {
    // Do not retain an arbitrary lower-layer cause: it can contain an absolute
    // private path or runtime detail and Error inspection commonly prints it.
    super(`${input.code}: D1A controller stopped fail-closed`);
    this.name = "D1AControllerError";
    this.code = input.code;
    this.lastState = input.lastState;
    this.activationClaimDisposition = input.activationClaimDisposition;
    this.cleanup = input.cleanup;
    this.transitions = input.transitions;
    Object.freeze(this);
  }
}

interface D1AControllerOperations {
  readonly materialize: typeof verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse;
  readonly verifyProvisionReceipt: typeof verifyProvisionReceiptV2;
  readonly initializeActivationJournal: typeof initializeActivationJournal;
  readonly initializeSignerRegistry: typeof initializeSignerRegistry;
  readonly currentProcessIdentity: typeof currentProcessIdentity;
  readonly acquireSignerLease: typeof acquireSignerLease;
  readonly acquireActivationClaim: typeof acquireActivationClaim;
  readonly supervise: typeof superviseInheritedD1ANodeWithFixedLiveObservation;
  readonly completeActivationClaim: typeof completeActivationClaim;
  readonly releaseSignerLease: typeof releaseSignerLease;
}

const productionOperations: D1AControllerOperations = Object.freeze({
  materialize: verifyAndMaterializeA2PrelaunchCandidateAtPointOfUse,
  verifyProvisionReceipt: verifyProvisionReceiptV2,
  initializeActivationJournal,
  initializeSignerRegistry,
  currentProcessIdentity,
  acquireSignerLease,
  acquireActivationClaim,
  supervise: superviseInheritedD1ANodeWithFixedLiveObservation,
  completeActivationClaim,
  releaseSignerLease,
});

interface PreparedControllerInput {
  readonly candidate: unknown;
  readonly provisionReceiptBytes: Uint8Array;
  readonly expectedEvidenceRootBindingSha256: string;
  readonly roots: Readonly<{
    evidenceRootPolicy: Readonly<RuntimeRootPolicy>;
    nodeRuntimeRootPolicy: Readonly<RuntimeRootPolicy>;
    lifecycleRoot: string;
    signerAuthorityRoot: string;
    socketRoot: string;
  }>;
  readonly operationId: string;
  readonly fencingAuthorityPublicKeySha256: string;
  readonly minimumSignerStaleMs: number;
  readonly action: "START" | "RESTART";
  readonly signal: AbortSignal;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("non-finite controller receipt value");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort((left, right) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  throw new Error("controller receipt must contain JSON values only");
}

function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function pathsOverlap(left: string, right: string): boolean {
  const relative = path.relative(left, right);
  const reverse = path.relative(right, left);
  return (
    relative === "" ||
    (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative)) ||
    (!reverse.startsWith(`..${path.sep}`) && reverse !== ".." && !path.isAbsolute(reverse))
  );
}

function exactAbsolutePath(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    !path.isAbsolute(value) ||
    path.normalize(value) !== value ||
    value === path.parse(value).root
  ) {
    throw new Error(`${label} must be one exact non-root absolute path`);
  }
  return value;
}

function clonePolicy(input: unknown, label: string): Readonly<RuntimeRootPolicy> {
  const parsed = RuntimeRootPolicySchema.safeParse(input);
  if (!parsed.success || parsed.data.expectedUid === undefined) {
    throw new Error(`${label} must include an explicit owner uid`);
  }
  const synchronizedRoots = parsed.data.synchronizedRoots.map((entry) =>
    exactAbsolutePath(entry, "synchronized root"),
  );
  Object.freeze(synchronizedRoots);
  return Object.freeze({ ...parsed.data, synchronizedRoots });
}

function requireAbortSignal(signal: unknown): asserts signal is AbortSignal {
  if (
    signal === null ||
    typeof signal !== "object" ||
    typeof (signal as AbortSignal).addEventListener !== "function" ||
    typeof (signal as AbortSignal).aborted !== "boolean"
  ) {
    throw new Error("an explicit AbortSignal is required");
  }
}

function prepareInput(input: RunD1AControllerInput): PreparedControllerInput {
  if (input === null || typeof input !== "object") throw new Error("controller input is invalid");
  requireAbortSignal(input.signal);
  if (input.signal.aborted) throw new Error("controller stop signal is already aborted");
  if (
    input.profile !== "local-one" ||
    (input.action !== "START" && input.action !== "RESTART") ||
    input.transactionAuthority !== "DISABLED" ||
    input.publicNetworkAuthority !== "NONE" ||
    input.realValueAuthority !== "NONE" ||
    input.providerAuthority !== "NONE"
  ) {
    throw new Error("D1A accepts only the disabled-authority local-one profile");
  }

  const evidenceRootPolicy = clonePolicy(input.roots?.evidenceRootPolicy, "evidence root policy");
  const nodeRuntimeRootPolicy = clonePolicy(
    input.roots?.nodeRuntimeRootPolicy,
    "node runtime root policy",
  );
  const lifecycleRoot = exactAbsolutePath(input.roots?.lifecycleRoot, "lifecycle root");
  const signerAuthorityRoot = exactAbsolutePath(
    input.roots?.signerAuthorityRoot,
    "signer authority root",
  );
  const socketRoot = exactAbsolutePath(input.roots?.socketRoot, "socket root");
  const evidenceRoot = exactAbsolutePath(
    evidenceRootPolicy.runtimeRoot,
    "evidence root policy runtime root",
  );
  const nodeRuntimeRoot = exactAbsolutePath(
    nodeRuntimeRootPolicy.runtimeRoot,
    "node runtime root policy runtime root",
  );
  const repositoryRoot = exactAbsolutePath(evidenceRootPolicy.repositoryRoot, "repository root");
  if (
    repositoryRoot !== nodeRuntimeRootPolicy.repositoryRoot ||
    evidenceRootPolicy.expectedUid !== nodeRuntimeRootPolicy.expectedUid ||
    JSON.stringify(evidenceRootPolicy.synchronizedRoots) !==
      JSON.stringify(nodeRuntimeRootPolicy.synchronizedRoots)
  ) {
    throw new Error("controller root policies must share repository, owner, and sync boundaries");
  }
  const ownerUid = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (ownerUid === undefined || evidenceRootPolicy.expectedUid !== ownerUid) {
    throw new Error("controller roots must bind the exact current owner uid");
  }
  const roots = [
    repositoryRoot,
    evidenceRoot,
    nodeRuntimeRoot,
    lifecycleRoot,
    signerAuthorityRoot,
    socketRoot,
  ];
  for (let left = 0; left < roots.length; left += 1) {
    for (let right = left + 1; right < roots.length; right += 1) {
      if (pathsOverlap(roots[left]!, roots[right]!)) {
        throw new Error(
          "controller source, evidence, runtime, authority, and socket roots overlap",
        );
      }
    }
  }
  for (const root of [
    evidenceRoot,
    nodeRuntimeRoot,
    lifecycleRoot,
    signerAuthorityRoot,
    socketRoot,
  ]) {
    if (evidenceRootPolicy.synchronizedRoots.some((candidate) => pathsOverlap(root, candidate))) {
      throw new Error("controller private roots intersect a declared synchronized root");
    }
  }

  const operation = IdentifierSchema.safeParse(input.operationId);
  const fence = Sha256HexSchema.safeParse(input.fencingAuthorityPublicKeySha256);
  if (!operation.success || !fence.success) throw new Error("controller identity input is invalid");
  if (
    !Number.isSafeInteger(input.minimumSignerStaleMs) ||
    input.minimumSignerStaleMs < 1_000 ||
    input.minimumSignerStaleMs > 30 * 24 * 60 * 60 * 1_000
  ) {
    throw new Error("minimum signer staleness is outside the reviewed bound");
  }
  if (!Sha256HexSchema.safeParse(input.expectedEvidenceRootBindingSha256).success) {
    throw new Error("expected evidence-root binding is invalid");
  }

  let candidate: unknown;
  try {
    candidate = structuredClone(input.candidate);
  } catch (error) {
    throw new Error("candidate must be detached structured data", { cause: error });
  }

  return Object.freeze({
    candidate,
    provisionReceiptBytes: new Uint8Array(input.provisionReceiptBytes),
    expectedEvidenceRootBindingSha256: input.expectedEvidenceRootBindingSha256,
    roots: Object.freeze({
      evidenceRootPolicy,
      nodeRuntimeRootPolicy,
      lifecycleRoot,
      signerAuthorityRoot,
      socketRoot,
    }),
    operationId: operation.data,
    fencingAuthorityPublicKeySha256: fence.data,
    minimumSignerStaleMs: input.minimumSignerStaleMs,
    action: input.action,
    signal: input.signal,
  });
}

function assertTransactionDisabledLocalOne(
  materialization: A2PrelaunchPointOfUseMaterialization,
  receipt: ProvisionReceiptV2,
): void {
  const candidate = materialization.candidate;
  const disabledCapabilities = [
    candidate.capabilities.userTransactions,
    candidate.capabilities.wallet,
    candidate.capabilities.signingClient,
    candidate.capabilities.cosmosSdk,
    candidate.capabilities.cosmosEvm,
    candidate.capabilities.geth,
    candidate.capabilities.ibc,
    candidate.capabilities.precompiles,
    candidate.capabilities.stakingActions,
    candidate.capabilities.governanceActions,
    candidate.capabilities.bridge,
  ];
  const externalAuthorities = Object.values(candidate.externalAuthorities);
  if (
    candidate.milestone !== "A2_PRELAUNCH_TRANSACTION_DISABLED_CANDIDATE" ||
    candidate.genesis.cosmosChainId !== "agng-aen-devnet-1" ||
    candidate.compiledSurface.rpcSurface.allTransactionIngressRejected !== true ||
    disabledCapabilities.some((enabled) => enabled !== false) ||
    externalAuthorities.some((enabled) => enabled !== false) ||
    receipt.chainId !== candidate.genesis.cosmosChainId ||
    receipt.genesisSha256 !== candidate.genesis.resolvedInstance.sha256 ||
    receipt.transactionAuthority !== "DISABLED" ||
    receipt.activationAuthority !== "NONE"
  ) {
    throw new Error("candidate or provision receipt exceeds the D1A local-one authority boundary");
  }
}

function activationPolicy(
  input: PreparedControllerInput,
  materialization: A2PrelaunchPointOfUseMaterialization,
  receipt: ProvisionReceiptV2,
): ActivationJournalPolicy {
  return Object.freeze({
    lifecycleRoot: input.roots.lifecycleRoot,
    nodeRuntimeRoot: input.roots.nodeRuntimeRootPolicy.runtimeRoot,
    signerAuthorityRoot: input.roots.signerAuthorityRoot,
    repositoryRoot: input.roots.nodeRuntimeRootPolicy.repositoryRoot,
    synchronizedRoots: [...input.roots.nodeRuntimeRootPolicy.synchronizedRoots],
    expectedUid: input.roots.nodeRuntimeRootPolicy.expectedUid,
    runtimeInstanceId: receipt.runtimeInstanceId,
    chainId: receipt.chainId,
    genesisSha256: receipt.genesisSha256,
    candidateIdentitySha256: materialization.candidateIdentitySha256,
    sourceCommit: materialization.candidate.releaseIdentity.sourceCommit,
    sourceTree: materialization.candidate.releaseIdentity.sourceTree,
    binarySha256: materialization.candidate.node.binarySha256,
  });
}

function signerPolicy(
  input: PreparedControllerInput,
  receipt: ProvisionReceiptV2,
): SignerRegistryPolicy {
  return Object.freeze({
    ...input.roots.nodeRuntimeRootPolicy,
    synchronizedRoots: [...input.roots.nodeRuntimeRootPolicy.synchronizedRoots],
    authorityRoot: input.roots.signerAuthorityRoot,
    runtimeInstanceId: receipt.runtimeInstanceId,
    chainId: receipt.chainId,
    genesisSha256: receipt.genesisSha256,
    fencingAuthorityPublicKeySha256: input.fencingAuthorityPublicKeySha256,
    minimumSignerStaleMs: input.minimumSignerStaleMs,
  });
}

function completionDigest(run: InheritedSupervisorObservedRun): string {
  return sha256(`${CONTROLLER_COMPLETION_DOMAIN}${canonicalJson(run.receipt)}`);
}

class ControllerResources {
  materialization: A2PrelaunchPointOfUseMaterialization | undefined;
  signerLease: SignerLeaseHandle | undefined;
  #closePromise: Promise<void> | undefined;
  #releasePromise: Promise<void> | undefined;

  constructor(private readonly operations: D1AControllerOperations) {}

  closeMaterialization(): Promise<void> {
    if (this.materialization === undefined) return Promise.resolve();
    this.#closePromise ??= this.materialization.close();
    return this.#closePromise;
  }

  releaseSignerLease(): Promise<void> {
    if (this.signerLease === undefined) return Promise.resolve();
    this.#releasePromise ??= this.operations.releaseSignerLease({ handle: this.signerLease });
    return this.#releasePromise;
  }

  async cleanup(): Promise<D1AControllerCleanupStatus> {
    const signerLease =
      this.signerLease === undefined
        ? "NOT_ACQUIRED"
        : await this.releaseSignerLease().then(
            () => "RELEASED" as const,
            () => "RELEASE_FAILED" as const,
          );
    const materialization =
      this.materialization === undefined
        ? "NOT_MATERIALIZED"
        : await this.closeMaterialization().then(
            () => "CLOSED" as const,
            () => "CLOSE_FAILED" as const,
          );
    return Object.freeze({ signerLease, materialization });
  }
}

async function runController(
  callerInput: RunD1AControllerInput,
  operations: D1AControllerOperations,
): Promise<D1AControllerObservedRun> {
  const transitions: D1AControllerTransition[] = [];
  let state: D1AControllerState | "NOT_STARTED" = "NOT_STARTED";
  const advance = (to: D1AControllerState): void => {
    const expected = D1A_CONTROLLER_STATES[transitions.length];
    if (to !== expected) throw new Error("controller state transition is out of order");
    transitions.push(Object.freeze({ sequence: transitions.length + 1, from: state, to }));
    state = to;
  };
  const resources = new ControllerResources(operations);
  let preparedClaim: PreparedActivationClaimHandle | undefined;
  let activationCompletion: CompletedActivationClaimReceipt | undefined;

  try {
    let input: PreparedControllerInput;
    try {
      input = prepareInput(callerInput);
    } catch {
      throw new D1AControllerError({
        code: "AEN_D1A_CONTROLLER_INPUT_INVALID",
        lastState: state,
        activationClaimDisposition: "NOT_ACQUIRED",
        cleanup: Object.freeze({
          signerLease: "NOT_ACQUIRED",
          materialization: "NOT_MATERIALIZED",
        }),
        transitions: Object.freeze([]),
      });
    }
    advance("INPUT_VALIDATED");

    const receipt = operations.verifyProvisionReceipt(input.provisionReceiptBytes);
    advance("PROVISION_RECEIPT_VERIFIED");
    resources.materialization = await operations.materialize(input.candidate, {
      evidenceRootPolicy: input.roots.evidenceRootPolicy,
      expectedEvidenceRootBindingSha256: input.expectedEvidenceRootBindingSha256,
    });
    assertTransactionDisabledLocalOne(resources.materialization, receipt);
    advance("A2_MATERIALIZED");

    const lifecyclePolicy = activationPolicy(input, resources.materialization, receipt);
    const registryPolicy = signerPolicy(input, receipt);
    await Promise.all([
      operations.initializeActivationJournal(lifecyclePolicy),
      operations.initializeSignerRegistry(registryPolicy),
    ]);
    advance("CONTROL_REGISTRIES_READY");
    if (input.signal.aborted) throw new Error("stop requested before signer authority acquisition");

    const owner: SignerProcessIdentity = operations.currentProcessIdentity();
    resources.signerLease = await operations.acquireSignerLease({
      registryPolicy,
      fingerprint: ConsensusPublicKeyFingerprintSchema.parse(
        receipt.consensusPublicKeyFingerprintSha256,
      ),
      owner,
    });
    advance("SIGNER_LEASE_HELD");
    if (input.signal.aborted) throw new Error("stop requested before activation claim acquisition");

    preparedClaim = await operations.acquireActivationClaim({
      policy: lifecyclePolicy,
      action: input.action,
      operationId: input.operationId,
      owner,
    });
    advance("ACTIVATION_CLAIM_PREPARED");

    const supervised = await operations.supervise({
      materialization: resources.materialization,
      evidenceRootPolicy: input.roots.evidenceRootPolicy,
      provisionReceiptBytes: input.provisionReceiptBytes,
      activation: preparedClaim,
      signerLease: resources.signerLease,
      socketRoot: input.roots.socketRoot,
      signal: input.signal,
    });
    advance("SUPERVISOR_SESSION_CLOSED");
    activationCompletion = await operations.completeActivationClaim(
      supervised.consumedActivation,
      completionDigest(supervised),
    );
    if (activationCompletion.action !== input.action) {
      throw new Error("activation completion action does not match the controller action");
    }
    advance("ACTIVATION_CLAIM_COMPLETED");

    await resources.releaseSignerLease();
    advance("SIGNER_LEASE_RELEASED");
    await resources.closeMaterialization();
    advance("MATERIALIZATION_CLOSED");

    const frozenTransitions = Object.freeze([...transitions]);
    const closedRuntimeBinding = supervised.liveObservation.runtimeBinding;
    const safeProjection = {
      action: input.action,
      profile: "local-one",
      runtimeBinding: closedRuntimeBinding,
      liveObservationTranscriptSha256: supervised.liveObservation.transcriptSha256,
      supervisorReceipt: supervised.receipt,
      activationCompletion,
      transitions: frozenTransitions,
    } as const;
    const controller: D1AControllerClosedResult = deepFreeze({
      schemaVersion: 2,
      kind: "agng.aen.d1a.controller-closed-result.v2",
      status: "D1A_SUPERVISOR_SESSION_CLOSED_NONAUTHORIZING",
      action: input.action,
      profile: "local-one",
      transactionAuthority: "DISABLED",
      publicNetworkAuthority: "NONE",
      realValueAuthority: "NONE",
      providerAuthority: "NONE",
      activationAuthority: "NONE",
      runtimeAcceptance: "NOT_AUDITED",
      runtimeBinding: closedRuntimeBinding,
      controllerRunIdentitySha256: sha256(canonicalJson(safeProjection)),
      liveObservationTranscriptSha256: supervised.liveObservation.transcriptSha256,
      supervisorReceipt: supervised.receipt,
      activationCompletion,
      transitions: frozenTransitions,
      cleanup: { signerLease: "RELEASED", materialization: "CLOSED" },
    });
    return deepFreeze({
      controller,
      liveObservation: supervised.liveObservation,
      activationAuthority: "NONE",
      runtimeAcceptance: "NOT_AUDITED",
    });
  } catch (error) {
    if (error instanceof D1AControllerError) throw error;
    const cleanup = await resources.cleanup();
    const cleanupFailed =
      cleanup.signerLease === "RELEASE_FAILED" || cleanup.materialization === "CLOSE_FAILED";
    throw new D1AControllerError({
      code: cleanupFailed
        ? "AEN_D1A_CONTROLLER_CLEANUP_FAILED"
        : "AEN_D1A_CONTROLLER_OPERATION_FAILED",
      lastState: state,
      activationClaimDisposition:
        activationCompletion !== undefined
          ? "COMPLETED"
          : preparedClaim === undefined
            ? "NOT_ACQUIRED"
            : "PRESERVED_FOR_EXACT_MANUAL_RECONCILIATION",
      cleanup,
      transitions: Object.freeze([...transitions]),
    });
  }
}

/**
 * Source-only D1A controller composition. Importing this module has no effect;
 * calling it may operate only the explicit owner-local roots and never returns
 * activation, public-network, provider, or real-value authority.
 */
export function runD1AController(input: RunD1AControllerInput): Promise<D1AControllerObservedRun> {
  return runController(input, productionOperations);
}

/** @internal Complete deterministic seam; intentionally not exported by package index. */
export function runD1AControllerForTestOnly(
  input: RunD1AControllerInput,
  operations: D1AControllerOperations,
): Promise<D1AControllerObservedRun> {
  return runController(input, Object.freeze({ ...operations }));
}

export const D1A_CONTROLLER_NONCLAIM =
  "The D1A controller can compose and close one exact transaction-disabled local-one observed session. " +
  "Its closed result grants no activation, provider, public-network, real-value, D1A acceptance, " +
  "restart, recovery, or auditor acceptance authority.";
