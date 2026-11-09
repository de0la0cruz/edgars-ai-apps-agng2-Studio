import { Buffer } from "node:buffer";
import {
  chmodSync,
  constants,
  closeSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { TextDecoder } from "node:util";
import { inflateRawSync } from "node:zlib";

import {
  GIT_OBJECT_PATTERN,
  SHA256_PATTERN,
  assertExactKeys,
  fail,
  sha256,
  sourceSetDigest,
} from "./lib.mjs";

const EOCD_SIGNATURE = 0x06054b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const DATA_DESCRIPTOR_SIGNATURE = 0x08074b50;
const ZIP64_EXTRA_FIELD = 0x0001;
const UTF8_FLAG = 0x0800;
const DATA_DESCRIPTOR_FLAG = 0x0008;
const DEFLATE_OPTION_FLAGS = 0x0006;
const ALLOWED_FLAGS = UTF8_FLAG | DATA_DESCRIPTOR_FLAG | DEFLATE_OPTION_FLAGS;
const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const UNIX_FILE_TYPE_MASK = 0o170000;
const UNIX_REGULAR_FILE = 0o100000;
const UNIX_DIRECTORY = 0o040000;
const DOS_DIRECTORY = 0x10;

export const SCANNER_DATABASE_LIMITS = Object.freeze({
  archiveBytes: 64 * 1024 * 1024,
  entries: 20_000,
  fileBytes: 32 * 1024 * 1024,
  files: 20_000,
  pathBytes: 1024,
  totalBytes: 512 * 1024 * 1024,
});

export const OSV_ECOSYSTEM_REVIEW_LIMITS = Object.freeze({
  advisoryIdBytes: 512,
  jsonDepth: 256,
});

export const OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE =
  "D1A_PINNED_GO_BUILDER_IMAGE_ALPINE_PACKAGES_SNAPSHOT_SCAN_ONLY";
export const OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND =
  "agng.aen.d1a.osv-alpine-committed-policy-adoption.v1";
export const OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH =
  "evidence/osv-alpine-committed-policy-adoption.v1.json";
export const OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS =
  "OSV_ALPINE_SNAPSHOT_ADOPTED_BY_COMMITTED_D1A_SCANNER_POLICY_NONACTIVATING";

const OSV_REVIEW_KEYS = Object.freeze([
  "acquisitionClass",
  "activationAuthority",
  "advisoryIdPathBijection",
  "advisoryIdSetSha256",
  "affectedRecordCount",
  "archive",
  "ecosystem",
  "jsonPolicy",
  "kind",
  "networkAuthority",
  "requiredAffectedEcosystem",
  "requiredAffectedRecordPresent",
  "schemaVersion",
  "status",
  "tree",
  "trustedProductionPin",
  "uniqueAdvisoryIds",
]);

const OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KEYS = Object.freeze([
  "activationAuthority",
  "archive",
  "candidateReview",
  "eligibleForBoundedD1aSnapshotScan",
  "globalZeroAdvisoryClaim",
  "kind",
  "networkAuthority",
  "purpose",
  "runtimeAuthority",
  "scannerPolicySha256",
  "schemaVersion",
  "scopeBoundary",
  "sourceCommit",
  "sourceSetSha256",
  "sourceTree",
  "status",
]);

function stableSemanticValue(value) {
  if (Array.isArray(value)) return value.map(stableSemanticValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, stableSemanticValue(value[key])]),
    );
  }
  return value;
}

function canonicalSemanticJson(value) {
  return JSON.stringify(stableSemanticValue(value));
}

const CRC32_TABLE = Object.freeze(
  Array.from({ length: 256 }, (_, index) => {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    return value >>> 0;
  }),
);

function crc32(body) {
  let value = 0xffffffff;
  for (const byte of body) value = CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_DATABASE_OWNER_INVALID", "database preparation requires a POSIX owner identity");
  }
  return BigInt(process.getuid());
}

function assertAbsolutePath(value, label) {
  if (typeof value !== "string" || value.includes("\0") || !path.isAbsolute(value)) {
    fail("AEN_D1A_DATABASE_PATH_INVALID", `${label} must be an absolute path`);
  }
  if (path.resolve(value) !== value) {
    fail("AEN_D1A_DATABASE_PATH_INVALID", `${label} must be a canonical absolute path`);
  }
}

