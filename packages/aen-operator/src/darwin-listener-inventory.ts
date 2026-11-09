import { spawn, type ChildProcess } from "node:child_process";
import { createHash, randomBytes, type Hash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { chmod, lstat, open, realpath, rename, unlink, type FileHandle } from "node:fs/promises";
import { isIP } from "node:net";
import path from "node:path";

import { z } from "zod";

import {
  assertAuthenticA2PrelaunchPointOfUseMaterialization,
  assertAuthenticA2PrelaunchPointOfUseMaterializationStable,
  type A2MaterializedFileIdentity,
  type A2PrelaunchPointOfUseMaterialization,
} from "./a2-point-of-use.js";
import {
  assertSecureRootSessionStable,
  assertSecureRuntimeRoot,
  normalizeRuntimeRootPolicy,
  openSecureRootSession,
  type SecureRootSession,
} from "./filesystem.js";
import type { RuntimeRootPolicy } from "./schemas.js";

const NATIVE_REQUEST_SCHEMA = "agng-aen-d1a-listener-inventory-probe-request-v2";
const NATIVE_RECEIPT_SCHEMA = "agng-aen-d1a-darwin-listener-inventory-v2";
const NATIVE_RECEIPT_KIND = "agng.aen.d1a.darwin-listener-inventory.v2";
const NATIVE_OPERATION = "LISTENER_INVENTORY";
const NATIVE_INVENTORY_DOMAIN = "agng/aen/d1a/darwin-listener-inventory/v2";
const PROCESS_IDENTITY_DOMAIN = "agng/aen/d1a/darwin-process-identity/v2";
const OBSERVATION_INVOCATION_DOMAIN = "AGNG_AEN_D1A_LISTENER_OBSERVATION_INVOCATION_V1\0";
const NATIVE_OBSERVATION_AUTHORITY =
  "TWO_STABLE_KERNEL_PASSES_BRACKETED_BY_EXACT_PROCESS_IDENTITY_NONAUTHORIZING";
const PROCESS_EXECUTABLE_AUTHORITY = "NONE_OUTER_VERIFIER_REQUIRED";
const HIGH_LEVEL_RECEIPT_DOMAIN = "AGNG_AEN_D1A_PROCESS_LISTENER_INVENTORY_RECEIPT_V3\0";
const HIGH_LEVEL_RECEIPT_KIND = "agng.aen.d1a.process-listener-inventory.v3";
const MAX_REQUEST_BYTES = 2 * 1024;
const MAX_STDOUT_BYTES = 16 * 1024 + 1;
const MAX_STDERR_BYTES = 4 * 1024;
const MAX_EXECUTABLE_BYTES = 512 * 1024 * 1024;
const PRIVATE_EXECUTABLE_MODE = 0o500;
const DEFAULT_TIMEOUT_MS = 2_000;
const MIN_TIMEOUT_MS = 10;
const MAX_TIMEOUT_MS = 5_000;
const MAX_INT32 = 2_147_483_647;
const MAX_UINT32 = 4_294_967_295;
const P2P_PORT = 27_656;
const RPC_PORT = 27_657;

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/u);
const socketSchema = z
  .object({
    fd: z.number().int().min(0).max(MAX_INT32),
    family: z.enum(["IPV4", "IPV6", "NON_INET"]),
    transport: z.enum(["TCP", "UDP", "OTHER"]),
    socketType: z.enum(["STREAM", "DATAGRAM", "OTHER"]),
    state: z.enum(["LISTEN", "NON_LISTEN", "NOT_APPLICABLE"]),
    localAddress: z.string().min(1).max(64),
    localPort: z.number().int().min(0).max(65_535),
  })
  .strict();

const nativeReceiptSchema = z
  .object({
    schemaVersion: z.literal(NATIVE_RECEIPT_SCHEMA),
    kind: z.literal(NATIVE_RECEIPT_KIND),
    operation: z.literal(NATIVE_OPERATION),
    observationInvocationSha256: sha256Schema,
    pid: z.number().int().min(1).max(MAX_INT32),
    parentPid: z.number().int().min(1).max(MAX_INT32),
    effectiveUid: z.number().int().min(0).max(MAX_UINT32),
    realUid: z.number().int().min(0).max(MAX_UINT32),
    startedUnixSeconds: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    startedUnixMicroseconds: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    processIdentitySha256: sha256Schema,
    stablePasses: z.literal(2),
    socketFdCount: z.number().int().min(0).max(64),
    socketFds: z.array(socketSchema).max(64),
    inventorySha256: sha256Schema,
    activationAuthority: z.literal("NONE"),
    observationAuthority: z.literal(NATIVE_OBSERVATION_AUTHORITY),
  })
  .strict();

