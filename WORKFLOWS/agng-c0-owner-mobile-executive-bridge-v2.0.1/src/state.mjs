import { constants as fsConstants, existsSync, lstatSync } from "node:fs";
import { mkdir, readFile, rename, chmod, open, readdir, rm } from "node:fs/promises";
import { resolve, dirname, basename } from "node:path";
import { canonicalJson, fsyncDirectory, publishNoClobber, sha256, writeNewFile } from "./canonical.mjs";
import { assertNoSymlinkComponents, assertSafeRequestId, isIsoUtc, parseStrictJson } from "./security.mjs";
import { assertExactKeys } from "./security.mjs";
import { validateCommittedRequest } from "./policy.mjs";

export function runtimePaths(configuration) {
  const root = configuration.paths.runtimeRoot;
  return {
    root,
    requests: configuration.trust?.requestSpool || resolve(root, "requests-test-only"),
    archive: resolve(root, "archive"),
    quarantine: resolve(root, "quarantine"),
    outbox: resolve(root, "outbox"),
  };
}

const ARCHIVE_REQUIRED_SOURCE = Object.freeze([
  "request.v2.json",
  "request.v2.sha256",
  "request.commit.json",
  "status.v2.txt",
  "pushover.v2.json",
]);
const ARCHIVE_OPTIONAL_SOURCE = Object.freeze(["prepop.v2.txt"]);
const ARCHIVE_LATER_ARTIFACTS = Object.freeze([
  "signed-decision.v2.json",
  "admit.v2.json",
  "admit.commit.json",
  "handoff-completion.v2.json",
]);

export async function createRuntimeTree(configuration) {
  const paths = runtimePaths(configuration);
  assertNoSymlinkComponents(configuration.paths.worktree, paths.root);
  for (const path of [paths.root, paths.archive, paths.quarantine, paths.outbox]) {
    if (existsSync(path) && lstatSync(path).isSymbolicLink()) throw new Error(`Runtime path is a symlink: ${path}`);
    await mkdir(path, { recursive: true, mode: 0o700 });
    if (lstatSync(path).isSymbolicLink()) throw new Error(`Runtime path is a symlink: ${path}`);
    await chmod(path, 0o700);
  }
  for (const target of ["a0", "g0", "a1"]) {
    const targetPath = resolve(paths.outbox, target);
    if (existsSync(targetPath) && lstatSync(targetPath).isSymbolicLink()) throw new Error(`Runtime path is a symlink: ${targetPath}`);
    await mkdir(targetPath, { recursive: true, mode: 0o700 });
    if (lstatSync(targetPath).isSymbolicLink()) throw new Error(`Runtime path is a symlink: ${targetPath}`);
    await chmod(targetPath, 0o700);
  }
  if (configuration.trust) {
    if (!existsSync(paths.requests) || lstatSync(paths.requests).isSymbolicLink()) throw new Error("TRUSTED_REQUEST_SPOOL_UNAVAILABLE");
  } else {
    await mkdir(paths.requests, { recursive: true, mode: 0o700 });
  }
  await fsyncDirectory(paths.root);
  return paths;
}

export function locateRequest(configuration, requestId) {
  assertSafeRequestId(requestId);
  const paths = runtimePaths(configuration);
  const active = resolve(paths.requests, requestId);
  const archived = resolve(paths.archive, requestId);
  if (existsSync(archived)) return { directory: archived, archived: true };
  if (existsSync(active)) return { directory: active, archived: false };
  throw new Error("REQUEST_NOT_FOUND");
}

