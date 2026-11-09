import { createHash, randomBytes, randomUUID } from "node:crypto";
import path from "node:path";

import { z } from "zod";

import {
  assertOperator,
  failOperator,
  operatorErrorCode,
  parseOperatorSchema,
  type AenOperatorErrorCode,
} from "./errors.js";
import {
  createSecureRuntimeRoot,
  ensureSecureSubdirectory,
  normalizeRuntimeRootPolicy,
  pathExistsWithinRoot,
  pathsOverlap,
  readSensitiveFile,
  unlinkSensitiveFileExact,
  writeAtomicSensitiveFileExact,
  writeExclusiveSensitiveFile,
} from "./filesystem.js";
import {
  IdentifierSchema,
  IsoTimestampSchema,
  OperatorActivationIdentifierSchema,
  Sha256HexSchema,
  SignerProcessIdentitySchema,
  type RuntimeRootPolicy,
  type SignerProcessIdentity,
} from "./schemas.js";

const MAX_JOURNAL_BYTES = 2 * 1024 * 1024;
const MAX_RECORD_BYTES = 32 * 1024;
const ACTIVE_CLAIM_RELATIVE = path.join("claims", "active.json");
const JOURNAL_RELATIVE = "journal.jsonl";
const LIFECYCLE_DIRECTORIES = ["claims", "records", "consumed-nonces", "archive"] as const;
const GitObjectSchema = z.string().regex(/^[a-f0-9]{40}$/u);

const ActivationActionSchema = z.enum([
  "INIT",
  "START",
  "STOP",
  "RESTART",
  "BACKUP",
  "RESTORE",
  "RESET",
]);
export type ActivationAction = z.infer<typeof ActivationActionSchema>;

const ActivationPhaseSchema = z.enum([
  "CLAIM_ACQUIRED",
  "CHALLENGE_ISSUED",
  "NONCE_CONSUMED",
  "COMPLETED",
]);
export type ActivationPhase = z.infer<typeof ActivationPhaseSchema>;

const ActivationJournalPolicySchema = z
  .object({
    lifecycleRoot: z.string().min(1),
    nodeRuntimeRoot: z.string().min(1),
    signerAuthorityRoot: z.string().min(1),
    repositoryRoot: z.string().min(1),
    synchronizedRoots: z.array(z.string().min(1)).default([]),
    expectedUid: z.number().int().nonnegative().optional(),
    runtimeInstanceId: OperatorActivationIdentifierSchema,
    chainId: IdentifierSchema,
    genesisSha256: Sha256HexSchema,
    candidateIdentitySha256: Sha256HexSchema,
    sourceCommit: GitObjectSchema,
    sourceTree: GitObjectSchema,
    binarySha256: Sha256HexSchema,
  })
  .strict();
export type ActivationJournalPolicy = z.infer<typeof ActivationJournalPolicySchema>;

export type PreparedActivationJournalPolicy = Omit<ActivationJournalPolicy, "synchronizedRoots"> & {
  readonly synchronizedRoots: readonly string[];
};

const ActiveClaimSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("agng.aen.activation-claim.v1"),
    claimId: OperatorActivationIdentifierSchema,
    operationId: IdentifierSchema,
    runtimeInstanceId: OperatorActivationIdentifierSchema,
    chainId: IdentifierSchema,
    genesisSha256: Sha256HexSchema,
    candidateIdentitySha256: Sha256HexSchema,
    sourceCommit: GitObjectSchema,
    sourceTree: GitObjectSchema,
    binarySha256: Sha256HexSchema,
    action: ActivationActionSchema,
    phase: ActivationPhaseSchema,
    owner: SignerProcessIdentitySchema,
    challengeSha256: Sha256HexSchema.nullable(),
    nonceSha256: Sha256HexSchema.nullable(),
    completionReceiptSha256: Sha256HexSchema.nullable(),
    createdAt: IsoTimestampSchema,
    updatedAt: IsoTimestampSchema,
    claimSha256: Sha256HexSchema,
  })
  .strict();
type ActiveClaim = z.infer<typeof ActiveClaimSchema>;

const ActivationJournalRecordSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("agng.aen.activation-journal-record.v1"),
    sequence: z.number().int().positive(),
    previousRecordSha256: Sha256HexSchema.nullable(),
    claimId: OperatorActivationIdentifierSchema,
    operationId: IdentifierSchema,
    runtimeInstanceId: OperatorActivationIdentifierSchema,
    chainId: IdentifierSchema,
    genesisSha256: Sha256HexSchema,
    candidateIdentitySha256: Sha256HexSchema,
    sourceCommit: GitObjectSchema,
    sourceTree: GitObjectSchema,
    binarySha256: Sha256HexSchema,
    action: ActivationActionSchema,
    phase: ActivationPhaseSchema,
    owner: SignerProcessIdentitySchema,
    challengeSha256: Sha256HexSchema.nullable(),
    nonceSha256: Sha256HexSchema.nullable(),
    completionReceiptSha256: Sha256HexSchema.nullable(),
    occurredAt: IsoTimestampSchema,
    recordSha256: Sha256HexSchema,
  })
  .strict();
export type ActivationJournalRecord = z.infer<typeof ActivationJournalRecordSchema>;

const ConsumedNonceSchema = z
  .object({
    version: z.literal(1),
    kind: z.literal("agng.aen.consumed-activation-nonce.v1"),
    claimId: OperatorActivationIdentifierSchema,
    operationId: IdentifierSchema,
    runtimeInstanceId: OperatorActivationIdentifierSchema,
    chainId: IdentifierSchema,
    genesisSha256: Sha256HexSchema,
    candidateIdentitySha256: Sha256HexSchema,
    sourceCommit: GitObjectSchema,
    sourceTree: GitObjectSchema,
    binarySha256: Sha256HexSchema,
    nonceSha256: Sha256HexSchema,
    consumedAt: IsoTimestampSchema,
    recordSha256: Sha256HexSchema,
  })
  .strict();
