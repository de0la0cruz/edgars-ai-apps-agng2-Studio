import { randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import {
  link,
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  unlink,
  type FileHandle,
} from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";

import type { JsonValue } from "@agng/cloud-contracts";
import { z } from "zod";

import {
  CONTINUITY_CANONICAL_SERIALIZATION,
  canonicalRecordBytes,
  parseCanonicalRecord,
  sha256Hex,
} from "./canonical.js";
import {
  CoordinatorLeaseSchema,
  HostRegistrySchema,
  ProcessIdentitySchema,
  RecoveryCapsuleSchema,
  RecoveryReceiptSchema,
  RunCheckpointSchema,
  TaskRecordSchema,
  TestEvidenceSchema,
  UuidSchema,
  type CoordinatorLease,
  type HostRegistry,
  type ProcessIdentity,
  type RecoveryCapsule,
  type RecoveryReceipt,
  type RunCheckpoint,
  type TaskRecord,
  type TestEvidence,
  type TriggerClass,
} from "./schemas.js";
import {
  assertLocalPhysicalInventory,
  resolveRepositorySnapshot,
  type LocalPhysicalInventoryInput,
  type RepositorySnapshot,
} from "./repository.js";
import { assertRecoveryRecordSafe } from "./redaction.js";
import {
  assertCurrentProcessOuterIdentity,
  currentTrustedProcessIdentity,
  verifyWithTrustedExactProcessVerifier,
  type TrustedExactProcessVerifier,
} from "./process-verifier.js";

const PRIVATE_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const MAX_PRIVATE_RECORD_BYTES = 4 * 1024 * 1024;
const PRIVATE_SUBDIRECTORIES = [
  "capsules",
  "checkpoints",
  "evidence",
  "heads",
  "instructions",
  "receipts",
  "retired-claims",
  "tasks",
] as const;

export const PRIVATE_HOST_REGISTRY_RELATIVE_PATH = "host-registry.v1.json" as const;
export const PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH = "coordinator-lease.v1.json" as const;
export const PRIVATE_MUTATION_CLAIM_RELATIVE_PATH = ".mutation-claim.v1.json" as const;

export const PrivateInstructionRecordSchema = z
  .object({
    kind: z.literal("agng.continuity.private-instruction.v1"),
    schemaVersion: z.literal(1),
    canonicalSerialization: z.literal(CONTINUITY_CANONICAL_SERIALIZATION),
    digestAlgorithm: z.literal("sha256"),
    instructionId: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[A-Za-z0-9._:-]+$/u),
    commandIdentitySha256: z.string().regex(/^[a-f0-9]{64}$/u),
    purpose: z
      .string()
      .min(1)
      .max(160)
      .regex(/^[A-Za-z0-9._:-]+$/u),
    repeatability: z.enum(["READ_ONLY", "IDEMPOTENT_WITH_RECEIPT", "RECONCILE_BEFORE_RETRY"]),
    mutationAuthority: z.literal("NONE_FROM_RECOVERY_TRIGGER"),
  })
  .strict();
export type PrivateInstructionRecord = z.infer<typeof PrivateInstructionRecordSchema>;

export const PrivateMutationClaimSchema = z
  .object({
    kind: z.literal("agng.continuity.private-mutation-claim.v1"),
    schemaVersion: z.literal(1),
    canonicalSerialization: z.literal(CONTINUITY_CANONICAL_SERIALIZATION),
    digestAlgorithm: z.literal("sha256"),
    claimId: UuidSchema,
    projectId: UuidSchema,
    generation: z.number().int().positive(),
    owner: ProcessIdentitySchema,
    acquiredAt: z.iso.datetime({ offset: false, precision: 3 }),
  })
  .strict();
export type PrivateMutationClaim = z.infer<typeof PrivateMutationClaimSchema>;

export const PrivateEventHeadSchema = z
  .object({
    kind: z.literal("agng.continuity.private-event-head.v1"),
    schemaVersion: z.literal(1),
    canonicalSerialization: z.literal(CONTINUITY_CANONICAL_SERIALIZATION),
    digestAlgorithm: z.literal("sha256"),
    projectId: UuidSchema,
    eventId: z.string().regex(/^[a-f0-9]{64}$/u),
    recordClass: z.enum(["CAPSULE", "RECEIPT"]),
    generation: z.number().int().nonnegative(),
    recordSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    previousRecordSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .nullable(),
    updatedAt: z.iso.datetime({ offset: false, precision: 3 }),
  })
  .strict();
export type PrivateEventHead = z.infer<typeof PrivateEventHeadSchema>;

interface PrivateFileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly uid: bigint;
  readonly mode: bigint;
  readonly nlink: bigint;
}

export interface PrivateCanonicalRecord<T> {
  readonly value: T;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly identity: PrivateFileIdentity;
}

export interface PrivateStateView {
  readonly exists: boolean;
  readonly registry: PrivateCanonicalRecord<HostRegistry> | undefined;
  readonly lease: PrivateCanonicalRecord<CoordinatorLease> | undefined;
  readonly mutationClaim: PrivateCanonicalRecord<PrivateMutationClaim> | undefined;
  readonly orphanPublicationCount: number;
  readonly orphanReplacementCount: number;
  readonly recordReadState:
    | "DETERMINATE"
    | "INDETERMINATE_REMNANT"
    | "INDETERMINATE_CONCURRENT_CHANGE";
}

export interface MutationGuard {
  readonly projectId: string;
  readonly generation: number;
  readonly owner: ProcessIdentity;
  readonly acquiredAt: string;
}

export interface MutationAuthority {
  readonly projectId: string;
  readonly generation: number;
}

export interface StartPrivateCoordinatorInput {
  readonly snapshot: RepositorySnapshot;
  readonly runId: string;
  readonly eventId: string;
  readonly triggerClass: TriggerClass;
  readonly currentMilestoneId: string;
  readonly registryOrigin: "INITIAL_BOOTSTRAP" | "RECONSTRUCTED_AFTER_MISSING_REFERENCED_STATE";
  readonly acceptedRelocationReceiptSha256: string;
  readonly allowTakeover: boolean;
  readonly verifier: TrustedExactProcessVerifier;
}

export interface StartedPrivateCoordinator {
  readonly authority: MutationAuthority;
  readonly registry: PrivateCanonicalRecord<HostRegistry>;
  readonly lease: PrivateCanonicalRecord<CoordinatorLease>;
  readonly adoptedExistingGeneration: boolean;
}

const mutationAuthorityGuards = new WeakMap<
  MutationAuthority,
  {
    readonly stateRoot: string;
    readonly guard: MutationGuard;
    readonly verifier: TrustedExactProcessVerifier;
  }
>();

function deepFreeze<T>(value: T): T {
  if (typeof value !== "object" || value === null || Object.isFrozen(value)) return value;
  for (const child of Object.values(value as Record<string, unknown>)) deepFreeze(child);
  return Object.freeze(value);
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function currentUid(): number {
  if (typeof process.getuid !== "function") {
    throw new Error("Continuity private state requires POSIX file ownership");
  }
  return process.getuid();
}

function validateStateRoot(stateRootInput: string): string {
  if (!isAbsolute(stateRootInput) || stateRootInput.includes("\0")) {
    throw new Error("The continuity private-state root must be an absolute local path");
  }
  const normalized = resolve(stateRootInput);
  const synchronized = new Set([
    "clouddocs",
    "cloudstorage",
    "dropbox",
    "google drive",
    "icloud drive",
    "mobile documents",
    "onedrive",
  ]);
  const root = parse(normalized).root;
  const components = normalized
    .slice(root.length)
    .split(sep)
    .filter(Boolean)
    .map((component) => component.normalize("NFKC").toLocaleLowerCase("en-US"));
  if (components.some((component) => synchronized.has(component))) {
    throw new Error("The continuity private-state root cannot use synchronized storage");
  }
  return normalized;
}

async function assertCanonicalExistingLineage(absolutePath: string): Promise<void> {
  const parsed = parse(absolutePath);
  let cursor = parsed.root;
  for (const component of absolutePath.slice(parsed.root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    const metadata = await lstat(cursor, { bigint: true });
    if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
      throw new Error("The continuity private-state path contains a non-directory alias");
    }
  }
  if ((await realpath(absolutePath)) !== absolutePath) {
    throw new Error("The continuity private-state path is not its canonical physical pathname");
  }
}

async function ensureCanonicalDirectoryLineage(absolutePath: string): Promise<void> {
  const parsed = parse(absolutePath);
  let cursor = parsed.root;
  for (const component of absolutePath.slice(parsed.root.length).split(sep).filter(Boolean)) {
    cursor = join(cursor, component);
    try {
      const metadata = await lstat(cursor, { bigint: true });
      if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
        throw new Error("The continuity private-state path contains a non-directory alias");
      }
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error;
      await mkdir(cursor, { mode: PRIVATE_DIRECTORY_MODE });
      const created = await lstat(cursor, { bigint: true });
      if (!created.isDirectory() || created.isSymbolicLink()) {
        throw new Error("A continuity private-state directory was not created exactly");
      }
    }
  }
  await assertCanonicalExistingLineage(absolutePath);
}

