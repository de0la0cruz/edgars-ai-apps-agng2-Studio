import { createHash, randomUUID } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, mkdir, open, realpath, rename, unlink, type FileHandle } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { z } from "zod";

import { assertOperator, failOperator, parseOperatorSchema } from "./errors.js";
import {
  RuntimeLayoutSchema,
  RuntimeRootPolicySchema,
  type RuntimeLayout,
  type RuntimeRootPolicy,
} from "./schemas.js";

const DIRECTORY_MODE = 0o700;
const SENSITIVE_FILE_MODE = 0o600;
const DEFAULT_MAX_SENSITIVE_FILE_BYTES = 1024 * 1024;

export const NODE_PATHNAME_RACE_NONCLAIM =
  "Node.js exposes O_NOFOLLOW for the final component but no portable openat/renameat API. " +
  "These guards retain the root descriptor and recheck every pathname lineage before and after " +
  "each operation; they fail closed on observed drift but do not claim kernel-atomic parent-path " +
  "resolution against a same-uid adversary. D1A launch must use a compatible supervisor to bridge " +
  "this registry to the Go node's existing inherited FD3/FD4/FD6 v2 authority and stopped-evidence " +
  "protocol.";

const SYNCHRONIZED_COMPONENTS = new Set([
  "cloudstorage",
  "dropbox",
  "google drive",
  "icloud drive",
  "mobile documents",
  "onedrive",
]);

export interface StableFileIdentity {
  readonly dev: bigint;
  readonly ino: bigint;
  readonly size: bigint;
  readonly mtimeNs: bigint;
  readonly ctimeNs: bigint;
}

export interface SecurePathIdentity extends StableFileIdentity {
  readonly absolutePath: string;
  readonly uid: bigint;
  readonly mode: number;
}

export interface ReadSensitiveFileOptions {
  readonly expectedUid?: number;
  readonly maxBytes?: number;
}

export interface LineageIdentity {
  readonly absolutePath: string;
  readonly dev: bigint;
  readonly ino: bigint;
  readonly uid: bigint;
  readonly mode: number;
  readonly kind: "directory" | "file";
}