const expectedProcessSchema = z
  .object({
    pid: z.number().int().min(1).max(MAX_INT32),
    parentPid: z.number().int().min(1).max(MAX_INT32),
    effectiveUid: z.number().int().min(0).max(MAX_UINT32),
    realUid: z.number().int().min(0).max(MAX_UINT32),
    startedUnixSeconds: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    startedUnixMicroseconds: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    identitySha256: sha256Schema,
    authenticatedExecutableIdentitySha256: sha256Schema,
  })
  .strict();

const p2pListenerSchema = z
  .object({
    role: z.literal("COMET_P2P"),
    fd: z.number().int().nonnegative(),
    transport: z.literal("TCP"),
    addressFamily: z.literal("IPv4"),
    host: z.literal("127.0.0.1"),
    port: z.literal(P2P_PORT),
  })
  .strict();

const rpcListenerSchema = z
  .object({
    role: z.literal("COMET_RPC"),
    fd: z.number().int().nonnegative(),
    transport: z.literal("TCP"),
    addressFamily: z.literal("IPv4"),
    host: z.literal("127.0.0.1"),
    port: z.literal(RPC_PORT),
  })
  .strict();

const highLevelReceiptSchema = z
  .object({
    schemaVersion: z.literal(3),
    kind: z.literal(HIGH_LEVEL_RECEIPT_KIND),
    evidenceClass: z.literal("ACTUAL_PROCESS_SOCKET_FD_INVENTORY"),
    receiptSha256: sha256Schema,
    processPid: z.number().int().positive(),
    processIdentitySha256: sha256Schema,
    observationInvocationSha256: sha256Schema,
    nativeInventorySha256: sha256Schema,
    allProcessSocketFileDescriptorsAccountedFor: z.literal(true),
    allInternetSocketFileDescriptorsAccountedFor: z.literal(true),
    stableNativeInventoryPasses: z.literal(2),
    wildcardOrNonLoopbackListenerCount: z.literal(0),
    observedAtFinalizedHeight: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    listeners: z.tuple([p2pListenerSchema, rpcListenerSchema]),
    networkAuthority: z.literal("LOOPBACK_ONLY"),
  })
  .strict();

export type DarwinNativeSocketFDObservation = z.infer<typeof socketSchema>;
export type DarwinNativeListenerInventoryReceipt = z.infer<typeof nativeReceiptSchema>;
export type D1AProcessListenerInventoryReceipt = z.infer<typeof highLevelReceiptSchema>;
export type ExpectedDarwinProcessIdentity = z.infer<typeof expectedProcessSchema>;

export function bindExpectedDarwinProcessIdentity(input: {
  readonly pid: number;
  readonly parentPid: number;
  readonly effectiveUid: number;
  readonly realUid: number;
  readonly startedUnixSeconds: number;
  readonly startedUnixMicroseconds: number;
  readonly authenticatedExecutableIdentitySha256: string;
}): ExpectedDarwinProcessIdentity {
  const body = {
    pid: input.pid,
    parentPid: input.parentPid,
    effectiveUid: input.effectiveUid,
    realUid: input.realUid,
    startedUnixSeconds: input.startedUnixSeconds,
    startedUnixMicroseconds: input.startedUnixMicroseconds,
  };
  const parsed = expectedProcessSchema.safeParse({
    ...body,
    identitySha256: processIdentitySha256(body),
    authenticatedExecutableIdentitySha256: input.authenticatedExecutableIdentitySha256,
  });
  if (!parsed.success) fail("AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID");
  return Object.freeze(parsed.data);
}

export type DarwinListenerInventoryErrorCode =
  | "AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID"
  | "AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID"
  | "AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED"
  | "AEN_D1A_LISTENER_COLLECTOR_TRANSPORT_FAILED"
  | "AEN_D1A_LISTENER_COLLECTOR_HELPER_DEATH_UNPROVED"
  | "AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID"
  | "AEN_D1A_LISTENER_COLLECTOR_PROCESS_IDENTITY_MISMATCH"
  | "AEN_D1A_LISTENER_COLLECTOR_CONFINEMENT_FAILED";

export class DarwinListenerInventoryError extends Error {
  readonly code: DarwinListenerInventoryErrorCode;
  readonly activationAuthority = "NONE" as const;
  readonly runtimeAcceptance = "NOT_CLAIMED" as const;

  constructor(code: DarwinListenerInventoryErrorCode) {
    super(`${code}: Darwin listener inventory stopped fail-closed`);
    this.name = "DarwinListenerInventoryError";
    this.code = code;
    Object.freeze(this);
  }
}

function fail(code: DarwinListenerInventoryErrorCode): never {
  throw new DarwinListenerInventoryError(code);
}

function sha256(value: Uint8Array | string): string {
  return createHash("sha256").update(value).digest("hex");
}

function writeFrame(hash: Hash, value: Uint8Array | string): void {
  const body = typeof value === "string" ? Buffer.from(value, "utf8") : Buffer.from(value);
  const length = Buffer.alloc(8);
  length.writeBigUInt64BE(BigInt(body.byteLength));
  hash.update(length);
  hash.update(body);
}