export async function stageRequest(configuration, request) {
  const paths = await createRuntimeTree(configuration);
  const finalDirectory = resolve(paths.requests, request.requestId);
  const staging = resolve(paths.requests, `.staging-${request.requestId}-${process.pid}`);
  await mkdir(staging, { mode: configuration.trust ? 0o2750 : 0o700 });
  await chmod(staging, configuration.trust ? 0o2750 : 0o700);
  try {
    const bytes = canonicalJson(request);
    const sharedMode = configuration.trust ? 0o640 : 0o600;
    await writeNewFile(resolve(staging, "request.v2.json"), bytes, sharedMode);
    await writeNewFile(resolve(staging, "request.v2.sha256"), `${sha256(bytes)}  request.v2.json\n`, sharedMode);
    // This projection is deliberately non-authoritative. Only a gateway-owned,
    // signed decision plus its ready digest may establish the current status.
    await writeNewFile(resolve(staging, "status.v2.txt"), "PENDING_NONAUTHORITATIVE\n", sharedMode);
    if (request.prepop !== undefined) await writeNewFile(resolve(staging, "prepop.v2.txt"), request.prepop, sharedMode);
    const commit = {
      schemaVersion: "2.0",
      documentClass: "C0_OWNER_MOBILE_REQUEST_COMMIT",
      requestId: request.requestId,
      requestSha256: sha256(bytes),
      committedAtUtc: new Date().toISOString(),
    };
    await publishNoClobber(resolve(staging, "request.commit.json"), canonicalJson(commit), sharedMode);
    await fsyncDirectory(staging);
    await rename(staging, finalDirectory);
    await fsyncDirectory(paths.requests);
    return { directory: finalDirectory, request, requestSha256: commit.requestSha256 };
  } catch (error) {
    throw error;
  }
}

export async function readCommittedRequest(directory, configuration) {
  const directoryStat = lstatSync(directory);
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw new Error("REQUEST_DIRECTORY_SYMLINK_FORBIDDEN");
  const trustedSpool = Boolean(configuration?.trust && resolve(directory).startsWith(`${resolve(configuration.trust.requestSpool)}/`));
  if (configuration?.trust) {
    const expectedMode = trustedSpool ? 0o2750 : 0o700;
    if (directoryStat.uid !== configuration.trust.c0Uid || (directoryStat.mode & 0o7777) !== expectedMode || (trustedSpool && directoryStat.gid !== configuration.trust.gatewayGid)) throw new Error("REQUEST_DIRECTORY_PROVENANCE_INVALID");
  }
  const requestPath = resolve(directory, "request.v2.json");
  const commitPath = resolve(directory, "request.commit.json");
  const digestPath = resolve(directory, "request.v2.sha256");
  const expectedFileMode = trustedSpool ? 0o640 : 0o600;
  const bytes = await readBoundRegular(requestPath, configuration?.trust?.c0Uid, trustedSpool ? configuration.trust.gatewayGid : undefined, expectedFileMode, 131072);
  const request = parseStrictJson(bytes.toString("utf8"), "Request");
  const commitBytes = await readBoundRegular(commitPath, configuration?.trust?.c0Uid, trustedSpool ? configuration.trust.gatewayGid : undefined, expectedFileMode, 8192);
  const digestBytes = await readBoundRegular(digestPath, configuration?.trust?.c0Uid, trustedSpool ? configuration.trust.gatewayGid : undefined, expectedFileMode, 256);
  const commit = parseStrictJson(commitBytes.toString("utf8"), "Request commit");
  assertExactKeys(commit, ["schemaVersion", "documentClass", "requestId", "requestSha256", "committedAtUtc"], [], "Request commit");
  const digest = sha256(bytes);
  if (commit.schemaVersion !== "2.0" || commit.documentClass !== "C0_OWNER_MOBILE_REQUEST_COMMIT" || commit.requestId !== request.requestId || commit.requestSha256 !== digest) {
    throw new Error("REQUEST_DIGEST_MISMATCH");
  }
  if (digestBytes.toString("utf8") !== `${digest}  request.v2.json\n`) throw new Error("REQUEST_DIGEST_SIDECAR_MISMATCH");
  if (configuration) validateCommittedRequest(request, basename(directory), configuration);
  return { request, bytes, digest, commit };
}