export interface SecureRootSession {
  readonly policy: Readonly<RuntimeRootPolicy>;
  readonly absolutePath: string;
  readonly resolvedPath: string;
  readonly bindingSha256: string;
  readonly rootIdentity: SecurePathIdentity;
  readonly rootLineage: readonly LineageIdentity[];
  readonly handle: FileHandle;
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

export function currentUid(): number {
  assertOperator(
    typeof process.getuid === "function",
    "AEN_RUNTIME_CURRENT_UID_UNAVAILABLE",
    "the current platform does not expose a numeric uid",
  );
  return process.getuid();
}

function permissionMode(stats: BigIntStats): number {
  return Number(stats.mode & 0o777n);
}

function identity(stats: BigIntStats): StableFileIdentity {
  return {
    dev: stats.dev,
    ino: stats.ino,
    size: stats.size,
    mtimeNs: stats.mtimeNs,
    ctimeNs: stats.ctimeNs,
  };
}

function sameFileIdentity(left: StableFileIdentity, right: StableFileIdentity): boolean {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function sameObjectIdentity(left: LineageIdentity, right: LineageIdentity): boolean {
  return (
    left.absolutePath === right.absolutePath &&
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.uid === right.uid &&
    left.mode === right.mode &&
    left.kind === right.kind
  );
}

function assertStable(before: StableFileIdentity, after: StableFileIdentity, target: string): void {
  assertOperator(
    sameFileIdentity(before, after),
    "AEN_RUNTIME_FILE_RACE_DETECTED",
    `filesystem identity changed while inspecting ${target}`,
  );
}

export function pathsOverlap(left: string, right: string): boolean {
  return (
    isWithin(path.resolve(left), path.resolve(right)) ||
    isWithin(path.resolve(right), path.resolve(left))
  );
}

function isWithin(candidate: string, boundary: string): boolean {
  const relative = path.relative(boundary, candidate);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== "..");
}

function normalizedComponents(absolutePath: string): string[] {
  const root = path.parse(absolutePath).root;
  return absolutePath
    .slice(root.length)
    .split(path.sep)
    .filter(Boolean)
    .map((component) => component.normalize("NFKC").toLocaleLowerCase("en-US"));
}

function defaultSynchronizedRoots(): string[] {
  const home = os.homedir();
  return [
    path.join(home, "Library", "Mobile Documents"),
    path.join(home, "Library", "CloudStorage"),
    path.join(home, "Dropbox"),
    path.join(home, "Google Drive"),
    path.join(home, "OneDrive"),
    path.join(home, "iCloud Drive"),
  ];
}

async function existingRealpath(candidate: string): Promise<string | undefined> {
  try {
    return await realpath(candidate);
  } catch (error) {
    if (isErrno(error, "ENOENT")) {
      return undefined;
    }
    throw error;
  }
}

function lineageIdentity(absolutePath: string, stats: BigIntStats): LineageIdentity {
  assertOperator(
    stats.isDirectory() || stats.isFile(),
    "AEN_RUNTIME_PATH_SPECIAL",
    `${absolutePath} is not a regular file or directory`,
  );
  return {
    absolutePath,
    dev: stats.dev,
    ino: stats.ino,
    uid: stats.uid,
    mode: permissionMode(stats),
    kind: stats.isDirectory() ? "directory" : "file",
  };
}

async function captureLineage(absolutePath: string): Promise<readonly LineageIdentity[]> {
  const parsed = path.parse(absolutePath);
  let cursor = parsed.root;
  const lineage: LineageIdentity[] = [];
  for (const component of absolutePath.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    cursor = path.join(cursor, component);
    let stats: BigIntStats;
    try {
      stats = await lstat(cursor, { bigint: true });
    } catch (error) {
      failOperator(
        "AEN_RUNTIME_PATH_SPECIAL",
        `runtime path component is unavailable: ${cursor}`,
        error,
      );
    }
    assertOperator(
      !stats.isSymbolicLink(),
      "AEN_RUNTIME_PATH_SYMLINK",
      `runtime path contains a symbolic-link component: ${cursor}`,
    );
    lineage.push(lineageIdentity(cursor, stats));
  }
  return lineage;
}

function assertSameLineage(
  before: readonly LineageIdentity[],
  after: readonly LineageIdentity[],
  target: string,
): void {
  assertOperator(
    before.length === after.length &&
      before.every((entry, index) => sameObjectIdentity(entry, after[index]!)),
    "AEN_RUNTIME_PATH_LINEAGE_CHANGED",
    `pathname lineage changed while operating on ${target}`,
  );
}

function expectedUid(optionsUid?: number): number {
  return optionsUid ?? currentUid();
}

function assertOwned(stats: BigIntStats, uid: number, target: string): void {
  assertOperator(
    stats.uid === BigInt(uid),
    "AEN_RUNTIME_PATH_OWNER_MISMATCH",
    `${target} is not owned by uid ${uid}`,
  );
}

function assertDirectoryStats(stats: BigIntStats, uid: number, target: string): void {
  assertOperator(stats.isDirectory(), "AEN_RUNTIME_PATH_SPECIAL", `${target} is not a directory`);
  assertOwned(stats, uid, target);
  assertOperator(
    permissionMode(stats) === DIRECTORY_MODE,
    "AEN_RUNTIME_DIRECTORY_MODE_INVALID",
    `${target} must have mode 0700`,
  );
}

function assertSensitiveFileStats(stats: BigIntStats, uid: number, target: string): void {
  assertOperator(
    !stats.isSymbolicLink(),
    "AEN_RUNTIME_PATH_SYMLINK",
    `${target} must not be a symbolic link`,
  );
  assertOperator(stats.isFile(), "AEN_RUNTIME_PATH_SPECIAL", `${target} is not a regular file`);
  assertOwned(stats, uid, target);
  assertOperator(
    permissionMode(stats) === SENSITIVE_FILE_MODE,
    "AEN_RUNTIME_FILE_MODE_INVALID",
    `${target} must have mode 0600`,
  );
  assertOperator(
    stats.nlink === 1n,
    "AEN_RUNTIME_FILE_HARDLINKED",
    `${target} must have exactly one hard link`,
  );
}

export function normalizeRuntimeRootPolicy(input: RuntimeRootPolicy): Readonly<RuntimeRootPolicy> {
  const parsed = parseOperatorSchema(
    RuntimeRootPolicySchema,
    input,
    "runtime-root policy does not satisfy its strict schema",
  );
  const synchronizedRoots = [...parsed.synchronizedRoots];
  Object.freeze(synchronizedRoots);
  return Object.freeze({
    ...parsed,
    synchronizedRoots,
  });
}

export function assertRuntimeRelativePath(relativePath: string): void {
  assertOperator(
    relativePath.length > 0 &&
      !relativePath.includes("\0") &&
      !path.isAbsolute(relativePath) &&
      relativePath !== ".." &&
      !relativePath.startsWith(`..${path.sep}`),
    "AEN_RUNTIME_PATH_OUTSIDE_ROOT",
    `path must remain relative to the secure runtime root: ${relativePath}`,
  );
}

export function resolveWithinRuntimeRoot(runtimeRoot: string, relativePath: string): string {
  assertRuntimeRelativePath(relativePath);
  const resolvedRoot = path.resolve(runtimeRoot);
  const resolved = path.resolve(resolvedRoot, relativePath);
  assertOperator(
    isWithin(resolved, resolvedRoot),
    "AEN_RUNTIME_PATH_OUTSIDE_ROOT",
    `${relativePath} escapes the secure runtime root`,
  );
  return resolved;
}

async function validateRootPolicy(policy: Readonly<RuntimeRootPolicy>): Promise<{
  readonly runtimeRoot: string;
  readonly resolvedRuntimeRoot: string;
  readonly stats: BigIntStats;
  readonly lineage: readonly LineageIdentity[];
}> {
  assertOperator(
    path.isAbsolute(policy.runtimeRoot) && path.isAbsolute(policy.repositoryRoot),
    "AEN_RUNTIME_ROOT_NOT_ABSOLUTE",
    "runtime and repository roots must be absolute",
  );
  const runtimeRoot = path.resolve(policy.runtimeRoot);
  const repositoryRoot = path.resolve(policy.repositoryRoot);
  assertOperator(
    !pathsOverlap(runtimeRoot, repositoryRoot),
    "AEN_RUNTIME_ROOT_IN_REPOSITORY",
    "runtime and repository roots must be disjoint",
  );
  assertOperator(
    !normalizedComponents(runtimeRoot).some((component) => SYNCHRONIZED_COMPONENTS.has(component)),
    "AEN_RUNTIME_ROOT_SYNCHRONIZED",
    "runtime root must not be under a synchronized-storage path",
  );

  const synchronizedRoots = [...defaultSynchronizedRoots(), ...policy.synchronizedRoots];
  for (const synchronizedRoot of synchronizedRoots) {
    assertOperator(
      path.isAbsolute(synchronizedRoot),
      "AEN_RUNTIME_ROOT_NOT_ABSOLUTE",
      `synchronized root must be absolute: ${synchronizedRoot}`,
    );
    assertOperator(
      !pathsOverlap(runtimeRoot, synchronizedRoot),
      "AEN_RUNTIME_ROOT_SYNCHRONIZED",
      `runtime root must be disjoint from synchronized storage: ${synchronizedRoot}`,
    );
  }

  const lineage = await captureLineage(runtimeRoot);
  const [resolvedRuntimeRoot, resolvedRepositoryRoot] = await Promise.all([
    realpath(runtimeRoot),
    realpath(repositoryRoot),
  ]);
  assertOperator(
    !pathsOverlap(resolvedRuntimeRoot, resolvedRepositoryRoot),
    "AEN_RUNTIME_ROOT_IN_REPOSITORY",
    "resolved runtime and repository roots must be disjoint",
  );
  for (const synchronizedRoot of synchronizedRoots) {
    const resolvedSynchronizedRoot = await existingRealpath(synchronizedRoot);
    if (resolvedSynchronizedRoot !== undefined) {
      assertOperator(
        !pathsOverlap(resolvedRuntimeRoot, resolvedSynchronizedRoot),
        "AEN_RUNTIME_ROOT_SYNCHRONIZED",
        `resolved runtime root overlaps synchronized storage: ${resolvedSynchronizedRoot}`,
      );
    }
  }
  const stats = await lstat(runtimeRoot, { bigint: true });
  assertDirectoryStats(stats, expectedUid(policy.expectedUid), runtimeRoot);
  return { runtimeRoot, resolvedRuntimeRoot, stats, lineage };
}

export async function openSecureRootSession(input: RuntimeRootPolicy): Promise<SecureRootSession> {
  const policy = normalizeRuntimeRootPolicy(input);
  const before = await validateRootPolicy(policy);
  const handle = await open(
    before.runtimeRoot,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertDirectoryStats(opened, expectedUid(policy.expectedUid), before.runtimeRoot);
    assertOperator(
      before.stats.dev === opened.dev && before.stats.ino === opened.ino,
      "AEN_RUNTIME_PATH_LINEAGE_CHANGED",
      "runtime root changed between pathname validation and descriptor open",
    );
    const afterLineage = await captureLineage(before.runtimeRoot);
    assertSameLineage(before.lineage, afterLineage, before.runtimeRoot);
    const bindingSha256 = createHash("sha256")
      .update(
        JSON.stringify({
          resolvedPath: before.resolvedRuntimeRoot,
          dev: opened.dev.toString(),
          ino: opened.ino.toString(),
          uid: opened.uid.toString(),
        }),
      )
      .digest("hex");
    return {
      policy,
      absolutePath: before.runtimeRoot,
      resolvedPath: before.resolvedRuntimeRoot,
      bindingSha256,
      rootIdentity: {
        absolutePath: before.resolvedRuntimeRoot,
        uid: opened.uid,
        mode: permissionMode(opened),
        ...identity(opened),
      },
      rootLineage: before.lineage,
      handle,
    };
  } catch (error) {
    await handle.close();
    throw error;
  }
}

export async function assertSecureRootSessionStable(session: SecureRootSession): Promise<void> {
  const [opened, pathStats, resolvedPath, lineage] = await Promise.all([
    session.handle.stat({ bigint: true }),
    lstat(session.absolutePath, { bigint: true }),
    realpath(session.absolutePath),
    captureLineage(session.absolutePath),
  ]);
  assertDirectoryStats(opened, expectedUid(session.policy.expectedUid), session.absolutePath);
  assertDirectoryStats(pathStats, expectedUid(session.policy.expectedUid), session.absolutePath);
  assertOperator(
    opened.dev === session.rootIdentity.dev &&
      opened.ino === session.rootIdentity.ino &&
      pathStats.dev === opened.dev &&
      pathStats.ino === opened.ino &&
      resolvedPath === session.resolvedPath,
    "AEN_RUNTIME_PATH_LINEAGE_CHANGED",
    "runtime root moved or changed identity while a sensitive operation was active",
  );
  assertSameLineage(session.rootLineage, lineage, session.absolutePath);
  const observedBinding = createHash("sha256")
    .update(
      JSON.stringify({
        resolvedPath,
        dev: opened.dev.toString(),
        ino: opened.ino.toString(),
        uid: opened.uid.toString(),
      }),
    )
    .digest("hex");
  assertOperator(
    observedBinding === session.bindingSha256,
    "AEN_RUNTIME_PATH_LINEAGE_CHANGED",
    "runtime-root binding changed during a sensitive operation",
  );
}

export async function assertSecureRuntimeRoot(
  input: RuntimeRootPolicy,
): Promise<SecurePathIdentity> {
  const session = await openSecureRootSession(input);
  try {
    await assertSecureRootSessionStable(session);
    return session.rootIdentity;
  } finally {
    await session.handle.close();
  }
}

export async function createSecureRuntimeRoot(input: RuntimeRootPolicy): Promise<void> {
  const policy = normalizeRuntimeRootPolicy(input);
  assertOperator(
    path.isAbsolute(policy.runtimeRoot) && path.isAbsolute(policy.repositoryRoot),
    "AEN_RUNTIME_ROOT_NOT_ABSOLUTE",
    "runtime and repository roots must be absolute",
  );
  const prospectiveRoot = path.resolve(policy.runtimeRoot);
  assertOperator(
    !pathsOverlap(prospectiveRoot, path.resolve(policy.repositoryRoot)),
    "AEN_RUNTIME_ROOT_IN_REPOSITORY",
    "runtime and repository roots must be disjoint",
  );
  for (const synchronizedRoot of [...defaultSynchronizedRoots(), ...policy.synchronizedRoots]) {
    assertOperator(
      path.isAbsolute(synchronizedRoot) && !pathsOverlap(prospectiveRoot, synchronizedRoot),
      "AEN_RUNTIME_ROOT_SYNCHRONIZED",
      `runtime root must be disjoint from synchronized storage: ${synchronizedRoot}`,
    );
  }
  const parent = path.dirname(prospectiveRoot);
  const parentLineage = await captureLineage(parent);
  try {
    await mkdir(prospectiveRoot, { mode: DIRECTORY_MODE });
  } catch (error) {
    if (!isErrno(error, "EEXIST")) {
      throw error;
    }
  }
  assertSameLineage(parentLineage, await captureLineage(parent), prospectiveRoot);
  await fsyncAbsoluteDirectory(parent);
  await assertSecureRuntimeRoot(policy);
}

async function inspectSecureDirectory(
  session: SecureRootSession,
  relativePath: string,
  uid: number,
): Promise<SecurePathIdentity> {
  const target = resolveWithinRuntimeRoot(session.absolutePath, relativePath);
  const lineageBefore = await captureLineage(target);
  const before = await lstat(target, { bigint: true });
  assertDirectoryStats(before, uid, target);
  const handle = await open(
    target,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    const opened = await handle.stat({ bigint: true });
    assertDirectoryStats(opened, uid, target);
    assertOperator(
      before.dev === opened.dev && before.ino === opened.ino,
      "AEN_RUNTIME_PATH_LINEAGE_CHANGED",
      `${target} changed between pathname validation and descriptor open`,
    );
    await assertSecureRootSessionStable(session);
    assertSameLineage(lineageBefore, await captureLineage(target), target);
  } finally {
    await handle.close();
  }
  const after = await lstat(target, { bigint: true });
  assertStable(identity(before), identity(after), target);
  return {
    absolutePath: target,
    uid: before.uid,
    mode: permissionMode(before),
    ...identity(before),
  };
}

export async function assertSecureDirectory(
  input: RuntimeRootPolicy,
  relativePath: string,
  options: { readonly expectedUid?: number } = {},
): Promise<SecurePathIdentity> {
  const session = await openSecureRootSession(input);
  try {
    return await inspectSecureDirectory(session, relativePath, expectedUid(options.expectedUid));
  } finally {
    await session.handle.close();
  }
}

export async function ensureSecureSubdirectory(
  input: RuntimeRootPolicy,
  relativePath: string,
  options: { readonly expectedUid?: number } = {},
): Promise<void> {
  const session = await openSecureRootSession(input);
  try {
    assertRuntimeRelativePath(relativePath);
    const parts = relativePath.split(path.sep).filter(Boolean);
    let cursor = session.absolutePath;
    for (const part of parts) {
      assertOperator(
        part !== "." && part !== "..",
        "AEN_RUNTIME_PATH_OUTSIDE_ROOT",
        `invalid runtime directory component: ${part}`,
      );
      const parent = cursor;
      const parentLineage = await captureLineage(parent);
      cursor = path.join(cursor, part);
      try {
        await mkdir(cursor, { mode: DIRECTORY_MODE });
        await fsyncAbsoluteDirectory(parent);
      } catch (error) {
        if (!isErrno(error, "EEXIST")) {
          throw error;
        }
      }
      assertSameLineage(parentLineage, await captureLineage(parent), cursor);
      await inspectSecureDirectory(
        session,
        path.relative(session.absolutePath, cursor),
        expectedUid(options.expectedUid),
      );
    }
  } finally {
    await session.handle.close();
  }
}

async function readSensitiveFileInSession(
  session: SecureRootSession,
  relativePath: string,
  options: ReadSensitiveFileOptions,
): Promise<Buffer> {
  const target = resolveWithinRuntimeRoot(session.absolutePath, relativePath);
  const parent = path.dirname(target);
  const parentLineage = await captureLineage(parent);
  const uid = expectedUid(options.expectedUid);
  const before = await lstat(target, { bigint: true });
  assertSensitiveFileStats(before, uid, target);
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_SENSITIVE_FILE_BYTES;
  assertOperator(
    Number.isSafeInteger(maxBytes) && maxBytes >= 0 && before.size <= BigInt(maxBytes),
    "AEN_RUNTIME_FILE_TOO_LARGE",
    `${target} exceeds the ${maxBytes}-byte limit`,
  );
  const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const openedBefore = await handle.stat({ bigint: true });
    assertSensitiveFileStats(openedBefore, uid, target);
    assertStable(identity(before), identity(openedBefore), target);
    await assertSecureRootSessionStable(session);
    assertSameLineage(parentLineage, await captureLineage(parent), target);
    const content = await handle.readFile();
    const openedAfter = await handle.stat({ bigint: true });
    assertSensitiveFileStats(openedAfter, uid, target);
    assertStable(identity(openedBefore), identity(openedAfter), target);
    assertOperator(
      BigInt(content.byteLength) === openedAfter.size,
      "AEN_RUNTIME_FILE_RACE_DETECTED",
      `${target} size changed while reading`,
    );
    const after = await lstat(target, { bigint: true });
    assertStable(identity(openedAfter), identity(after), target);
    await assertSecureRootSessionStable(session);
    assertSameLineage(parentLineage, await captureLineage(parent), target);
    return content;
  } finally {
    await handle.close();
  }
}

