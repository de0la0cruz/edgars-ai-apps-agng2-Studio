import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { chmod, lstat, mkdir, mkdtemp, open, readFile, realpath } from "node:fs/promises";
import { userInfo } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { promisify } from "node:util";

import type { JsonValue } from "@agng/cloud-contracts";
import { z } from "zod";

import { canonicalRecordBytes, sha256Hex } from "./canonical.js";
import { resolveRepositorySnapshot } from "./repository.js";
import { ProcessIdentitySchema, type ProcessIdentity } from "./schemas.js";

const MAX_PROBE_RECEIPT_BYTES = 4 * 1024;
const PROBE_TIMEOUT_MILLISECONDS = 2_000;
const execFileAsync = promisify(execFile);
const INITIAL_ARGUMENTS = Object.freeze({
  argv0: process.argv0,
  argv: Object.freeze([...process.argv]),
  execArgv: Object.freeze([...process.execArgv]),
});

const DarwinProcessProbeReceiptSchema = z
  .object({
    schemaVersion: z.literal("agng-aen-d1a-darwin-process-identity-v2"),
    kind: z.literal("agng.aen.d1a.darwin-process-identity.v2"),
    pid: z.number().int().positive(),
    parentPid: z.number().int().nonnegative(),
    effectiveUid: z.number().int().nonnegative(),
    realUid: z.number().int().nonnegative(),
    startedUnixSeconds: z.number().int().positive(),
    startedUnixMicroseconds: z.number().int().positive(),
    identitySha256: z.string().regex(/^[a-f0-9]{64}$/u),
    activationAuthority: z.literal("NONE"),
    executableAuthority: z.literal("NONE_OUTER_VERIFIER_REQUIRED"),
  })
  .strict()
  .superRefine((value, context) => {
    if (Math.floor(value.startedUnixMicroseconds / 1_000_000) !== value.startedUnixSeconds) {
      context.addIssue({ code: "custom", message: "The kernel start receipt is inconsistent" });
    }
  });

type ExactProcessResult = "EXACT" | "ABSENT" | "AMBIGUOUS";

export interface TrustedExactProcessVerifier {
  readonly kind: "agng.continuity.trusted-exact-process-verifier.v1";
}

interface TrustedVerifierImplementation {
  readonly binaryPath: string;
  readonly binarySha256: string;
}

const trustedVerifierImplementations = new WeakMap<
  TrustedExactProcessVerifier,
  TrustedVerifierImplementation
>();

function sha256(value: Buffer | string): string {
  return createHash("sha256").update(value).digest("hex");
}

async function readExactExecutable(
  binaryPathInput: string,
  expectedSha256: string,
): Promise<{ path: string; sha256: string }> {
  if (!isAbsolute(binaryPathInput) || !/^[a-f0-9]{64}$/u.test(expectedSha256)) {
    throw new Error("The trusted process-probe identity is invalid");
  }
  const binaryPath = resolve(binaryPathInput);
  if ((await realpath(binaryPath)) !== binaryPath) {
    throw new Error("The trusted process probe must use its canonical physical pathname");
  }
  const handle = await open(binaryPath, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const before = await handle.stat({ bigint: true });
    if (
      !before.isFile() ||
      before.isSymbolicLink() ||
      before.nlink !== 1n ||
      before.uid !== BigInt(userInfo().uid) ||
      Number(before.mode & 0o777n) !== 0o700
    ) {
      throw new Error("The trusted process probe must be an owner-only 0700 regular file");
    }
    const bytes = await handle.readFile();
    const after = await handle.stat({ bigint: true });
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs
    ) {
      throw new Error("The trusted process probe changed while it was inspected");
    }
    const observedSha256 = sha256Hex(bytes);
    if (observedSha256 !== expectedSha256) {
      throw new Error("The trusted process-probe digest does not match its pinned identity");
    }
    return { path: binaryPath, sha256: observedSha256 };
  } finally {
    await handle.close();
  }
}

