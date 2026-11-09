import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { isAbsolute, join, normalize, parse, relative, resolve, sep } from "node:path";
import { promisify } from "node:util";

import type { JsonValue } from "@agng/cloud-contracts";

import { canonicalRecordSha256, parseCanonicalRecord, sha256Hex } from "./canonical.js";
import {
  ProjectIdentitySchema,
  PublicInputManifestSchema,
  PublicRelocationReceiptSchema,
  PublicCheckpointSchema,
  type PublicInputManifest,
  type ProjectIdentity,
  type PublicCheckpoint,
  type PublicRelocationReceipt,
} from "./schemas.js";

const execFileAsync = promisify(execFile);
const GIT = "/usr/bin/git";
const MAX_GIT_OUTPUT_BYTES = 32 * 1024 * 1024;
const MAX_MARKER_BYTES = 64 * 1024;
const MAX_PUBLIC_RECEIPT_BYTES = 1024 * 1024;
const MAX_PHYSICAL_INPUT_COUNT = 32_768;
const PHYSICAL_INSPECTION_CONCURRENCY = 16;
const BENIGN_LOCAL_XATTRS = new Set(["com.apple.provenance"]);

export const PROJECT_MARKER_RELATIVE_PATH = ".agng/project.v1.json" as const;
export const PUBLIC_INPUT_MANIFEST_RELATIVE_PATH = ".agng/public-inputs.v1.json" as const;
export const PUBLIC_RELOCATION_RECEIPT_RELATIVE_PATH =
  "docs/operations/continuity/agng-storage-decoupling-20260721-g1.public-receipt.v1.json" as const;
export const PUBLIC_CHECKPOINT_RELATIVE_PATH =
  "docs/operations/continuity/last-accepted.public-checkpoint.v1.json" as const;

const SYNCHRONIZED_COMPONENTS = new Set([
  "clouddocs",
  "cloudstorage",
  "dropbox",
  "google drive",
  "icloud drive",
  "mobile documents",
  "onedrive",
]);

export interface RootIdentity {
  readonly physicalIdentitySha256: string;
  readonly resolvedRootSha256: string;
}

export interface RepositoryWorktreeSnapshot {
  readonly root: string;
  readonly rootIdentity: RootIdentity;
  readonly head: string;
  readonly branch: string;
  readonly dirtyStateSha256: string;
  readonly localityEvidenceSha256: string;
  readonly synchronizedLogicalPath: boolean;
}

export interface RepositorySnapshot {
  readonly project: ProjectIdentity;
  readonly root: string;
  readonly logicalPwd: string;
  readonly rootIdentity: RootIdentity;
  readonly head: string;
  readonly tree: string;
  readonly branch: string;
  readonly dirtyStateSha256: string;
  readonly publicSourceStateSha256: string;
  readonly localityEvidenceSha256: string;
  readonly lockfileSha256: string;
  readonly buildIdentitySha256: string | null;
  readonly sourceSnapshotSha256: string;
  readonly worktrees: readonly RepositoryWorktreeSnapshot[];
  readonly incompleteGitOperations: readonly string[];
}

export interface ResolveRepositorySnapshotOptions {
  readonly startDirectory?: string;
  readonly logicalPwd?: string;
  readonly gitExecutable?: string;
  /**
   * Point-of-use heartbeats may reuse only the full locality digest already held by the current
   * coordinator lease. Root physical metadata and all Git/source identities are still re-read.
   */
  readonly expectedLocalityEvidenceSha256?: string;
}

interface GitWorktreeRecord {
  readonly root: string;
  readonly head: string;
  readonly branch: string;
}