async function readBoundRegular(path, expectedUid, expectedGid, expectedMode, maxBytes) {
  const handle = await open(path, fsConstants.O_RDONLY | (fsConstants.O_NOFOLLOW || 0));
  try {
    const before = await handle.stat();
    if (!before.isFile() || before.nlink !== 1 || (expectedUid !== undefined && before.uid !== expectedUid) || (expectedGid !== undefined && before.gid !== expectedGid) || (before.mode & 0o7777) !== expectedMode || before.size > maxBytes) throw new Error("REQUEST_FILE_PROVENANCE_INVALID");
    const bytes = await handle.readFile();
    const after = await handle.stat();
    if (after.dev !== before.dev || after.ino !== before.ino || after.size !== before.size || after.mtimeMs !== before.mtimeMs || bytes.length !== before.size) throw new Error("REQUEST_FILE_CHANGED_DURING_READ");
    return bytes;
  } finally { await handle.close(); }
}

export async function readStatus(directory) {
  return (await readFile(resolve(directory, "status.v2.txt"), "utf8")).trim();
}

export async function writeProjection(directory, status) {
  const path = resolve(directory, "status.v2.txt");
  const temporary = `${path}.tmp.${process.pid}`;
  const handle = await open(temporary, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | (fsConstants.O_NOFOLLOW || 0), 0o600);
  try {
    await handle.writeFile(`${status}\n`);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
  await fsyncDirectory(directory);
}

export async function acquireClaim(directory, name) {
  const path = resolve(directory, name);
  await mkdir(path, { mode: 0o700 });
  await fsyncDirectory(directory);
  return path;
}

export async function readDecisionCommit(directory) {
  const path = resolve(directory, "response.commit.json");
  if (!existsSync(path)) return null;
  return parseStrictJson(await readFile(path, "utf8"), "Response commit");
}

export async function archiveRequest(configuration, requestId) {
  const paths = runtimePaths(configuration);
  const active = resolve(paths.requests, requestId);
  const archived = resolve(paths.archive, requestId);
  if (existsSync(archived)) {
    const existing = await readCommittedRequest(archived, configuration);
    const source = await readCommittedRequest(active, configuration);
    if (existing.digest !== source.digest) throw new Error("ARCHIVE_DESTINATION_CONFLICT");
    await verifySourceArchive(archived, requestId, source.digest, configuration);
    return archived;
  }
  const staging = `${archived}.staging.${process.pid}`;
  await mkdir(staging, { mode: 0o700 });
  const actualEntries = await readdir(active, { withFileTypes: true });
  const allowed = new Set([...ARCHIVE_REQUIRED_SOURCE, ...ARCHIVE_OPTIONAL_SOURCE]);
  for (const entry of actualEntries) if (!allowed.has(entry.name) || !entry.isFile() || entry.isSymbolicLink()) throw new Error(`ARCHIVE_SOURCE_ENTRY_FORBIDDEN:${entry.name}`);
  for (const name of ARCHIVE_REQUIRED_SOURCE) if (!actualEntries.some((entry) => entry.name === name)) throw new Error(`ARCHIVE_SOURCE_ENTRY_MISSING:${name}`);
  const manifest = [];
  try {
    for (const entry of actualEntries.sort((a, b) => a.name.localeCompare(b.name))) {
      const sourcePath = resolve(active, entry.name);
      const expectedMode = configuration.trust && entry.name !== "pushover.v2.json" ? 0o640 : 0o600;
      let bytes;
      try {
        bytes = await readBoundRegular(sourcePath, configuration.trust?.c0Uid, configuration.trust?.gatewayGid, expectedMode, 131072);
      } catch {
        throw new Error(`ARCHIVE_SOURCE_PROVENANCE_INVALID:${entry.name}`);
      }
      await publishNoClobber(resolve(staging, entry.name), bytes, 0o600);
      manifest.push({ path: entry.name, sha256: sha256(bytes), bytes: bytes.length });
    }
    const source = await readCommittedRequest(active, configuration);
    const commit = {
      schemaVersion: "2.0",
      documentClass: "C0_OWNER_MOBILE_SOURCE_ARCHIVE_COMMIT",
      requestId,
      requestSha256: source.digest,
      entries: manifest,
      archivedAtUtc: new Date().toISOString(),
    };
    await publishNoClobber(resolve(staging, "source-archive.commit.json"), canonicalJson(commit), 0o600);
    await fsyncDirectory(staging);
    await rename(staging, archived);
  } catch (error) {
    await rm(staging, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  }
  await fsyncDirectory(paths.archive);
  return archived;
}

async function verifySourceArchive(directory, requestId, requestSha256, configuration) {
  let commitBytes;
  try {
    commitBytes = await readBoundRegular(resolve(directory, "source-archive.commit.json"), configuration.trust?.c0Uid, undefined, 0o600, 65536);
  } catch {
    throw new Error("ARCHIVE_COMMIT_PROVENANCE_INVALID");
  }
  const commit = parseStrictJson(commitBytes.toString("utf8"), "Source archive commit");
  assertExactKeys(commit, ["schemaVersion", "documentClass", "requestId", "requestSha256", "entries", "archivedAtUtc"], [], "Source archive commit");
  if (commit.schemaVersion !== "2.0" || commit.documentClass !== "C0_OWNER_MOBILE_SOURCE_ARCHIVE_COMMIT" || commit.requestId !== requestId || commit.requestSha256 !== requestSha256 || !isIsoUtc(commit.archivedAtUtc)) throw new Error("ARCHIVE_COMMIT_BINDING_MISMATCH");
  if (!Array.isArray(commit.entries)) throw new Error("ARCHIVE_COMMIT_ENTRIES_INVALID");
  const paths = commit.entries.map((entry) => entry?.path);
  if (new Set(paths).size !== paths.length || JSON.stringify(paths) !== JSON.stringify([...paths].sort())) throw new Error("ARCHIVE_COMMIT_ENTRIES_INVALID");
  for (const required of ARCHIVE_REQUIRED_SOURCE) if (!paths.includes(required)) throw new Error(`ARCHIVE_COMMIT_ENTRY_MISSING:${required}`);
  for (const path of paths) if (![...ARCHIVE_REQUIRED_SOURCE, ...ARCHIVE_OPTIONAL_SOURCE].includes(path)) throw new Error(`ARCHIVE_COMMIT_ENTRY_FORBIDDEN:${path}`);
  for (const entry of commit.entries) {
    assertExactKeys(entry, ["path", "sha256", "bytes"], [], "Source archive entry");
    if (!/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isInteger(entry.bytes) || entry.bytes < 0 || entry.bytes > 131072) throw new Error(`ARCHIVE_COMMIT_ENTRY_INVALID:${entry.path}`);
    let bytes;
    try {
      bytes = await readBoundRegular(resolve(directory, entry.path), configuration.trust?.c0Uid, undefined, 0o600, 131072);
    } catch {
      throw new Error(`ARCHIVE_ENTRY_PROVENANCE_INVALID:${entry.path}`);
    }
    if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) throw new Error(`ARCHIVE_ENTRY_DIGEST_MISMATCH:${entry.path}`);
  }

  const allowed = new Set([...paths, "source-archive.commit.json", ...ARCHIVE_LATER_ARTIFACTS]);
  const actual = await readdir(directory, { withFileTypes: true });
  for (const entry of actual) {
    if (!allowed.has(entry.name) || !entry.isFile() || entry.isSymbolicLink()) throw new Error(`ARCHIVE_ENTRY_FORBIDDEN:${entry.name}`);
    const stat = lstatSync(resolve(directory, entry.name));
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (configuration.trust && stat.uid !== configuration.trust.c0Uid) || (stat.mode & 0o7777) !== 0o600) throw new Error(`ARCHIVE_ENTRY_PROVENANCE_INVALID:${entry.name}`);
  }
  return commit;
}

export async function readJsonIfPresent(path) {
  if (!existsSync(path)) return null;
  return parseStrictJson(await readFile(path, "utf8"), path);
}
