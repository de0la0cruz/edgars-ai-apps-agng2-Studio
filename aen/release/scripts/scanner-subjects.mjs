import { Buffer } from "node:buffer";
import path from "node:path";
import { TextDecoder } from "node:util";

import { canonicalContextArchive, fail, sha256, sourceSetDigest } from "./lib.mjs";
import { readVerifiedCommittedDirectory, verifySourceLock } from "./verify-source-lock.mjs";

const UTF8 = new TextDecoder("utf-8", { fatal: true });
const MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
const TEXT_EXTENSIONS = new Set([
  ".dockerignore",
  ".go",
  ".json",
  ".md",
  ".mjs",
  ".mod",
  ".sum",
  ".txt",
]);
const EXCLUDED_BINARY_EXTENSIONS = new Set([".gz"]);

function extension(filePath) {
  const basename = path.posix.basename(filePath);
  if (basename === "go.mod") return ".mod";
  if (basename === "go.sum") return ".sum";
  if (basename.endsWith(".dockerignore")) return ".dockerignore";
  if (basename.startsWith("Dockerfile")) return ".dockerignore";
  return path.posix.extname(basename);
}

function assertCanonicalText(body, filePath) {
  if (!Buffer.isBuffer(body) || body.byteLength === 0) {
    fail("AEN_D1A_SOURCE_BUNDLE_INVALID", `${filePath} must be nonempty source bytes`);
  }
  let text;
  try {
    text = UTF8.decode(body);
  } catch {
    fail("AEN_D1A_SOURCE_BUNDLE_INVALID", `${filePath} is not canonical UTF-8`);
  }
  if (
    text.includes("\0") ||
    text.includes("\r") ||
    body.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf]))
  ) {
    fail(
      "AEN_D1A_SOURCE_BUNDLE_INVALID",
      `${filePath} contains forbidden NUL, CR, or BOM encoding`,
    );
  }
}

export function canonicalScannerSourceBundleFromEntries(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    fail("AEN_D1A_SOURCE_BUNDLE_INVALID", "scanner source entries must be nonempty");
  }
  const included = [];
  const excluded = [];
  const seen = new Set();
  for (const entry of entries) {
    if (
      !entry ||
      typeof entry !== "object" ||
      typeof entry.path !== "string" ||
      !entry.path.startsWith("aen/") ||
      seen.has(entry.path) ||
      !Buffer.isBuffer(entry.body) ||
      !Number.isSafeInteger(entry.bytes) ||
      entry.bytes !== entry.body.byteLength ||
      typeof entry.sha256 !== "string" ||
      entry.sha256 !== sha256(entry.body)
    ) {
      fail("AEN_D1A_SOURCE_BUNDLE_INVALID", "scanner source entry identity is invalid");
    }
    seen.add(entry.path);
    const fileExtension = extension(entry.path);
    const identity = { path: entry.path, bytes: entry.bytes, sha256: entry.sha256 };
    if (EXCLUDED_BINARY_EXTENSIONS.has(fileExtension)) {
      excluded.push({ ...identity, reason: "VERSIONED_COMPRESSED_EVIDENCE_NOT_SOURCE_TEXT" });
      continue;
    }
    if (!TEXT_EXTENSIONS.has(fileExtension)) {
      fail(
        "AEN_D1A_SOURCE_BUNDLE_INVALID",
        `${entry.path} has no reviewed text or binary-exclusion classification`,
      );
    }
    assertCanonicalText(entry.body, entry.path);
    included.push({ ...identity, body: entry.body });
  }
  included.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  excluded.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (included.length === 0) {
    fail("AEN_D1A_SOURCE_BUNDLE_INVALID", "scanner source bundle contains no text files");
  }
  const body = canonicalContextArchive(included);
  if (body.byteLength > MAX_BUNDLE_BYTES) {
    fail("AEN_D1A_SOURCE_BUNDLE_INVALID", "scanner source bundle exceeds 16 MiB");
  }
  const files = included.map(({ path: filePath, bytes, sha256: digest }) => ({
    path: filePath,
    bytes,
    sha256: digest,
  }));
  return Object.freeze({
    body,
    bytes: body.byteLength,
    sha256: sha256(body),
    sourceSetSha256: sourceSetDigest(files),
    files: Object.freeze(files.map((entry) => Object.freeze(entry))),
    excludedFiles: Object.freeze(excluded.map((entry) => Object.freeze(entry))),
  });
}

export function buildCanonicalScannerSourceBundle(repository) {
  const repositoryRoot = path.resolve(repository);
  const source = verifySourceLock(repositoryRoot);
  const entries = readVerifiedCommittedDirectory(repositoryRoot, "aen", source.sourceCommit).map(
    (entry) => ({
      ...entry,
      path: `aen/${entry.path}`,
    }),
  );
  const bundle = canonicalScannerSourceBundleFromEntries(entries);
  const after = verifySourceLock(repositoryRoot);
  if (JSON.stringify(source) !== JSON.stringify(after)) {
    fail("AEN_D1A_SOURCE_BUNDLE_DRIFT", "release source changed while it was bundled");
  }
  return Object.freeze({
    ...bundle,
    receipt: Object.freeze({
      activationAuthority: "NONE",
      bundle: Object.freeze({ bytes: bundle.bytes, sha256: bundle.sha256 }),
      excludedFiles: bundle.excludedFiles,
      files: bundle.files,
      kind: "agng.aen.d1a.scanner-source-bundle.v1",
      schemaVersion: 1,
      sourceCommit: source.sourceCommit,
      sourceSetSha256: bundle.sourceSetSha256,
      sourceTree: source.sourceTree,
      status: "CLEAN_COMMITTED_AEN_TEXT_BUNDLED",
    }),
  });
}