function isErrno(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

function normalizedComponents(pathname: string): string[] {
  const absolute = normalize(pathname);
  const root = parse(absolute).root;
  return absolute
    .slice(root.length)
    .split(sep)
    .filter(Boolean)
    .map((component) => component.normalize("NFKC").toLocaleLowerCase("en-US"));
}

export function isSynchronizedLogicalPath(pathname: string): boolean {
  if (!isAbsolute(pathname) || pathname.includes("\0")) return true;
  return normalizedComponents(pathname).some(
    (component) =>
      SYNCHRONIZED_COMPONENTS.has(component) ||
      component.startsWith("dropbox ") ||
      component.startsWith("dropbox(") ||
      component.startsWith("dropbox (") ||
      component.startsWith("onedrive ") ||
      component.startsWith("onedrive-") ||
      component.startsWith("google drive ") ||
      component.startsWith("google drive(") ||
      component.startsWith("google drive (") ||
      component.startsWith("cloudstorage ") ||
      component.startsWith("mobile documents "),
  );
}

async function assertLocalPhysicalStorage(absoluteRoot: string): Promise<void> {
  if (process.platform !== "darwin") return;
  const environment = {
    HOME: "/var/empty",
    PATH: "/usr/bin:/bin",
    LANG: "C",
    LC_ALL: "C",
  };
  const [{ stdout: flags }, { stdout: attributeNames }] = await Promise.all([
    execFileAsync("/usr/bin/stat", ["-f", "%Sf", absoluteRoot], {
      encoding: "utf8",
      env: environment,
      maxBuffer: 64 * 1024,
      timeout: 5_000,
      windowsHide: true,
    }),
    execFileAsync("/usr/bin/xattr", [absoluteRoot], {
      encoding: "utf8",
      env: environment,
      maxBuffer: 64 * 1024,
      timeout: 5_000,
      windowsHide: true,
    }),
  ]);
  const unexpectedAttributes = attributeNames
    .split(/\r?\n/u)
    .filter(Boolean)
    .filter((name) => !BENIGN_LOCAL_XATTRS.has(name));
  if (flags.trim() !== "-" || unexpectedAttributes.length !== 0) {
    throw new Error("The repository root has nonlocal, dataless, or extended-provider metadata");
  }
}

export interface LocalPhysicalInventoryInput {
  readonly absolutePath: string;
  readonly logicalId: string;
  readonly missingAllowed?: boolean;
  readonly allowedLinkCounts?: readonly number[];
}

interface LocalPhysicalInventoryRecord {
  readonly logicalIdSha256: string;
  readonly state: "DIRECTORY" | "MISSING" | "REGULAR_FILE";
  readonly dev: string | null;
  readonly ino: string | null;
  readonly size: string | null;
  readonly mtimeNs: string | null;
  readonly ctimeNs: string | null;
  readonly mode: string | null;
  readonly uid: string | null;
  readonly nlink: string | null;
}

interface PreparedLocalPhysicalInput {
  readonly input: LocalPhysicalInventoryInput;
  readonly metadata: BigIntStats | null;
  readonly record: LocalPhysicalInventoryRecord;
}

async function prepareLocalPhysicalInput(
  input: LocalPhysicalInventoryInput,
): Promise<PreparedLocalPhysicalInput> {
  if (
    !isAbsolute(input.absolutePath) ||
    input.absolutePath.includes("\0") ||
    input.logicalId.length === 0 ||
    input.logicalId.length > 2_048 ||
    input.logicalId.includes("\0")
  ) {
    throw new Error("A physical-locality inventory input is invalid");
  }
  let before: BigIntStats;
  try {
    before = await lstat(input.absolutePath, { bigint: true });
  } catch (error) {
    if (input.missingAllowed && isErrno(error, "ENOENT")) {
      return {
        input,
        metadata: null,
        record: {
          logicalIdSha256: hashDomain("agng/continuity/physical-input-path/v1", [input.logicalId]),
          state: "MISSING",
          dev: null,
          ino: null,
          size: null,
          mtimeNs: null,
          ctimeNs: null,
          mode: null,
          uid: null,
          nlink: null,
        },
      };
    }
    throw error;
  }
  if (
    before.isSymbolicLink() ||
    (!before.isFile() && !before.isDirectory()) ||
    before.uid !== BigInt(typeof process.getuid === "function" ? process.getuid() : -1) ||
    (before.mode & 0o022n) !== 0n ||
    (before.isFile() &&
      !(input.allowedLinkCounts ?? [1]).some((count) => before.nlink === BigInt(count)))
  ) {
    throw new Error("A repository input is not an owner-controlled physical file or directory");
  }
  return {
    input,
    metadata: before,
    record: {
      logicalIdSha256: hashDomain("agng/continuity/physical-input-path/v1", [input.logicalId]),
      state: before.isFile() ? "REGULAR_FILE" : "DIRECTORY",
      dev: before.dev.toString(),
      ino: before.ino.toString(),
      size: before.size.toString(),
      mtimeNs: before.mtimeNs.toString(),
      ctimeNs: before.ctimeNs.toString(),
      mode: before.mode.toString(),
      uid: before.uid.toString(),
      nlink: before.nlink.toString(),
    },
  };
}

async function assertDarwinPhysicalMetadata(
  prepared: readonly PreparedLocalPhysicalInput[],
): Promise<void> {
  if (process.platform !== "darwin") return;
  const paths = prepared
    .filter((entry) => entry.metadata !== null)
    .map((entry) => entry.input.absolutePath);
  const environment = {
    HOME: "/var/empty",
    PATH: "/usr/bin:/bin",
    LANG: "C",
    LC_ALL: "C",
  };
  const batchSize = 256;
  for (let index = 0; index < paths.length; index += batchSize) {
    const batch = paths.slice(index, index + batchSize);
    const [{ stdout: flags }, attributeResults] = await Promise.all([
      execFileAsync("/usr/bin/stat", ["-f", "%Sf", ...batch], {
        encoding: "utf8",
        env: environment,
        maxBuffer: 1024 * 1024,
        timeout: 10_000,
        windowsHide: true,
      }),
      Promise.all(
        batch.map((absolutePath) =>
          execFileAsync("/usr/bin/xattr", [absolutePath], {
            encoding: "utf8",
            env: environment,
            maxBuffer: 1024 * 1024,
            timeout: 10_000,
            windowsHide: true,
          }),
        ),
      ),
    ]);
    const observedFlags = flags.trimEnd().split("\n");
    const nonBenignAttributes = attributeResults.flatMap(({ stdout }) =>
      stdout
        .split("\n")
        .map((name) => name.trim())
        .filter((name) => name.length > 0 && !BENIGN_LOCAL_XATTRS.has(name)),
    );
    if (
      observedFlags.length !== batch.length ||
      observedFlags.some((value) => value.trim() !== "-") ||
      nonBenignAttributes.length > 0
    ) {
      throw new Error("A repository input has dataless, offline, or provider metadata");
    }
  }
}

async function samplePreparedPhysicalInput(prepared: PreparedLocalPhysicalInput): Promise<void> {
  const before = prepared.metadata;
  if (!before?.isFile()) return;
  const handle = await open(prepared.input.absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameFile(before, opened);
    if (opened.size > 0n) {
      const first = Buffer.allocUnsafe(1);
      const last = Buffer.allocUnsafe(1);
      const firstRead = await handle.read(first, 0, 1, 0);
      const lastRead = await handle.read(last, 0, 1, Number(opened.size - 1n));
      if (firstRead.bytesRead !== 1 || lastRead.bytesRead !== 1) {
        throw new Error("A repository input could not be physically sampled");
      }
    }
    assertSameFile(opened, await handle.stat({ bigint: true }));
  } finally {
    await handle.close();
  }
}

export async function assertLocalPhysicalInventory(
  inputs: readonly LocalPhysicalInventoryInput[],
  options: { readonly sampleBytes?: boolean } = {},
): Promise<string> {
  if (inputs.length === 0 || inputs.length > MAX_PHYSICAL_INPUT_COUNT) {
    throw new Error("The physical-locality inventory is empty or exceeds its bound");
  }
  const ordered = [...inputs].sort((left, right) => left.logicalId.localeCompare(right.logicalId));
  if (
    ordered.some((entry, index) => index > 0 && entry.logicalId === ordered[index - 1]?.logicalId)
  ) {
    throw new Error("The physical-locality inventory contains a duplicate logical input");
  }
  const prepared: PreparedLocalPhysicalInput[] = [];
  for (let index = 0; index < ordered.length; index += PHYSICAL_INSPECTION_CONCURRENCY) {
    prepared.push(
      ...(await Promise.all(
        ordered
          .slice(index, index + PHYSICAL_INSPECTION_CONCURRENCY)
          .map((entry) => prepareLocalPhysicalInput(entry)),
      )),
    );
  }
  await assertDarwinPhysicalMetadata(prepared);
  if (options.sampleBytes !== false) {
    for (let index = 0; index < prepared.length; index += PHYSICAL_INSPECTION_CONCURRENCY) {
      await Promise.all(
        prepared
          .slice(index, index + PHYSICAL_INSPECTION_CONCURRENCY)
          .map((entry) => samplePreparedPhysicalInput(entry)),
      );
    }
  }
  return canonicalRecordSha256(prepared.map((entry) => entry.record) as unknown as JsonValue);
}

function assertAcceptableLogicalPath(pathname: string, label: string): void {
  if (!isAbsolute(pathname) || pathname.includes("\0")) {
    throw new Error(`${label} must be an absolute local path`);
  }
  if (isSynchronizedLogicalPath(pathname)) {
    throw new Error(`${label} traverses a synchronized or archived execution boundary`);
  }
}

function assertCanonicalLexicalPath(pathname: string, resolvedPath: string, label: string): void {
  if (resolve(pathname) !== resolvedPath) {
    throw new Error(`${label} traverses a symbolic-link or alias boundary`);
  }
}

function hashDomain(domain: string, fields: readonly (string | number | bigint)[]): string {
  const hash = createHash("sha256");
  hash.update(domain, "utf8");
  for (const field of fields) {
    const encoded = Buffer.from(String(field), "utf8");
    const length = Buffer.allocUnsafe(8);
    length.writeBigUInt64BE(BigInt(encoded.byteLength));
    hash.update(length);
    hash.update(encoded);
  }
  return hash.digest("hex");
}

function rootIdentityFromStats(resolvedRoot: string, stats: BigIntStats): RootIdentity {
  return {
    physicalIdentitySha256: hashDomain("agng/continuity/root-physical/v1", [
      stats.dev,
      stats.ino,
      stats.uid,
    ]),
    resolvedRootSha256: hashDomain("agng/continuity/root-resolved/v1", [resolvedRoot]),
  };
}

async function inspectRootIdentity(
  rootInput: string,
): Promise<{ root: string; identity: RootIdentity }> {
  const resolvedRoot = await realpath(rootInput);
  const metadata = await lstat(resolvedRoot, { bigint: true });
  if (!metadata.isDirectory() || metadata.isSymbolicLink()) {
    throw new Error("The Git top level is not a real directory");
  }
  return { root: resolvedRoot, identity: rootIdentityFromStats(resolvedRoot, metadata) };
}

async function runGit(
  gitExecutable: string,
  workingDirectory: string,
  arguments_: readonly string[],
): Promise<string> {
  const { stdout } = await execFileAsync(
    gitExecutable,
    [
      "--no-optional-locks",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "submodule.recurse=false",
      "-c",
      "protocol.file.allow=never",
      "-C",
      workingDirectory,
      ...arguments_,
    ],
    {
      encoding: "utf8",
      env: {
        HOME: "/var/empty",
        PATH: "/usr/bin:/bin",
        XDG_CONFIG_HOME: "/var/empty",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_CONFIG_SYSTEM: "/dev/null",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        LANG: "C",
        LC_ALL: "C",
      },
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      timeout: 30_000,
      windowsHide: true,
    },
  );
  return stdout;
}

function oneLineGitValue(output: string, label: string): string {
  const value = output.endsWith("\n") ? output.slice(0, -1) : output;
  if (value.length === 0 || value.includes("\n") || value.includes("\r") || value.includes("\0")) {
    throw new Error(`Git returned an invalid ${label}`);
  }
  return value;
}

async function readStableRegularFile(
  absolutePath: string,
  maximumBytes: number,
  missingAllowed = false,
): Promise<Buffer | undefined> {
  let before: BigIntStats;
  try {
    before = await lstat(absolutePath, { bigint: true });
  } catch (error) {
    if (missingAllowed && isErrno(error, "ENOENT")) return undefined;
    throw error;
  }
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.size < 1n ||
    before.size > BigInt(maximumBytes) ||
    before.uid !== BigInt(typeof process.getuid === "function" ? process.getuid() : -1) ||
    (before.mode & 0o022n) !== 0n
  ) {
    throw new Error("A repository control record is not a bounded regular file");
  }
  const handle = await open(absolutePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await handle.stat({ bigint: true });
    assertSameFile(before, opened);
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    assertSameFile(opened, after);
    if (BigInt(bytes.byteLength) !== after.size) {
      throw new Error("A repository control record changed while being read");
    }
    return bytes;
  } finally {
    await handle.close();
  }
}