export async function readSensitiveFile(
  input: RuntimeRootPolicy,
  relativePath: string,
  options: ReadSensitiveFileOptions = {},
): Promise<Buffer> {
  const session = await openSecureRootSession(input);
  try {
    return await readSensitiveFileInSession(session, relativePath, options);
  } finally {
    await session.handle.close();
  }
}

export async function readSensitiveJson<T>(
  policy: RuntimeRootPolicy,
  relativePath: string,
  schema: z.ZodType<T>,
  options: ReadSensitiveFileOptions = {},
): Promise<T> {
  const content = await readSensitiveFile(policy, relativePath, options);
  let json: unknown;
  try {
    json = JSON.parse(content.toString("utf8"));
  } catch (error) {
    failOperator("AEN_OPERATOR_SCHEMA_INVALID", `${relativePath} is not valid JSON`, error);
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    failOperator(
      "AEN_OPERATOR_SCHEMA_INVALID",
      `${relativePath} does not satisfy its strict schema`,
      parsed.error,
    );
  }
  return parsed.data;
}

export async function pathExistsWithinRoot(
  policy: RuntimeRootPolicy,
  relativePath: string,
): Promise<boolean> {
  const session = await openSecureRootSession(policy);
  try {
    const target = resolveWithinRuntimeRoot(session.absolutePath, relativePath);
    try {
      await lstat(target, { bigint: true });
      await assertSecureRootSessionStable(session);
      return true;
    } catch (error) {
      if (isErrno(error, "ENOENT")) {
        await assertSecureRootSessionStable(session);
        return false;
      }
      throw error;
    }
  } finally {
    await session.handle.close();
  }
}