function assertOwnerDirectory(directory, label = "database directory") {
  assertAbsolutePath(directory, label);
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_DATABASE_DIRECTORY_INVALID",
      `${label} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    modeOf(stat) !== OWNER_DIRECTORY_MODE
  ) {
    fail(
      "AEN_D1A_DATABASE_DIRECTORY_INVALID",
      `${label} must be an owner-owned non-symlink 700 directory`,
    );
  }
  return stat;
}

function assertExpectedTreeIdentity(expectedTree) {
  if (
    !expectedTree ||
    typeof expectedTree !== "object" ||
    Array.isArray(expectedTree) ||
    Object.keys(expectedTree).sort().join(",") !== "fileCount,sourceSetSha256,totalBytes" ||
    !Number.isSafeInteger(expectedTree.fileCount) ||
    expectedTree.fileCount <= 0 ||
    expectedTree.fileCount > SCANNER_DATABASE_LIMITS.files ||
    !Number.isSafeInteger(expectedTree.totalBytes) ||
    expectedTree.totalBytes <= 0 ||
    expectedTree.totalBytes > SCANNER_DATABASE_LIMITS.totalBytes ||
    typeof expectedTree.sourceSetSha256 !== "string" ||
    !SHA256_PATTERN.test(expectedTree.sourceSetSha256)
  ) {
    fail("AEN_D1A_DATABASE_EXPECTATION_INVALID", "expanded-tree identity is not exact and bounded");
  }
}

function assertExpectedIdentity(expectedArchive, expectedTree) {
  if (
    !expectedArchive ||
    typeof expectedArchive !== "object" ||
    Array.isArray(expectedArchive) ||
    Object.keys(expectedArchive).sort().join(",") !== "bytes,sha256" ||
    !Number.isSafeInteger(expectedArchive.bytes) ||
    expectedArchive.bytes <= 0 ||
    expectedArchive.bytes > SCANNER_DATABASE_LIMITS.archiveBytes ||
    typeof expectedArchive.sha256 !== "string" ||
    !SHA256_PATTERN.test(expectedArchive.sha256)
  ) {
    fail("AEN_D1A_DATABASE_EXPECTATION_INVALID", "archive identity is not exact and bounded");
  }
  assertExpectedTreeIdentity(expectedTree);
}

function sameStat(left, right) {
  return (
    left.dev === right.dev &&
    left.ino === right.ino &&
    left.mode === right.mode &&
    left.nlink === right.nlink &&
    left.size === right.size &&
    left.mtimeNs === right.mtimeNs &&
    left.ctimeNs === right.ctimeNs
  );
}

function readExactArchive(archivePath, expectedArchive) {
  assertAbsolutePath(archivePath, "database archive");
  let before;
  try {
    before = lstatSync(archivePath, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_DATABASE_ARCHIVE_INVALID",
      `database archive is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !before.isFile() ||
    before.isSymbolicLink() ||
    before.nlink !== 1n ||
    before.size !== BigInt(expectedArchive.bytes) ||
    before.size > BigInt(SCANNER_DATABASE_LIMITS.archiveBytes)
  ) {
    fail(
      "AEN_D1A_DATABASE_ARCHIVE_INVALID",
      "database archive must be one exact bounded regular file",
    );
  }
  let descriptor;
  try {
    descriptor = openSync(archivePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    const opened = fstatSync(descriptor, { bigint: true });
    if (!sameStat(before, opened)) {
      fail("AEN_D1A_DATABASE_ARCHIVE_DRIFT", "database archive changed before it was opened");
    }
    const body = readFileSync(descriptor);
    const after = fstatSync(descriptor, { bigint: true });
    if (!sameStat(opened, after) || body.byteLength !== expectedArchive.bytes) {
      fail("AEN_D1A_DATABASE_ARCHIVE_DRIFT", "database archive changed while it was read");
    }
    if (sha256(body) !== expectedArchive.sha256) {
      fail("AEN_D1A_DATABASE_ARCHIVE_INVALID", "database archive SHA-256 is not trusted");
    }
    return body;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function decodeZipName(bytes, flags) {
  if ((flags & UTF8_FLAG) === 0 && bytes.some((byte) => byte > 0x7f)) {
    fail(
      "AEN_D1A_DATABASE_ZIP_PATH_INVALID",
      "non-ASCII ZIP paths must carry the UTF-8 language flag",
    );
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    fail("AEN_D1A_DATABASE_ZIP_PATH_INVALID", "ZIP path is not valid UTF-8");
  }
}

function canonicalZipPath(rawName, directory) {
  if (
    typeof rawName !== "string" ||
    rawName.length === 0 ||
    rawName.includes("\0") ||
    rawName.includes("\\") ||
    rawName.startsWith("/") ||
    /^[A-Za-z]:/u.test(rawName)
  ) {
    fail("AEN_D1A_DATABASE_ZIP_PATH_INVALID", "ZIP path is absolute or contains an alias");
  }
  const withoutSlash = directory && rawName.endsWith("/") ? rawName.slice(0, -1) : rawName;
  if (
    withoutSlash.length === 0 ||
    (!directory && rawName.endsWith("/")) ||
    withoutSlash.normalize("NFC") !== withoutSlash ||
    path.posix.normalize(withoutSlash) !== withoutSlash ||
    withoutSlash.split("/").some((part) => part === "" || part === "." || part === "..") ||
    Buffer.byteLength(withoutSlash, "utf8") > SCANNER_DATABASE_LIMITS.pathBytes
  ) {
    fail("AEN_D1A_DATABASE_ZIP_PATH_INVALID", "ZIP path is not canonical and bounded");
  }
  return withoutSlash;
}

function validateExtraFields(extra) {
  let offset = 0;
  while (offset < extra.byteLength) {
    if (offset + 4 > extra.byteLength) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP extra field is truncated");
    }
    const tag = extra.readUInt16LE(offset);
    const bytes = extra.readUInt16LE(offset + 2);
    offset += 4;
    if (offset + bytes > extra.byteLength) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP extra-field body is truncated");
    }
    if (tag === ZIP64_EXTRA_FIELD) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP64 entries are outside the bounded contract");
    }
    offset += bytes;
  }
}

function locateEndOfCentralDirectory(archive) {
  const minimum = Math.max(0, archive.byteLength - (22 + 0xffff));
  for (let offset = archive.byteLength - 22; offset >= minimum; offset -= 1) {
    if (archive.readUInt32LE(offset) !== EOCD_SIGNATURE) continue;
    const commentBytes = archive.readUInt16LE(offset + 20);
    if (offset + 22 + commentBytes !== archive.byteLength) continue;
    if (commentBytes !== 0) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP comments are outside the canonical contract");
    }
    return offset;
  }
  fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP end-of-central-directory record is missing");
}