function resolvePrivatePath(stateRootInput: string, relativePath: string): string {
  const stateRoot = validateStateRoot(stateRootInput);
  if (
    relativePath.length === 0 ||
    isAbsolute(relativePath) ||
    relativePath.includes("\0") ||
    relativePath.split(/[\\/]/u).some((component) => component === "..")
  ) {
    throw new Error("The continuity private-state relative path is invalid");
  }
  const target = resolve(stateRoot, relativePath);
  const fromRoot = relative(stateRoot, target);
  if (fromRoot === "" || fromRoot === ".." || fromRoot.startsWith(`..${sep}`)) {
    throw new Error("The continuity private-state path escaped its root");
  }
  return target;
}

function privateIdentity(stats: BigIntStats): PrivateFileIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    uid: stats.uid,
    mode: stats.mode,
    nlink: stats.nlink,
  };
}

function sameIdentity(left: PrivateFileIdentity, right: PrivateFileIdentity): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs &&
    left.uid === right.uid &&
    left.mode === right.mode &&
    left.nlink === right.nlink
  );
}

function assertPrivateDirectory(stats: BigIntStats, label: string): void {
  if (
    !stats.isDirectory() ||
    stats.isSymbolicLink() ||
    stats.uid !== BigInt(currentUid()) ||
    Number(stats.mode & 0o777n) !== PRIVATE_DIRECTORY_MODE
  ) {
    throw new Error(`${label} must be an owner-only 0700 directory`);
  }
}

function assertPrivateFile(stats: BigIntStats, label: string, expectedLinks = 1n): void {
  if (
    !stats.isFile() ||
    stats.isSymbolicLink() ||
    stats.nlink !== expectedLinks ||
    stats.uid !== BigInt(currentUid()) ||
    Number(stats.mode & 0o777n) !== PRIVATE_FILE_MODE ||
    stats.size < 1n ||
    stats.size > BigInt(MAX_PRIVATE_RECORD_BYTES)
  ) {
    throw new Error(`${label} must be a bounded owner-only 0600 regular file`);
  }
}

async function fsyncDirectory(absolutePath: string): Promise<void> {
  const before = await lstat(absolutePath, { bigint: true });
  assertPrivateDirectory(before, "A continuity private-state directory");
  const handle = await open(
    absolutePath,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_DIRECTORY,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertPrivateDirectory(opened, "A continuity private-state directory");
    if (before.dev !== opened.dev || before.ino !== opened.ino) {
      throw new Error("A continuity private-state directory changed before fsync");
    }
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function assertPrivateStateRoot(stateRootInput: string): Promise<string> {
  const stateRoot = validateStateRoot(stateRootInput);
  await assertCanonicalExistingLineage(stateRoot);
  assertPrivateDirectory(
    await lstat(stateRoot, { bigint: true }),
    "The continuity private-state root",
  );
  await assertLocalPhysicalInventory([
    { absolutePath: stateRoot, logicalId: "PRIVATE_STATE_ROOT" },
  ]);
  return stateRoot;
}

async function capturePrivateStatePhysicalLocality(stateRootInput: string): Promise<string> {
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  const inputs: LocalPhysicalInventoryInput[] = [
    { absolutePath: stateRoot, logicalId: "PRIVATE_STATE_ROOT" },
  ];
  const pendingDirectories = [""];
  while (pendingDirectories.length > 0) {
    const relativeDirectory = pendingDirectories.shift();
    if (relativeDirectory === undefined) break;
    const absoluteDirectory =
      relativeDirectory === "" ? stateRoot : join(stateRoot, relativeDirectory);
    const names = (await readdir(absoluteDirectory)).sort();
    for (const name of names) {
      if (name.length === 0 || name.includes("\0") || name.includes(sep)) {
        throw new Error("A private-state inventory entry has an invalid name");
      }
      const relativePath = relativeDirectory === "" ? name : join(relativeDirectory, name);
      const absolutePath = join(stateRoot, relativePath);
      const fromRoot = relative(stateRoot, absolutePath);
      if (fromRoot === "" || fromRoot === ".." || fromRoot.startsWith(`..${sep}`)) {
        throw new Error("A private-state inventory entry escaped its root");
      }
      const metadata = await lstat(absolutePath, { bigint: true });
      if (metadata.isSymbolicLink() || (!metadata.isDirectory() && !metadata.isFile())) {
        throw new Error("A private-state inventory entry is not a physical file or directory");
      }
      inputs.push({
        absolutePath,
        logicalId: `PRIVATE_STATE:${relativePath.split(sep).join("/")}`,
        ...(metadata.isFile() ? { allowedLinkCounts: [1, 2] } : {}),
      });
      if (metadata.isDirectory()) pendingDirectories.push(relativePath);
      if (inputs.length > 16_384) {
        throw new Error("The private-state physical inventory exceeds its bound");
      }
    }
  }
  return assertLocalPhysicalInventory(inputs);
}

async function assertPrivateParentLineage(stateRootInput: string, target: string): Promise<void> {
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  const fromRoot = relative(stateRoot, dirname(target));
  if (fromRoot === "") return;
  let cursor = stateRoot;
  for (const component of fromRoot.split(sep)) {
    cursor = join(cursor, component);
    assertPrivateDirectory(
      await lstat(cursor, { bigint: true }),
      "A continuity private-state subdirectory",
    );
  }
}

export function defaultPrivateStateRoot(projectIdInput: string): string {
  const projectId = UuidSchema.parse(projectIdInput);
  const accountHome = userInfo().homedir;
  if (!isAbsolute(accountHome) || accountHome.includes("\0") || homedir() !== accountHome) {
    throw new Error("The ambient home directory differs from the OS account home");
  }
  return join(
    accountHome,
    "Library",
    "Application Support",
    "AGNG",
    "continuity",
    "projects",
    projectId,
  );
}

function contentAddressedRelativePath(directory: string, sha256: string): string {
  if (!/^[a-f0-9]{64}$/u.test(sha256)) throw new Error("The continuity digest is invalid");
  return join(directory, `${sha256}.json`);
}

export const privateCheckpointRelativePath = (sha256: string): string =>
  contentAddressedRelativePath("checkpoints", sha256);
export const privateTaskRelativePath = (sha256: string): string =>
  contentAddressedRelativePath("tasks", sha256);
export const privateEvidenceRelativePath = (sha256: string): string =>
  contentAddressedRelativePath("evidence", sha256);
export const privateInstructionRelativePath = (sha256: string): string =>
  contentAddressedRelativePath("instructions", sha256);

function eventRecordRelativePath(
  recordClass: "capsules" | "receipts",
  eventId: string,
  generation: number,
  sha256: string,
): string {
  if (!/^[a-f0-9]{64}$/u.test(eventId) || !Number.isSafeInteger(generation) || generation < 0) {
    throw new Error("The recovery event identity or generation is invalid");
  }
  return join(recordClass, eventId, `g${generation}-${sha256}.json`);
}

function eventHeadRelativePath(recordClass: "CAPSULE" | "RECEIPT", eventId: string): string {
  if (!/^[a-f0-9]{64}$/u.test(eventId)) throw new Error("The recovery event identity is invalid");
  return join("heads", `${recordClass.toLocaleLowerCase("en-US")}-${eventId}.json`);
}

export async function privateStateRootExists(stateRootInput: string): Promise<boolean> {
  try {
    await assertPrivateStateRoot(stateRootInput);
    return true;
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw error;
  }
}

export async function ensurePrivateStateLayout(stateRootInput: string): Promise<string> {
  const stateRoot = validateStateRoot(stateRootInput);
  await ensureCanonicalDirectoryLineage(stateRoot);
  await assertPrivateStateRoot(stateRoot);
  for (const subdirectory of PRIVATE_SUBDIRECTORIES) {
    const absolutePath = join(stateRoot, subdirectory);
    try {
      await mkdir(absolutePath, { mode: PRIVATE_DIRECTORY_MODE });
      await fsyncDirectory(stateRoot);
    } catch (error) {
      if (!isErrno(error, "EEXIST")) throw error;
    }
    assertPrivateDirectory(
      await lstat(absolutePath, { bigint: true }),
      "A continuity private-state subdirectory",
    );
  }
  return stateRoot;
}

async function ensurePrivateSubdirectory(
  stateRootInput: string,
  relativeDirectory: string,
): Promise<void> {
  const absolutePath = resolvePrivatePath(stateRootInput, relativeDirectory);
  const parent = dirname(absolutePath);
  await assertPrivateParentLineage(stateRootInput, join(parent, "placeholder"));
  try {
    await mkdir(absolutePath, { mode: PRIVATE_DIRECTORY_MODE });
    await fsyncDirectory(parent);
  } catch (error) {
    if (!isErrno(error, "EEXIST")) throw error;
  }
  assertPrivateDirectory(
    await lstat(absolutePath, { bigint: true }),
    "A continuity private-state event directory",
  );
}

async function readPrivateBytes(
  stateRootInput: string,
  relativePath: string,
  expectedLinks = 1n,
): Promise<{ bytes: Buffer; identity: PrivateFileIdentity }> {
  const target = resolvePrivatePath(stateRootInput, relativePath);
  await assertPrivateParentLineage(stateRootInput, target);
  const before = await lstat(target, { bigint: true });
  assertPrivateFile(before, "A continuity private-state record", expectedLinks);
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat({ bigint: true });
    assertPrivateFile(opened, "A continuity private-state record", expectedLinks);
    if (!sameIdentity(privateIdentity(before), privateIdentity(opened))) {
      throw new Error("A continuity private-state record changed before read");
    }
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    assertPrivateFile(after, "A continuity private-state record", expectedLinks);
    if (!sameIdentity(privateIdentity(opened), privateIdentity(after))) {
      throw new Error("A continuity private-state record changed during read");
    }
    return { bytes, identity: privateIdentity(after) };
  } finally {
    await handle.close();
  }
}

export async function readPrivateCanonicalRecord<T>(
  stateRootInput: string,
  relativePath: string,
  schema: z.ZodType<T>,
): Promise<PrivateCanonicalRecord<T>> {
  const observed = await readPrivateBytes(stateRootInput, relativePath);
  return {
    value: parseCanonicalRecord(observed.bytes, schema),
    bytes: observed.bytes,
    sha256: sha256Hex(observed.bytes),
    identity: observed.identity,
  };
}

export async function readOptionalPrivateCanonicalRecord<T>(
  stateRootInput: string,
  relativePath: string,
  schema: z.ZodType<T>,
): Promise<PrivateCanonicalRecord<T> | undefined> {
  try {
    return await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined;
    throw error;
  }
}

async function writeAll(handle: FileHandle, bytes: Buffer): Promise<void> {
  let offset = 0;
  while (offset < bytes.byteLength) {
    const result = await handle.write(bytes, offset, bytes.byteLength - offset, offset);
    if (result.bytesWritten < 1) throw new Error("A continuity private-state write was short");
    offset += result.bytesWritten;
  }
}

async function prepareBytes(
  stateRootInput: string,
  targetRelativePath: string,
  bytes: Buffer,
  suffix: string,
): Promise<string> {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_PRIVATE_RECORD_BYTES) {
    throw new Error("A continuity private-state record has an invalid size");
  }
  const directory = dirname(targetRelativePath);
  const preparedRelativePath = join(
    directory === "." ? "" : directory,
    `.${basename(targetRelativePath)}.${randomUUID()}.${suffix}`,
  );
  const prepared = resolvePrivatePath(stateRootInput, preparedRelativePath);
  await assertPrivateParentLineage(stateRootInput, prepared);
  const handle = await open(
    prepared,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
    PRIVATE_FILE_MODE,
  );
  try {
    const created = await handle.stat({ bigint: true });
    if (
      !created.isFile() ||
      created.nlink !== 1n ||
      created.uid !== BigInt(currentUid()) ||
      Number(created.mode & 0o777n) !== PRIVATE_FILE_MODE ||
      created.size !== 0n
    ) {
      throw new Error("A prepared continuity record has invalid metadata");
    }
    await writeAll(handle, bytes);
    await handle.sync();
    const written = await handle.stat({ bigint: true });
    assertPrivateFile(written, "A prepared continuity record");
    if (
      written.dev !== created.dev ||
      written.ino !== created.ino ||
      written.size !== BigInt(bytes.byteLength)
    ) {
      throw new Error("A prepared continuity record changed during write");
    }
  } finally {
    await handle.close();
  }
  await fsyncDirectory(dirname(prepared));
  return preparedRelativePath;
}