function processIdentitySha256(
  identity: Pick<
    ExpectedDarwinProcessIdentity,
    | "pid"
    | "parentPid"
    | "effectiveUid"
    | "realUid"
    | "startedUnixSeconds"
    | "startedUnixMicroseconds"
  >,
): string {
  const hash = createHash("sha256");
  writeFrame(hash, PROCESS_IDENTITY_DOMAIN);
  const uint32 = Buffer.alloc(4);
  for (const value of [identity.pid, identity.parentPid, identity.effectiveUid, identity.realUid]) {
    uint32.writeUInt32BE(value);
    writeFrame(hash, uint32);
  }
  const micros = Buffer.alloc(8);
  micros.writeBigUInt64BE(BigInt(identity.startedUnixMicroseconds));
  writeFrame(hash, micros);
  writeFrame(hash, "NONE");
  writeFrame(hash, PROCESS_EXECUTABLE_AUTHORITY);
  return hash.digest("hex");
}

function nativeInventorySha256(receipt: DarwinNativeListenerInventoryReceipt): string {
  const hash = createHash("sha256");
  writeFrame(hash, NATIVE_INVENTORY_DOMAIN);
  for (const value of [
    receipt.operation,
    receipt.observationInvocationSha256,
    String(receipt.pid),
    String(receipt.parentPid),
    String(receipt.effectiveUid),
    String(receipt.realUid),
    String(receipt.startedUnixMicroseconds),
    receipt.processIdentitySha256,
    String(receipt.stablePasses),
    String(receipt.socketFdCount),
  ]) {
    writeFrame(hash, value);
  }
  for (const socket of receipt.socketFds) {
    for (const value of [
      String(socket.fd),
      socket.family,
      socket.transport,
      socket.socketType,
      socket.state,
      socket.localAddress,
      String(socket.localPort),
    ]) {
      writeFrame(hash, value);
    }
  }
  writeFrame(hash, receipt.activationAuthority);
  writeFrame(hash, receipt.observationAuthority);
  return hash.digest("hex");
}

function mintObservationInvocationSha256(expected: ExpectedDarwinProcessIdentity): string {
  const hash = createHash("sha256");
  writeFrame(hash, OBSERVATION_INVOCATION_DOMAIN);
  writeFrame(hash, randomBytes(32));
  writeFrame(hash, expected.identitySha256);
  writeFrame(hash, expected.authenticatedExecutableIdentitySha256);
  return hash.digest("hex");
}