function classifyEntry(versionMadeBy, externalAttributes, name) {
  const origin = versionMadeBy >>> 8;
  const dosDirectory = (externalAttributes & DOS_DIRECTORY) !== 0;
  const nameDirectory = name.endsWith("/");
  if (origin === 3 || origin === 19) {
    const unixMode = externalAttributes >>> 16;
    const fileType = unixMode & UNIX_FILE_TYPE_MASK;
    if (fileType !== 0 && fileType !== UNIX_REGULAR_FILE && fileType !== UNIX_DIRECTORY) {
      fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "ZIP symlink or special entry is forbidden");
    }
    const unixDirectory = fileType === UNIX_DIRECTORY;
    if (unixDirectory !== nameDirectory || dosDirectory !== nameDirectory) {
      fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "ZIP entry type metadata disagrees");
    }
    return unixDirectory;
  }
  if (dosDirectory !== nameDirectory) {
    fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "ZIP directory metadata disagrees");
  }
  return nameDirectory;
}

function validateFlags(flags, method) {
  if ((flags & ~ALLOWED_FLAGS) !== 0 || (flags & 0x0001) !== 0) {
    fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "ZIP encryption or unsupported flags are forbidden");
  }
  if (method === 0 && (flags & DEFLATE_OPTION_FLAGS) !== 0) {
    fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "stored ZIP entry has deflate-only flags");
  }
}

function inspectScannerDatabaseArchive(archive, expectedTree) {
  assertExpectedTreeIdentity(expectedTree);
  if (
    !Buffer.isBuffer(archive) ||
    archive.byteLength === 0 ||
    archive.byteLength > SCANNER_DATABASE_LIMITS.archiveBytes
  ) {
    fail("AEN_D1A_DATABASE_ZIP_INVALID", "database archive must be one bounded nonempty Buffer");
  }
  const eocd = locateEndOfCentralDirectory(archive);
  const disk = archive.readUInt16LE(eocd + 4);
  const centralDisk = archive.readUInt16LE(eocd + 6);
  const diskEntries = archive.readUInt16LE(eocd + 8);
  const totalEntries = archive.readUInt16LE(eocd + 10);
  const centralBytes = archive.readUInt32LE(eocd + 12);
  const centralOffset = archive.readUInt32LE(eocd + 16);
  if (
    disk !== 0 ||
    centralDisk !== 0 ||
    diskEntries !== totalEntries ||
    totalEntries === 0 ||
    totalEntries === 0xffff ||
    totalEntries > SCANNER_DATABASE_LIMITS.entries ||
    centralBytes === 0xffffffff ||
    centralOffset === 0xffffffff ||
    centralOffset + centralBytes !== eocd
  ) {
    fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP central-directory bounds are not exact");
  }

  const entries = [];
  const collisionKeys = new Set();
  const logicalPaths = new Set();
  let offset = centralOffset;
  let totalBytes = 0;
  let fileCount = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (offset + 46 > eocd || archive.readUInt32LE(offset) !== CENTRAL_SIGNATURE) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP central-directory entry is truncated");
    }
    const versionMadeBy = archive.readUInt16LE(offset + 4);
    const flags = archive.readUInt16LE(offset + 8);
    const method = archive.readUInt16LE(offset + 10);
    const expectedCrc32 = archive.readUInt32LE(offset + 16);
    const compressedBytes = archive.readUInt32LE(offset + 20);
    const uncompressedBytes = archive.readUInt32LE(offset + 24);
    const nameBytes = archive.readUInt16LE(offset + 28);
    const extraBytes = archive.readUInt16LE(offset + 30);
    const commentBytes = archive.readUInt16LE(offset + 32);
    const startDisk = archive.readUInt16LE(offset + 34);
    const externalAttributes = archive.readUInt32LE(offset + 38);
    const localOffset = archive.readUInt32LE(offset + 42);
    const end = offset + 46 + nameBytes + extraBytes + commentBytes;
    if (
      end > eocd ||
      startDisk !== 0 ||
      compressedBytes === 0xffffffff ||
      uncompressedBytes === 0xffffffff ||
      localOffset === 0xffffffff ||
      (method !== 0 && method !== 8)
    ) {
      fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "ZIP entry metadata is unsupported or truncated");
    }
    validateFlags(flags, method);
    const encodedName = archive.subarray(offset + 46, offset + 46 + nameBytes);
    const rawName = decodeZipName(encodedName, flags);
    const directory = classifyEntry(versionMadeBy, externalAttributes, rawName);
    const relativePath = canonicalZipPath(rawName, directory);
    const collisionKey = relativePath.normalize("NFC").toLowerCase();
    if (collisionKeys.has(collisionKey) || logicalPaths.has(relativePath)) {
      fail("AEN_D1A_DATABASE_ZIP_PATH_INVALID", "ZIP contains duplicate normalized paths");
    }
    collisionKeys.add(collisionKey);
    logicalPaths.add(relativePath);
    validateExtraFields(
      archive.subarray(offset + 46 + nameBytes, offset + 46 + nameBytes + extraBytes),
    );
    if (commentBytes !== 0) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP entry comments are outside the canonical contract");
    }
    if (directory) {
      if (compressedBytes !== 0 || uncompressedBytes !== 0) {
        fail("AEN_D1A_DATABASE_ZIP_ENTRY_INVALID", "ZIP directory entry must be empty");
      }
    } else {
      fileCount += 1;
      totalBytes += uncompressedBytes;
      if (
        fileCount > SCANNER_DATABASE_LIMITS.files ||
        uncompressedBytes > SCANNER_DATABASE_LIMITS.fileBytes ||
        totalBytes > SCANNER_DATABASE_LIMITS.totalBytes
      ) {
        fail("AEN_D1A_DATABASE_ZIP_LIMIT_EXCEEDED", "expanded ZIP exceeds fixed limits");
      }
    }
    entries.push({
      compressedBytes,
      crc32: expectedCrc32,
      directory,
      encodedName,
      flags,
      localOffset,
      method,
      relativePath,
      uncompressedBytes,
    });
    offset = end;
  }
  if (
    offset !== eocd ||
    fileCount !== expectedTree.fileCount ||
    totalBytes !== expectedTree.totalBytes
  ) {
    fail(
      "AEN_D1A_DATABASE_TREE_IDENTITY_INVALID",
      "ZIP metadata differs from the expected expanded-tree counts",
    );
  }

  const physical = [...entries].sort((left, right) => left.localOffset - right.localOffset);
  for (let index = 0; index < physical.length; index += 1) {
    const entry = physical[index];
    const nextOffset =
      index + 1 < physical.length ? physical[index + 1].localOffset : centralOffset;
    if (
      entry.localOffset + 30 > centralOffset ||
      archive.readUInt32LE(entry.localOffset) !== LOCAL_SIGNATURE
    ) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP local header is missing or out of bounds");
    }
    const localFlags = archive.readUInt16LE(entry.localOffset + 6);
    const localMethod = archive.readUInt16LE(entry.localOffset + 8);
    const localCrc32 = archive.readUInt32LE(entry.localOffset + 14);
    const localCompressed = archive.readUInt32LE(entry.localOffset + 18);
    const localUncompressed = archive.readUInt32LE(entry.localOffset + 22);
    const localNameBytes = archive.readUInt16LE(entry.localOffset + 26);
    const localExtraBytes = archive.readUInt16LE(entry.localOffset + 28);
    const localNameStart = entry.localOffset + 30;
    const dataStart = localNameStart + localNameBytes + localExtraBytes;
    const dataEnd = dataStart + entry.compressedBytes;
    if (
      localFlags !== entry.flags ||
      localMethod !== entry.method ||
      localNameBytes !== entry.encodedName.byteLength ||
      dataEnd > nextOffset ||
      !archive.subarray(localNameStart, localNameStart + localNameBytes).equals(entry.encodedName)
    ) {
      fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP local and central metadata disagree");
    }
    validateExtraFields(archive.subarray(localNameStart + localNameBytes, dataStart));
    if ((entry.flags & DATA_DESCRIPTOR_FLAG) === 0) {
      if (
        localCrc32 !== entry.crc32 ||
        localCompressed !== entry.compressedBytes ||
        localUncompressed !== entry.uncompressedBytes ||
        dataEnd !== nextOffset
      ) {
        fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP local sizes or physical layout disagree");
      }
    } else {
      if (
        ![0, entry.crc32].includes(localCrc32) ||
        ![0, entry.compressedBytes].includes(localCompressed) ||
        ![0, entry.uncompressedBytes].includes(localUncompressed)
      ) {
        fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP descriptor entry has conflicting local sizes");
      }
      const descriptorBytes = nextOffset - dataEnd;
      let descriptorOffset = dataEnd;
      if (
        descriptorBytes === 16 &&
        archive.readUInt32LE(descriptorOffset) === DATA_DESCRIPTOR_SIGNATURE
      ) {
        descriptorOffset += 4;
      } else if (descriptorBytes !== 12) {
        fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP data descriptor is not exact");
      }
      if (
        archive.readUInt32LE(descriptorOffset) !== entry.crc32 ||
        archive.readUInt32LE(descriptorOffset + 4) !== entry.compressedBytes ||
        archive.readUInt32LE(descriptorOffset + 8) !== entry.uncompressedBytes
      ) {
        fail("AEN_D1A_DATABASE_ZIP_INVALID", "ZIP data descriptor disagrees");
      }
    }
    entry.dataStart = dataStart;
  }
  for (const entry of entries) {
    if (entry.directory) continue;
    for (const candidate of logicalPaths) {
      if (candidate.startsWith(`${entry.relativePath}/`)) {
        fail("AEN_D1A_DATABASE_ZIP_PATH_INVALID", "ZIP file is also a parent path");
      }
    }
  }
  return Object.freeze(entries.map((entry) => Object.freeze({ ...entry })));
}