async function fsyncAbsoluteDirectory(absolutePath: string): Promise<void> {
  const handle = await open(
    absolutePath,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    await handle.sync();
  } catch (error) {
    failOperator(
      "AEN_RUNTIME_DURABILITY_FAILED",
      `directory fsync failed for ${absolutePath}`,
      error,
    );
  } finally {
    await handle.close();
  }
}

export async function fsyncSecureDirectory(
  policy: RuntimeRootPolicy,
  relativePath: string,
): Promise<void> {
  const directory = await assertSecureDirectory(policy, relativePath);
  await fsyncAbsoluteDirectory(directory.absolutePath);
  await assertSecureDirectory(policy, relativePath);
}

export async function writeExclusiveSensitiveFile(
  input: RuntimeRootPolicy,
  relativePath: string,
  content: Buffer,
): Promise<void> {
  const session = await openSecureRootSession(input);
  const target = resolveWithinRuntimeRoot(session.absolutePath, relativePath);
  const parent = path.dirname(target);
  const parentRelative = path.relative(session.absolutePath, parent);
  try {
    if (parentRelative !== "") {
      await inspectSecureDirectory(
        session,
        parentRelative,
        expectedUid(session.policy.expectedUid),
      );
    }
    const parentLineage = await captureLineage(parent);
    const handle = await open(
      target,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      SENSITIVE_FILE_MODE,
    );
    try {
      const created = await handle.stat({ bigint: true });
      assertSensitiveFileStats(created, expectedUid(session.policy.expectedUid), target);
      assertOperator(
        created.size === 0n,
        "AEN_RUNTIME_FILE_RACE_DETECTED",
        `${target} was not empty at exclusive creation`,
      );
      const result = await handle.write(content, 0, content.byteLength, null);
      assertOperator(
        result.bytesWritten === content.byteLength,
        "AEN_RUNTIME_FILE_RACE_DETECTED",
        `short write while creating ${target}`,
      );
      await handle.sync();
      const written = await handle.stat({ bigint: true });
      assertSensitiveFileStats(written, expectedUid(session.policy.expectedUid), target);
      assertOperator(
        created.dev === written.dev &&
          created.ino === written.ino &&
          written.size === BigInt(content.byteLength),
        "AEN_RUNTIME_FILE_RACE_DETECTED",
        `${target} changed identity while being created`,
      );
    } finally {
      await handle.close();
    }
    await fsyncAbsoluteDirectory(parent);
    await assertSecureRootSessionStable(session);
    assertSameLineage(parentLineage, await captureLineage(parent), target);
    const observed = await readSensitiveFileInSession(session, relativePath, {
      expectedUid: expectedUid(session.policy.expectedUid),
      maxBytes: content.byteLength,
    });
    assertOperator(
      observed.equals(content),
      "AEN_RUNTIME_FILE_RACE_DETECTED",
      `${target} content changed immediately after creation`,
    );
  } finally {
    await session.handle.close();
  }
}