async function unlinkExactBytesIfPresent(
  stateRootInput: string,
  relativePath: string,
  expectedBytes: Buffer,
  expectedLinks = 1n,
): Promise<boolean> {
  const target = resolvePrivatePath(stateRootInput, relativePath);
  await assertPrivateParentLineage(stateRootInput, target);
  let before: BigIntStats;
  try {
    before = await lstat(target, { bigint: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) return false;
    throw error;
  }
  assertPrivateFile(before, "A continuity private-state record", expectedLinks);
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat({ bigint: true });
    assertPrivateFile(opened, "A continuity private-state record", expectedLinks);
    const identity = privateIdentity(opened);
    if (!sameIdentity(privateIdentity(before), identity)) {
      throw new Error("A continuity private-state record changed before exact unlink");
    }
    const bytes = await handle.readFile();
    if (!bytes.equals(expectedBytes)) {
      throw new Error("A continuity private-state record does not match exact unlink bytes");
    }
    const pathname = await lstat(target, { bigint: true });
    if (!sameIdentity(identity, privateIdentity(pathname))) {
      throw new Error("A continuity private-state record changed at exact unlink");
    }
    await unlink(target);
    const retained = await handle.stat({ bigint: true });
    if (
      retained.dev !== opened.dev ||
      retained.ino !== opened.ino ||
      retained.nlink !== expectedLinks - 1n
    ) {
      throw new Error("Exact continuity unlink did not remove the retained pathname");
    }
    await fsyncDirectory(dirname(target));
    return true;
  } finally {
    await handle.close();
  }
}

async function publishExclusiveBytes(
  stateRootInput: string,
  relativePath: string,
  bytes: Buffer,
): Promise<void> {
  const preparedRelative = await prepareBytes(stateRootInput, relativePath, bytes, "publish");
  const prepared = resolvePrivatePath(stateRootInput, preparedRelative);
  const target = resolvePrivatePath(stateRootInput, relativePath);
  try {
    await link(prepared, target);
    await fsyncDirectory(dirname(target));
    await unlinkExactBytesIfPresent(stateRootInput, preparedRelative, bytes, 2n);
    const observed = await readPrivateBytes(stateRootInput, relativePath);
    if (!observed.bytes.equals(bytes)) {
      throw new Error("An exclusively published continuity record failed exact readback");
    }
  } catch (error) {
    await unlinkExactBytesIfPresent(stateRootInput, preparedRelative, bytes).catch(() => undefined);
    throw error;
  }
}

async function reconcilePublicationRemnants(
  stateRootInput: string,
  verifier: TrustedExactProcessVerifier,
  priorOwners: readonly ProcessIdentity[],
): Promise<number> {
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  if (priorOwners.length < 1) {
    throw new Error("Publication remnants lack a bounded prior process owner");
  }
  for (const owner of priorOwners) {
    if ((await verifyWithTrustedExactProcessVerifier(verifier, owner)) !== "ABSENT") {
      throw new Error("Publication remnants cannot be reconciled while their owner is occupied");
    }
  }
  let reconciled = 0;
  for (const directory of await publicationScanDirectories(stateRoot)) {
    const absoluteDirectory = directory === "." ? stateRoot : join(stateRoot, directory);
    const entries = await readdir(absoluteDirectory, { withFileTypes: true });
    for (const entry of entries) {
      if (
        !entry.isFile() ||
        (!entry.name.endsWith(".publish") && !entry.name.endsWith(".replacement"))
      ) {
        continue;
      }
      const preparedRelative = directory === "." ? entry.name : join(directory, entry.name);
      const match = /^\.(.+)\.[0-9a-f-]{36}\.(publish|replacement)$/u.exec(entry.name);
      if (!match?.[1]) throw new Error("An unknown publication remnant blocks continuity");
      const targetRelative = directory === "." ? match[1] : join(directory, match[1]);
      const preparedPath = resolvePrivatePath(stateRoot, preparedRelative);
      const targetPath = resolvePrivatePath(stateRoot, targetRelative);
      const preparedStats = await lstat(preparedPath, { bigint: true });
      let targetStats: BigIntStats;
      try {
        targetStats = await lstat(targetPath, { bigint: true });
      } catch (error) {
        if (isErrno(error, "ENOENT")) {
          throw new Error("An unpublished complete remnant requires explicit recovery");
        }
        throw error;
      }
      const isPublication = match[2] === "publish";
      if (isPublication) {
        if (
          preparedStats.dev !== targetStats.dev ||
          preparedStats.ino !== targetStats.ino ||
          preparedStats.nlink !== 2n ||
          targetStats.nlink !== 2n
        ) {
          throw new Error("A publication remnant does not bind its exact target inode");
        }
      } else {
        assertPrivateFile(preparedStats, "A prepared replacement remnant");
        assertPrivateFile(targetStats, "A replacement remnant target");
      }
      const handle = await open(preparedPath, constants.O_RDONLY | constants.O_NOFOLLOW);
      let resolvedBytes: Buffer;
      try {
        resolvedBytes = await handle.readFile();
      } finally {
        await handle.close();
      }
      for (const owner of priorOwners) {
        if ((await verifyWithTrustedExactProcessVerifier(verifier, owner)) !== "ABSENT") {
          throw new Error("A publication-remnant owner changed during reconciliation");
        }
      }
      await unlinkExactBytesIfPresent(
        stateRoot,
        preparedRelative,
        resolvedBytes,
        isPublication ? 2n : 1n,
      );
      reconciled += 1;
    }
  }
  return reconciled;
}

async function writeExclusivePrivateCanonicalRecord<T>(
  stateRootInput: string,
  relativePath: string,
  value: T,
  schema: z.ZodType<T>,
): Promise<PrivateCanonicalRecord<T>> {
  const parsed = schema.parse(value);
  const bytes = canonicalRecordBytes(parsed as JsonValue);
  await publishExclusiveBytes(stateRootInput, relativePath, bytes);
  return readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
}

async function assertPathStillExact(
  stateRootInput: string,
  relativePath: string,
  expected: PrivateCanonicalRecord<unknown>,
): Promise<void> {
  const observed = await readPrivateBytes(stateRootInput, relativePath);
  if (
    !sameIdentity(observed.identity, expected.identity) ||
    !observed.bytes.equals(expected.bytes)
  ) {
    throw new Error("A continuity private-state record changed before replacement");
  }
}