function makeOwnerDirectory(directory) {
  mkdirSync(directory, { mode: OWNER_DIRECTORY_MODE });
  const stat = assertOwnerDirectory(directory);
  if (stat.nlink < 2n) {
    fail("AEN_D1A_DATABASE_DIRECTORY_INVALID", "created database directory is not stable");
  }
}

function ensureExtractionParent(root, relativePath) {
  let current = root;
  const parts = relativePath.split("/").slice(0, -1);
  for (const part of parts) {
    current = path.join(current, part);
    try {
      makeOwnerDirectory(current);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      assertOwnerDirectory(current, "expanded database directory");
    }
  }
}

function writePrivateFile(filePath, body) {
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      PRIVATE_FILE_MODE,
    );
    fchmodSync(descriptor, PRIVATE_FILE_MODE);
    let offset = 0;
    while (offset < body.byteLength) {
      const written = writeSync(descriptor, body, offset, body.byteLength - offset);
      if (written <= 0) {
        fail("AEN_D1A_DATABASE_WRITE_INVALID", "expanded database file write made no progress");
      }
      offset += written;
    }
    fsyncSync(descriptor);
    const stat = fstatSync(descriptor, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.size !== BigInt(body.byteLength) ||
      modeOf(stat) !== PRIVATE_FILE_MODE
    ) {
      fail("AEN_D1A_DATABASE_WRITE_INVALID", "expanded database file identity changed");
    }
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function inflateEntry(archive, entry) {
  const compressed = archive.subarray(entry.dataStart, entry.dataStart + entry.compressedBytes);
  let body;
  try {
    body =
      entry.method === 0
        ? Buffer.from(compressed)
        : inflateRawSync(compressed, { maxOutputLength: entry.uncompressedBytes + 1 });
  } catch {
    fail("AEN_D1A_DATABASE_ZIP_INVALID", `ZIP entry ${entry.relativePath} cannot be inflated`);
  }
  if (body.byteLength !== entry.uncompressedBytes || crc32(body) !== entry.crc32) {
    fail(
      "AEN_D1A_DATABASE_ZIP_INVALID",
      `ZIP entry ${entry.relativePath} differs from its size or CRC-32`,
    );
  }
  return body;
}