export async function unlinkSensitiveFileExact(
  input: RuntimeRootPolicy,
  relativePath: string,
  expectedSha256: string,
): Promise<void> {
  const session = await openSecureRootSession(input);
  const target = resolveWithinRuntimeRoot(session.absolutePath, relativePath);
  const parent = path.dirname(target);
  try {
    const parentLineage = await captureLineage(parent);
    const before = await lstat(target, { bigint: true });
    assertSensitiveFileStats(before, expectedUid(session.policy.expectedUid), target);
    const handle = await open(target, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const openedBefore = await handle.stat({ bigint: true });
      assertSensitiveFileStats(openedBefore, expectedUid(session.policy.expectedUid), target);
      assertStable(identity(before), identity(openedBefore), target);
      assertOperator(
        openedBefore.size <= BigInt(DEFAULT_MAX_SENSITIVE_FILE_BYTES),
        "AEN_RUNTIME_FILE_TOO_LARGE",
        `${target} exceeds the ${DEFAULT_MAX_SENSITIVE_FILE_BYTES}-byte limit`,
      );
      await assertSecureRootSessionStable(session);
      assertSameLineage(parentLineage, await captureLineage(parent), target);
      const content = await handle.readFile();
      const openedAfterRead = await handle.stat({ bigint: true });
      assertSensitiveFileStats(openedAfterRead, expectedUid(session.policy.expectedUid), target);
      assertStable(identity(openedBefore), identity(openedAfterRead), target);
      assertOperator(
        BigInt(content.byteLength) === openedAfterRead.size &&
          createHash("sha256").update(content).digest("hex") === expectedSha256,
        "AEN_RUNTIME_FILE_RACE_DETECTED",
        `${target} does not match the exact expected bytes before unlink`,
      );
      const pathnameAtUnlink = await lstat(target, { bigint: true });
      assertSensitiveFileStats(pathnameAtUnlink, expectedUid(session.policy.expectedUid), target);
      assertStable(identity(openedAfterRead), identity(pathnameAtUnlink), target);
      await assertSecureRootSessionStable(session);
      assertSameLineage(parentLineage, await captureLineage(parent), target);
      await unlink(target);
      const retainedAfterUnlink = await handle.stat({ bigint: true });
      assertOperator(
        retainedAfterUnlink.dev === openedAfterRead.dev &&
          retainedAfterUnlink.ino === openedAfterRead.ino &&
          retainedAfterUnlink.size === openedAfterRead.size &&
          retainedAfterUnlink.nlink === 0n,
        "AEN_RUNTIME_FILE_RACE_DETECTED",
        `${target} unlink did not remove the retained exact file identity`,
      );
      await fsyncAbsoluteDirectory(parent);
      await assertSecureRootSessionStable(session);
      assertSameLineage(parentLineage, await captureLineage(parent), target);
      try {
        await lstat(target);
        failOperator("AEN_RUNTIME_FILE_RACE_DETECTED", `${target} still exists after unlink`);
      } catch (error) {
        if (!isErrno(error, "ENOENT")) {
          throw error;
        }
      }
    } finally {
      await handle.close();
    }
  } finally {
    await session.handle.close();
  }
}