type ConsumedNonce = z.infer<typeof ConsumedNonceSchema>;

export interface AcquireActivationClaimInput {
  readonly policy: ActivationJournalPolicy;
  readonly action: ActivationAction;
  readonly operationId: string;
  readonly owner: SignerProcessIdentity;
}

export interface PreparedActivationClaimHandle {
  readonly state: "CHALLENGE_ISSUED";
  readonly policy: Readonly<PreparedActivationJournalPolicy>;
  readonly claimId: string;
  readonly operationId: string;
  readonly action: ActivationAction;
  readonly owner: SignerProcessIdentity;
  readonly challenge: string;
  readonly nonce: string;
  readonly challengeSha256: string;
  readonly nonceSha256: string;
}

export interface ConsumedActivationClaimHandle extends Omit<
  PreparedActivationClaimHandle,
  "state"
> {
  readonly state: "NONCE_CONSUMED";
}

const authenticPreparedActivationHandles = new WeakSet<object>();
const authenticConsumedActivationHandles = new WeakSet<object>();

export interface CompletedActivationClaimReceipt {
  readonly schemaVersion: 1;
  readonly kind: "agng.aen.activation-claim-completion.v1";
  readonly status: "ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING";
  readonly claimId: string;
  readonly operationId: string;
  readonly action: ActivationAction;
  readonly completionReceiptSha256: string;
  readonly finalRecordSha256: string;
  readonly activationAuthority: "NONE";
}

export interface ActivationJournalInspection {
  readonly records: readonly ActivationJournalRecord[];
  readonly activeClaim: Omit<ActiveClaim, "claimSha256"> | null;
  readonly activeClaimSha256: string | null;
  readonly activationAuthority: "NONE";
}

interface PreparedPolicy {
  readonly policy: Readonly<PreparedActivationJournalPolicy>;
  readonly rootPolicy: Readonly<RuntimeRootPolicy>;
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { readonly code?: unknown }).code === code
  );
}