async function acquireMutationClaim(
  stateRootInput: string,
  authority: MutationAuthority,
): Promise<PrivateCanonicalRecord<PrivateMutationClaim>> {
  const guard = await requireCurrentMutationAuthority(stateRootInput, authority);
  const claim = PrivateMutationClaimSchema.parse({
    kind: "agng.continuity.private-mutation-claim.v1",
    schemaVersion: 1,
    canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
    digestAlgorithm: "sha256",
    claimId: randomUUID(),
    projectId: guard.projectId,
    generation: guard.generation,
    owner: guard.owner,
    acquiredAt: guard.acquiredAt,
  });
  return writeExclusivePrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    claim,
    PrivateMutationClaimSchema,
  );
}

function sameProcessIdentity(left: ProcessIdentity, right: ProcessIdentity): boolean {
  return canonicalRecordBytes(left).equals(canonicalRecordBytes(right));
}

async function assertCoordinatorFence(stateRootInput: string, guard: MutationGuard): Promise<void> {
  const [registry, lease] = await Promise.all([
    readPrivateHostRegistry(stateRootInput),
    readPrivateCoordinatorLease(stateRootInput),
  ]);
  const snapshot =
    registry && lease
      ? await resolveRepositorySnapshot({
          startDirectory: registry.value.canonicalRoot,
          logicalPwd: registry.value.canonicalRoot,
          expectedLocalityEvidenceSha256: lease.value.localityEvidenceSha256,
        })
      : undefined;
  if (
    !registry ||
    !lease ||
    registry.value.projectId !== guard.projectId ||
    lease.value.projectId !== guard.projectId ||
    lease.value.generation !== guard.generation ||
    lease.value.status !== "RUNNING" ||
    !sameProcessIdentity(lease.value.processIdentity, guard.owner) ||
    registry.value.coordinatorGeneration !== guard.generation ||
    !snapshot ||
    snapshot.project.projectId !== guard.projectId ||
    snapshot.root !== registry.value.canonicalRoot ||
    !sameRootIdentity(snapshot.rootIdentity, registry.value.canonicalRootIdentity) ||
    snapshot.head !== lease.value.repoHeadHash ||
    snapshot.tree !== lease.value.repoTreeHash ||
    snapshot.branch !== lease.value.branch ||
    snapshot.dirtyStateSha256 !== lease.value.dirtyStateSha256 ||
    snapshot.sourceSnapshotSha256 !== lease.value.sourceSnapshotSha256 ||
    snapshot.localityEvidenceSha256 !== lease.value.localityEvidenceSha256 ||
    snapshot.lockfileSha256 !== lease.value.lockfileSha256 ||
    snapshot.buildIdentitySha256 !== lease.value.buildIdentitySha256 ||
    snapshot.sourceSnapshotSha256 !== registry.value.sourceSnapshotSha256 ||
    snapshot.dirtyStateSha256 !== registry.value.dirtyStateSha256 ||
    snapshot.localityEvidenceSha256 !== registry.value.localityEvidenceSha256 ||
    snapshot.lockfileSha256 !== registry.value.lockfileSha256
  ) {
    throw new Error("The continuity mutation authority is not the current coordinator fence");
  }
}

export async function issueMutationAuthority(
  stateRootInput: string,
  guardInput: MutationGuard,
  verifier: TrustedExactProcessVerifier,
): Promise<MutationAuthority> {
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  const guard: MutationGuard = deepFreeze({
    projectId: UuidSchema.parse(guardInput.projectId),
    generation: z.number().int().positive().parse(guardInput.generation),
    owner: ProcessIdentitySchema.parse(guardInput.owner),
    acquiredAt: z.iso.datetime({ offset: false, precision: 3 }).parse(guardInput.acquiredAt),
  });
  await assertCurrentProcessOuterIdentity(guard.owner);
  if ((await verifyWithTrustedExactProcessVerifier(verifier, guard.owner)) !== "EXACT") {
    throw new Error("The continuity mutation owner is not the exact current process");
  }
  await assertCoordinatorFence(stateRoot, guard);
  const authority: MutationAuthority = deepFreeze({
    projectId: guard.projectId,
    generation: guard.generation,
  });
  mutationAuthorityGuards.set(authority, { stateRoot, guard, verifier });
  return authority;
}

async function requireRegisteredMutationAuthority(
  stateRootInput: string,
  authority: MutationAuthority,
): Promise<{
  readonly stateRoot: string;
  readonly guard: MutationGuard;
  readonly verifier: TrustedExactProcessVerifier;
}> {
  const registered = mutationAuthorityGuards.get(authority);
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  if (
    !registered ||
    registered.stateRoot !== stateRoot ||
    !Object.isFrozen(authority) ||
    authority.projectId !== registered.guard.projectId ||
    authority.generation !== registered.guard.generation
  ) {
    throw new Error("The continuity mutation authority is unregistered or structurally cloned");
  }
  await assertCurrentProcessOuterIdentity(registered.guard.owner);
  if (
    (await verifyWithTrustedExactProcessVerifier(registered.verifier, registered.guard.owner)) !==
    "EXACT"
  ) {
    throw new Error("The continuity mutation authority owner is no longer exact");
  }
  return registered;
}

async function requireCurrentMutationAuthority(
  stateRootInput: string,
  authority: MutationAuthority,
): Promise<MutationGuard> {
  const registered = await requireRegisteredMutationAuthority(stateRootInput, authority);
  await assertCoordinatorFence(registered.stateRoot, registered.guard);
  return registered.guard;
}

export function readPrivateMutationClaim(
  stateRootInput: string,
): Promise<PrivateCanonicalRecord<PrivateMutationClaim> | undefined> {
  return readOptionalPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    PrivateMutationClaimSchema,
  );
}

export async function releasePrivateMutationClaimExact(
  stateRootInput: string,
  expectedSha256: string,
  authority: MutationAuthority,
): Promise<void> {
  const { guard } = await requireRegisteredMutationAuthority(stateRootInput, authority);
  const claim = await readPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    PrivateMutationClaimSchema,
  );
  if (
    claim.sha256 !== expectedSha256 ||
    claim.value.projectId !== guard.projectId ||
    claim.value.generation !== guard.generation ||
    !sameProcessIdentity(claim.value.owner, guard.owner)
  ) {
    throw new Error("The mutation claim changed before release");
  }
  await unlinkExactBytesIfPresent(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    claim.bytes,
  );
}

function sameRootIdentity(
  left: RepositorySnapshot["rootIdentity"],
  right: RepositorySnapshot["rootIdentity"],
): boolean {
  return (
    left.physicalIdentitySha256 === right.physicalIdentitySha256 &&
    left.resolvedRootSha256 === right.resolvedRootSha256
  );
}

function takeoverEligibleAt(occurredAt: string, status: CoordinatorLease["status"]): string {
  const milliseconds = Date.parse(occurredAt);
  if (!Number.isFinite(milliseconds)) throw new Error("The coordinator timestamp is invalid");
  return new Date(milliseconds + (status === "RUNNING" ? 30_000 : 0)).toISOString();
}

async function acquireCoordinatorStartClaim(
  stateRootInput: string,
  projectId: string,
  generation: number,
  owner: ProcessIdentity,
  acquiredAt: string,
): Promise<PrivateCanonicalRecord<PrivateMutationClaim>> {
  const claim = PrivateMutationClaimSchema.parse({
    kind: "agng.continuity.private-mutation-claim.v1",
    schemaVersion: 1,
    canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
    digestAlgorithm: "sha256",
    claimId: randomUUID(),
    projectId,
    generation,
    owner,
    acquiredAt,
  });
  return writeExclusivePrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    claim,
    PrivateMutationClaimSchema,
  );
}

async function assertCoordinatorStartClaim(
  stateRootInput: string,
  expected: PrivateCanonicalRecord<PrivateMutationClaim>,
  verifier: TrustedExactProcessVerifier,
  owner: ProcessIdentity,
): Promise<void> {
  await assertCurrentProcessOuterIdentity(owner);
  if ((await verifyWithTrustedExactProcessVerifier(verifier, owner)) !== "EXACT") {
    throw new Error("The coordinator-start claim owner is not exact");
  }
  const observed = await readPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    PrivateMutationClaimSchema,
  );
  if (
    observed.sha256 !== expected.sha256 ||
    !observed.bytes.equals(expected.bytes) ||
    !sameProcessIdentity(observed.value.owner, owner)
  ) {
    throw new Error("The coordinator-start claim changed before its guarded effect");
  }
}

async function releaseCoordinatorStartClaim(
  stateRootInput: string,
  expected: PrivateCanonicalRecord<PrivateMutationClaim>,
  verifier: TrustedExactProcessVerifier,
  owner: ProcessIdentity,
): Promise<void> {
  await assertCoordinatorStartClaim(stateRootInput, expected, verifier, owner);
  await unlinkExactBytesIfPresent(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    expected.bytes,
  );
}