async function currentOuterIdentity(): Promise<{
  readonly executableSha256: string;
  readonly argumentsSha256: string;
  readonly cwdSha256: string;
}> {
  const executablePath = await realpath(process.execPath);
  const executableHandle = await open(executablePath, constants.O_RDONLY | constants.O_NOFOLLOW);
  let executableSha256: string;
  try {
    const before = await executableHandle.stat({ bigint: true });
    if (!before.isFile() || before.isSymbolicLink() || before.nlink < 1n) {
      throw new Error("The coordinator executable identity is not a regular file");
    }
    const bytes = await executableHandle.readFile();
    const after = await executableHandle.stat({ bigint: true });
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs ||
      before.ctimeNs !== after.ctimeNs
    ) {
      throw new Error("The coordinator executable changed while it was inspected");
    }
    executableSha256 = sha256Hex(bytes);
  } finally {
    await executableHandle.close();
  }

  const physicalCwd = await realpath(process.cwd());
  const cwd = await lstat(physicalCwd, { bigint: true });
  if (!cwd.isDirectory() || cwd.isSymbolicLink()) {
    throw new Error("The coordinator cwd is not a physical directory");
  }
  const argumentsSha256 = sha256(canonicalRecordBytes(INITIAL_ARGUMENTS as unknown as JsonValue));
  const cwdSha256 = sha256(
    canonicalRecordBytes({
      path: physicalCwd,
      dev: cwd.dev.toString(10),
      ino: cwd.ino.toString(10),
    }),
  );
  return { executableSha256, argumentsSha256, cwdSha256 };
}

/**
 * Internal production factory. The package root intentionally does not export
 * this module; public callers cannot manufacture a verifier capability.
 */
async function createTrustedExactProcessVerifier(input: {
  readonly binaryPath: string;
  readonly binarySha256: string;
}): Promise<TrustedExactProcessVerifier> {
  if (process.platform !== "darwin") {
    throw new Error("Authoritative continuity process identity requires Darwin kinfo_proc");
  }
  const binary = await readExactExecutable(input.binaryPath, input.binarySha256);
  const capability: TrustedExactProcessVerifier = Object.freeze({
    kind: "agng.continuity.trusted-exact-process-verifier.v1",
  });
  trustedVerifierImplementations.set(capability, {
    binaryPath: binary.path,
    binarySha256: binary.sha256,
  });
  return capability;
}

async function fixedGoExecutable(): Promise<string> {
  for (const candidate of ["/opt/homebrew/bin/go", "/usr/local/bin/go"] as const) {
    try {
      const physical = await realpath(candidate);
      const metadata = await lstat(physical, { bigint: true });
      if (metadata.isFile() && !metadata.isSymbolicLink() && (metadata.mode & 0o022n) === 0n) {
        return physical;
      }
    } catch {
      // Ambient PATH is never consulted; continue to the next fixed installation root.
    }
  }
  throw new Error("A fixed local Go toolchain is unavailable for the Darwin process probe");
}

async function runSourceLockVerification(repoRoot: string): Promise<void> {
  await execFileAsync(
    process.execPath,
    [join(repoRoot, "aen/release/scripts/verify-source-lock.mjs")],
    {
      cwd: repoRoot,
      env: {
        HOME: "/var/empty",
        PATH: "/usr/bin:/bin",
        LANG: "C",
        LC_ALL: "C",
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_SYSTEM: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_NO_REPLACE_OBJECTS: "1",
        GIT_OPTIONAL_LOCKS: "0",
        GIT_TERMINAL_PROMPT: "0",
        TSX_DISABLE_CACHE: "1",
      },
      maxBuffer: 4 * 1024 * 1024,
      timeout: 60_000,
      windowsHide: true,
    },
  );
}

/**
 * Build the Darwin verifier twice from the source-lock-verified canonical
 * repository. This execute-mode preparation never runs during zero-write
 * audit, and no caller-supplied executable or digest becomes a trust root.
 */