function parseStrictJson(body, relativePath) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(body);
  } catch {
    fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} is not fatal-decodable UTF-8 JSON`);
  }
  if (text.startsWith("\ufeff") || !Buffer.from(text, "utf8").equals(body)) {
    fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} is not canonical UTF-8 JSON`);
  }

  let cursor = 0;
  const jsonWhitespace = new Set(["\t", "\n", "\r", " "]);

  function skipWhitespace() {
    while (cursor < text.length && jsonWhitespace.has(text[cursor] ?? "")) {
      cursor += 1;
    }
  }

  function parseString() {
    const start = cursor;
    if (text[cursor] !== '"') {
      fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} contains a non-string key`);
    }
    cursor += 1;
    while (cursor < text.length) {
      const character = text[cursor];
      if (character === '"') {
        cursor += 1;
        try {
          return JSON.parse(text.slice(start, cursor));
        } catch {
          fail(
            "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
            `${relativePath} contains an invalid JSON string`,
          );
        }
      }
      if (character === "\\") {
        cursor += 1;
        const escape = text[cursor];
        if (escape === "u") {
          const codeUnit = text.slice(cursor + 1, cursor + 5);
          if (!/^[a-fA-F0-9]{4}$/u.test(codeUnit)) {
            fail(
              "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
              `${relativePath} contains an invalid Unicode escape`,
            );
          }
          cursor += 5;
          continue;
        }
        if (!escape || !/["\\/bfnrt]/u.test(escape)) {
          fail(
            "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
            `${relativePath} contains an invalid JSON escape`,
          );
        }
        cursor += 1;
        continue;
      }
      if (!character || character.charCodeAt(0) < 0x20) {
        fail(
          "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
          `${relativePath} contains an invalid JSON string character`,
        );
      }
      cursor += 1;
    }
    fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} contains an unterminated string`);
  }

  function parseArray(depth) {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "]") {
      cursor += 1;
      return;
    }
    for (;;) {
      parseValue(depth + 1);
      skipWhitespace();
      if (text[cursor] === "]") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") {
        fail(
          "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
          `${relativePath} contains an invalid array separator`,
        );
      }
      cursor += 1;
      skipWhitespace();
    }
  }

  function parseObject(depth) {
    cursor += 1;
    skipWhitespace();
    if (text[cursor] === "}") {
      cursor += 1;
      return;
    }
    const keys = new Set();
    for (;;) {
      const key = parseString();
      if (keys.has(key)) {
        fail(
          "AEN_D1A_OSV_ARCHIVE_JSON_DUPLICATE_KEY",
          `${relativePath} contains a duplicate decoded JSON object key`,
        );
      }
      keys.add(key);
      skipWhitespace();
      if (text[cursor] !== ":") {
        fail(
          "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
          `${relativePath} contains an invalid object separator`,
        );
      }
      cursor += 1;
      skipWhitespace();
      parseValue(depth + 1);
      skipWhitespace();
      if (text[cursor] === "}") {
        cursor += 1;
        return;
      }
      if (text[cursor] !== ",") {
        fail(
          "AEN_D1A_OSV_ARCHIVE_JSON_INVALID",
          `${relativePath} contains an invalid object separator`,
        );
      }
      cursor += 1;
      skipWhitespace();
    }
  }

  function parseValue(depth) {
    if (depth > OSV_ECOSYSTEM_REVIEW_LIMITS.jsonDepth) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_JSON_LIMIT_EXCEEDED",
        `${relativePath} exceeds the JSON nesting limit`,
      );
    }
    skipWhitespace();
    const character = text[cursor];
    if (character === "{") return parseObject(depth);
    if (character === "[") return parseArray(depth);
    if (character === '"') {
      parseString();
      return;
    }
    for (const literal of ["true", "false", "null"]) {
      if (text.startsWith(literal, cursor)) {
        cursor += literal.length;
        return;
      }
    }
    const number = text.slice(cursor).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/u)?.[0];
    if (!number) {
      fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} contains an invalid value`);
    }
    cursor += number.length;
  }

  skipWhitespace();
  parseValue(0);
  skipWhitespace();
  if (cursor !== text.length) {
    fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} contains trailing JSON data`);
  }
  try {
    return JSON.parse(text);
  } catch {
    fail("AEN_D1A_OSV_ARCHIVE_JSON_INVALID", `${relativePath} is not valid JSON`);
  }
}

function assertOsvReviewExpectation({ ecosystem, requiredAffectedEcosystem }) {
  if (
    typeof ecosystem !== "string" ||
    !/^[A-Za-z][A-Za-z0-9._-]{0,63}$/u.test(ecosystem) ||
    typeof requiredAffectedEcosystem !== "string" ||
    !requiredAffectedEcosystem.startsWith(`${ecosystem}:`) ||
    !/^[A-Za-z][A-Za-z0-9._-]{0,63}:v[0-9]+(?:\.[0-9]+)*$/u.test(requiredAffectedEcosystem)
  ) {
    fail(
      "AEN_D1A_OSV_ARCHIVE_EXPECTATION_INVALID",
      "OSV ecosystem review requires one exact ecosystem and versioned affected sentinel",
    );
  }
}