async function reconcileAbsentPriorClaim(
  stateRootInput: string,
  claim: PrivateCanonicalRecord<PrivateMutationClaim> | undefined,
  verifier: TrustedExactProcessVerifier,
): Promise<void> {
  if (!claim) return;
  const status = await verifyWithTrustedExactProcessVerifier(verifier, claim.value.owner);
  if (status !== "ABSENT") {
    throw new Error("A prior continuity mutation claim is occupied or ambiguous");
  }
  const observed = await readPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    PrivateMutationClaimSchema,
  );
  if (observed.sha256 !== claim.sha256 || !observed.bytes.equals(claim.bytes)) {
    throw new Error("A prior continuity mutation claim changed during reconciliation");
  }
  const tombstoneRelativePath = join("retired-claims", `${claim.sha256}.json`);
  const activePath = resolvePrivatePath(stateRootInput, PRIVATE_MUTATION_CLAIM_RELATIVE_PATH);
  const tombstonePath = resolvePrivatePath(stateRootInput, tombstoneRelativePath);
  await assertPrivateParentLineage(stateRootInput, tombstonePath);
  try {
    await link(activePath, tombstonePath);
    await fsyncDirectory(dirname(tombstonePath));
  } catch (error) {
    if (!isErrno(error, "EEXIST")) throw error;
  }

  let activeStats: BigIntStats | undefined;
  try {
    activeStats = await lstat(activePath, { bigint: true });
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
  const tombstoneStats = await lstat(tombstonePath, { bigint: true });
  if (!activeStats) {
    assertPrivateFile(tombstoneStats, "A retired continuity mutation claim");
    const retired = await readPrivateBytes(stateRootInput, tombstoneRelativePath);
    if (!retired.bytes.equals(claim.bytes)) {
      throw new Error("A retired continuity mutation claim does not bind the stale claim");
    }
    return;
  }
  if (
    activeStats.dev !== tombstoneStats.dev ||
    activeStats.ino !== tombstoneStats.ino ||
    activeStats.nlink !== 2n ||
    tombstoneStats.nlink !== 2n
  ) {
    throw new Error("A retired continuity mutation claim does not bind the active inode");
  }
  const retired = await readPrivateBytes(stateRootInput, tombstoneRelativePath, 2n);
  if (!retired.bytes.equals(claim.bytes)) {
    throw new Error("A retired continuity mutation claim changed before exact retirement");
  }
  if ((await verifyWithTrustedExactProcessVerifier(verifier, claim.value.owner)) !== "ABSENT") {
    throw new Error("The prior continuity claimant became occupied during retirement");
  }
  await unlinkExactBytesIfPresent(
    stateRootInput,
    PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
    claim.bytes,
    2n,
  );
}

function coordinatorRegistryFor(
  input: StartPrivateCoordinatorInput,
  generation: number,
  previousRecordSha256: string | null,
  occurredAt: string,
  origin: HostRegistry["origin"],
): HostRegistry {
  return HostRegistrySchema.parse({
    kind: "agng.continuity.host-registry.v1",
    schemaVersion: 1,
    canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
    digestAlgorithm: "sha256",
    projectId: input.snapshot.project.projectId,
    origin,
    canonicalRoot: input.snapshot.root,
    canonicalRootIdentity: input.snapshot.rootIdentity,
    acceptedRelocationReceiptSha256: input.acceptedRelocationReceiptSha256,
    sourceSnapshotSha256: input.snapshot.sourceSnapshotSha256,
    dirtyStateSha256: input.snapshot.dirtyStateSha256,
    localityEvidenceSha256: input.snapshot.localityEvidenceSha256,
    lockfileSha256: input.snapshot.lockfileSha256,
    coordinatorGeneration: generation,
    updatedAt: occurredAt,
    previousRecordSha256,
  });
}

function coordinatorLeaseFor(
  input: StartPrivateCoordinatorInput,
  generation: number,
  owner: ProcessIdentity,
  previousRecordSha256: string | null,
  occurredAt: string,
  status: CoordinatorLease["status"] = "RUNNING",
): CoordinatorLease {
  return CoordinatorLeaseSchema.parse({
    kind: "agng.continuity.coordinator-lease.v1",
    schemaVersion: 1,
    canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
    digestAlgorithm: "sha256",
    projectId: input.snapshot.project.projectId,
    runId: input.runId,
    eventId: input.eventId,
    generation,
    triggerClass: input.triggerClass,
    repoHeadHash: input.snapshot.head,
    repoTreeHash: input.snapshot.tree,
    branch: input.snapshot.branch,
    dirtyStateSha256: input.snapshot.dirtyStateSha256,
    sourceSnapshotSha256: input.snapshot.sourceSnapshotSha256,
    localityEvidenceSha256: input.snapshot.localityEvidenceSha256,
    lockfileSha256: input.snapshot.lockfileSha256,
    buildIdentitySha256: input.snapshot.buildIdentitySha256,
    currentRepoRootIdentity: input.snapshot.rootIdentity,
    status,
    processIdentity: owner,
    heartbeatAt: occurredAt,
    heartbeatPolicy: {
      policyId: "agng.continuity.coordinator-heartbeat.v1",
      intervalSeconds: 5,
      timeoutSeconds: 30,
      takeoverEligibleAt: takeoverEligibleAt(occurredAt, status),
    },
    checkpointAt: occurredAt,
    currentMilestoneId: input.currentMilestoneId,
    previousRecordSha256,
  });
}

function assertCoordinatorInput(stateRoot: string, input: StartPrivateCoordinatorInput): void {
  UuidSchema.parse(input.runId);
  z.string()
    .regex(/^[a-f0-9]{64}$/u)
    .parse(input.eventId);
  z.string()
    .regex(/^[a-f0-9]{64}$/u)
    .parse(input.acceptedRelocationReceiptSha256);
  z.string()
    .min(1)
    .max(160)
    .regex(/^[A-Za-z0-9._:-]+$/u)
    .parse(input.currentMilestoneId);
  if (
    stateRoot !== defaultPrivateStateRoot(input.snapshot.project.projectId) ||
    input.snapshot.incompleteGitOperations.length !== 0 ||
    input.snapshot.worktrees.filter(
      (worktree) =>
        worktree.root === input.snapshot.root &&
        worktree.head === input.snapshot.head &&
        sameRootIdentity(worktree.rootIdentity, input.snapshot.rootIdentity),
    ).length !== 1
  ) {
    throw new Error("The coordinator start does not bind one canonical repository root");
  }
}

async function readRelaxedPrivateControl<T>(
  stateRootInput: string,
  relativePath: string,
  schema: z.ZodType<T>,
): Promise<PrivateCanonicalRecord<T> | undefined> {
  const target = resolvePrivatePath(stateRootInput, relativePath);
  let metadata: BigIntStats;
  try {
    metadata = await lstat(target, { bigint: true });
  } catch (error) {
    if (isErrno(error, "ENOENT")) return undefined;
    throw error;
  }
  if (metadata.nlink !== 1n && metadata.nlink !== 2n) {
    throw new Error("A private control record has an indeterminate link count");
  }
  const observed = await readPrivateBytes(stateRootInput, relativePath, metadata.nlink);
  return {
    value: parseCanonicalRecord(observed.bytes, schema),
    bytes: observed.bytes,
    sha256: sha256Hex(observed.bytes),
    identity: observed.identity,
  };
}

async function reconcileCoordinatorRemnants(
  stateRootInput: string,
  projectId: string,
  verifier: TrustedExactProcessVerifier,
): Promise<void> {
  const [registry, lease, claim] = await Promise.all([
    readRelaxedPrivateControl(
      stateRootInput,
      PRIVATE_HOST_REGISTRY_RELATIVE_PATH,
      HostRegistrySchema,
    ),
    readRelaxedPrivateControl(
      stateRootInput,
      PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
      CoordinatorLeaseSchema,
    ),
    readRelaxedPrivateControl(
      stateRootInput,
      PRIVATE_MUTATION_CLAIM_RELATIVE_PATH,
      PrivateMutationClaimSchema,
    ),
  ]);
  if (
    (registry && registry.value.projectId !== projectId) ||
    (lease && lease.value.projectId !== projectId) ||
    (claim &&
      (claim.value.projectId !== projectId ||
        claim.value.generation < (registry?.value.coordinatorGeneration ?? 0) ||
        claim.value.generation >
          Math.max(registry?.value.coordinatorGeneration ?? 0, lease?.value.generation ?? 0) + 1))
  ) {
    throw new Error("Private continuity remnants do not bind this project generation");
  }
  const owners = [lease?.value.processIdentity, claim?.value.owner].filter(
    (owner): owner is ProcessIdentity => owner !== undefined,
  );
  const uniqueOwners = owners.filter(
    (owner, index) =>
      owners.findIndex((candidate) => sameProcessIdentity(candidate, owner)) === index,
  );
  await reconcilePublicationRemnants(stateRootInput, verifier, uniqueOwners);
}