function sha256(content: Uint8Array | string): string {
  return createHash("sha256").update(content).digest("hex");
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function issuePreparedActivationHandle(
  handle: PreparedActivationClaimHandle,
): PreparedActivationClaimHandle {
  const issued = deepFreeze(handle);
  authenticPreparedActivationHandles.add(issued);
  return issued;
}

function issueConsumedActivationHandle(
  handle: ConsumedActivationClaimHandle,
): ConsumedActivationClaimHandle {
  const issued = deepFreeze(handle);
  authenticConsumedActivationHandles.add(issued);
  return issued;
}

function assertAuthenticPreparedActivationHandle(handle: PreparedActivationClaimHandle): void {
  assertOperator(
    authenticPreparedActivationHandles.has(handle) &&
      Object.isFrozen(handle) &&
      Object.isFrozen(handle.policy) &&
      Object.isFrozen(handle.policy.synchronizedRoots) &&
      Object.isFrozen(handle.owner),
    "AEN_ACTIVATION_HANDLE_MISMATCH",
    "prepared activation handle was not issued as one immutable in-process capability",
  );
}

function assertAuthenticConsumedActivationHandle(handle: ConsumedActivationClaimHandle): void {
  assertOperator(
    authenticConsumedActivationHandles.has(handle) &&
      Object.isFrozen(handle) &&
      Object.isFrozen(handle.policy) &&
      Object.isFrozen(handle.policy.synchronizedRoots) &&
      Object.isFrozen(handle.owner),
    "AEN_ACTIVATION_HANDLE_MISMATCH",
    "consumed activation handle was not issued as one immutable in-process capability",
  );
}

function canonicalBytes(value: unknown): Buffer {
  return Buffer.from(`${JSON.stringify(value)}\n`, "utf8");
}

function parseCanonicalJson<T>(
  content: Buffer,
  schema: z.ZodType<T>,
  code: AenOperatorErrorCode,
  detail: string,
): T {
  let json: unknown;
  try {
    json = JSON.parse(content.toString("utf8"));
  } catch (error) {
    failOperator(code, `${detail} is not valid JSON`, error);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    failOperator(code, `${detail} does not satisfy its strict schema`, parsed.error);
  }
  assertOperator(
    content.equals(canonicalBytes(parsed.data)),
    code,
    `${detail} is not the exact canonical encoding`,
  );
  return parsed.data;
}

function opaqueRandomValue(): string {
  return randomBytes(32).toString("base64url");
}

function activeClaimPayload(claim: Omit<ActiveClaim, "claimSha256">) {
  return {
    version: claim.version,
    kind: claim.kind,
    claimId: claim.claimId,
    operationId: claim.operationId,
    runtimeInstanceId: claim.runtimeInstanceId,
    chainId: claim.chainId,
    genesisSha256: claim.genesisSha256,
    candidateIdentitySha256: claim.candidateIdentitySha256,
    sourceCommit: claim.sourceCommit,
    sourceTree: claim.sourceTree,
    binarySha256: claim.binarySha256,
    action: claim.action,
    phase: claim.phase,
    owner: claim.owner,
    challengeSha256: claim.challengeSha256,
    nonceSha256: claim.nonceSha256,
    completionReceiptSha256: claim.completionReceiptSha256,
    createdAt: claim.createdAt,
    updatedAt: claim.updatedAt,
  };
}

function activeClaimDigest(claim: Omit<ActiveClaim, "claimSha256">): string {
  return sha256(JSON.stringify(activeClaimPayload(claim)));
}

function makeActiveClaim(claim: Omit<ActiveClaim, "claimSha256">): ActiveClaim {
  return ActiveClaimSchema.parse({ ...claim, claimSha256: activeClaimDigest(claim) });
}

function journalRecordPayload(record: Omit<ActivationJournalRecord, "recordSha256">) {
  return {
    version: record.version,
    kind: record.kind,
    sequence: record.sequence,
    previousRecordSha256: record.previousRecordSha256,
    claimId: record.claimId,
    operationId: record.operationId,
    runtimeInstanceId: record.runtimeInstanceId,
    chainId: record.chainId,
    genesisSha256: record.genesisSha256,
    candidateIdentitySha256: record.candidateIdentitySha256,
    sourceCommit: record.sourceCommit,
    sourceTree: record.sourceTree,
    binarySha256: record.binarySha256,
    action: record.action,
    phase: record.phase,
    owner: record.owner,
    challengeSha256: record.challengeSha256,
    nonceSha256: record.nonceSha256,
    completionReceiptSha256: record.completionReceiptSha256,
    occurredAt: record.occurredAt,
  };
}

function journalRecordDigest(record: Omit<ActivationJournalRecord, "recordSha256">): string {
  return sha256(JSON.stringify(journalRecordPayload(record)));
}

function consumedNoncePayload(record: Omit<ConsumedNonce, "recordSha256">) {
  return {
    version: record.version,
    kind: record.kind,
    claimId: record.claimId,
    operationId: record.operationId,
    runtimeInstanceId: record.runtimeInstanceId,
    chainId: record.chainId,
    genesisSha256: record.genesisSha256,
    candidateIdentitySha256: record.candidateIdentitySha256,
    sourceCommit: record.sourceCommit,
    sourceTree: record.sourceTree,
    binarySha256: record.binarySha256,
    nonceSha256: record.nonceSha256,
    consumedAt: record.consumedAt,
  };
}

function consumedNonceDigest(record: Omit<ConsumedNonce, "recordSha256">): string {
  return sha256(JSON.stringify(consumedNoncePayload(record)));
}

function sameOwner(left: SignerProcessIdentity, right: SignerProcessIdentity): boolean {
  return (
    left.hostId === right.hostId &&
    left.pid === right.pid &&
    left.processStartId === right.processStartId
  );
}

type LifecyclePhaseProjection = Pick<
  ActiveClaim,
  "phase" | "challengeSha256" | "nonceSha256" | "completionReceiptSha256"
>;

const ACTIVATION_PHASES: readonly ActivationPhase[] = [
  "CLAIM_ACQUIRED",
  "CHALLENGE_ISSUED",
  "NONCE_CONSUMED",
  "COMPLETED",
];

function assertPhaseShape(
  value: LifecyclePhaseProjection,
  code: AenOperatorErrorCode,
  detail: string,
): void {
  const hasChallenge = value.challengeSha256 !== null;
  const hasNonce = value.nonceSha256 !== null;
  const hasCompletion = value.completionReceiptSha256 !== null;
  const valid =
    (value.phase === "CLAIM_ACQUIRED" && !hasChallenge && !hasNonce && !hasCompletion) ||
    ((value.phase === "CHALLENGE_ISSUED" || value.phase === "NONCE_CONSUMED") &&
      hasChallenge &&
      hasNonce &&
      !hasCompletion) ||
    (value.phase === "COMPLETED" && hasChallenge && hasNonce && hasCompletion);
  assertOperator(valid, code, `${detail} has fields that contradict its lifecycle phase`);
}

function sameLifecycleProjection(claim: ActiveClaim, record: ActivationJournalRecord): boolean {
  return (
    claim.claimId === record.claimId &&
    claim.operationId === record.operationId &&
    claim.runtimeInstanceId === record.runtimeInstanceId &&
    claim.chainId === record.chainId &&
    claim.genesisSha256 === record.genesisSha256 &&
    claim.candidateIdentitySha256 === record.candidateIdentitySha256 &&
    claim.sourceCommit === record.sourceCommit &&
    claim.sourceTree === record.sourceTree &&
    claim.binarySha256 === record.binarySha256 &&
    claim.action === record.action &&
    claim.phase === record.phase &&
    sameOwner(claim.owner, record.owner) &&
    claim.challengeSha256 === record.challengeSha256 &&
    claim.nonceSha256 === record.nonceSha256 &&
    claim.completionReceiptSha256 === record.completionReceiptSha256
  );
}

function assertTransitionContinuity(
  prior: ActivationJournalRecord,
  record: ActivationJournalRecord,
): void {
  assertOperator(
    record.operationId === prior.operationId &&
      record.action === prior.action &&
      record.candidateIdentitySha256 === prior.candidateIdentitySha256 &&
      record.sourceCommit === prior.sourceCommit &&
      record.sourceTree === prior.sourceTree &&
      record.binarySha256 === prior.binarySha256 &&
      sameOwner(record.owner, prior.owner) &&
      ACTIVATION_PHASES.indexOf(record.phase) === ACTIVATION_PHASES.indexOf(prior.phase) + 1,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "activation journal claim, release binding, or phase order changed within one operation",
  );
  if (prior.phase !== "CLAIM_ACQUIRED") {
    assertOperator(
      record.challengeSha256 === prior.challengeSha256 && record.nonceSha256 === prior.nonceSha256,
      "AEN_ACTIVATION_JOURNAL_INVALID",
      "activation challenge or nonce identity changed within one operation",
    );
  }
  assertOperator(
    prior.completionReceiptSha256 === null &&
      (record.phase === "COMPLETED" || record.completionReceiptSha256 === null),
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "activation completion identity appeared outside the terminal transition",
  );
}

function normalizePolicy(
  input: ActivationJournalPolicy | PreparedActivationJournalPolicy,
): PreparedPolicy {
  const parsed = parseOperatorSchema(
    ActivationJournalPolicySchema,
    input,
    "activation-journal policy does not satisfy its strict schema",
  );
  assertOperator(
    parsed.sourceCommit !== parsed.sourceTree,
    "AEN_ACTIVATION_POLICY_INVALID",
    "activation source commit and source tree must remain distinct Git object identities",
  );
  for (const candidate of [
    parsed.lifecycleRoot,
    parsed.nodeRuntimeRoot,
    parsed.signerAuthorityRoot,
    parsed.repositoryRoot,
  ]) {
    assertOperator(
      path.isAbsolute(candidate),
      "AEN_ACTIVATION_POLICY_INVALID",
      "activation-journal roots must be absolute",
    );
  }
  for (const other of [parsed.nodeRuntimeRoot, parsed.signerAuthorityRoot, parsed.repositoryRoot]) {
    assertOperator(
      !pathsOverlap(parsed.lifecycleRoot, other),
      "AEN_ACTIVATION_ROOT_OVERLAP",
      "the lifecycle root must be disjoint from node state, signer authority, and source",
    );
  }
  const synchronizedRoots = [...parsed.synchronizedRoots];
  const policy = Object.freeze({ ...parsed, synchronizedRoots: Object.freeze(synchronizedRoots) });
  return {
    policy,
    rootPolicy: normalizeRuntimeRootPolicy({
      runtimeRoot: policy.lifecycleRoot,
      repositoryRoot: policy.repositoryRoot,
      synchronizedRoots: [...synchronizedRoots, policy.nodeRuntimeRoot, policy.signerAuthorityRoot],
      ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
    }),
  };
}

async function preparePolicy(
  input: ActivationJournalPolicy | PreparedActivationJournalPolicy,
): Promise<PreparedPolicy> {
  const prepared = normalizePolicy(input);
  await createSecureRuntimeRoot(prepared.rootPolicy);
  for (const directory of LIFECYCLE_DIRECTORIES) {
    await ensureSecureSubdirectory(prepared.rootPolicy, directory);
  }
  return prepared;
}

function assertClaimDigest(
  claim: ActiveClaim,
  code: AenOperatorErrorCode = "AEN_ACTIVATION_CLAIM_INVALID",
  detail = "the active lifecycle claim has an invalid digest",
): void {
  assertOperator(claim.claimSha256 === activeClaimDigest(claim), code, detail);
}

function assertClaimBinding(
  claim: ActiveClaim,
  prepared: PreparedPolicy,
  code: AenOperatorErrorCode = "AEN_ACTIVATION_CLAIM_INVALID",
  detail = "the active lifecycle claim belongs to another runtime, chain, or genesis",
): void {
  assertOperator(
    claim.runtimeInstanceId === prepared.policy.runtimeInstanceId &&
      claim.chainId === prepared.policy.chainId &&
      claim.genesisSha256 === prepared.policy.genesisSha256 &&
      claim.candidateIdentitySha256 === prepared.policy.candidateIdentitySha256 &&
      claim.sourceCommit === prepared.policy.sourceCommit &&
      claim.sourceTree === prepared.policy.sourceTree &&
      claim.binarySha256 === prepared.policy.binarySha256,
    code,
    detail,
  );
}

async function readActiveClaim(prepared: PreparedPolicy): Promise<ActiveClaim> {
  const claim = parseCanonicalJson(
    await readSensitiveFile(prepared.rootPolicy, ACTIVE_CLAIM_RELATIVE, {
      maxBytes: MAX_RECORD_BYTES,
    }),
    ActiveClaimSchema,
    "AEN_ACTIVATION_CLAIM_INVALID",
    "the active lifecycle claim",
  );
  assertClaimDigest(claim);
  assertClaimBinding(claim, prepared);
  assertPhaseShape(claim, "AEN_ACTIVATION_CLAIM_INVALID", "the active lifecycle claim");
  return claim;
}

function parseJournalBytes(content: Buffer, prepared: PreparedPolicy): ActivationJournalRecord[] {
  assertOperator(
    content.byteLength <= MAX_JOURNAL_BYTES && content.byteLength > 0 && content.at(-1) === 0x0a,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "activation journal must be nonempty, bounded, and newline-terminated",
  );
  const lines = content.toString("utf8").slice(0, -1).split("\n");
  const records: ActivationJournalRecord[] = [];
  const operationClaims = new Map<
    string,
    { readonly claimId: string; readonly action: ActivationAction }
  >();
  for (const [index, line] of lines.entries()) {
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch (error) {
      failOperator("AEN_ACTIVATION_JOURNAL_INVALID", "journal line is not valid JSON", error);
    }
    const record = parseOperatorSchema(
      ActivationJournalRecordSchema,
      json,
      "activation journal record does not satisfy its strict schema",
    );
    assertOperator(
      line === JSON.stringify(record),
      "AEN_ACTIVATION_JOURNAL_INVALID",
      `activation journal record ${record.sequence} is not canonically encoded`,
    );
    assertOperator(
      record.recordSha256 === journalRecordDigest(record),
      "AEN_ACTIVATION_JOURNAL_INVALID",
      `activation journal record ${record.sequence} has an invalid digest`,
    );
    const prior = records.at(-1);
    assertOperator(
      record.sequence === index + 1 &&
        record.previousRecordSha256 === (prior?.recordSha256 ?? null),
      "AEN_ACTIVATION_JOURNAL_INVALID",
      "activation journal sequence or hash-chain order is invalid",
    );
    assertOperator(
      record.runtimeInstanceId === prepared.policy.runtimeInstanceId &&
        record.chainId === prepared.policy.chainId &&
        record.genesisSha256 === prepared.policy.genesisSha256 &&
        record.candidateIdentitySha256 === prepared.policy.candidateIdentitySha256 &&
        record.sourceCommit === prepared.policy.sourceCommit &&
        record.sourceTree === prepared.policy.sourceTree &&
        record.binarySha256 === prepared.policy.binarySha256,
      "AEN_ACTIVATION_JOURNAL_INVALID",
      "activation journal crosses runtime, chain, or genesis authority domains",
    );
    assertPhaseShape(
      record,
      "AEN_ACTIVATION_JOURNAL_INVALID",
      `activation journal record ${record.sequence}`,
    );
    const operationClaim = operationClaims.get(record.operationId);
    if (operationClaim === undefined) {
      operationClaims.set(record.operationId, {
        claimId: record.claimId,
        action: record.action,
      });
    } else {
      assertOperator(
        operationClaim.claimId === record.claimId && operationClaim.action === record.action,
        "AEN_ACTIVATION_JOURNAL_INVALID",
        "one activation operation id cannot identify multiple claims or actions",
      );
    }
    if (prior !== undefined) {
      assertOperator(
        Date.parse(record.occurredAt) >= Date.parse(prior.occurredAt),
        "AEN_ACTIVATION_JOURNAL_INVALID",
        "activation journal timestamps move backward",
      );
      if (record.claimId === prior.claimId) {
        assertTransitionContinuity(prior, record);
      } else {
        assertOperator(
          prior.phase === "COMPLETED" && record.phase === "CLAIM_ACQUIRED",
          "AEN_ACTIVATION_JOURNAL_INVALID",
          "a new lifecycle claim begins before the prior claim completed",
        );
      }
    } else {
      assertOperator(
        record.phase === "CLAIM_ACQUIRED",
        "AEN_ACTIVATION_JOURNAL_INVALID",
        "the first activation journal record must acquire a claim",
      );
    }
    records.push(record);
  }
  return records;
}

async function readJournal(prepared: PreparedPolicy): Promise<{
  readonly records: readonly ActivationJournalRecord[];
  readonly bytes: Buffer;
}> {
  if (!(await pathExistsWithinRoot(prepared.rootPolicy, JOURNAL_RELATIVE))) {
    return { records: [], bytes: Buffer.alloc(0) };
  }
  const bytes = await readSensitiveFile(prepared.rootPolicy, JOURNAL_RELATIVE, {
    maxBytes: MAX_JOURNAL_BYTES,
  });
  return { records: parseJournalBytes(bytes, prepared), bytes };
}

function assertOperationAvailable(
  records: readonly ActivationJournalRecord[],
  operationId: string,
  action: ActivationAction,
): void {
  const existing = records.find((record) => record.operationId === operationId);
  if (existing === undefined) return;
  if (existing.action !== action) {
    failOperator(
      "AEN_ACTIVATION_OPERATION_CONFLICT",
      "the activation operation id is already bound to another action",
    );
  }
  failOperator(
    "AEN_ACTIVATION_OPERATION_ALREADY_COMPLETED",
    "the activation operation id is already durably recorded and may not execute again",
  );
}

function assertJournalReadyForNewClaim(records: readonly ActivationJournalRecord[]): void {
  const last = records.at(-1);
  assertOperator(
    last === undefined || last.phase === "COMPLETED",
    "AEN_ACTIVATION_STATE_INVALID",
    "an incomplete journal without an active claim requires manual recovery",
  );
}

async function appendJournalRecord(
  prepared: PreparedPolicy,
  claim: ActiveClaim,
  occurredAt: string,
): Promise<ActivationJournalRecord> {
  const journal = await readJournal(prepared);
  const prior = journal.records.at(-1);
  const orderedTime =
    prior !== undefined && Date.parse(occurredAt) < Date.parse(prior.occurredAt)
      ? prior.occurredAt
      : occurredAt;
  const payload: Omit<ActivationJournalRecord, "recordSha256"> = {
    version: 1,
    kind: "agng.aen.activation-journal-record.v1",
    sequence: journal.records.length + 1,
    previousRecordSha256: prior?.recordSha256 ?? null,
    claimId: claim.claimId,
    operationId: claim.operationId,
    runtimeInstanceId: claim.runtimeInstanceId,
    chainId: claim.chainId,
    genesisSha256: claim.genesisSha256,
    candidateIdentitySha256: claim.candidateIdentitySha256,
    sourceCommit: claim.sourceCommit,
    sourceTree: claim.sourceTree,
    binarySha256: claim.binarySha256,
    action: claim.action,
    phase: claim.phase,
    owner: claim.owner,
    challengeSha256: claim.challengeSha256,
    nonceSha256: claim.nonceSha256,
    completionReceiptSha256: claim.completionReceiptSha256,
    occurredAt: orderedTime,
  };
  const record = ActivationJournalRecordSchema.parse({
    ...payload,
    recordSha256: journalRecordDigest(payload),
  });
  const next = Buffer.concat([journal.bytes, canonicalBytes(record)]);
  assertOperator(
    next.byteLength <= MAX_JOURNAL_BYTES,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "activation journal exceeds its fixed byte limit",
  );
  if (journal.bytes.byteLength === 0) {
    await writeExclusiveSensitiveFile(prepared.rootPolicy, JOURNAL_RELATIVE, next);
  } else {
    await writeAtomicSensitiveFileExact(
      prepared.rootPolicy,
      JOURNAL_RELATIVE,
      next,
      sha256(journal.bytes),
    );
  }
  const closed = await readJournal(prepared);
  assertOperator(
    closed.records.at(-1)?.recordSha256 === record.recordSha256,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "activation journal append did not close on the exact expected record",
  );
  return record;
}

async function replaceActiveClaim(
  prepared: PreparedPolicy,
  prior: ActiveClaim,
  next: ActiveClaim,
): Promise<void> {
  await writeAtomicSensitiveFileExact(
    prepared.rootPolicy,
    ACTIVE_CLAIM_RELATIVE,
    canonicalBytes(next),
    sha256(canonicalBytes(prior)),
  );
  const observed = await readActiveClaim(prepared);
  assertOperator(
    observed.claimSha256 === next.claimSha256,
    "AEN_ACTIVATION_CLAIM_INVALID",
    "the active lifecycle claim changed at the replacement boundary",
  );
}

function assertHandleMatches(
  claim: ActiveClaim,
  handle: PreparedActivationClaimHandle | ConsumedActivationClaimHandle,
): void {
  assertOperator(
    claim.claimId === handle.claimId &&
      claim.operationId === handle.operationId &&
      claim.action === handle.action &&
      sameOwner(claim.owner, handle.owner) &&
      claim.challengeSha256 === handle.challengeSha256 &&
      claim.nonceSha256 === handle.nonceSha256 &&
      sha256(handle.challenge) === handle.challengeSha256 &&
      sha256(handle.nonce) === handle.nonceSha256,
    "AEN_ACTIVATION_HANDLE_MISMATCH",
    "the lifecycle handle does not match the exact active claim",
  );
}

function assertActiveMatchesJournalTail(
  active: ActiveClaim,
  records: readonly ActivationJournalRecord[],
): void {
  const last = records.at(-1);
  assertOperator(
    last !== undefined && sameLifecycleProjection(active, last),
    "AEN_ACTIVATION_STATE_INVALID",
    "active claim and append-only journal tail do not describe the same complete state",
  );
}

async function readConsumedNonceRecord(
  prepared: PreparedPolicy,
  claim: Pick<
    ActiveClaim,
    | "claimId"
    | "operationId"
    | "runtimeInstanceId"
    | "chainId"
    | "genesisSha256"
    | "candidateIdentitySha256"
    | "sourceCommit"
    | "sourceTree"
    | "binarySha256"
    | "nonceSha256"
  >,
): Promise<ConsumedNonce> {
  assertOperator(
    claim.nonceSha256 !== null,
    "AEN_ACTIVATION_NONCE_RECORD_INVALID",
    "a consumed-nonce record requires one bound nonce identity",
  );
  const relativePath = path.join("consumed-nonces", `${claim.nonceSha256}.json`);
  let content: Buffer;
  try {
    content = await readSensitiveFile(prepared.rootPolicy, relativePath, {
      maxBytes: MAX_RECORD_BYTES,
    });
  } catch (error) {
    failOperator(
      "AEN_ACTIVATION_NONCE_RECORD_INVALID",
      "the durable consumed-nonce record is unavailable or unsafe",
      error,
    );
  }
  const consumed = parseCanonicalJson(
    content,
    ConsumedNonceSchema,
    "AEN_ACTIVATION_NONCE_RECORD_INVALID",
    "the durable consumed-nonce record",
  );
  assertOperator(
    consumed.recordSha256 === consumedNonceDigest(consumed) &&
      consumed.claimId === claim.claimId &&
      consumed.operationId === claim.operationId &&
      consumed.runtimeInstanceId === claim.runtimeInstanceId &&
      consumed.chainId === claim.chainId &&
      consumed.genesisSha256 === claim.genesisSha256 &&
      consumed.candidateIdentitySha256 === claim.candidateIdentitySha256 &&
      consumed.sourceCommit === claim.sourceCommit &&
      consumed.sourceTree === claim.sourceTree &&
      consumed.binarySha256 === claim.binarySha256 &&
      consumed.nonceSha256 === claim.nonceSha256,
    "AEN_ACTIVATION_NONCE_RECORD_INVALID",
    "the durable consumed-nonce record does not bind the exact lifecycle claim",
  );
  return consumed;
}

async function readArchivedCompletedClaim(
  prepared: PreparedPolicy,
  completed: ActivationJournalRecord,
): Promise<ActiveClaim> {
  let content: Buffer;
  try {
    content = await readSensitiveFile(
      prepared.rootPolicy,
      path.join("archive", `${completed.claimId}.json`),
      { maxBytes: MAX_RECORD_BYTES },
    );
  } catch (error) {
    failOperator(
      "AEN_ACTIVATION_JOURNAL_INVALID",
      "the completed lifecycle archive is unavailable or unsafe",
      error,
    );
  }
  const archived = parseCanonicalJson(
    content,
    ActiveClaimSchema,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "the completed lifecycle archive",
  );
  assertClaimDigest(
    archived,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "the completed lifecycle archive has an invalid digest",
  );
  assertClaimBinding(
    archived,
    prepared,
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "the completed lifecycle archive belongs to another runtime, chain, or genesis",
  );
  assertPhaseShape(archived, "AEN_ACTIVATION_JOURNAL_INVALID", "the completed lifecycle archive");
  assertOperator(
    archived.phase === "COMPLETED" && sameLifecycleProjection(archived, completed),
    "AEN_ACTIVATION_JOURNAL_INVALID",
    "the completed lifecycle archive does not bind its terminal journal record",
  );
  return archived;
}

async function verifyCompletedArtifacts(
  prepared: PreparedPolicy,
  records: readonly ActivationJournalRecord[],
): Promise<void> {
  for (const completed of records.filter((record) => record.phase === "COMPLETED")) {
    await readConsumedNonceRecord(prepared, completed);
    await readArchivedCompletedClaim(prepared, completed);
  }
}

export async function initializeActivationJournal(policy: ActivationJournalPolicy): Promise<void> {
  await preparePolicy(policy);
}

export async function acquireActivationClaim(
  input: AcquireActivationClaimInput,
): Promise<PreparedActivationClaimHandle> {
  const prepared = await preparePolicy(input.policy);
  const action = parseOperatorSchema(
    ActivationActionSchema,
    input.action,
    "activation action is invalid",
  );
  const operationId = parseOperatorSchema(
    IdentifierSchema,
    input.operationId,
    "activation operation id is invalid",
  );
  const owner = parseOperatorSchema(
    SignerProcessIdentitySchema,
    input.owner,
    "activation owner process identity is invalid",
  );
  const preflightJournal = await readJournal(prepared);
  await verifyCompletedArtifacts(prepared, preflightJournal.records);
  if (await pathExistsWithinRoot(prepared.rootPolicy, ACTIVE_CLAIM_RELATIVE)) {
    failOperator(
      "AEN_ACTIVATION_CLAIM_BUSY",
      "an active or crash-retained lifecycle claim already exists",
    );
  }
  assertJournalReadyForNewClaim(preflightJournal.records);
  assertOperationAvailable(preflightJournal.records, operationId, action);
  const now = new Date().toISOString();
  const initial = makeActiveClaim({
    version: 1,
    kind: "agng.aen.activation-claim.v1",
    claimId: `claim-${randomUUID()}`,
    operationId,
    runtimeInstanceId: prepared.policy.runtimeInstanceId,
    chainId: prepared.policy.chainId,
    genesisSha256: prepared.policy.genesisSha256,
    candidateIdentitySha256: prepared.policy.candidateIdentitySha256,
    sourceCommit: prepared.policy.sourceCommit,
    sourceTree: prepared.policy.sourceTree,
    binarySha256: prepared.policy.binarySha256,
    action,
    phase: "CLAIM_ACQUIRED",
    owner,
    challengeSha256: null,
    nonceSha256: null,
    completionReceiptSha256: null,
    createdAt: now,
    updatedAt: now,
  });
  try {
    await writeExclusiveSensitiveFile(
      prepared.rootPolicy,
      ACTIVE_CLAIM_RELATIVE,
      canonicalBytes(initial),
    );
  } catch (error) {
    const code = operatorErrorCode(error);
    const observedCompetingClaim =
      isErrno(error, "EEXIST") ||
      ((code === "AEN_RUNTIME_FILE_RACE_DETECTED" || code === "AEN_RUNTIME_PATH_LINEAGE_CHANGED") &&
        (await pathExistsWithinRoot(prepared.rootPolicy, ACTIVE_CLAIM_RELATIVE)));
    if (observedCompetingClaim) {
      failOperator(
        "AEN_ACTIVATION_CLAIM_BUSY",
        "an active or crash-retained lifecycle claim already exists",
        error,
      );
    }
    throw error;
  }
  try {
    const claimedJournal = await readJournal(prepared);
    await verifyCompletedArtifacts(prepared, claimedJournal.records);
    assertJournalReadyForNewClaim(claimedJournal.records);
    assertOperationAvailable(claimedJournal.records, operationId, action);
  } catch (error) {
    await unlinkSensitiveFileExact(
      prepared.rootPolicy,
      ACTIVE_CLAIM_RELATIVE,
      sha256(canonicalBytes(initial)),
    );
    throw error;
  }
  await appendJournalRecord(prepared, initial, now);

  // The capability values are intentionally generated only after O_EXCL lifecycle ownership.
  const challenge = opaqueRandomValue();
  const nonce = opaqueRandomValue();
  const preparedClaim = makeActiveClaim({
    ...activeClaimPayload(initial),
    phase: "CHALLENGE_ISSUED",
    challengeSha256: sha256(challenge),
    nonceSha256: sha256(nonce),
    updatedAt: new Date().toISOString(),
  });
  await appendJournalRecord(prepared, preparedClaim, preparedClaim.updatedAt);
  await replaceActiveClaim(prepared, initial, preparedClaim);
  return issuePreparedActivationHandle({
    state: "CHALLENGE_ISSUED",
    policy: prepared.policy,
    claimId: preparedClaim.claimId,
    operationId: preparedClaim.operationId,
    action: preparedClaim.action,
    owner: preparedClaim.owner,
    challenge,
    nonce,
    challengeSha256: preparedClaim.challengeSha256!,
    nonceSha256: preparedClaim.nonceSha256!,
  });
}

export async function consumeActivationNonce(
  handle: PreparedActivationClaimHandle,
): Promise<ConsumedActivationClaimHandle> {
  assertAuthenticPreparedActivationHandle(handle);
  const prepared = await preparePolicy(handle.policy);
  const active = await readActiveClaim(prepared);
  assertHandleMatches(active, handle);
  assertOperator(
    active.phase === "CHALLENGE_ISSUED",
    "AEN_ACTIVATION_STATE_INVALID",
    "activation nonce can be consumed only from CHALLENGE_ISSUED",
  );
  const consumedAt = new Date().toISOString();
  const payload: Omit<ConsumedNonce, "recordSha256"> = {
    version: 1,
    kind: "agng.aen.consumed-activation-nonce.v1",
    claimId: active.claimId,
    operationId: active.operationId,
    runtimeInstanceId: active.runtimeInstanceId,
    chainId: active.chainId,
    genesisSha256: active.genesisSha256,
    candidateIdentitySha256: active.candidateIdentitySha256,
    sourceCommit: active.sourceCommit,
    sourceTree: active.sourceTree,
    binarySha256: active.binarySha256,
    nonceSha256: handle.nonceSha256,
    consumedAt,
  };
  const consumed = ConsumedNonceSchema.parse({
    ...payload,
    recordSha256: consumedNonceDigest(payload),
  });
  const consumedRelative = path.join("consumed-nonces", `${handle.nonceSha256}.json`);
  try {
    await writeExclusiveSensitiveFile(
      prepared.rootPolicy,
      consumedRelative,
      canonicalBytes(consumed),
    );
  } catch (error) {
    const code = operatorErrorCode(error);
    if (isErrno(error, "EEXIST")) {
      failOperator(
        "AEN_ACTIVATION_NONCE_ALREADY_CONSUMED",
        "the exact activation nonce was already durably consumed",
        error,
      );
    }
    if (code === "AEN_RUNTIME_FILE_RACE_DETECTED" || code === "AEN_RUNTIME_PATH_LINEAGE_CHANGED") {
      try {
        await readConsumedNonceRecord(prepared, active);
      } catch {
        // A race-shaped filesystem error is normalized only when the exact
        // canonical record for this claim is already durable. A missing,
        // substituted, or malformed record preserves the original fail-closed
        // filesystem error rather than being mislabeled as harmless replay.
        throw error;
      }
      failOperator(
        "AEN_ACTIVATION_NONCE_ALREADY_CONSUMED",
        "the exact activation nonce was already durably consumed",
        error,
      );
    }
    throw error;
  }
  await readConsumedNonceRecord(prepared, active);
  const next = makeActiveClaim({
    ...activeClaimPayload(active),
    phase: "NONCE_CONSUMED",
    updatedAt: consumedAt,
  });
  await appendJournalRecord(prepared, next, consumedAt);
  await replaceActiveClaim(prepared, active, next);
  return verifyConsumedActivationNonceAtPointOfUse(
    issueConsumedActivationHandle({ ...handle, state: "NONCE_CONSUMED" }),
  );
}

export async function verifyConsumedActivationNonceAtPointOfUse(
  handle: ConsumedActivationClaimHandle,
): Promise<ConsumedActivationClaimHandle> {
  assertAuthenticConsumedActivationHandle(handle);
  const prepared = await preparePolicy(handle.policy);
  const active = await readActiveClaim(prepared);
  assertHandleMatches(active, handle);
  assertOperator(
    active.phase === "NONCE_CONSUMED",
    "AEN_ACTIVATION_STATE_INVALID",
    "point-of-use verification requires the exact NONCE_CONSUMED active claim",
  );
  const journal = await readJournal(prepared);
  await verifyCompletedArtifacts(prepared, journal.records);
  assertActiveMatchesJournalTail(active, journal.records);
  await readConsumedNonceRecord(prepared, active);
  return handle;
}

export async function completeActivationClaim(
  handle: ConsumedActivationClaimHandle,
  completionReceiptSha256: string,
): Promise<CompletedActivationClaimReceipt> {
  await verifyConsumedActivationNonceAtPointOfUse(handle);
  const prepared = await preparePolicy(handle.policy);
  const receiptSha = parseOperatorSchema(
    Sha256HexSchema,
    completionReceiptSha256,
    "activation completion receipt digest is invalid",
  );
  const active = await readActiveClaim(prepared);
  assertHandleMatches(active, handle);
  assertOperator(
    active.phase === "NONCE_CONSUMED",
    "AEN_ACTIVATION_STATE_INVALID",
    "activation claim can complete only after durable nonce consumption",
  );
  const completedAt = new Date().toISOString();
  const completed = makeActiveClaim({
    ...activeClaimPayload(active),
    phase: "COMPLETED",
    completionReceiptSha256: receiptSha,
    updatedAt: completedAt,
  });
  const finalRecord = await appendJournalRecord(prepared, completed, completedAt);
  await replaceActiveClaim(prepared, active, completed);
  await writeExclusiveSensitiveFile(
    prepared.rootPolicy,
    path.join("archive", `${completed.claimId}.json`),
    canonicalBytes(completed),
  );
  await unlinkSensitiveFileExact(
    prepared.rootPolicy,
    ACTIVE_CLAIM_RELATIVE,
    sha256(canonicalBytes(completed)),
  );
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.activation-claim-completion.v1",
    status: "ACTIVATION_LIFECYCLE_CLAIM_COMPLETED_NON_AUTHORIZING",
    claimId: completed.claimId,
    operationId: completed.operationId,
    action: completed.action,
    completionReceiptSha256: receiptSha,
    finalRecordSha256: finalRecord.recordSha256,
    activationAuthority: "NONE",
  });
}