function advisoryIdSetDigest(ids) {
  return sha256(Buffer.from(`${[...ids].sort().join("\n")}\n`, "utf8"));
}

export function reviewOsvEcosystemArchiveCandidate({
  archivePath,
  expectedArchive,
  expectedTree,
  ecosystem,
  requiredAffectedEcosystem,
}) {
  assertExpectedIdentity(expectedArchive, expectedTree);
  assertOsvReviewExpectation({ ecosystem, requiredAffectedEcosystem });
  const archive = readExactArchive(archivePath, expectedArchive);
  const entries = inspectScannerDatabaseArchive(archive, expectedTree);
  const advisoryIds = new Set();
  const files = [];
  let affectedRecordCount = 0;
  let requiredAffectedRecordCount = 0;

  for (const entry of entries) {
    if (entry.directory) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_TOPOLOGY_INVALID",
        "OSV ecosystem archive must contain only root-level advisory JSON files",
      );
    }
    if (path.posix.dirname(entry.relativePath) !== "." || !entry.relativePath.endsWith(".json")) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_TOPOLOGY_INVALID",
        `${entry.relativePath} is not one root-level advisory JSON file`,
      );
    }
    const body = inflateEntry(archive, entry);
    const value = parseStrictJson(body, entry.relativePath);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID",
        `${entry.relativePath} does not contain one advisory object`,
      );
    }
    if (
      typeof value.id !== "string" ||
      value.id.length === 0 ||
      Buffer.byteLength(value.id, "utf8") > OSV_ECOSYSTEM_REVIEW_LIMITS.advisoryIdBytes ||
      `${value.id}.json` !== entry.relativePath
    ) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID",
        `${entry.relativePath} advisory ID does not reconcile exactly with its path`,
      );
    }
    if (advisoryIds.has(value.id)) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID",
        `${entry.relativePath} duplicates an advisory ID`,
      );
    }
    advisoryIds.add(value.id);
    if (!Array.isArray(value.affected)) {
      fail(
        "AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID",
        `${entry.relativePath} does not contain an affected-record array`,
      );
    }
    for (const affected of value.affected) {
      const affectedEcosystem = affected?.package?.ecosystem;
      if (
        !affected ||
        typeof affected !== "object" ||
        Array.isArray(affected) ||
        !affected.package ||
        typeof affected.package !== "object" ||
        Array.isArray(affected.package) ||
        typeof affectedEcosystem !== "string" ||
        !affectedEcosystem.startsWith(`${ecosystem}:`)
      ) {
        fail(
          "AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID",
          `${entry.relativePath} contains an out-of-ecosystem affected record`,
        );
      }
      affectedRecordCount += 1;
      if (affectedEcosystem === requiredAffectedEcosystem) requiredAffectedRecordCount += 1;
    }
    files.push({ path: entry.relativePath, bytes: body.byteLength, sha256: sha256(body) });
  }

  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  const tree = {
    fileCount: files.length,
    sourceSetSha256: sourceSetDigest(files),
    totalBytes: files.reduce((total, file) => total + file.bytes, 0),
  };
  assertTreeIdentity(tree, expectedTree);
  if (advisoryIds.size !== expectedTree.fileCount) {
    fail(
      "AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID",
      "OSV advisory IDs and archive paths are not an exact bijection",
    );
  }
  if (requiredAffectedRecordCount === 0) {
    fail(
      "AEN_D1A_OSV_ARCHIVE_SENTINEL_MISSING",
      `OSV archive has no ${requiredAffectedEcosystem} affected record`,
    );
  }
  readExactArchive(archivePath, expectedArchive);

  return Object.freeze({
    activationAuthority: "NONE",
    acquisitionClass: "NONAUTHORIZING_CANDIDATE_REVIEW",
    advisoryIdPathBijection: true,
    advisoryIdSetSha256: advisoryIdSetDigest(advisoryIds),
    affectedRecordCount,
    archive: Object.freeze({ ...expectedArchive }),
    ecosystem,
    jsonPolicy: "FATAL_UTF8_DUPLICATE_KEY_REJECTING_V1",
    kind: "agng.aen.d1a.osv-ecosystem-archive-review.v1",
    networkAuthority: "NONE",
    requiredAffectedEcosystem,
    requiredAffectedRecordPresent: true,
    schemaVersion: 1,
    status: "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING",
    tree: Object.freeze({ ...expectedTree }),
    trustedProductionPin: false,
    uniqueAdvisoryIds: advisoryIds.size,
  });
}

/**
 * Adopts the already-reviewed Alpine snapshot for one bounded D1A scanner purpose through the
 * exact committed scanner policy. This receipt deliberately does not rewrite the historical
 * candidate review: that earlier observation remains nonauthorizing and not a production pin.
 */