export async function startPrivateCoordinator(
  stateRootInput: string,
  input: StartPrivateCoordinatorInput,
): Promise<StartedPrivateCoordinator> {
  const stateRoot = validateStateRoot(stateRootInput);
  assertCoordinatorInput(stateRoot, input);
  await ensurePrivateStateLayout(stateRoot);
  let inspected = await inspectPrivateState(stateRoot);
  if (inspected.recordReadState !== "DETERMINATE" && input.allowTakeover) {
    await reconcileCoordinatorRemnants(stateRoot, input.snapshot.project.projectId, input.verifier);
    inspected = await inspectPrivateState(stateRoot);
  }
  if (inspected.recordReadState !== "DETERMINATE") {
    throw new Error("Private continuity publication state requires explicit reconciliation");
  }
  if (inspected.lease && !inspected.registry) {
    throw new Error("A coordinator lease exists without its host registry");
  }
  const projectId = input.snapshot.project.projectId;
  const owner = await currentTrustedProcessIdentity(input.verifier, projectId);
  const occurredAt = new Date().toISOString();

  if (inspected.registry) {
    if (
      inspected.registry.value.projectId !== projectId ||
      inspected.registry.value.canonicalRoot !== input.snapshot.root ||
      !sameRootIdentity(
        inspected.registry.value.canonicalRootIdentity,
        input.snapshot.rootIdentity,
      ) ||
      inspected.registry.value.acceptedRelocationReceiptSha256 !==
        input.acceptedRelocationReceiptSha256
    ) {
      throw new Error("The private host registry does not bind the accepted repository root");
    }
  }

  if (
    inspected.registry &&
    inspected.lease &&
    inspected.lease.value.status === "RUNNING" &&
    sameProcessIdentity(inspected.lease.value.processIdentity, owner)
  ) {
    if (inspected.mutationClaim) {
      throw new Error("The current coordinator has an unresolved mutation claim");
    }
    if (
      inspected.lease.value.runId !== input.runId ||
      inspected.lease.value.eventId !== input.eventId ||
      inspected.lease.value.triggerClass !== input.triggerClass ||
      inspected.lease.value.currentMilestoneId !== input.currentMilestoneId ||
      inspected.lease.value.repoHeadHash !== input.snapshot.head ||
      inspected.lease.value.repoTreeHash !== input.snapshot.tree ||
      inspected.lease.value.branch !== input.snapshot.branch ||
      inspected.lease.value.dirtyStateSha256 !== input.snapshot.dirtyStateSha256 ||
      inspected.lease.value.sourceSnapshotSha256 !== input.snapshot.sourceSnapshotSha256 ||
      inspected.lease.value.localityEvidenceSha256 !== input.snapshot.localityEvidenceSha256 ||
      inspected.lease.value.lockfileSha256 !== input.snapshot.lockfileSha256 ||
      inspected.lease.value.buildIdentitySha256 !== input.snapshot.buildIdentitySha256 ||
      !sameRootIdentity(inspected.lease.value.currentRepoRootIdentity, input.snapshot.rootIdentity)
    ) {
      throw new Error("The current coordinator cannot be adopted for a different event or source");
    }
    const authority = await issueMutationAuthority(
      stateRoot,
      {
        projectId,
        generation: inspected.lease.value.generation,
        owner,
        acquiredAt: occurredAt,
      },
      input.verifier,
    );
    return {
      authority,
      registry: inspected.registry,
      lease: inspected.lease,
      adoptedExistingGeneration: true,
    };
  }

  if ((inspected.registry || inspected.lease || inspected.mutationClaim) && !input.allowTakeover) {
    throw new Error("Existing private continuity state requires an explicit takeover ceremony");
  }
  if (inspected.lease) {
    const leaseProcess = await verifyWithTrustedExactProcessVerifier(
      input.verifier,
      inspected.lease.value.processIdentity,
    );
    if (leaseProcess !== "ABSENT") {
      throw new Error("The prior coordinator is occupied or has ambiguous process identity");
    }
    if (
      inspected.lease.value.status === "RUNNING" &&
      Date.parse(occurredAt) < Date.parse(inspected.lease.value.heartbeatPolicy.takeoverEligibleAt)
    ) {
      throw new Error("The prior running coordinator has not reached deterministic takeover time");
    }
  }
  if (
    inspected.mutationClaim &&
    (inspected.mutationClaim.value.projectId !== projectId ||
      inspected.mutationClaim.value.generation <
        (inspected.registry?.value.coordinatorGeneration ?? 0) ||
      inspected.mutationClaim.value.generation >
        Math.max(
          inspected.registry?.value.coordinatorGeneration ?? 0,
          inspected.lease?.value.generation ?? 0,
        ) +
          1)
  ) {
    throw new Error("A prior continuity mutation claim does not bind this project generation");
  }
  await reconcileAbsentPriorClaim(stateRoot, inspected.mutationClaim, input.verifier);

  const generation =
    Math.max(
      inspected.registry?.value.coordinatorGeneration ?? 0,
      inspected.lease?.value.generation ?? 0,
    ) + 1;
  const claim = await acquireCoordinatorStartClaim(
    stateRoot,
    projectId,
    generation,
    owner,
    occurredAt,
  );
  let registry: PrivateCanonicalRecord<HostRegistry>;
  let lease: PrivateCanonicalRecord<CoordinatorLease>;
  let committed = false;
  try {
    await assertCoordinatorStartClaim(stateRoot, claim, input.verifier, owner);
    const registryValue = coordinatorRegistryFor(
      input,
      generation,
      inspected.registry?.sha256 ?? null,
      occurredAt,
      inspected.registry?.value.origin ?? input.registryOrigin,
    );
    if (inspected.registry) {
      registry = await replacePrivateCanonicalUnderHeldClaim(
        stateRoot,
        PRIVATE_HOST_REGISTRY_RELATIVE_PATH,
        registryValue,
        HostRegistrySchema,
        inspected.registry.sha256,
        async () => assertCoordinatorStartClaim(stateRoot, claim, input.verifier, owner),
      );
    } else {
      await assertCoordinatorStartClaim(stateRoot, claim, input.verifier, owner);
      registry = await writeExclusivePrivateCanonicalRecord(
        stateRoot,
        PRIVATE_HOST_REGISTRY_RELATIVE_PATH,
        registryValue,
        HostRegistrySchema,
      );
    }

    const leaseValue = coordinatorLeaseFor(
      input,
      generation,
      owner,
      inspected.lease?.sha256 ?? null,
      occurredAt,
    );
    if (inspected.lease) {
      lease = await replacePrivateCanonicalUnderHeldClaim(
        stateRoot,
        PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
        leaseValue,
        CoordinatorLeaseSchema,
        inspected.lease.sha256,
        async () => assertCoordinatorStartClaim(stateRoot, claim, input.verifier, owner),
      );
    } else {
      await assertCoordinatorStartClaim(stateRoot, claim, input.verifier, owner);
      lease = await writeExclusivePrivateCanonicalRecord(
        stateRoot,
        PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
        leaseValue,
        CoordinatorLeaseSchema,
      );
    }
    committed = true;
  } finally {
    if (committed) {
      await releaseCoordinatorStartClaim(stateRoot, claim, input.verifier, owner);
    }
  }
  const authority = await issueMutationAuthority(
    stateRoot,
    { projectId, generation, owner, acquiredAt: occurredAt },
    input.verifier,
  );
  return { authority, registry, lease, adoptedExistingGeneration: false };
}

async function transitionPrivateCoordinatorLease(
  stateRootInput: string,
  authority: MutationAuthority,
  status: CoordinatorLease["status"],
  currentMilestoneIdInput?: string,
): Promise<PrivateCanonicalRecord<CoordinatorLease>> {
  const occurredAt = new Date().toISOString();
  const guard = await requireCurrentMutationAuthority(stateRootInput, authority);
  const lease = await readPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
    CoordinatorLeaseSchema,
  );
  if (
    lease.value.projectId !== guard.projectId ||
    lease.value.generation !== guard.generation ||
    lease.value.status !== "RUNNING" ||
    !sameProcessIdentity(lease.value.processIdentity, guard.owner) ||
    Date.parse(occurredAt) < Date.parse(lease.value.heartbeatAt)
  ) {
    throw new Error("The coordinator lease cannot make the requested transition");
  }
  const currentMilestoneId = currentMilestoneIdInput
    ? z
        .string()
        .min(1)
        .max(160)
        .regex(/^[A-Za-z0-9._:-]+$/u)
        .parse(currentMilestoneIdInput)
    : lease.value.currentMilestoneId;
  const next = CoordinatorLeaseSchema.parse({
    ...lease.value,
    status,
    heartbeatAt: occurredAt,
    heartbeatPolicy: {
      policyId: "agng.continuity.coordinator-heartbeat.v1",
      intervalSeconds: 5,
      timeoutSeconds: 30,
      takeoverEligibleAt: takeoverEligibleAt(occurredAt, status),
    },
    checkpointAt: status === "RUNNING" ? lease.value.checkpointAt : occurredAt,
    currentMilestoneId,
    previousRecordSha256: lease.sha256,
  });
  return writeAtomicPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
    next,
    CoordinatorLeaseSchema,
    lease.sha256,
    authority,
  );
}

export const heartbeatPrivateCoordinator = (
  stateRootInput: string,
  authority: MutationAuthority,
  currentMilestoneId?: string,
) => transitionPrivateCoordinatorLease(stateRootInput, authority, "RUNNING", currentMilestoneId);

export const pausePrivateCoordinator = (
  stateRootInput: string,
  authority: MutationAuthority,
  currentMilestoneId?: string,
) =>
  transitionPrivateCoordinatorLease(stateRootInput, authority, "PLANNED_PAUSE", currentMilestoneId);

export const completePrivateCoordinator = (
  stateRootInput: string,
  authority: MutationAuthority,
  currentMilestoneId?: string,
) => transitionPrivateCoordinatorLease(stateRootInput, authority, "COMPLETE", currentMilestoneId);

export async function writeAtomicPrivateCanonicalRecord<T>(
  stateRootInput: string,
  relativePath: string,
  value: T,
  schema: z.ZodType<T>,
  expectedExistingSha256: string,
  authority: MutationAuthority,
): Promise<PrivateCanonicalRecord<T>> {
  const claim = await acquireMutationClaim(stateRootInput, authority);
  try {
    await requireCurrentMutationAuthority(stateRootInput, authority);
    return await replacePrivateCanonicalUnderHeldClaim(
      stateRootInput,
      relativePath,
      value,
      schema,
      expectedExistingSha256,
      async () => {
        await requireCurrentMutationAuthority(stateRootInput, authority);
      },
    );
  } finally {
    await releasePrivateMutationClaimExact(stateRootInput, claim.sha256, authority);
  }
}