const FORBIDDEN_UNTRACKED_COMPONENTS = new Set([
  ".aen",
  ".env",
  "backups",
  "credentials",
  "data",
  "keys",
  "normalized",
  "private-keys",
  "prover-traces",
  "secrets",
  "snapshots",
  "state",
  "var",
  "wallet",
  "wallets",
  "wal",
  "witnesses",
]);

function assertPublicUntrackedPath(
  relativePath: string,
  allowedPublicInputs: ReadonlySet<string>,
): void {
  if (
    relativePath.length === 0 ||
    isAbsolute(relativePath) ||
    relativePath.includes("\0") ||
    relativePath.split("/").some((component) => component === "..")
  ) {
    throw new Error("Git returned an invalid untracked path");
  }
  const normalized = relativePath.normalize("NFKC").toLocaleLowerCase("en-US");
  const components = normalized.split("/");
  if (
    !allowedPublicInputs.has(relativePath) ||
    components.some(
      (component) =>
        FORBIDDEN_UNTRACKED_COMPONENTS.has(component) ||
        (component.startsWith(".env.") && component !== ".env.example"),
    )
  ) {
    throw new Error("An untracked path is outside the public-source continuity allowlist");
  }
}

const SENSITIVE_PUBLIC_BYTE_PATTERNS = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u,
  /(?:^|[^A-Za-z0-9])sk-[A-Za-z0-9_-]{20,}/u,
  /(?:^|[^A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{20,}/u,
  /(?:^|[^A-Za-z0-9])sl\.[A-Za-z0-9_-]{20,}/u,
  /(?:password|secret|token|private[_-]?key)\s*[=:]\s*["']?[A-Za-z0-9+/_-]{20,}/iu,
];

function assertNoSensitivePublicBytes(label: string, bytes: Uint8Array | string): void {
  const text = typeof bytes === "string" ? bytes : Buffer.from(bytes).toString("utf8");
  if (SENSITIVE_PUBLIC_BYTE_PATTERNS.some((pattern) => pattern.test(text))) {
    throw new Error(`${label} contains a prohibited sensitive-value shape`);
  }
}

function parseNulPathInventory(output: string, label: string): string[] {
  if (!output.endsWith("\0") && output.length !== 0) {
    throw new Error(`Git returned an incomplete ${label}`);
  }
  const entries = output.split("\0").filter(Boolean).sort();
  if (entries.length > MAX_PHYSICAL_INPUT_COUNT - 1) {
    throw new Error(`Git returned an oversized ${label}`);
  }
  return entries;
}

async function inspectExactPublicInputInventory(
  gitExecutable: string,
  root: string,
  allowedPublicInputs: ReadonlySet<string>,
): Promise<{ readonly tracked: readonly string[]; readonly untracked: readonly string[] }> {
  const [trackedOutput, untrackedOutput] = await Promise.all([
    runGit(gitExecutable, root, ["ls-files", "--cached", "-z", "--"]),
    runGit(gitExecutable, root, ["ls-files", "--others", "--exclude-standard", "-z", "--"]),
  ]);
  const tracked = parseNulPathInventory(trackedOutput, "tracked public-input inventory");
  const untracked = parseNulPathInventory(untrackedOutput, "untracked public-input inventory");
  const observed = new Set([...tracked, ...untracked]);
  if (
    observed.size !== tracked.length + untracked.length ||
    observed.size !== allowedPublicInputs.size ||
    [...observed].some((relativePath) => !allowedPublicInputs.has(relativePath)) ||
    [...allowedPublicInputs].some((relativePath) => !observed.has(relativePath))
  ) {
    throw new Error("The Git input inventory does not equal the exact public-input manifest");
  }
  return { tracked, untracked };
}

async function captureRepositoryPhysicalLocality(
  gitExecutable: string,
  root: string,
  allowedPublicInputs: ReadonlySet<string>,
  sampleBytes = true,
): Promise<string> {
  const [{ tracked, untracked }, stagedDeletedOutput, unstagedDeletedOutput] = await Promise.all([
    inspectExactPublicInputInventory(gitExecutable, root, allowedPublicInputs),
    runGit(gitExecutable, root, ["diff", "--cached", "--name-only", "--diff-filter=D", "-z", "--"]),
    runGit(gitExecutable, root, ["diff", "--name-only", "--diff-filter=D", "-z", "--"]),
  ]);
  const stagedDeleted = parseNulPathInventory(
    stagedDeletedOutput,
    "staged-deletion physical-input inventory",
  );
  const unstagedDeleted = parseNulPathInventory(
    unstagedDeletedOutput,
    "unstaged-deletion physical-input inventory",
  );
  const trackedSet = new Set(tracked);
  const explicitDeletionSet = new Set([...stagedDeleted, ...unstagedDeleted]);
  if ([...explicitDeletionSet].some((relativePath) => !trackedSet.has(relativePath))) {
    throw new Error("Git returned a deletion outside its tracked inventory");
  }
  const inputs: LocalPhysicalInventoryInput[] = [{ absolutePath: root, logicalId: "ROOT" }];
  for (const relativePath of tracked) {
    if (
      relativePath.length === 0 ||
      isAbsolute(relativePath) ||
      relativePath.includes("\0") ||
      relativePath.split("/").some((component) => component === "..")
    ) {
      throw new Error("Git returned an invalid tracked physical-input path");
    }
    const absolutePath = join(root, relativePath);
    assertPathIsWithinRoot(root, absolutePath);
    inputs.push({
      absolutePath,
      logicalId: `TRACKED:${relativePath}`,
      missingAllowed: explicitDeletionSet.has(relativePath),
    });
  }
  for (const relativePath of untracked) {
    if (trackedSet.has(relativePath)) {
      throw new Error("Git returned an input as both tracked and untracked");
    }
    assertPublicUntrackedPath(relativePath, allowedPublicInputs);
    const absolutePath = join(root, relativePath);
    assertPathIsWithinRoot(root, absolutePath);
    inputs.push({ absolutePath, logicalId: `UNTRACKED:${relativePath}` });
  }
  return assertLocalPhysicalInventory(inputs, { sampleBytes });
}

async function captureDirtySourceIdentity(
  gitExecutable: string,
  root: string,
  allowedPublicInputs: ReadonlySet<string>,
): Promise<{
  readonly statusSha256: string;
  readonly stagedPatchSha256: string;
  readonly unstagedPatchSha256: string;
  readonly untrackedManifestSha256: string;
  readonly combinedSha256: string;
}> {
  const { untracked } = await inspectExactPublicInputInventory(
    gitExecutable,
    root,
    allowedPublicInputs,
  );
  const [status, stagedPatch, unstagedPatch] = await Promise.all([
    runGit(gitExecutable, root, [
      "status",
      "--porcelain=v2",
      "--branch",
      "--untracked-files=all",
      "-z",
    ]),
    runGit(gitExecutable, root, [
      "diff",
      "--cached",
      "--binary",
      "--full-index",
      "--no-ext-diff",
      "--no-textconv",
      "--",
    ]),
    runGit(gitExecutable, root, [
      "diff",
      "--binary",
      "--full-index",
      "--no-ext-diff",
      "--no-textconv",
      "--",
    ]),
  ]);
  assertNoSensitivePublicBytes("The staged public-source patch", stagedPatch);
  assertNoSensitivePublicBytes("The unstaged public-source patch", unstagedPatch);
  const untrackedEntries: Array<{ pathSha256: string; contentSha256: string }> = [];
  for (const relativePath of untracked) {
    assertPublicUntrackedPath(relativePath, allowedPublicInputs);
    assertNoSensitivePublicBytes("An allowlisted untracked source path", relativePath);
    const absolutePath = join(root, relativePath);
    assertPathIsWithinRoot(root, absolutePath);
    const bytes = await readStableRegularFile(absolutePath, MAX_GIT_OUTPUT_BYTES);
    if (!bytes) throw new Error("An allowlisted untracked source disappeared");
    assertNoSensitivePublicBytes("An allowlisted untracked source", bytes);
    untrackedEntries.push({
      pathSha256: hashDomain("agng/continuity/untracked-path/v1", [relativePath]),
      contentSha256: sha256Hex(bytes),
    });
  }
  const statusSha256 = hashDomain("agng/continuity/git-status/v2", [status]);
  const stagedPatchSha256 = sha256Hex(Buffer.from(stagedPatch, "utf8"));
  const unstagedPatchSha256 = sha256Hex(Buffer.from(unstagedPatch, "utf8"));
  const untrackedManifestSha256 = canonicalRecordSha256(untrackedEntries);
  return {
    statusSha256,
    stagedPatchSha256,
    unstagedPatchSha256,
    untrackedManifestSha256,
    combinedSha256: canonicalRecordSha256({
      stagedPatchSha256,
      statusSha256,
      unstagedPatchSha256,
      untrackedManifestSha256,
    }),
  };
}

function assertSameFile(left: BigIntStats, right: BigIntStats): void {
  if (
    left.dev !== right.dev ||
    left.ino !== right.ino ||
    left.size !== right.size ||
    left.mtimeNs !== right.mtimeNs ||
    left.ctimeNs !== right.ctimeNs ||
    left.uid !== right.uid ||
    left.mode !== right.mode
  ) {
    throw new Error("A repository control record changed while being inspected");
  }
}

async function readExactProjectMarker(root: string): Promise<ProjectIdentity> {
  const markerDirectory = join(root, ".agng");
  const directoryMetadata = await lstat(markerDirectory, { bigint: true });
  if (!directoryMetadata.isDirectory() || directoryMetadata.isSymbolicLink()) {
    throw new Error("The exact project-marker directory is unavailable");
  }
  const bytes = await readStableRegularFile(
    join(root, PROJECT_MARKER_RELATIVE_PATH),
    MAX_MARKER_BYTES,
  );
  if (!bytes) throw new Error("The exact project marker is unavailable");
  const text = bytes.toString("utf8");
  if (!text.endsWith("\n") || text.includes("\r") || text.includes("\0")) {
    throw new Error("The exact project marker has an invalid encoding");
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(text) as unknown;
  } catch {
    throw new Error("The exact project marker is not valid JSON");
  }
  const project = ProjectIdentitySchema.parse(candidate);
  const expected = `${JSON.stringify(project, null, 2)}\n`;
  if (text !== expected) {
    throw new Error("The exact project marker is not in its required encoding");
  }
  return project;
}

async function readExactPublicInputManifest(
  root: string,
  projectId: string,
): Promise<{
  readonly manifest: PublicInputManifest;
  readonly sha256: string;
  readonly allowedPaths: ReadonlySet<string>;
}> {
  const bytes = await readStableRegularFile(
    join(root, PUBLIC_INPUT_MANIFEST_RELATIVE_PATH),
    4 * 1024 * 1024,
  );
  if (!bytes) throw new Error("The exact public-input manifest is unavailable");
  const text = bytes.toString("utf8");
  if (!text.endsWith("\n") || text.includes("\r") || text.includes("\0")) {
    throw new Error("The public-input manifest has an invalid encoding");
  }
  let candidate: unknown;
  try {
    candidate = JSON.parse(text) as unknown;
  } catch {
    throw new Error("The public-input manifest is not valid JSON");
  }
  const manifest = PublicInputManifestSchema.parse(candidate);
  if (manifest.projectId !== projectId || text !== `${JSON.stringify(manifest, null, 2)}\n`) {
    throw new Error("The public-input manifest does not bind this project in exact encoding");
  }
  return {
    manifest,
    sha256: sha256Hex(bytes),
    allowedPaths: new Set(manifest.entries.map((entry) => entry.path)),
  };
}

function parseWorktreeRecords(output: string): GitWorktreeRecord[] {
  if (!output.endsWith("\0\0")) {
    throw new Error("Git returned an incomplete worktree inventory");
  }
  const records: GitWorktreeRecord[] = [];
  for (const rawRecord of output.slice(0, -2).split("\0\0")) {
    const fields = rawRecord.split("\0");
    const worktree = fields.find((field) => field.startsWith("worktree "))?.slice(9);
    const head = fields.find((field) => field.startsWith("HEAD "))?.slice(5);
    const branchRef = fields.find((field) => field.startsWith("branch "))?.slice(7);
    const detached = fields.includes("detached");
    if (
      !worktree ||
      !isAbsolute(worktree) ||
      worktree.includes("\0") ||
      !head ||
      !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head) ||
      (!branchRef && !detached)
    ) {
      throw new Error("Git returned an invalid worktree inventory");
    }
    const branch = branchRef?.startsWith("refs/heads/")
      ? branchRef.slice("refs/heads/".length)
      : detached
        ? "DETACHED"
        : branchRef;
    if (!branch) throw new Error("Git returned an invalid worktree branch");
    records.push({ root: worktree, head, branch });
  }
  if (records.length === 0 || records.length > 128) {
    throw new Error("Git returned an invalid worktree count");
  }
  return records;
}

async function inspectIncompleteGitOperations(
  gitExecutable: string,
  root: string,
): Promise<string[]> {
  const absoluteGitDirectory = oneLineGitValue(
    await runGit(gitExecutable, root, ["rev-parse", "--absolute-git-dir"]),
    "absolute Git directory",
  );
  if (!isAbsolute(absoluteGitDirectory)) {
    throw new Error("Git returned a non-absolute control directory");
  }
  const candidates = [
    ["AM_HEAD", "AM"],
    ["BISECT_LOG", "BISECT"],
    ["CHERRY_PICK_HEAD", "CHERRY_PICK"],
    ["MERGE_HEAD", "MERGE"],
    ["REBASE_HEAD", "REBASE"],
    ["REVERT_HEAD", "REVERT"],
    ["rebase-apply", "REBASE_APPLY"],
    ["rebase-merge", "REBASE_MERGE"],
    ["sequencer", "SEQUENCER"],
  ] as const;
  const active: string[] = [];
  for (const [relativePath, label] of candidates) {
    try {
      await lstat(join(absoluteGitDirectory, relativePath));
      active.push(label);
    } catch (error) {
      if (!isErrno(error, "ENOENT")) throw error;
    }
  }
  return active;
}

function assertPathIsWithinRoot(root: string, candidate: string): void {
  const pathFromRoot = relative(root, candidate);
  if (pathFromRoot === "" || pathFromRoot === ".." || pathFromRoot.startsWith(`..${sep}`)) {
    throw new Error("The repository-relative control path escaped the Git root");
  }
}

export async function resolveRepositorySnapshot(
  options: ResolveRepositorySnapshotOptions = {},
): Promise<RepositorySnapshot> {
  const expectedLocalityEvidenceSha256 = options.expectedLocalityEvidenceSha256;
  if (
    expectedLocalityEvidenceSha256 !== undefined &&
    !/^[a-f0-9]{64}$/u.test(expectedLocalityEvidenceSha256)
  ) {
    throw new Error("The expected locality-evidence identity is invalid");
  }
  const startDirectory = resolve(options.startDirectory ?? process.cwd());
  const logicalPwd = options.logicalPwd ?? process.env.PWD ?? startDirectory;
  assertAcceptableLogicalPath(startDirectory, "The starting directory");
  assertAcceptableLogicalPath(logicalPwd, "The logical working directory");

  const [resolvedStart, resolvedLogicalPwd] = await Promise.all([
    realpath(startDirectory),
    realpath(logicalPwd),
  ]);
  if (resolvedStart !== resolvedLogicalPwd) {
    throw new Error("The logical working directory does not identify the starting directory");
  }
  assertCanonicalLexicalPath(startDirectory, resolvedStart, "The starting directory");
  assertCanonicalLexicalPath(logicalPwd, resolvedLogicalPwd, "The logical working directory");

  const gitExecutable = options.gitExecutable ?? GIT;
  const reportedRoot = oneLineGitValue(
    await runGit(gitExecutable, resolvedStart, ["rev-parse", "--show-toplevel"]),
    "top level",
  );
  if (!isAbsolute(reportedRoot)) throw new Error("Git returned a non-absolute top level");
  const inspectedRoot = await inspectRootIdentity(reportedRoot);
  assertCanonicalLexicalPath(reportedRoot, inspectedRoot.root, "The Git top level");
  assertAcceptableLogicalPath(inspectedRoot.root, "The resolved Git top level");
  await assertLocalPhysicalStorage(inspectedRoot.root);
  const project = await readExactProjectMarker(inspectedRoot.root);
  const publicInputManifest = await readExactPublicInputManifest(
    inspectedRoot.root,
    project.projectId,
  );

  const [headOutput, treeOutput, branchOutput, worktreeOutput, lockfileBytes, dirtyIdentity] =
    await Promise.all([
      runGit(gitExecutable, inspectedRoot.root, ["rev-parse", "--verify", "HEAD^{commit}"]),
      runGit(gitExecutable, inspectedRoot.root, ["rev-parse", "--verify", "HEAD^{tree}"]),
      runGit(gitExecutable, inspectedRoot.root, ["symbolic-ref", "--short", "-q", "HEAD"]).catch(
        (error: unknown) => {
          if (
            typeof error === "object" &&
            error !== null &&
            "code" in error &&
            (error as { code?: unknown }).code === 1
          ) {
            return "DETACHED\n";
          }
          throw error;
        },
      ),
      runGit(gitExecutable, inspectedRoot.root, ["worktree", "list", "--porcelain", "-z"]),
      readStableRegularFile(join(inspectedRoot.root, "pnpm-lock.yaml"), MAX_GIT_OUTPUT_BYTES),
      captureDirtySourceIdentity(
        gitExecutable,
        inspectedRoot.root,
        publicInputManifest.allowedPaths,
      ),
    ]);

  const head = oneLineGitValue(headOutput, "HEAD");
  const tree = oneLineGitValue(treeOutput, "tree");
  const branch = oneLineGitValue(branchOutput, "branch");
  if (
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(head) ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/u.test(tree)
  ) {
    throw new Error("Git returned an invalid object identity");
  }
  if (!lockfileBytes) throw new Error("The repository lockfile is unavailable");
  const dirtyStateSha256 = dirtyIdentity.combinedSha256;
  const lockfileSha256 = sha256Hex(lockfileBytes);
  const localityEvidenceSha256 = await captureRepositoryPhysicalLocality(
    gitExecutable,
    inspectedRoot.root,
    publicInputManifest.allowedPaths,
    expectedLocalityEvidenceSha256 === undefined,
  );
  if (
    expectedLocalityEvidenceSha256 !== undefined &&
    localityEvidenceSha256 !== expectedLocalityEvidenceSha256
  ) {
    throw new Error("The repository physical-locality evidence changed at point of use");
  }
  const worktreeRecords = parseWorktreeRecords(worktreeOutput);
  const worktrees: RepositoryWorktreeSnapshot[] = [];
  for (const record of worktreeRecords) {
    assertAcceptableLogicalPath(record.root, "A raw Git worktree path");
    const inspected = await inspectRootIdentity(record.root);
    assertCanonicalLexicalPath(record.root, inspected.root, "A raw Git worktree path");
    await assertLocalPhysicalStorage(inspected.root);
    const worktreeProject = await readExactProjectMarker(inspected.root);
    const worktreePublicInputManifest = await readExactPublicInputManifest(
      inspected.root,
      worktreeProject.projectId,
    );
    if (
      worktreeProject.projectId !== project.projectId ||
      worktreePublicInputManifest.sha256 !== publicInputManifest.sha256
    ) {
      throw new Error("A linked worktree does not share the exact public-input manifest");
    }
    const worktreeDirtyIdentity = await captureDirtySourceIdentity(
      gitExecutable,
      inspected.root,
      worktreePublicInputManifest.allowedPaths,
    );
    const worktreeLocalityEvidenceSha256 =
      inspected.root === inspectedRoot.root
        ? localityEvidenceSha256
        : await captureRepositoryPhysicalLocality(
            gitExecutable,
            inspected.root,
            worktreePublicInputManifest.allowedPaths,
          );
    worktrees.push({
      root: inspected.root,
      rootIdentity: inspected.identity,
      head: record.head,
      branch: record.branch,
      dirtyStateSha256: worktreeDirtyIdentity.combinedSha256,
      localityEvidenceSha256: worktreeLocalityEvidenceSha256,
      synchronizedLogicalPath: isSynchronizedLogicalPath(record.root),
    });
  }

  const incompleteGitOperations = await inspectIncompleteGitOperations(
    gitExecutable,
    inspectedRoot.root,
  );
  const publicSourceStateSha256 = canonicalRecordSha256({
    branch,
    dirtyStateSha256,
    head,
    lockfileSha256,
    localityEvidenceSha256,
    projectId: project.projectId,
    publicInputManifestSha256: publicInputManifest.sha256,
    stagedPatchSha256: dirtyIdentity.stagedPatchSha256,
    tree,
    unstagedPatchSha256: dirtyIdentity.unstagedPatchSha256,
    untrackedManifestSha256: dirtyIdentity.untrackedManifestSha256,
  });
  const sourceSnapshotSha256 = canonicalRecordSha256({
    incompleteGitOperations,
    projectId: project.projectId,
    publicSourceStateSha256,
    worktrees: worktrees.map((worktree) => ({
      branch: worktree.branch,
      dirtyStateSha256: worktree.dirtyStateSha256,
      head: worktree.head,
      localityEvidenceSha256: worktree.localityEvidenceSha256,
      synchronizedLogicalPath: worktree.synchronizedLogicalPath,
    })),
  });

  const [
    rootAgainOutput,
    headAgain,
    treeAgain,
    branchAgain,
    worktreeOutputAgain,
    lockfileAgain,
    dirtyAgain,
  ] = await Promise.all([
    runGit(gitExecutable, inspectedRoot.root, ["rev-parse", "--show-toplevel"]),
    runGit(gitExecutable, inspectedRoot.root, ["rev-parse", "--verify", "HEAD^{commit}"]),
    runGit(gitExecutable, inspectedRoot.root, ["rev-parse", "--verify", "HEAD^{tree}"]),
    runGit(gitExecutable, inspectedRoot.root, ["symbolic-ref", "--short", "-q", "HEAD"]).catch(
      (error: unknown) => {
        if (
          typeof error === "object" &&
          error !== null &&
          "code" in error &&
          (error as { code?: unknown }).code === 1
        ) {
          return "DETACHED\n";
        }
        throw error;
      },
    ),
    runGit(gitExecutable, inspectedRoot.root, ["worktree", "list", "--porcelain", "-z"]),
    readStableRegularFile(join(inspectedRoot.root, "pnpm-lock.yaml"), MAX_GIT_OUTPUT_BYTES),
    captureDirtySourceIdentity(gitExecutable, inspectedRoot.root, publicInputManifest.allowedPaths),
  ]);
  const reportedRootAgain = oneLineGitValue(rootAgainOutput, "second top level");
  const inspectedRootAgain = await inspectRootIdentity(reportedRootAgain);
  assertCanonicalLexicalPath(
    reportedRootAgain,
    inspectedRootAgain.root,
    "The second Git top level",
  );
  await assertLocalPhysicalStorage(inspectedRootAgain.root);
  const projectAgain = await readExactProjectMarker(inspectedRootAgain.root);
  const publicInputManifestAgain = await readExactPublicInputManifest(
    inspectedRootAgain.root,
    projectAgain.projectId,
  );
  const localityEvidenceAgain = await captureRepositoryPhysicalLocality(
    gitExecutable,
    inspectedRootAgain.root,
    publicInputManifestAgain.allowedPaths,
    expectedLocalityEvidenceSha256 === undefined,
  );
  const incompleteAgain = await inspectIncompleteGitOperations(gitExecutable, inspectedRoot.root);
  const worktreeRecordsAgain = parseWorktreeRecords(worktreeOutputAgain);
  if (
    oneLineGitValue(headAgain, "second HEAD") !== head ||
    oneLineGitValue(treeAgain, "second tree") !== tree ||
    oneLineGitValue(branchAgain, "second branch") !== branch ||
    dirtyAgain.combinedSha256 !== dirtyIdentity.combinedSha256 ||
    localityEvidenceAgain !== localityEvidenceSha256 ||
    publicInputManifestAgain.sha256 !== publicInputManifest.sha256 ||
    !lockfileAgain ||
    sha256Hex(lockfileAgain) !== lockfileSha256 ||
    canonicalRecordSha256(incompleteAgain) !== canonicalRecordSha256(incompleteGitOperations) ||
    canonicalRecordSha256(worktreeRecordsAgain as unknown as JsonValue) !==
      canonicalRecordSha256(worktreeRecords as unknown as JsonValue) ||
    inspectedRootAgain.root !== inspectedRoot.root ||
    inspectedRootAgain.identity.physicalIdentitySha256 !==
      inspectedRoot.identity.physicalIdentitySha256 ||
    inspectedRootAgain.identity.resolvedRootSha256 !== inspectedRoot.identity.resolvedRootSha256 ||
    projectAgain.projectId !== project.projectId
  ) {
    throw new Error("The repository changed during the bounded continuity snapshot");
  }
  for (let index = 0; index < worktreeRecordsAgain.length; index += 1) {
    const first = worktrees[index];
    const secondRecord = worktreeRecordsAgain[index];
    if (!first || !secondRecord) {
      throw new Error("The worktree inventory changed during the continuity snapshot");
    }
    assertAcceptableLogicalPath(secondRecord.root, "A second raw Git worktree path");
    const secondInspected = await inspectRootIdentity(secondRecord.root);
    assertCanonicalLexicalPath(
      secondRecord.root,
      secondInspected.root,
      "A second raw Git worktree path",
    );
    await assertLocalPhysicalStorage(secondInspected.root);
    const secondProject = await readExactProjectMarker(secondInspected.root);
    const secondPublicInputManifest = await readExactPublicInputManifest(
      secondInspected.root,
      secondProject.projectId,
    );
    if (
      secondProject.projectId !== project.projectId ||
      secondPublicInputManifest.sha256 !== publicInputManifest.sha256
    ) {
      throw new Error("A second linked worktree manifest changed during the snapshot");
    }
    const secondDirty = await captureDirtySourceIdentity(
      gitExecutable,
      secondInspected.root,
      secondPublicInputManifest.allowedPaths,
    );
    const secondLocalityEvidenceSha256 =
      secondInspected.root === inspectedRootAgain.root
        ? localityEvidenceAgain
        : await captureRepositoryPhysicalLocality(
            gitExecutable,
            secondInspected.root,
            secondPublicInputManifest.allowedPaths,
          );
    if (
      secondDirty.combinedSha256 !== first.dirtyStateSha256 ||
      secondLocalityEvidenceSha256 !== first.localityEvidenceSha256 ||
      secondRecord.head !== first.head ||
      secondRecord.branch !== first.branch ||
      secondInspected.identity.physicalIdentitySha256 !==
        first.rootIdentity.physicalIdentitySha256 ||
      secondInspected.identity.resolvedRootSha256 !== first.rootIdentity.resolvedRootSha256
    ) {
      throw new Error("A worktree changed during the bounded continuity snapshot");
    }
  }

  return {
    project,
    root: inspectedRoot.root,
    logicalPwd,
    rootIdentity: inspectedRoot.identity,
    head,
    tree,
    branch,
    dirtyStateSha256,
    publicSourceStateSha256,
    localityEvidenceSha256,
    lockfileSha256,
    buildIdentitySha256: null,
    sourceSnapshotSha256,
    worktrees,
    incompleteGitOperations,
  };
}

export async function readPublicRelocationReceipt(
  snapshot: RepositorySnapshot,
  overridePath?: string,
): Promise<{ readonly receipt: PublicRelocationReceipt; readonly sha256: string } | undefined> {
  const absolutePath = overridePath
    ? resolve(overridePath)
    : join(snapshot.root, PUBLIC_RELOCATION_RECEIPT_RELATIVE_PATH);
  assertPathIsWithinRoot(snapshot.root, absolutePath);
  const resolvedControlPath = await realpath(absolutePath).catch((error: unknown) => {
    if (isErrno(error, "ENOENT")) return undefined;
    throw error;
  });
  if (resolvedControlPath === undefined) return undefined;
  assertCanonicalLexicalPath(absolutePath, resolvedControlPath, "The public relocation receipt");
  const bytes = await readStableRegularFile(absolutePath, MAX_PUBLIC_RECEIPT_BYTES, true);
  if (!bytes) return undefined;
  const receipt = parseCanonicalRecord(bytes, PublicRelocationReceiptSchema);
  if (receipt.projectId !== snapshot.project.projectId) {
    throw new Error("The public relocation receipt belongs to a different project");
  }
  return { receipt, sha256: sha256Hex(bytes) };
}

export async function readPublicCheckpoint(
  snapshot: RepositorySnapshot,
  relocation: { readonly receipt: PublicRelocationReceipt; readonly sha256: string },
): Promise<{ readonly checkpoint: PublicCheckpoint; readonly sha256: string }> {
  const absolutePath = join(snapshot.root, PUBLIC_CHECKPOINT_RELATIVE_PATH);
  const resolvedControlPath = await realpath(absolutePath);
  assertCanonicalLexicalPath(absolutePath, resolvedControlPath, "The public checkpoint");
  const bytes = await readStableRegularFile(absolutePath, MAX_PUBLIC_RECEIPT_BYTES);
  if (!bytes) throw new Error("The public checkpoint is unavailable");
  const checkpoint = parseCanonicalRecord(bytes, PublicCheckpointSchema);
  if (
    checkpoint.projectId !== snapshot.project.projectId ||
    checkpoint.relocationReceiptSha256 !== relocation.sha256 ||
    checkpoint.recoveryRunId !== relocation.receipt.recoveryRunId ||
    checkpoint.recoveryGeneration !== relocation.receipt.recoveryGeneration ||
    checkpoint.repository.head !== relocation.receipt.repository.head ||
    checkpoint.repository.tree !== relocation.receipt.repository.tree ||
    checkpoint.repository.branch !== relocation.receipt.repository.branch ||
    checkpoint.repository.publicSourceStateSha256 !==
      relocation.receipt.repository.publicSourceStateSha256
  ) {
    throw new Error("The public checkpoint linkage is invalid");
  }
  return { checkpoint, sha256: sha256Hex(bytes) };
}