export async function inspectActivationJournal(
  policy: ActivationJournalPolicy | PreparedActivationJournalPolicy,
): Promise<ActivationJournalInspection> {
  const prepared = await preparePolicy(policy);
  const journal = await readJournal(prepared);
  await verifyCompletedArtifacts(prepared, journal.records);
  if (!(await pathExistsWithinRoot(prepared.rootPolicy, ACTIVE_CLAIM_RELATIVE))) {
    assertJournalReadyForNewClaim(journal.records);
    return Object.freeze({
      records: Object.freeze([...journal.records]),
      activeClaim: null,
      activeClaimSha256: null,
      activationAuthority: "NONE",
    });
  }
  const active = await readActiveClaim(prepared);
  assertActiveMatchesJournalTail(active, journal.records);
  if (active.phase === "NONCE_CONSUMED" || active.phase === "COMPLETED") {
    await readConsumedNonceRecord(prepared, active);
  }
  const { claimSha256, ...publicClaim } = active;
  return Object.freeze({
    records: Object.freeze([...journal.records]),
    activeClaim: Object.freeze(publicClaim),
    activeClaimSha256: claimSha256,
    activationAuthority: "NONE",
  });
}

export const ACTIVATION_JOURNAL_NONCLAIM =
  "The lifecycle journal serializes and records owner-local operations, but it is not signer " +
  "authority, launch authority, process identity, listener evidence, or proof that D1A ran. A " +
  "crash-retained or ambiguous claim remains manual-recovery-only; PID fields are evidence only.";