export function deriveOsvAlpineCommittedPolicyAdoption({
  candidateReview,
  candidateReviewReceipt,
  expectedArchive,
  expectedTree,
  scannerPolicySha256,
  sourceCommit,
  sourceTree,
  sourceSetSha256,
}) {
  const code = "AEN_D1A_OSV_ALPINE_POLICY_ADOPTION_INVALID";
  assertExpectedIdentity(expectedArchive, expectedTree);
  assertExactKeys(candidateReview, OSV_REVIEW_KEYS, "Alpine OSV candidate review");
  assertExactKeys(candidateReview.archive, ["bytes", "sha256"], "Alpine OSV review archive");
  assertExactKeys(
    candidateReview.tree,
    ["fileCount", "sourceSetSha256", "totalBytes"],
    "Alpine OSV review tree",
  );
  assertExactKeys(
    candidateReviewReceipt,
    ["bytes", "sha256"],
    "Alpine OSV candidate review receipt identity",
  );
  if (
    candidateReview.schemaVersion !== 1 ||
    candidateReview.kind !== "agng.aen.d1a.osv-ecosystem-archive-review.v1" ||
    candidateReview.status !== "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING" ||
    candidateReview.acquisitionClass !== "NONAUTHORIZING_CANDIDATE_REVIEW" ||
    candidateReview.ecosystem !== "Alpine" ||
    candidateReview.requiredAffectedEcosystem !== "Alpine:v3.24" ||
    candidateReview.requiredAffectedRecordPresent !== true ||
    candidateReview.trustedProductionPin !== false ||
    candidateReview.networkAuthority !== "NONE" ||
    candidateReview.activationAuthority !== "NONE" ||
    candidateReview.archive.bytes !== expectedArchive.bytes ||
    candidateReview.archive.sha256 !== expectedArchive.sha256 ||
    candidateReview.tree.fileCount !== expectedTree.fileCount ||
    candidateReview.tree.totalBytes !== expectedTree.totalBytes ||
    candidateReview.tree.sourceSetSha256 !== expectedTree.sourceSetSha256 ||
    !Number.isSafeInteger(candidateReviewReceipt.bytes) ||
    candidateReviewReceipt.bytes <= 0 ||
    !SHA256_PATTERN.test(candidateReviewReceipt.sha256) ||
    !SHA256_PATTERN.test(scannerPolicySha256) ||
    !GIT_OBJECT_PATTERN.test(sourceCommit) ||
    !GIT_OBJECT_PATTERN.test(sourceTree) ||
    !SHA256_PATTERN.test(sourceSetSha256)
  ) {
    fail(code, "Alpine OSV adoption inputs do not bind the exact committed D1A policy snapshot");
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KIND,
    status: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
    purpose: OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
    scannerPolicySha256,
    sourceCommit,
    sourceTree,
    sourceSetSha256,
    archive: Object.freeze({ ...expectedArchive }),
    candidateReview: Object.freeze({
      bytes: candidateReviewReceipt.bytes,
      sha256: candidateReviewReceipt.sha256,
      status: candidateReview.status,
      trustedProductionPin: false,
    }),
    eligibleForBoundedD1aSnapshotScan: true,
    scopeBoundary: "EXACT_ARCHIVE_EXACT_IMAGE_SNAPSHOT_NO_GLOBAL_ZERO_CLAIM",
    globalZeroAdvisoryClaim: false,
    networkAuthority: "NONE",
    runtimeAuthority: "NONE",
    activationAuthority: "NONE",
  });
}

/**
 * Re-derives and byte-semantically verifies the committed-policy adoption from independently
 * verified review, policy, source, and archive identities. Callers do not supply an approval bit:
 * the only accepted authority remains the exact committed policy projection and activation stays
 * NONE.
 */
export function verifyOsvAlpineCommittedPolicyAdoption({
  adoption,
  candidateReview,
  candidateReviewReceipt,
  expectedArchive,
  expectedTree,
  scannerPolicySha256,
  sourceCommit,
  sourceTree,
  sourceSetSha256,
}) {
  const code = "AEN_D1A_OSV_ALPINE_POLICY_ADOPTION_INVALID";
  assertExactKeys(
    adoption,
    OSV_ALPINE_COMMITTED_POLICY_ADOPTION_KEYS,
    "Alpine OSV committed-policy adoption",
  );
  const expected = deriveOsvAlpineCommittedPolicyAdoption({
    candidateReview,
    candidateReviewReceipt,
    expectedArchive,
    expectedTree,
    scannerPolicySha256,
    sourceCommit,
    sourceTree,
    sourceSetSha256,
  });
  if (canonicalSemanticJson(adoption) !== canonicalSemanticJson(expected)) {
    fail(code, "Alpine OSV committed-policy adoption differs from its exact derivation");
  }
  return expected;
}