async function replacePrivateCanonicalUnderHeldClaim<T>(
  stateRootInput: string,
  relativePath: string,
  value: T,
  schema: z.ZodType<T>,
  expectedExistingSha256: string,
  beforeRename?: () => Promise<void>,
): Promise<PrivateCanonicalRecord<T>> {
  const existing = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
  if (existing.sha256 !== expectedExistingSha256) {
    throw new Error("The continuity record changed before atomic replacement");
  }
  const parsed = schema.parse(value);
  const bytes = canonicalRecordBytes(parsed as JsonValue);
  const preparedRelative = await prepareBytes(stateRootInput, relativePath, bytes, "replacement");
  const prepared = resolvePrivatePath(stateRootInput, preparedRelative);
  const target = resolvePrivatePath(stateRootInput, relativePath);
  try {
    await assertPathStillExact(stateRootInput, relativePath, existing);
    await beforeRename?.();
    await rename(prepared, target);
    await fsyncDirectory(dirname(target));
  } catch (error) {
    await unlinkExactBytesIfPresent(stateRootInput, preparedRelative, bytes).catch(() => undefined);
    throw error;
  }
  const observed = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
  if (!observed.bytes.equals(bytes)) {
    throw new Error("The atomic continuity replacement failed exact readback");
  }
  return observed;
}

export async function unlinkPrivateCanonicalRecordExact<T>(
  stateRootInput: string,
  relativePath: string,
  schema: z.ZodType<T>,
  expectedSha256: string,
  authority: MutationAuthority,
): Promise<void> {
  const claim = await acquireMutationClaim(stateRootInput, authority);
  try {
    await requireCurrentMutationAuthority(stateRootInput, authority);
    const existing = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
    if (existing.sha256 !== expectedSha256) {
      throw new Error("The continuity record digest changed before exact unlink");
    }
    await requireCurrentMutationAuthority(stateRootInput, authority);
    await unlinkExactBytesIfPresent(stateRootInput, relativePath, existing.bytes);
  } finally {
    await releasePrivateMutationClaimExact(stateRootInput, claim.sha256, authority);
  }
}

interface PublicationRemnantCounts {
  readonly publication: number;
  readonly replacement: number;
}

async function publicationScanDirectories(stateRootInput: string): Promise<readonly string[]> {
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  const directories = [".", ...PRIVATE_SUBDIRECTORIES] as string[];
  for (const parent of ["capsules", "receipts"] as const) {
    const entries = await readdir(join(stateRoot, parent), { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const relativeDirectory = join(parent, entry.name);
      assertPrivateDirectory(
        await lstat(join(stateRoot, relativeDirectory), { bigint: true }),
        "A continuity private-state event directory",
      );
      directories.push(relativeDirectory);
    }
  }
  return directories;
}

async function countPublicationRemnants(stateRootInput: string): Promise<PublicationRemnantCounts> {
  const stateRoot = await assertPrivateStateRoot(stateRootInput);
  let publication = 0;
  let replacement = 0;
  for (const directory of await publicationScanDirectories(stateRoot)) {
    const entries = await readdir(directory === "." ? stateRoot : join(stateRoot, directory));
    publication += entries.filter((entry) => entry.endsWith(".publish")).length;
    replacement += entries.filter((entry) => entry.endsWith(".replacement")).length;
  }
  return { publication, replacement };
}

function indeterminatePrivateStateView(
  counts: PublicationRemnantCounts,
  state: "INDETERMINATE_REMNANT" | "INDETERMINATE_CONCURRENT_CHANGE" = "INDETERMINATE_REMNANT",
): PrivateStateView {
  return {
    exists: true,
    registry: undefined,
    lease: undefined,
    mutationClaim: undefined,
    orphanPublicationCount: counts.publication,
    orphanReplacementCount: counts.replacement,
    recordReadState: state,
  };
}

function sameOptionalRecord<T>(
  left: PrivateCanonicalRecord<T> | undefined,
  right: PrivateCanonicalRecord<T> | undefined,
): boolean {
  if (!left || !right) return left === right;
  return left.bytes.equals(right.bytes) && sameIdentity(left.identity, right.identity);
}

async function readPrivateControlSnapshot(stateRootInput: string): Promise<{
  readonly registry: PrivateCanonicalRecord<HostRegistry> | undefined;
  readonly lease: PrivateCanonicalRecord<CoordinatorLease> | undefined;
  readonly mutationClaim: PrivateCanonicalRecord<PrivateMutationClaim> | undefined;
}> {
  const [registry, lease, mutationClaim] = await Promise.all([
    readOptionalPrivateCanonicalRecord(
      stateRootInput,
      PRIVATE_HOST_REGISTRY_RELATIVE_PATH,
      HostRegistrySchema,
    ),
    readOptionalPrivateCanonicalRecord(
      stateRootInput,
      PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
      CoordinatorLeaseSchema,
    ),
    readPrivateMutationClaim(stateRootInput),
  ]);
  return { registry, lease, mutationClaim };
}

export async function inspectPrivateState(stateRootInput: string): Promise<PrivateStateView> {
  const exists = await privateStateRootExists(stateRootInput);
  if (!exists) {
    return {
      exists: false,
      registry: undefined,
      lease: undefined,
      mutationClaim: undefined,
      orphanPublicationCount: 0,
      orphanReplacementCount: 0,
      recordReadState: "DETERMINATE",
    };
  }
  const physicalLocalityBefore = await capturePrivateStatePhysicalLocality(stateRootInput);
  const remnants = await countPublicationRemnants(stateRootInput);
  if (remnants.publication > 0 || remnants.replacement > 0) {
    return indeterminatePrivateStateView(remnants);
  }
  let first: Awaited<ReturnType<typeof readPrivateControlSnapshot>>;
  try {
    first = await readPrivateControlSnapshot(stateRootInput);
  } catch (error) {
    const racedRemnants = await countPublicationRemnants(stateRootInput);
    if (racedRemnants.publication > 0 || racedRemnants.replacement > 0) {
      return indeterminatePrivateStateView(racedRemnants);
    }
    throw error;
  }
  const middleRemnants = await countPublicationRemnants(stateRootInput);
  if (middleRemnants.publication > 0 || middleRemnants.replacement > 0) {
    return indeterminatePrivateStateView(middleRemnants);
  }
  const second = await readPrivateControlSnapshot(stateRootInput);
  const finalRemnants = await countPublicationRemnants(stateRootInput);
  if (finalRemnants.publication > 0 || finalRemnants.replacement > 0) {
    return indeterminatePrivateStateView(finalRemnants);
  }
  const physicalLocalityAfter = await capturePrivateStatePhysicalLocality(stateRootInput);
  if (
    physicalLocalityAfter !== physicalLocalityBefore ||
    !sameOptionalRecord(first.registry, second.registry) ||
    !sameOptionalRecord(first.lease, second.lease) ||
    !sameOptionalRecord(first.mutationClaim, second.mutationClaim)
  ) {
    return indeterminatePrivateStateView(finalRemnants, "INDETERMINATE_CONCURRENT_CHANGE");
  }
  return {
    exists: true,
    registry: second.registry,
    lease: second.lease,
    mutationClaim: second.mutationClaim,
    orphanPublicationCount: 0,
    orphanReplacementCount: 0,
    recordReadState: "DETERMINATE",
  };
}

export const readPrivateHostRegistry = (
  stateRootInput: string,
): Promise<PrivateCanonicalRecord<HostRegistry> | undefined> =>
  readOptionalPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_HOST_REGISTRY_RELATIVE_PATH,
    HostRegistrySchema,
  );

export const readPrivateCoordinatorLease = (
  stateRootInput: string,
): Promise<PrivateCanonicalRecord<CoordinatorLease> | undefined> =>
  readOptionalPrivateCanonicalRecord(
    stateRootInput,
    PRIVATE_COORDINATOR_LEASE_RELATIVE_PATH,
    CoordinatorLeaseSchema,
  );

async function writeContentAddressed<T>(
  stateRootInput: string,
  directory: "checkpoints" | "tasks" | "evidence" | "instructions",
  value: T,
  schema: z.ZodType<T>,
): Promise<PrivateCanonicalRecord<T>> {
  const parsed = schema.parse(value);
  assertRecoveryRecordSafe(parsed as JsonValue);
  const bytes = canonicalRecordBytes(parsed as JsonValue);
  const sha256 = sha256Hex(bytes);
  const relativePath = contentAddressedRelativePath(directory, sha256);
  const existing = await readOptionalPrivateCanonicalRecord(stateRootInput, relativePath, schema);
  if (existing) {
    if (existing.sha256 !== sha256 || !existing.bytes.equals(bytes)) {
      throw new Error("A content-addressed continuity collision occurred");
    }
    return existing;
  }
  try {
    return await writeExclusivePrivateCanonicalRecord(stateRootInput, relativePath, parsed, schema);
  } catch (error) {
    if (!isErrno(error, "EEXIST")) throw error;
    const raced = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
    if (raced.sha256 !== sha256 || !raced.bytes.equals(bytes)) {
      throw new Error("A content-addressed continuity collision occurred");
    }
    return raced;
  }
}