export async function prepareRepositoryBoundExactProcessVerifier(): Promise<TrustedExactProcessVerifier> {
  if (process.platform !== "darwin") {
    throw new Error("Authoritative continuity process identity requires Darwin kinfo_proc");
  }
  const snapshot = await resolveRepositorySnapshot({
    startDirectory: process.cwd(),
    logicalPwd: process.cwd(),
  });
  const matchingRoots = snapshot.worktrees.filter(
    (worktree) =>
      worktree.root === snapshot.root &&
      worktree.head === snapshot.head &&
      worktree.rootIdentity.physicalIdentitySha256 ===
        snapshot.rootIdentity.physicalIdentitySha256 &&
      worktree.rootIdentity.resolvedRootSha256 === snapshot.rootIdentity.resolvedRootSha256,
  );
  if (
    matchingRoots.length !== 1 ||
    snapshot.worktrees.some((worktree) => worktree.synchronizedLogicalPath) ||
    snapshot.incompleteGitOperations.length !== 0
  ) {
    throw new Error("The process probe cannot be prepared from an ambiguous repository state");
  }
  await runSourceLockVerification(snapshot.root);

  const scratch = await mkdtemp("/private/tmp/agng-continuity-process-probe-");
  await chmod(scratch, 0o700);
  const cache = join(scratch, "go-cache");
  await mkdir(cache, { mode: 0o700 });
  const buildA = join(scratch, "aen-process-probe-a");
  const buildB = join(scratch, "aen-process-probe-b");
  const goExecutable = await fixedGoExecutable();
  const accountHome = userInfo().homedir;
  const buildEnvironment = {
    HOME: accountHome,
    PATH: "/usr/bin:/bin",
    LANG: "C",
    LC_ALL: "C",
    TMPDIR: scratch,
    GOCACHE: cache,
    GOMODCACHE: join(accountHome, "go/pkg/mod"),
    GOPROXY: "off",
    GOSUMDB: "off",
    GOENV: "off",
    GOWORK: "off",
    GOTOOLCHAIN: "local",
    GOFLAGS: "-mod=readonly",
    CGO_ENABLED: "0",
    SOURCE_DATE_EPOCH: "0",
  } as const;
  for (const output of [buildA, buildB]) {
    await execFileAsync(
      goExecutable,
      [
        "build",
        "-buildvcs=false",
        "-trimpath",
        "-ldflags=-buildid=",
        "-o",
        output,
        "./cmd/aen-process-probe",
      ],
      {
        cwd: join(snapshot.root, "aen/node"),
        env: buildEnvironment,
        maxBuffer: 4 * 1024 * 1024,
        timeout: 120_000,
        windowsHide: true,
      },
    );
    await chmod(output, 0o700);
  }
  const [bytesA, bytesB] = await Promise.all([readFile(buildA), readFile(buildB)]);
  if (!bytesA.equals(bytesB)) {
    throw new Error("The two source-locked Darwin process-probe builds differ");
  }
  await runSourceLockVerification(snapshot.root);
  const snapshotAfter = await resolveRepositorySnapshot({
    startDirectory: snapshot.root,
    logicalPwd: snapshot.root,
  });
  if (snapshotAfter.sourceSnapshotSha256 !== snapshot.sourceSnapshotSha256) {
    throw new Error("The repository changed while the trusted process probe was prepared");
  }
  return createTrustedExactProcessVerifier({
    binaryPath: buildA,
    binarySha256: sha256Hex(bytesA),
  });
}

async function runProbe(
  implementation: TrustedVerifierImplementation,
  expected: Pick<ProcessIdentity, "pid" | "parentPid" | "realUid" | "effectiveUid">,
): Promise<z.infer<typeof DarwinProcessProbeReceiptSchema> | undefined> {
  const verified = await readExactExecutable(
    implementation.binaryPath,
    implementation.binarySha256,
  );
  const executableHandle = await open(verified.path, constants.O_RDONLY | constants.O_NOFOLLOW);
  const opened = await executableHandle.stat({ bigint: true });
  if (!opened.isFile() || opened.nlink !== 1n || Number(opened.mode & 0o777n) !== 0o700) {
    await executableHandle.close();
    throw new Error("The trusted process probe changed before execution");
  }
  const openedBytes = await executableHandle.readFile();
  if (sha256Hex(openedBytes) !== implementation.binarySha256) {
    await executableHandle.close();
    throw new Error("The trusted process probe changed before execution");
  }
  const request = Buffer.from(
    `${JSON.stringify({
      schemaVersion: "agng-aen-d1a-process-probe-request-v2",
      pid: expected.pid,
      expectedParentPid: expected.parentPid,
      expectedEffectiveUid: expected.effectiveUid,
      expectedRealUid: expected.realUid,
    })}\n`,
    "utf8",
  );

  const result = await new Promise<{
    exitCode: number | null;
    stdout: Buffer;
    stderr: Buffer;
  }>((resolveResult, reject) => {
    const child = spawn("/dev/fd/3", [], {
      stdio: ["pipe", "pipe", "pipe", executableHandle.fd],
      env: {
        PATH: "/usr/bin:/bin",
        HOME: "/var/empty",
        LANG: "C",
        LC_ALL: "C",
        TMPDIR: "/private/tmp",
      },
      cwd: "/private/tmp",
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    const timeout = setTimeout(() => child.kill("SIGKILL"), PROBE_TIMEOUT_MILLISECONDS);
    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > MAX_PROBE_RECEIPT_BYTES) child.kill("SIGKILL");
      else stdout.push(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes > MAX_PROBE_RECEIPT_BYTES) child.kill("SIGKILL");
      else stderr.push(chunk);
    });
    child.once("close", (exitCode) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolveResult({ exitCode, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) });
    });
    child.stdin?.end(request);
  }).finally(async () => executableHandle.close());
  if (result.exitCode !== 0) return undefined;
  if (result.stderr.byteLength !== 0 || result.stdout.byteLength > MAX_PROBE_RECEIPT_BYTES) {
    throw new Error("The trusted process probe emitted an invalid response");
  }
  const text = result.stdout.toString("utf8");
  if (!text.endsWith("\n") || text.slice(0, -1).includes("\n")) {
    throw new Error("The trusted process probe did not emit exactly one receipt");
  }
  return DarwinProcessProbeReceiptSchema.parse(JSON.parse(text.slice(0, -1)));
}