function inventoryExpandedTree(root) {
  assertOwnerDirectory(root, "expanded database root");
  const files = [];
  let totalBytes = 0;

  function visit(directory, prefix) {
    assertOwnerDirectory(directory, "expanded database directory");
    const names = readdirSync(directory).sort();
    for (const name of names) {
      const normalizedName = name.normalize("NFC");
      if (
        name !== normalizedName ||
        name.includes("/") ||
        name.includes("\\") ||
        name === "." ||
        name === ".."
      ) {
        fail("AEN_D1A_DATABASE_TREE_INVALID", "expanded database path is not canonical");
      }
      const relativePath = prefix ? `${prefix}/${name}` : name;
      if (Buffer.byteLength(relativePath, "utf8") > SCANNER_DATABASE_LIMITS.pathBytes) {
        fail("AEN_D1A_DATABASE_TREE_INVALID", "expanded database path exceeds fixed limits");
      }
      const absolutePath = path.join(directory, name);
      const before = lstatSync(absolutePath, { bigint: true });
      if (before.isSymbolicLink()) {
        fail("AEN_D1A_DATABASE_TREE_INVALID", "expanded database must not contain symlinks");
      }
      if (before.isDirectory()) {
        const countBeforeDirectory = files.length;
        visit(absolutePath, relativePath);
        if (files.length === countBeforeDirectory) {
          fail(
            "AEN_D1A_DATABASE_TREE_INVALID",
            "expanded database must not contain empty directories",
          );
        }
        continue;
      }
      if (!before.isFile() || before.nlink !== 1n || modeOf(before) !== PRIVATE_FILE_MODE) {
        fail(
          "AEN_D1A_DATABASE_TREE_INVALID",
          "expanded database entries must be owner-private one-link regular files",
        );
      }
      if (
        before.size > BigInt(SCANNER_DATABASE_LIMITS.fileBytes) ||
        files.length + 1 > SCANNER_DATABASE_LIMITS.files
      ) {
        fail("AEN_D1A_DATABASE_ZIP_LIMIT_EXCEEDED", "expanded database exceeds fixed limits");
      }
      let descriptor;
      let body;
      try {
        descriptor = openSync(absolutePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
        const opened = fstatSync(descriptor, { bigint: true });
        if (!sameStat(before, opened)) {
          fail("AEN_D1A_DATABASE_TREE_DRIFT", "expanded database changed before read");
        }
        body = readFileSync(descriptor);
        const after = fstatSync(descriptor, { bigint: true });
        if (!sameStat(opened, after) || BigInt(body.byteLength) !== after.size) {
          fail("AEN_D1A_DATABASE_TREE_DRIFT", "expanded database changed during read");
        }
      } finally {
        if (descriptor !== undefined) closeSync(descriptor);
      }
      totalBytes += body.byteLength;
      if (totalBytes > SCANNER_DATABASE_LIMITS.totalBytes) {
        fail("AEN_D1A_DATABASE_ZIP_LIMIT_EXCEEDED", "expanded database exceeds fixed limits");
      }
      files.push({ path: relativePath, bytes: body.byteLength, sha256: sha256(body) });
    }
  }

  visit(root, "");
  files.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return Object.freeze({
    fileCount: files.length,
    files: Object.freeze(files.map((entry) => Object.freeze(entry))),
    sourceSetSha256: sourceSetDigest(files),
    totalBytes,
  });
}

function assertTreeIdentity(actual, expectedTree) {
  if (
    actual.fileCount !== expectedTree.fileCount ||
    actual.totalBytes !== expectedTree.totalBytes ||
    actual.sourceSetSha256 !== expectedTree.sourceSetSha256
  ) {
    fail(
      "AEN_D1A_DATABASE_TREE_IDENTITY_INVALID",
      "expanded database differs from its exact canonical tree identity",
    );
  }
}

export function verifyScannerDatabaseCapsule({ directory, expectedTree }) {
  assertExpectedTreeIdentity(expectedTree);
  const actual = inventoryExpandedTree(directory);
  assertTreeIdentity(actual, expectedTree);
  return actual;
}

function immutableReceipt(expectedArchive, expectedTree) {
  return Object.freeze({
    activationAuthority: "NONE",
    archive: Object.freeze({ ...expectedArchive }),
    extractionImplementation: "NODE_ZLIB_BOUNDED_ZIP_V1",
    kind: "agng.aen.d1a.scanner-database-capsule.v1",
    networkAuthority: "NONE",
    schemaVersion: 1,
    status: "PINNED_OFFLINE_DATABASE_PREPARED",
    tree: Object.freeze({ ...expectedTree }),
  });
}

export function prepareScannerDatabaseCapsule({
  archivePath,
  storeRoot,
  expectedArchive,
  expectedTree,
}) {
  assertExpectedIdentity(expectedArchive, expectedTree);
  assertOwnerDirectory(storeRoot, "database content store");
  const archive = readExactArchive(archivePath, expectedArchive);
  const entries = inspectScannerDatabaseArchive(archive, expectedTree);
  const directoryName = `sha256-${expectedTree.sourceSetSha256}`;
  const published = path.join(storeRoot, directoryName);
  try {
    const existing = lstatSync(published, { bigint: true });
    if (!existing.isDirectory() || existing.isSymbolicLink()) {
      fail("AEN_D1A_DATABASE_PUBLISH_INVALID", "content-addressed database is not a directory");
    }
    assertTreeIdentity(inventoryExpandedTree(published), expectedTree);
    readExactArchive(archivePath, expectedArchive);
    return Object.freeze({
      directory: published,
      receipt: immutableReceipt(expectedArchive, expectedTree),
    });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const temporary = mkdtempSync(path.join(storeRoot, `.extract-${expectedTree.sourceSetSha256}-`));
  let publishedByThisCall = false;
  try {
    chmodSync(temporary, OWNER_DIRECTORY_MODE);
    assertOwnerDirectory(temporary, "exclusive extraction directory");
    for (const entry of entries) {
      if (entry.directory) continue;
      ensureExtractionParent(temporary, entry.relativePath);
      const destination = path.join(temporary, ...entry.relativePath.split("/"));
      writePrivateFile(destination, inflateEntry(archive, entry));
    }
    const inventory = inventoryExpandedTree(temporary);
    assertTreeIdentity(inventory, expectedTree);
    readExactArchive(archivePath, expectedArchive);
    try {
      renameSync(temporary, published);
      publishedByThisCall = true;
    } catch (error) {
      if (!["EEXIST", "ENOTEMPTY"].includes(error?.code)) throw error;
    }
    assertTreeIdentity(inventoryExpandedTree(published), expectedTree);
    readExactArchive(archivePath, expectedArchive);
    return Object.freeze({
      directory: published,
      receipt: immutableReceipt(expectedArchive, expectedTree),
    });
  } finally {
    if (!publishedByThisCall) rmSync(temporary, { force: true, recursive: true });
  }
}