function compareUtf8(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, "utf8"), Buffer.from(right, "utf8"));
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string") {
    return JSON.stringify(value);
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map((entry) => canonicalJson(entry)).join(",")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record)
      .sort(compareUtf8)
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
      .join(",")}}`;
  }
  fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
}

function validateSocketProjection(receipt: DarwinNativeListenerInventoryReceipt): void {
  if (receipt.socketFdCount !== receipt.socketFds.length) {
    fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  }
  let priorFd = -1;
  for (const socket of receipt.socketFds) {
    if (socket.fd <= priorFd) fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
    priorFd = socket.fd;
    if (socket.family === "NON_INET") {
      if (
        socket.transport !== "OTHER" ||
        socket.socketType !== "OTHER" ||
        socket.state !== "NOT_APPLICABLE" ||
        socket.localAddress !== "NONE" ||
        socket.localPort !== 0
      ) {
        fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
      }
      continue;
    }
    const expectedFamily = socket.family === "IPV4" ? 4 : 6;
    if (isIP(socket.localAddress) !== expectedFamily) {
      fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
    }
    if (socket.transport === "TCP") {
      if (
        socket.socketType !== "STREAM" ||
        (socket.state !== "LISTEN" && socket.state !== "NON_LISTEN") ||
        (socket.state === "LISTEN" && socket.localPort === 0)
      ) {
        fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
      }
    } else if (
      socket.transport !== "UDP" ||
      socket.socketType !== "DATAGRAM" ||
      socket.state !== "NOT_APPLICABLE"
    ) {
      fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
    }
  }
}

function parseExpectedProcess(input: unknown): ExpectedDarwinProcessIdentity {
  const parsed = expectedProcessSchema.safeParse(input);
  if (!parsed.success) fail("AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID");
  const identity = parsed.data;
  const effectiveUid = typeof process.geteuid === "function" ? process.geteuid() : -1;
  const realUid = typeof process.getuid === "function" ? process.getuid() : -1;
  if (
    identity.parentPid !== process.pid ||
    identity.effectiveUid !== identity.realUid ||
    identity.effectiveUid !== effectiveUid ||
    identity.realUid !== realUid ||
    Math.floor(identity.startedUnixMicroseconds / 1_000_000) !== identity.startedUnixSeconds ||
    identity.identitySha256 !== processIdentitySha256(identity)
  ) {
    fail("AEN_D1A_LISTENER_COLLECTOR_PROCESS_IDENTITY_MISMATCH");
  }
  return identity;
}

function parseNativeReceipt(
  receiptBytes: Uint8Array,
  expected: ExpectedDarwinProcessIdentity,
  expectedObservationInvocationSha256: string,
): DarwinNativeListenerInventoryReceipt {
  if (receiptBytes.byteLength < 2 || receiptBytes.byteLength > MAX_STDOUT_BYTES - 1) {
    fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  }
  let text: string;
  let json: unknown;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(receiptBytes);
    json = JSON.parse(text);
  } catch {
    fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  }
  const parsed = nativeReceiptSchema.safeParse(json);
  if (!parsed.success) fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  const receipt = parsed.data;
  if (text !== JSON.stringify(receipt)) {
    fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  }
  validateSocketProjection(receipt);
  if (
    receipt.pid !== expected.pid ||
    receipt.parentPid !== expected.parentPid ||
    receipt.effectiveUid !== expected.effectiveUid ||
    receipt.realUid !== expected.realUid ||
    receipt.startedUnixSeconds !== expected.startedUnixSeconds ||
    receipt.startedUnixMicroseconds !== expected.startedUnixMicroseconds ||
    receipt.processIdentitySha256 !== expected.identitySha256
  ) {
    fail("AEN_D1A_LISTENER_COLLECTOR_PROCESS_IDENTITY_MISMATCH");
  }
  if (receipt.observationInvocationSha256 !== expectedObservationInvocationSha256) {
    fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  }
  if (receipt.inventorySha256 !== nativeInventorySha256(receipt)) {
    fail("AEN_D1A_LISTENER_COLLECTOR_NATIVE_RECEIPT_INVALID");
  }
  return receipt;
}

function deepFreeze<T>(value: T): Readonly<T> {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    for (const nested of Object.values(value)) deepFreeze(nested);
    Object.freeze(value);
  }
  return value;
}

export interface VerifyDarwinListenerInventoryInput {
  readonly receiptBytes: Uint8Array;
  readonly expectedProcess: ExpectedDarwinProcessIdentity;
  readonly expectedObservationInvocationSha256: string;
  readonly observedFinalizedHeight: number;
}

export interface VerifiedDarwinListenerInventory {
  readonly nativeReceipt: DarwinNativeListenerInventoryReceipt;
  readonly receipt: D1AProcessListenerInventoryReceipt;
  readonly activationAuthority: "NONE";
  readonly runtimeAcceptance: "NOT_CLAIMED";
}

export function verifyDarwinListenerInventory(
  input: VerifyDarwinListenerInventoryInput,
): VerifiedDarwinListenerInventory {
  if (!Number.isSafeInteger(input.observedFinalizedHeight) || input.observedFinalizedHeight <= 0) {
    fail("AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID");
  }
  if (!sha256Schema.safeParse(input.expectedObservationInvocationSha256).success) {
    fail("AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID");
  }
  const expected = parseExpectedProcess(input.expectedProcess);
  const nativeReceipt = parseNativeReceipt(
    input.receiptBytes,
    expected,
    input.expectedObservationInvocationSha256,
  );
  const inetSockets = nativeReceipt.socketFds.filter((socket) => socket.family !== "NON_INET");
  const p2p = inetSockets.find((socket) => socket.localPort === P2P_PORT);
  const rpc = inetSockets.find((socket) => socket.localPort === RPC_PORT);
  const exactListener = (socket: DarwinNativeSocketFDObservation | undefined, port: number) =>
    socket !== undefined &&
    socket.family === "IPV4" &&
    socket.transport === "TCP" &&
    socket.socketType === "STREAM" &&
    socket.state === "LISTEN" &&
    socket.localAddress === "127.0.0.1" &&
    socket.localPort === port;
  if (
    inetSockets.length !== 2 ||
    !exactListener(p2p, P2P_PORT) ||
    !exactListener(rpc, RPC_PORT) ||
    p2p!.fd === rpc!.fd
  ) {
    fail("AEN_D1A_LISTENER_COLLECTOR_CONFINEMENT_FAILED");
  }
  const body = {
    schemaVersion: 3 as const,
    kind: HIGH_LEVEL_RECEIPT_KIND,
    evidenceClass: "ACTUAL_PROCESS_SOCKET_FD_INVENTORY" as const,
    processPid: nativeReceipt.pid,
    processIdentitySha256: expected.authenticatedExecutableIdentitySha256,
    observationInvocationSha256: nativeReceipt.observationInvocationSha256,
    nativeInventorySha256: nativeReceipt.inventorySha256,
    allProcessSocketFileDescriptorsAccountedFor: true as const,
    allInternetSocketFileDescriptorsAccountedFor: true as const,
    stableNativeInventoryPasses: nativeReceipt.stablePasses,
    wildcardOrNonLoopbackListenerCount: 0 as const,
    observedAtFinalizedHeight: input.observedFinalizedHeight,
    listeners: [
      {
        role: "COMET_P2P" as const,
        fd: p2p!.fd,
        transport: "TCP" as const,
        addressFamily: "IPv4" as const,
        host: "127.0.0.1" as const,
        port: P2P_PORT,
      },
      {
        role: "COMET_RPC" as const,
        fd: rpc!.fd,
        transport: "TCP" as const,
        addressFamily: "IPv4" as const,
        host: "127.0.0.1" as const,
        port: RPC_PORT,
      },
    ] as const,
    networkAuthority: "LOOPBACK_ONLY" as const,
  };
  const receipt = highLevelReceiptSchema.parse({
    ...body,
    receiptSha256: sha256(`${HIGH_LEVEL_RECEIPT_DOMAIN}${canonicalJson(body)}`),
  });
  return deepFreeze({
    nativeReceipt,
    receipt,
    activationAuthority: "NONE",
    runtimeAcceptance: "NOT_CLAIMED",
  });
}

interface RetainedExecutableIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly uid: bigint;
  readonly mode: bigint;
  readonly nlink: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
  readonly sha256: string;
}

interface RetainedProbeState {
  readonly handle: FileHandle;
  readonly rootSession: SecureRootSession;
  readonly policy: Readonly<RuntimeRootPolicy>;
  readonly expectedHelperSha256: string;
  readonly materialization?: A2PrelaunchPointOfUseMaterialization;
  readonly timeoutMs: number;
  readonly identity: RetainedExecutableIdentity;
  readonly testOnly: boolean;
  launchPath: string | null;
  closed: boolean;
}

const retainedProbeStates = new WeakMap<object, RetainedProbeState>();

export interface DarwinListenerProbeSession extends AsyncDisposable {
  readonly kind: "agng.aen.d1a.retained-listener-probe-session.v1";
  readonly status: "EXACT_REVIEWED_HELPER_RETAINED_NONAUTHORIZING";
  readonly activationAuthority: "NONE";
  close(): Promise<void>;
}

class RetainedDarwinListenerProbeSession implements DarwinListenerProbeSession {
  readonly kind = "agng.aen.d1a.retained-listener-probe-session.v1" as const;
  readonly status = "EXACT_REVIEWED_HELPER_RETAINED_NONAUTHORIZING" as const;
  readonly activationAuthority = "NONE" as const;

  async close(): Promise<void> {
    await closeRetainedSession(this, false);
  }

  async [Symbol.asyncDispose](): Promise<void> {
    await this.close();
  }
}

function fileMode(stats: BigIntStats): number {
  return Number(stats.mode & 0o777n);
}

function executableIdentity(stats: BigIntStats, digest: string): RetainedExecutableIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    uid: stats.uid,
    mode: stats.mode,
    nlink: stats.nlink,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
    sha256: digest,
  };
}

function sameExecutableIdentity(
  left: RetainedExecutableIdentity,
  right: RetainedExecutableIdentity,
): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.uid === right.uid &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs &&
    left.sha256 === right.sha256
  );
}

async function readExactHandle(handle: FileHandle, size: bigint): Promise<Buffer> {
  if (size < 1n || size > BigInt(MAX_EXECUTABLE_BYTES)) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  const body = Buffer.alloc(Number(size));
  let offset = 0;
  while (offset < body.byteLength) {
    const length = Math.min(64 * 1024, body.byteLength - offset);
    const { bytesRead } = await handle.read(body, offset, length, offset);
    if (bytesRead !== length) fail("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED");
    offset += bytesRead;
  }
  return body;
}

async function assertRetainedSessionStable(state: RetainedProbeState): Promise<void> {
  if (state.closed || state.launchPath === null) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  try {
    await assertSecureRootSessionStable(state.rootSession);
    const before = await state.handle.stat({ bigint: true });
    const digest = sha256(await readExactHandle(state.handle, state.identity.size));
    const after = await state.handle.stat({ bigint: true });
    const [pathname, resolved] = await Promise.all([
      lstat(state.launchPath, { bigint: true }),
      realpath(state.launchPath),
    ]);
    if (
      resolved !== state.launchPath ||
      digest !== state.expectedHelperSha256 ||
      !sameExecutableIdentity(state.identity, executableIdentity(before, digest)) ||
      !sameExecutableIdentity(state.identity, executableIdentity(after, digest)) ||
      !sameExecutableIdentity(state.identity, executableIdentity(pathname, digest)) ||
      fileMode(pathname) !== PRIVATE_EXECUTABLE_MODE
    ) {
      fail("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED");
    }
    if (state.materialization !== undefined) {
      await assertAuthenticA2PrelaunchPointOfUseMaterializationStable(state.materialization);
    }
    await assertSecureRootSessionStable(state.rootSession);
  } catch (error) {
    if (error instanceof DarwinListenerInventoryError) throw error;
    fail("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED");
  }
}

function parseTimeout(timeoutMs: number | undefined): number {
  const value = timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isSafeInteger(value) || value < MIN_TIMEOUT_MS || value > MAX_TIMEOUT_MS) {
    fail("AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID");
  }
  return value;
}

async function createRetainedSession(input: {
  readonly helperBytes: Uint8Array;
  readonly expectedHelperSha256: string;
  readonly snapshotRootPolicy: RuntimeRootPolicy;
  readonly timeoutMs?: number;
  readonly materialization?: A2PrelaunchPointOfUseMaterialization;
  readonly testOnly: boolean;
}): Promise<DarwinListenerProbeSession> {
  const body = Buffer.from(input.helperBytes);
  if (
    body.byteLength === 0 ||
    body.byteLength > MAX_EXECUTABLE_BYTES ||
    !sha256Schema.safeParse(input.expectedHelperSha256).success ||
    sha256(body) !== input.expectedHelperSha256
  ) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  const policy = normalizeRuntimeRootPolicy(input.snapshotRootPolicy);
  await assertSecureRuntimeRoot(policy);
  const rootSession = await openSecureRootSession(policy);
  const launchPath = path.join(
    policy.runtimeRoot,
    `.agng-listener-probe-${randomBytes(16).toString("hex")}`,
  );
  let staging: FileHandle | undefined;
  let retained: FileHandle | undefined;
  try {
    staging = await open(
      launchPath,
      constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW,
      PRIVATE_EXECUTABLE_MODE,
    );
    await staging.writeFile(body);
    await staging.sync();
    await chmod(launchPath, PRIVATE_EXECUTABLE_MODE);
    const staged = await staging.stat({ bigint: true });
    const uid = typeof process.getuid === "function" ? process.getuid() : -1;
    if (
      !staged.isFile() ||
      staged.uid !== BigInt(uid) ||
      staged.nlink !== 1n ||
      staged.size !== BigInt(body.byteLength) ||
      fileMode(staged) !== PRIVATE_EXECUTABLE_MODE
    ) {
      fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
    }
    retained = await open(launchPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    const before = await retained.stat({ bigint: true });
    const retainedDigest = sha256(await readExactHandle(retained, before.size));
    const after = await retained.stat({ bigint: true });
    const pathname = await lstat(launchPath, { bigint: true });
    const identity = executableIdentity(before, retainedDigest);
    if (
      retainedDigest !== input.expectedHelperSha256 ||
      !sameExecutableIdentity(identity, executableIdentity(after, retainedDigest)) ||
      !sameExecutableIdentity(identity, executableIdentity(pathname, retainedDigest))
    ) {
      fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
    }
    await staging.close();
    staging = undefined;
    const session = new RetainedDarwinListenerProbeSession();
    retainedProbeStates.set(session, {
      handle: retained,
      rootSession,
      policy,
      expectedHelperSha256: input.expectedHelperSha256,
      ...(input.materialization === undefined ? {} : { materialization: input.materialization }),
      timeoutMs: parseTimeout(input.timeoutMs),
      identity,
      testOnly: input.testOnly,
      launchPath,
      closed: false,
    });
    await assertRetainedSessionStable(retainedProbeStates.get(session)!);
    return Object.freeze(session);
  } catch (error) {
    await Promise.allSettled([
      ...(staging === undefined ? [] : [staging.close()]),
      ...(retained === undefined ? [] : [retained.close()]),
      rootSession.handle.close(),
    ]);
    await unlink(launchPath).catch(() => undefined);
    throw error;
  }
}

export interface PrepareDarwinListenerProbeSessionInput {
  readonly materialization: A2PrelaunchPointOfUseMaterialization;
  readonly snapshotRootPolicy: RuntimeRootPolicy;
  readonly timeoutMs?: number;
}

function helperIdentity(
  materialization: A2PrelaunchPointOfUseMaterialization,
): A2MaterializedFileIdentity {
  const helperPath = path.posix.join(
    path.posix.dirname(materialization.candidate.node.binaryPath),
    "aen-process-probe",
  );
  const identity = materialization.files.find((entry) => entry.path === helperPath);
  if (
    identity === undefined ||
    identity.bytes <= 0 ||
    identity.mode !== 0o700 ||
    identity.hardLinkCount !== 1 ||
    identity.type !== "REGULAR_FILE"
  ) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  return identity;
}

export async function prepareDarwinListenerProbeSession(
  input: PrepareDarwinListenerProbeSessionInput,
): Promise<DarwinListenerProbeSession> {
  if (process.platform !== "darwin") fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  assertAuthenticA2PrelaunchPointOfUseMaterialization(input.materialization);
  await assertAuthenticA2PrelaunchPointOfUseMaterializationStable(input.materialization);
  const identity = helperIdentity(input.materialization);
  const helperBytes = input.materialization.capturedBytes(identity.path);
  if (helperBytes.byteLength !== identity.bytes || sha256(helperBytes) !== identity.sha256) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  const session = await createRetainedSession({
    helperBytes,
    expectedHelperSha256: identity.sha256,
    snapshotRootPolicy: input.snapshotRootPolicy,
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    materialization: input.materialization,
    testOnly: false,
  });
  await assertAuthenticA2PrelaunchPointOfUseMaterializationStable(input.materialization);
  return session;
}

interface ChildExit {
  readonly code: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly spawnError?: unknown;
}

function childExit(child: ChildProcess): Promise<ChildExit> {
  return new Promise((resolve) => {
    let spawnError: unknown;
    child.once("error", (error) => {
      spawnError ??= error;
    });
    child.once("close", (code, signal) =>
      resolve({ code, signal, ...(spawnError === undefined ? {} : { spawnError }) }),
    );
  });
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

async function collectHelperOutput(
  child: ChildProcess,
  request: Buffer,
  timeoutMs: number,
): Promise<Buffer> {
  if (child.stdin === null || child.stdout === null || child.stderr === null) {
    fail("AEN_D1A_LISTENER_COLLECTOR_TRANSPORT_FAILED");
  }
  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  let overflow = false;
  let streamError = false;
  for (const stream of [child.stdin, child.stdout, child.stderr]) {
    stream.once("error", () => {
      streamError = true;
    });
  }
  child.stdout.on("data", (chunk: Buffer) => {
    stdoutBytes += chunk.byteLength;
    if (stdoutBytes > MAX_STDOUT_BYTES) {
      overflow = true;
      child.kill("SIGKILL");
    } else {
      stdout.push(chunk);
    }
  });
  child.stderr.on("data", (chunk: Buffer) => {
    stderrBytes += chunk.byteLength;
    if (stderrBytes > MAX_STDERR_BYTES) {
      overflow = true;
      child.kill("SIGKILL");
    } else {
      stderr.push(chunk);
    }
  });
  const closed = childExit(child);
  child.stdin.end(request);
  let result = await Promise.race([
    closed.then((exit) => ({ kind: "CLOSED" as const, exit })),
    delay(timeoutMs).then(() => ({ kind: "TIMEOUT" as const })),
  ]);
  if (result.kind === "TIMEOUT") {
    child.kill("SIGKILL");
    result = await Promise.race([
      closed.then((exit) => ({ kind: "CLOSED" as const, exit })),
      delay(timeoutMs).then(() => ({ kind: "TIMEOUT" as const })),
    ]);
  }
  if (result.kind === "TIMEOUT") {
    fail("AEN_D1A_LISTENER_COLLECTOR_HELPER_DEATH_UNPROVED");
  }
  const stdoutBody = Buffer.concat(stdout);
  if (
    overflow ||
    streamError ||
    result.exit.spawnError !== undefined ||
    result.exit.code !== 0 ||
    result.exit.signal !== null ||
    stderrBytes !== 0 ||
    stdoutBody.byteLength < 3 ||
    stdoutBody.byteLength > MAX_STDOUT_BYTES ||
    stdoutBody.at(-1) !== 0x0a ||
    stdoutBody.subarray(0, -1).includes(0x0a)
  ) {
    fail("AEN_D1A_LISTENER_COLLECTOR_TRANSPORT_FAILED");
  }
  return stdoutBody.subarray(0, -1);
}

function requestBytes(
  expected: ExpectedDarwinProcessIdentity,
  observationInvocationSha256: string,
): Buffer {
  const request = Buffer.from(
    `${JSON.stringify({
      schemaVersion: NATIVE_REQUEST_SCHEMA,
      operation: NATIVE_OPERATION,
      observationInvocationSha256,
      pid: expected.pid,
      expectedParentPid: expected.parentPid,
      expectedEffectiveUid: expected.effectiveUid,
      expectedRealUid: expected.realUid,
      expectedStartedUnixMicroseconds: expected.startedUnixMicroseconds,
      expectedIdentitySha256: expected.identitySha256,
    })}\n`,
    "utf8",
  );
  if (request.byteLength > MAX_REQUEST_BYTES) {
    fail("AEN_D1A_LISTENER_COLLECTOR_INPUT_INVALID");
  }
  return request;
}

export interface CollectDarwinListenerInventoryInput {
  readonly session: DarwinListenerProbeSession;
  readonly expectedProcess: ExpectedDarwinProcessIdentity;
  readonly observedFinalizedHeight: number;
}

export async function collectDarwinListenerInventory(
  input: CollectDarwinListenerInventoryInput,
): Promise<VerifiedDarwinListenerInventory> {
  const state = retainedProbeStates.get(input.session);
  if (state === undefined || state.closed || state.launchPath === null) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  const expected = parseExpectedProcess(input.expectedProcess);
  const observationInvocationSha256 = mintObservationInvocationSha256(expected);
  await assertRetainedSessionStable(state);
  const launchPath = state.launchPath;
  // Darwin cannot execute a Mach-O image through /dev/fd. This follows the
  // existing Darwin retained-vnode trust model: the private snapshot root's
  // owner UID is inside the trust perimeter, and no await, callback, PATH
  // lookup, or caller-selected value occurs between the last exact
  // descriptor/path/byte check and this fixed spawn. The postcheck detects
  // pathname drift but cannot eliminate an adversarial same-UID rename at the
  // kernel syscall boundary; consequently this collector remains expressly
  // nonauthorizing and must be composed with the supervisor's other evidence.
  const child = spawn(launchPath, [], {
    cwd: "/",
    detached: false,
    env: {},
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const body = await collectHelperOutput(
    child,
    requestBytes(expected, observationInvocationSha256),
    state.timeoutMs,
  );
  await assertRetainedSessionStable(state);
  return verifyDarwinListenerInventory({
    receiptBytes: body,
    expectedProcess: expected,
    expectedObservationInvocationSha256: observationInvocationSha256,
    observedFinalizedHeight: input.observedFinalizedHeight,
  });
}

async function closeRetainedSession(
  session: DarwinListenerProbeSession,
  forceForTest: boolean,
): Promise<void> {
  const state = retainedProbeStates.get(session);
  if (state === undefined) fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  if (state.closed) return;
  state.closed = true;
  const launchPath = state.launchPath;
  state.launchPath = null;
  let cleanupError: unknown;
  try {
    if (launchPath !== null) {
      if (!forceForTest) {
        const pathname = await lstat(launchPath, { bigint: true });
        const digest = sha256(await readExactHandle(state.handle, state.identity.size));
        if (!sameExecutableIdentity(state.identity, executableIdentity(pathname, digest))) {
          fail("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED");
        }
      }
      await unlink(launchPath);
    }
  } catch (error) {
    cleanupError = error;
  } finally {
    await Promise.allSettled([state.handle.close(), state.rootSession.handle.close()]);
  }
  if (cleanupError instanceof Error) throw cleanupError;
  if (cleanupError !== undefined) fail("AEN_D1A_LISTENER_COLLECTOR_EXECUTABLE_CHANGED");
}

async function prepareFixtureSessionForTestOnly(input: {
  readonly executableBytes: Uint8Array;
  readonly snapshotRootPolicy: RuntimeRootPolicy;
  readonly timeoutMs?: number;
}): Promise<DarwinListenerProbeSession> {
  const body = Buffer.from(input.executableBytes);
  return createRetainedSession({
    helperBytes: body,
    expectedHelperSha256: sha256(body),
    snapshotRootPolicy: input.snapshotRootPolicy,
    ...(input.timeoutMs === undefined ? {} : { timeoutMs: input.timeoutMs }),
    testOnly: true,
  });
}

async function substituteFixtureExecutableForTestOnly(
  session: DarwinListenerProbeSession,
  replacementBytes: Uint8Array,
): Promise<void> {
  const state = retainedProbeStates.get(session);
  if (state === undefined || !state.testOnly || state.closed || state.launchPath === null) {
    fail("AEN_D1A_LISTENER_COLLECTOR_SESSION_INVALID");
  }
  const replacementPath = `${state.launchPath}.substitution`;
  const replacement = await open(
    replacementPath,
    constants.O_CREAT | constants.O_EXCL | constants.O_RDWR | constants.O_NOFOLLOW,
    PRIVATE_EXECUTABLE_MODE,
  );
  try {
    await replacement.writeFile(Buffer.from(replacementBytes));
    await replacement.sync();
    await chmod(replacementPath, PRIVATE_EXECUTABLE_MODE);
  } finally {
    await replacement.close();
  }
  await rename(replacementPath, state.launchPath);
}

function sealNativeReceiptForTestOnly(
  input: Omit<DarwinNativeListenerInventoryReceipt, "inventorySha256">,
): DarwinNativeListenerInventoryReceipt {
  const placeholder = nativeReceiptSchema.parse({ ...input, inventorySha256: "0".repeat(64) });
  return nativeReceiptSchema.parse({
    ...placeholder,
    inventorySha256: nativeInventorySha256(placeholder),
  });
}

function expectedProcessForTestOnly(input: {
  readonly pid: number;
  readonly startedUnixMicroseconds: number;
}): ExpectedDarwinProcessIdentity {
  const body = {
    pid: input.pid,
    parentPid: process.pid,
    effectiveUid: typeof process.geteuid === "function" ? process.geteuid() : 0,
    realUid: typeof process.getuid === "function" ? process.getuid() : 0,
    startedUnixSeconds: Math.floor(input.startedUnixMicroseconds / 1_000_000),
    startedUnixMicroseconds: input.startedUnixMicroseconds,
  };
  const identitySha256 = processIdentitySha256(body);
  return expectedProcessSchema.parse({
    ...body,
    identitySha256,
    authenticatedExecutableIdentitySha256: identitySha256,
  });
}

/** @internal Test-only deterministic seam; intentionally absent from package-root exports. */
export const darwinListenerInventoryInternal = Object.freeze({
  closeFixtureSessionForTestOnly: (session: DarwinListenerProbeSession) =>
    closeRetainedSession(session, true),
  expectedProcessForTestOnly,
  prepareFixtureSessionForTestOnly,
  sealNativeReceiptForTestOnly,
  substituteFixtureExecutableForTestOnly,
});