async function readContentAddressed<T>(
  stateRootInput: string,
  relativePath: string,
  expectedSha256: string,
  schema: z.ZodType<T>,
): Promise<PrivateCanonicalRecord<T>> {
  if (!/^[a-f0-9]{64}$/u.test(expectedSha256)) {
    throw new Error("The requested content-addressed continuity digest is invalid");
  }
  const record = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
  if (record.sha256 !== expectedSha256) {
    throw new Error("A content-addressed continuity pathname does not bind its record bytes");
  }
  return record;
}

export const writePrivateCheckpoint = (stateRootInput: string, value: RunCheckpoint) =>
  writeContentAddressed(stateRootInput, "checkpoints", value, RunCheckpointSchema);
export const writePrivateTaskRecord = (stateRootInput: string, value: TaskRecord) =>
  writeContentAddressed(stateRootInput, "tasks", value, TaskRecordSchema);
export const writePrivateTestEvidence = (stateRootInput: string, value: TestEvidence) =>
  writeContentAddressed(stateRootInput, "evidence", value, TestEvidenceSchema);
export const writePrivateInstruction = (stateRootInput: string, value: PrivateInstructionRecord) =>
  writeContentAddressed(stateRootInput, "instructions", value, PrivateInstructionRecordSchema);

export const readPrivateCheckpoint = (stateRootInput: string, sha256: string) =>
  readContentAddressed(
    stateRootInput,
    privateCheckpointRelativePath(sha256),
    sha256,
    RunCheckpointSchema,
  );
export const readPrivateTaskRecord = (stateRootInput: string, sha256: string) =>
  readContentAddressed(stateRootInput, privateTaskRelativePath(sha256), sha256, TaskRecordSchema);
export const readPrivateTestEvidence = (stateRootInput: string, sha256: string) =>
  readContentAddressed(
    stateRootInput,
    privateEvidenceRelativePath(sha256),
    sha256,
    TestEvidenceSchema,
  );
export const readPrivateInstruction = (stateRootInput: string, sha256: string) =>
  readContentAddressed(
    stateRootInput,
    privateInstructionRelativePath(sha256),
    sha256,
    PrivateInstructionRecordSchema,
  );

async function writeEventRecord<T>(
  stateRootInput: string,
  recordClass: "CAPSULE" | "RECEIPT",
  eventId: string,
  generation: number,
  value: T,
  schema: z.ZodType<T>,
  authority: MutationAuthority,
): Promise<PrivateCanonicalRecord<T>> {
  const guard = await requireCurrentMutationAuthority(stateRootInput, authority);
  if (guard.generation !== generation) {
    throw new Error("The event record generation does not match its mutation guard");
  }
  const parsed = schema.parse(value);
  assertRecoveryRecordSafe(parsed as JsonValue);
  const eventValue = parsed as Record<string, unknown>;
  if (
    eventValue.projectId !== guard.projectId ||
    eventValue.recoveryGeneration !== generation ||
    eventValue.eventId !== eventId
  ) {
    throw new Error("The event record does not bind its project, generation, and event path");
  }
  const bytes = canonicalRecordBytes(parsed as JsonValue);
  const sha256 = sha256Hex(bytes);
  const directory = recordClass === "CAPSULE" ? "capsules" : "receipts";
  await ensurePrivateSubdirectory(stateRootInput, join(directory, eventId));
  const relativePath = eventRecordRelativePath(directory, eventId, generation, sha256);
  const claim = await acquireMutationClaim(stateRootInput, authority);
  try {
    await requireCurrentMutationAuthority(stateRootInput, authority);
    const headRelative = eventHeadRelativePath(recordClass, eventId);
    const currentHead = await readOptionalPrivateCanonicalRecord(
      stateRootInput,
      headRelative,
      PrivateEventHeadSchema,
    );
    if (
      currentHead &&
      (currentHead.value.projectId !== guard.projectId ||
        currentHead.value.eventId !== eventId ||
        currentHead.value.recordClass !== recordClass)
    ) {
      throw new Error("The current event head does not bind its requested lineage");
    }
    if (currentHead && currentHead.value.recordSha256 === sha256) {
      const existing = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
      if (existing.sha256 !== sha256 || !existing.bytes.equals(bytes)) {
        throw new Error("An event record digest collision occurred");
      }
      return existing;
    }
    if (currentHead && generation <= currentHead.value.generation) {
      throw new Error("A stale generation cannot replace an event head");
    }
    const previousRecordSha256 = currentHead?.value.recordSha256 ?? null;
    if (
      "previousRecordSha256" in (parsed as Record<string, unknown>) &&
      (parsed as { previousRecordSha256?: unknown }).previousRecordSha256 !== previousRecordSha256
    ) {
      throw new Error("An event record does not link the previous record digest");
    }
    const existing = await readOptionalPrivateCanonicalRecord(stateRootInput, relativePath, schema);
    let record: PrivateCanonicalRecord<T>;
    if (existing) {
      record = existing;
    } else {
      try {
        record = await writeExclusivePrivateCanonicalRecord(
          stateRootInput,
          relativePath,
          parsed,
          schema,
        );
      } catch (error) {
        if (!isErrno(error, "EEXIST")) throw error;
        record = await readPrivateCanonicalRecord(stateRootInput, relativePath, schema);
      }
    }
    if (record.sha256 !== sha256 || !record.bytes.equals(bytes)) {
      throw new Error("An event record digest collision occurred");
    }
    const head = PrivateEventHeadSchema.parse({
      kind: "agng.continuity.private-event-head.v1",
      schemaVersion: 1,
      canonicalSerialization: CONTINUITY_CANONICAL_SERIALIZATION,
      digestAlgorithm: "sha256",
      projectId: guard.projectId,
      eventId,
      recordClass,
      generation,
      recordSha256: sha256,
      previousRecordSha256,
      updatedAt: guard.acquiredAt,
    });
    if (currentHead) {
      await replacePrivateCanonicalUnderHeldClaim(
        stateRootInput,
        headRelative,
        head,
        PrivateEventHeadSchema,
        currentHead.sha256,
        async () => {
          await requireCurrentMutationAuthority(stateRootInput, authority);
        },
      );
    } else {
      await requireCurrentMutationAuthority(stateRootInput, authority);
      await writeExclusivePrivateCanonicalRecord(
        stateRootInput,
        headRelative,
        head,
        PrivateEventHeadSchema,
      );
    }
    return record;
  } finally {
    await releasePrivateMutationClaimExact(stateRootInput, claim.sha256, authority);
  }
}

export const writePrivateCapsule = (
  stateRootInput: string,
  eventId: string,
  capsule: RecoveryCapsule,
  authority: MutationAuthority,
) =>
  writeEventRecord(
    stateRootInput,
    "CAPSULE",
    eventId,
    capsule.recoveryGeneration,
    capsule,
    RecoveryCapsuleSchema,
    authority,
  );

export const writePrivateRecoveryReceipt = (
  stateRootInput: string,
  eventId: string,
  receipt: RecoveryReceipt,
  authority: MutationAuthority,
) =>
  writeEventRecord(
    stateRootInput,
    "RECEIPT",
    eventId,
    receipt.recoveryGeneration,
    receipt,
    RecoveryReceiptSchema,
    authority,
  );

async function readEventHead(
  stateRootInput: string,
  recordClass: "CAPSULE" | "RECEIPT",
  eventId: string,
): Promise<PrivateCanonicalRecord<PrivateEventHead> | undefined> {
  const head = await readOptionalPrivateCanonicalRecord(
    stateRootInput,
    eventHeadRelativePath(recordClass, eventId),
    PrivateEventHeadSchema,
  );
  if (head && (head.value.eventId !== eventId || head.value.recordClass !== recordClass)) {
    throw new Error("A private event head does not bind its requested pathname");
  }
  return head;
}

export async function readPrivateRecoveryReceipt(
  stateRootInput: string,
  eventId: string,
): Promise<PrivateCanonicalRecord<RecoveryReceipt> | undefined> {
  const head = await readEventHead(stateRootInput, "RECEIPT", eventId);
  if (!head) return undefined;
  const record = await readPrivateCanonicalRecord(
    stateRootInput,
    eventRecordRelativePath("receipts", eventId, head.value.generation, head.value.recordSha256),
    RecoveryReceiptSchema,
  );
  if (
    record.sha256 !== head.value.recordSha256 ||
    record.value.projectId !== head.value.projectId ||
    record.value.eventId !== eventId ||
    record.value.recoveryGeneration !== head.value.generation
  ) {
    throw new Error("A private recovery receipt does not bind its current event head");
  }
  return record;
}

export async function readPrivateCapsule(
  stateRootInput: string,
  eventId: string,
): Promise<PrivateCanonicalRecord<RecoveryCapsule> | undefined> {
  const head = await readEventHead(stateRootInput, "CAPSULE", eventId);
  if (!head) return undefined;
  const record = await readPrivateCanonicalRecord(
    stateRootInput,
    eventRecordRelativePath("capsules", eventId, head.value.generation, head.value.recordSha256),
    RecoveryCapsuleSchema,
  );
  if (
    record.sha256 !== head.value.recordSha256 ||
    record.value.projectId !== head.value.projectId ||
    record.value.eventId !== eventId ||
    record.value.recoveryGeneration !== head.value.generation
  ) {
    throw new Error("A private recovery capsule does not bind its current event head");
  }
  return record;
}