function getTrustedImplementation(
  capability: TrustedExactProcessVerifier,
): TrustedVerifierImplementation {
  const implementation = trustedVerifierImplementations.get(capability);
  if (!implementation || !Object.isFrozen(capability)) {
    throw new Error("The exact-process verifier capability is untrusted or structurally cloned");
  }
  return implementation;
}

export async function verifyWithTrustedExactProcessVerifier(
  capability: TrustedExactProcessVerifier,
  expectedInput: ProcessIdentity,
): Promise<ExactProcessResult> {
  const implementation = getTrustedImplementation(capability);
  const expected = ProcessIdentitySchema.parse(expectedInput);
  if (
    expected.kernelStart.source !== "DARWIN_KINFO_PROC" ||
    expected.kernelStart.resolution !== "MICROSECOND"
  ) {
    return "AMBIGUOUS";
  }
  const receipt = await runProbe(implementation, expected);
  if (!receipt) {
    try {
      process.kill(expected.pid, 0);
      return "AMBIGUOUS";
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { code?: unknown }).code === "ESRCH"
      ) {
        return "ABSENT";
      }
      return "AMBIGUOUS";
    }
  }
  const kernelIdentityMatches =
    receipt.pid === expected.pid &&
    receipt.parentPid === expected.parentPid &&
    receipt.realUid === expected.realUid &&
    receipt.effectiveUid === expected.effectiveUid &&
    receipt.startedUnixSeconds === expected.kernelStart.seconds &&
    receipt.startedUnixMicroseconds % 1_000_000 === expected.kernelStart.microseconds &&
    receipt.identitySha256 === expected.kernelStart.identitySha256;
  if (!kernelIdentityMatches || expected.pid !== process.pid) {
    // A matching non-current PID is sufficient to block takeover, but the
    // path-free native receipt intentionally cannot grant it exact outer
    // executable/argv/cwd/project authority.
    return "AMBIGUOUS";
  }
  await assertCurrentProcessOuterIdentity(expected);
  return "EXACT";
}

export async function currentTrustedProcessIdentity(
  capability: TrustedExactProcessVerifier,
  projectId: string,
): Promise<ProcessIdentity> {
  const implementation = getTrustedImplementation(capability);
  const base = {
    pid: process.pid,
    parentPid: process.ppid,
    realUid: process.getuid?.() ?? -1,
    effectiveUid: process.geteuid?.() ?? -1,
  };
  const receipt = await runProbe(implementation, base);
  if (!receipt) throw new Error("The trusted process probe could not identify this coordinator");
  const identity = ProcessIdentitySchema.parse({
    ...base,
    processStartId: receipt.identitySha256,
    kernelStart: {
      seconds: receipt.startedUnixSeconds,
      microseconds: receipt.startedUnixMicroseconds % 1_000_000,
      source: "DARWIN_KINFO_PROC",
      resolution: "MICROSECOND",
      identitySha256: receipt.identitySha256,
    },
    ...(await currentOuterIdentity()),
    projectId,
  });
  if ((await verifyWithTrustedExactProcessVerifier(capability, identity)) !== "EXACT") {
    throw new Error("The coordinator process identity did not survive exact verification");
  }
  return identity;
}

export async function assertCurrentProcessOuterIdentity(
  expectedInput: ProcessIdentity,
): Promise<void> {
  const expected = ProcessIdentitySchema.parse(expectedInput);
  const outer = await currentOuterIdentity();
  if (
    expected.pid !== process.pid ||
    expected.parentPid !== process.ppid ||
    expected.realUid !== (process.getuid?.() ?? -1) ||
    expected.effectiveUid !== (process.geteuid?.() ?? -1) ||
    expected.executableSha256 !== outer.executableSha256 ||
    expected.argumentsSha256 !== outer.argumentsSha256 ||
    expected.cwdSha256 !== outer.cwdSha256
  ) {
    throw new Error("The coordinator outer process identity changed");
  }
}