export async function writeAtomicSensitiveFileExact(
  input: RuntimeRootPolicy,
  relativePath: string,
  content: Buffer,
  expectedExistingSha256: string,
): Promise<void> {
  const policy = normalizeRuntimeRootPolicy(input);
  const existing = await readSensitiveFile(policy, relativePath, {
    maxBytes: DEFAULT_MAX_SENSITIVE_FILE_BYTES,
  });
  assertOperator(
    createHash("sha256").update(existing).digest("hex") === expectedExistingSha256,
    "AEN_RUNTIME_FILE_RACE_DETECTED",
    `${relativePath} changed before atomic replacement`,
  );
  const directory = path.dirname(relativePath);
  const temporaryRelative = path.join(
    directory,
    `.${path.basename(relativePath)}.${randomUUID()}.replacement`,
  );
  await writeExclusiveSensitiveFile(policy, temporaryRelative, content);
  const session = await openSecureRootSession(policy);
  const target = resolveWithinRuntimeRoot(session.absolutePath, relativePath);
  const temporary = resolveWithinRuntimeRoot(session.absolutePath, temporaryRelative);
  const parent = path.dirname(target);
  try {
    const parentLineage = await captureLineage(parent);
    const rechecked = await readSensitiveFileInSession(session, relativePath, {
      expectedUid: expectedUid(session.policy.expectedUid),
      maxBytes: DEFAULT_MAX_SENSITIVE_FILE_BYTES,
    });
    assertOperator(
      createHash("sha256").update(rechecked).digest("hex") === expectedExistingSha256,
      "AEN_RUNTIME_FILE_RACE_DETECTED",
      `${relativePath} changed at the atomic replacement boundary`,
    );
    await rename(temporary, target);
    await fsyncAbsoluteDirectory(parent);
    await assertSecureRootSessionStable(session);
    assertSameLineage(parentLineage, await captureLineage(parent), target);
    const observed = await readSensitiveFileInSession(session, relativePath, {
      expectedUid: expectedUid(session.policy.expectedUid),
      maxBytes: content.byteLength,
    });
    assertOperator(
      observed.equals(content),
      "AEN_RUNTIME_FILE_RACE_DETECTED",
      `${relativePath} does not match the replacement bytes`,
    );
  } finally {
    await session.handle.close();
  }
}

export async function assertSecureRuntimeLayout(
  policy: RuntimeRootPolicy,
  layout: RuntimeLayout,
): Promise<void> {
  const parsedLayout = parseOperatorSchema(
    RuntimeLayoutSchema,
    layout,
    "runtime layout does not satisfy its strict schema",
  );
  await assertSecureRuntimeRoot(policy);
  for (const directory of parsedLayout.directories) {
    await assertSecureDirectory(policy, directory, {
      ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
    });
  }
  for (const sensitiveFile of parsedLayout.sensitiveFiles) {
    await readSensitiveFile(policy, sensitiveFile, {
      ...(policy.expectedUid === undefined ? {} : { expectedUid: policy.expectedUid }),
      maxBytes: DEFAULT_MAX_SENSITIVE_FILE_BYTES,
    });
  }
}
