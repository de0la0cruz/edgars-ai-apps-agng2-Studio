import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { URL } from "node:url";

import {
  OSV_ECOSYSTEM_REVIEW_LIMITS,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
  OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
  deriveOsvAlpineCommittedPolicyAdoption,
  prepareScannerDatabaseCapsule,
  reviewOsvEcosystemArchiveCandidate,
  SCANNER_DATABASE_LIMITS,
  verifyOsvAlpineCommittedPolicyAdoption,
  verifyScannerDatabaseCapsule,
} from "../scripts/scanner-database-capsule.mjs";
import { sha256, sourceSetDigest } from "../scripts/lib.mjs";

const MODULE_URL = new URL("../scripts/scanner-database-capsule.mjs", import.meta.url).href;

const CRC32_TABLE = Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit += 1) {
    value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

function crc32(body) {
  let value = 0xffffffff;
  for (const byte of body) value = CRC32_TABLE[(value ^ byte) & 0xff] ^ (value >>> 8);
  return (value ^ 0xffffffff) >>> 0;
}

function temporaryRoot(t, prefix = "agng-scanner-database-") {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  chmodSync(root, 0o700);
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

function zipArchive(entries) {
  const locals = [];
  const centrals = [];
  let localOffset = 0;
  for (const entry of entries) {
    const body = Buffer.from(entry.body ?? "", "utf8");
    const name = Buffer.from(entry.name, "utf8");
    const flags = entry.flags ?? 0x0800;
    const mode = entry.mode ?? 0o100600;
    const declaredBytes = entry.declaredBytes ?? body.byteLength;
    const checksum = crc32(body);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(flags, 6);
    local.writeUInt16LE(0, 8);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(body.byteLength, 18);
    local.writeUInt32LE(declaredBytes, 22);
    local.writeUInt16LE(name.byteLength, 26);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE((3 << 8) | 20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(flags, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(body.byteLength, 20);
    central.writeUInt32LE(declaredBytes, 24);
    central.writeUInt16LE(name.byteLength, 28);
    central.writeUInt32LE((((mode & 0xffff) * 0x10000) | (entry.dosAttributes ?? 0)) >>> 0, 38);
    central.writeUInt32LE(localOffset, 42);

    const localRecord = Buffer.concat([local, name, body]);
    locals.push(localRecord);
    centrals.push(central, name);
    localOffset += localRecord.byteLength;
  }
  const centralDirectory = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDirectory.byteLength, 12);
  eocd.writeUInt32LE(localOffset, 16);
  return Buffer.concat([...locals, centralDirectory, eocd]);
}

function expectedTree(entries) {
  const files = entries
    .filter((entry) => (entry.mode ?? 0o100600) >>> 12 === 0o10)
    .map((entry) => {
      const body = Buffer.from(entry.body ?? "", "utf8");
      return { path: entry.name, bytes: body.byteLength, sha256: sha256(body) };
    })
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  return {
    fileCount: files.length,
    sourceSetSha256: sourceSetDigest(files),
    totalBytes: files.reduce((sum, entry) => sum + entry.bytes, 0),
  };
}

function fixture(t, entries) {
  const root = temporaryRoot(t);
  const storeRoot = path.join(root, "store");
  const archivePath = path.join(root, "database.zip");
  mkdirSync(storeRoot, { mode: 0o700 });
  const archive = zipArchive(entries);
  writeFileSync(archivePath, archive, { mode: 0o600 });
  chmodSync(archivePath, 0o600);
  return {
    archive,
    archivePath,
    expectedArchive: { bytes: archive.byteLength, sha256: sha256(archive) },
    expectedTree: expectedTree(entries),
    root,
    storeRoot,
  };
}

function alpineAdvisory(id, ecosystem = "Alpine:v3.24") {
  return `${JSON.stringify({
    schema_version: "1.7.5",
    id,
    affected: [{ package: { name: "fixture", ecosystem } }],
  })}\n`;
}

function reviewCandidate(value, overrides = {}) {
  return reviewOsvEcosystemArchiveCandidate({
    archivePath: value.archivePath,
    expectedArchive: value.expectedArchive,
    expectedTree: value.expectedTree,
    ecosystem: "Alpine",
    requiredAffectedEcosystem: "Alpine:v3.24",
    ...overrides,
  });
}

function runChild(options) {
  const program = `
    import { prepareScannerDatabaseCapsule } from ${JSON.stringify(MODULE_URL)};
    try {
      const result = prepareScannerDatabaseCapsule(${JSON.stringify(options)});
      process.stdout.write(JSON.stringify({ directory: result.directory, receipt: result.receipt }));
    } catch (error) {
      process.stderr.write(String(error));
      process.exitCode = 1;
    }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", program], {
      env: { PATH: "/usr/bin:/bin" },
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      if (status !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8")));
        return;
      }
      resolve(JSON.parse(Buffer.concat(stdout).toString("utf8")));
    });
  });
}

test("bounded ZIP preparation publishes one exact private content-addressed tree", (t) => {
  const entries = [
    { name: "ID/GO-TEST-0001.json", body: '{"id":1}\n' },
    { name: "index/db.json", body: '{"modified":"fixed"}\n' },
  ];
  const value = fixture(t, entries);
  const first = prepareScannerDatabaseCapsule(value);
  assert.equal(
    first.directory,
    path.join(value.storeRoot, `sha256-${value.expectedTree.sourceSetSha256}`),
  );
  assert.equal(lstatSync(first.directory).mode & 0o777, 0o700);
  assert.equal(lstatSync(path.join(first.directory, "index/db.json")).mode & 0o777, 0o600);
  assert.equal(
    readFileSync(path.join(first.directory, "ID/GO-TEST-0001.json"), "utf8"),
    '{"id":1}\n',
  );
  assert.equal(Object.isFrozen(first), true);
  assert.equal(Object.isFrozen(first.receipt), true);
  assert.equal(Object.isFrozen(first.receipt.archive), true);
  assert.equal(Object.isFrozen(first.receipt.tree), true);
  assert.deepEqual(first.receipt, {
    activationAuthority: "NONE",
    archive: value.expectedArchive,
    extractionImplementation: "NODE_ZLIB_BOUNDED_ZIP_V1",
    kind: "agng.aen.d1a.scanner-database-capsule.v1",
    networkAuthority: "NONE",
    schemaVersion: 1,
    status: "PINNED_OFFLINE_DATABASE_PREPARED",
    tree: value.expectedTree,
  });
  assert.deepEqual(
    verifyScannerDatabaseCapsule({ directory: first.directory, expectedTree: value.expectedTree }),
    {
      fileCount: 2,
      files: [
        {
          path: "ID/GO-TEST-0001.json",
          bytes: 9,
          sha256: createHash("sha256").update('{"id":1}\n').digest("hex"),
        },
        {
          path: "index/db.json",
          bytes: 21,
          sha256: createHash("sha256").update('{"modified":"fixed"}\n').digest("hex"),
        },
      ],
      sourceSetSha256: value.expectedTree.sourceSetSha256,
      totalBytes: 30,
    },
  );

  const second = prepareScannerDatabaseCapsule(value);
  assert.equal(second.directory, first.directory);
  assert.deepEqual(second.receipt, first.receipt);
  assert.deepEqual(readdirSync(value.storeRoot), [`sha256-${value.expectedTree.sourceSetSha256}`]);
});

test("strict OSV ecosystem review binds a one-to-one advisory set without granting authority", (t) => {
  const value = fixture(t, [
    {
      name: "ALPINE-CVE-2026-0001.json",
      body: alpineAdvisory("ALPINE-CVE-2026-0001"),
    },
    {
      name: "ALPINE-CVE-2026-0002.json",
      body: alpineAdvisory("ALPINE-CVE-2026-0002", "Alpine:v3.23"),
    },
  ]);
  const receipt = reviewCandidate(value);
  assert.equal(receipt.status, "OSV_ECOSYSTEM_ARCHIVE_CANDIDATE_REVIEWED_NONAUTHORIZING");
  assert.equal(receipt.activationAuthority, "NONE");
  assert.equal(receipt.networkAuthority, "NONE");
  assert.equal(receipt.trustedProductionPin, false);
  assert.equal(receipt.advisoryIdPathBijection, true);
  assert.equal(receipt.uniqueAdvisoryIds, 2);
  assert.equal(receipt.affectedRecordCount, 2);
  assert.equal(receipt.requiredAffectedRecordPresent, true);
  assert.match(receipt.advisoryIdSetSha256, /^[a-f0-9]{64}$/u);
  assert.deepEqual(receipt.archive, value.expectedArchive);
  assert.deepEqual(receipt.tree, value.expectedTree);
  assert.equal(Object.isFrozen(receipt), true);
  assert.equal(Object.isFrozen(receipt.archive), true);
  assert.equal(Object.isFrozen(receipt.tree), true);
  assert.deepEqual(OSV_ECOSYSTEM_REVIEW_LIMITS, {
    advisoryIdBytes: 512,
    jsonDepth: 256,
  });
});

test("committed policy adopts the reviewed Alpine snapshot without rewriting review authority", (t) => {
  const value = fixture(t, [
    {
      name: "ALPINE-CVE-2026-0001.json",
      body: alpineAdvisory("ALPINE-CVE-2026-0001"),
    },
  ]);
  const candidateReview = reviewCandidate(value);
  const reviewBody = Buffer.from(`${JSON.stringify(candidateReview)}\n`, "utf8");
  const input = {
    candidateReview,
    candidateReviewReceipt: { bytes: reviewBody.byteLength, sha256: sha256(reviewBody) },
    expectedArchive: value.expectedArchive,
    expectedTree: value.expectedTree,
    scannerPolicySha256: "a".repeat(64),
    sourceCommit: "b".repeat(40),
    sourceTree: "c".repeat(40),
    sourceSetSha256: "d".repeat(64),
  };
  const adoption = deriveOsvAlpineCommittedPolicyAdoption(input);
  assert.equal(adoption.status, OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS);
  assert.equal(adoption.purpose, OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE);
  assert.equal(adoption.eligibleForBoundedD1aSnapshotScan, true);
  assert.equal(adoption.globalZeroAdvisoryClaim, false);
  assert.equal(adoption.activationAuthority, "NONE");
  assert.equal(adoption.candidateReview.trustedProductionPin, false);
  assert.equal(candidateReview.trustedProductionPin, false);
  assert.doesNotMatch(JSON.stringify(adoption), /\/Users\/|\/private\/|\/tmp\//u);
  assert.deepEqual(verifyOsvAlpineCommittedPolicyAdoption({ adoption, ...input }), adoption);

  assert.throws(
    () =>
      verifyOsvAlpineCommittedPolicyAdoption({
        ...input,
        adoption: { ...adoption, globalZeroAdvisoryClaim: true },
      }),
    /AEN_D1A_OSV_ALPINE_POLICY_ADOPTION_INVALID/u,
  );

  for (const mutate of [
    (hostile) => {
      hostile.candidateReview = { ...hostile.candidateReview, trustedProductionPin: true };
    },
    (hostile) => {
      hostile.scannerPolicySha256 = "0".repeat(63);
    },
    (hostile) => {
      hostile.sourceCommit = "0".repeat(64);
    },
  ]) {
    const hostile = { ...input };
    mutate(hostile);
    assert.throws(
      () => deriveOsvAlpineCommittedPolicyAdoption(hostile),
      /AEN_D1A_OSV_ALPINE_POLICY_ADOPTION_INVALID/u,
    );
  }
});

test("OSV review rejects malformed UTF-8, JSON, and duplicate decoded keys", async (t) => {
  const scenarios = [
    [
      "fatal-utf8",
      Buffer.from([
        ...Buffer.from('{"id":"ALPINE-CVE-2026-0001","affected":[],'),
        0xc3,
        0x28,
        ...Buffer.from("}"),
      ]),
      /AEN_D1A_OSV_ARCHIVE_JSON_INVALID/u,
    ],
    ["malformed-json", '{"id":"ALPINE-CVE-2026-0001","affected":[}\n', /JSON_INVALID/u],
    [
      "duplicate-literal-key",
      '{"id":"ALPINE-CVE-2026-0001","id":"ALPINE-CVE-2026-0001","affected":[]}\n',
      /JSON_DUPLICATE_KEY/u,
    ],
    [
      "duplicate-escaped-key-alias",
      '{"id":"ALPINE-CVE-2026-0001","\\u0069d":"ALPINE-CVE-2026-0001","affected":[]}\n',
      /JSON_DUPLICATE_KEY/u,
    ],
  ];
  for (const [name, body, pattern] of scenarios) {
    await t.test(name, (t) => {
      const value = fixture(t, [{ name: "ALPINE-CVE-2026-0001.json", body }]);
      assert.throws(() => reviewCandidate(value), pattern);
    });
  }
});

test("OSV review rejects archive drift, path/ID mismatch, topology drift, and missing v3.24", async (t) => {
  const scenarios = [
    [
      "path-id-mismatch",
      [{ name: "ALPINE-CVE-2026-0001.json", body: alpineAdvisory("OTHER-ID") }],
      /AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID/u,
    ],
    [
      "nested-advisory",
      [
        {
          name: "nested/ALPINE-CVE-2026-0001.json",
          body: alpineAdvisory("ALPINE-CVE-2026-0001"),
        },
      ],
      /AEN_D1A_OSV_ARCHIVE_TOPOLOGY_INVALID/u,
    ],
    [
      "missing-required-ecosystem",
      [
        {
          name: "ALPINE-CVE-2026-0001.json",
          body: alpineAdvisory("ALPINE-CVE-2026-0001", "Alpine:v3.23"),
        },
      ],
      /AEN_D1A_OSV_ARCHIVE_SENTINEL_MISSING/u,
    ],
    [
      "foreign-ecosystem",
      [
        {
          name: "ALPINE-CVE-2026-0001.json",
          body: alpineAdvisory("ALPINE-CVE-2026-0001", "Go"),
        },
      ],
      /AEN_D1A_OSV_ARCHIVE_ADVISORY_INVALID/u,
    ],
  ];
  for (const [name, entries, pattern] of scenarios) {
    await t.test(name, (t) => {
      const value = fixture(t, entries);
      assert.throws(() => reviewCandidate(value), pattern);
    });
  }

  await t.test("archive-sha-drift", (t) => {
    const value = fixture(t, [
      {
        name: "ALPINE-CVE-2026-0001.json",
        body: alpineAdvisory("ALPINE-CVE-2026-0001"),
      },
    ]);
    assert.throws(
      () =>
        reviewCandidate(value, {
          expectedArchive: { ...value.expectedArchive, sha256: "0".repeat(64) },
        }),
      /AEN_D1A_DATABASE_ARCHIVE_INVALID/u,
    );
  });

  await t.test("expanded-tree-drift", (t) => {
    const value = fixture(t, [
      {
        name: "ALPINE-CVE-2026-0001.json",
        body: alpineAdvisory("ALPINE-CVE-2026-0001"),
      },
    ]);
    assert.throws(
      () =>
        reviewCandidate(value, {
          expectedTree: { ...value.expectedTree, sourceSetSha256: "f".repeat(64) },
        }),
      /AEN_D1A_DATABASE_TREE_IDENTITY_INVALID/u,
    );
  });
});

test("wrong archive and expanded-tree identities fail closed", (t) => {
  const value = fixture(t, [{ name: "index/db.json", body: "exact\n" }]);
  assert.throws(
    () =>
      prepareScannerDatabaseCapsule({
        ...value,
        expectedArchive: { ...value.expectedArchive, sha256: "0".repeat(64) },
      }),
    /AEN_D1A_DATABASE_ARCHIVE_INVALID/u,
  );
  assert.throws(
    () =>
      prepareScannerDatabaseCapsule({
        ...value,
        expectedTree: { ...value.expectedTree, sourceSetSha256: "f".repeat(64) },
      }),
    /AEN_D1A_DATABASE_TREE_IDENTITY_INVALID/u,
  );
  assert.deepEqual(readdirSync(value.storeRoot), []);
});

test("traversal, absolute, backslash, Unicode alias, and duplicate normalized paths are rejected", async (t) => {
  const scenarios = [
    ["traversal", [{ name: "../escape", body: "x" }]],
    ["absolute", [{ name: "/absolute", body: "x" }]],
    ["backslash", [{ name: "path\\alias", body: "x" }]],
    ["unicode", [{ name: "e\u0301.json", body: "x" }]],
    [
      "duplicate-case",
      [
        { name: "ID/one.json", body: "x" },
        { name: "id/ONE.json", body: "y" },
      ],
    ],
  ];
  for (const [name, entries] of scenarios) {
    await t.test(name, (t) => {
      const value = fixture(t, entries);
      assert.throws(
        () => prepareScannerDatabaseCapsule(value),
        /AEN_D1A_DATABASE_ZIP_PATH_INVALID/u,
      );
      assert.deepEqual(readdirSync(value.storeRoot), []);
    });
  }
});

test("symlinks and special Unix entries are rejected from central-directory metadata", async (t) => {
  for (const [name, mode] of [
    ["symlink", 0o120777],
    ["fifo", 0o010600],
  ]) {
    await t.test(name, (t) => {
      const value = fixture(t, [{ name: `${name}.entry`, body: "target", mode }]);
      value.expectedTree = { fileCount: 1, sourceSetSha256: "0".repeat(64), totalBytes: 6 };
      assert.throws(
        () => prepareScannerDatabaseCapsule(value),
        /AEN_D1A_DATABASE_ZIP_ENTRY_INVALID/u,
      );
      assert.deepEqual(readdirSync(value.storeRoot), []);
    });
  }
});

test("fixed file, count, archive, and expanded-byte ceilings cannot be raised by callers", (t) => {
  assert.deepEqual(SCANNER_DATABASE_LIMITS, {
    archiveBytes: 64 * 1024 * 1024,
    entries: 20_000,
    fileBytes: 32 * 1024 * 1024,
    files: 20_000,
    pathBytes: 1024,
    totalBytes: 512 * 1024 * 1024,
  });
  const value = fixture(t, [
    { name: "oversized.json", body: "x", declaredBytes: SCANNER_DATABASE_LIMITS.fileBytes + 1 },
  ]);
  value.expectedTree = {
    fileCount: 1,
    sourceSetSha256: "0".repeat(64),
    totalBytes: SCANNER_DATABASE_LIMITS.fileBytes + 1,
  };
  assert.throws(() => prepareScannerDatabaseCapsule(value), /AEN_D1A_DATABASE_ZIP_LIMIT_EXCEEDED/u);
  assert.throws(
    () =>
      prepareScannerDatabaseCapsule({
        ...value,
        expectedArchive: {
          bytes: SCANNER_DATABASE_LIMITS.archiveBytes + 1,
          sha256: "0".repeat(64),
        },
      }),
    /AEN_D1A_DATABASE_EXPECTATION_INVALID/u,
  );
});

test("published-tree and archive mutation are detected on reuse", (t) => {
  const value = fixture(t, [{ name: "index/db.json", body: "exact\n" }]);
  const result = prepareScannerDatabaseCapsule(value);
  writeFileSync(path.join(result.directory, "index/db.json"), "mutated\n", { mode: 0o600 });
  assert.throws(
    () => prepareScannerDatabaseCapsule(value),
    /AEN_D1A_DATABASE_TREE_IDENTITY_INVALID/u,
  );

  rmSync(result.directory, { recursive: true });
  writeFileSync(value.archivePath, Buffer.concat([value.archive, Buffer.from("x")]), {
    mode: 0o600,
  });
  assert.throws(() => prepareScannerDatabaseCapsule(value), /AEN_D1A_DATABASE_ARCHIVE_INVALID/u);
});

test("concurrent callers converge on one complete content-addressed directory", async (t) => {
  const value = fixture(t, [
    { name: "ID/GO-TEST-0001.json", body: "one\n" },
    { name: "index/db.json", body: "two\n" },
  ]);
  const options = {
    archivePath: value.archivePath,
    expectedArchive: value.expectedArchive,
    expectedTree: value.expectedTree,
    storeRoot: value.storeRoot,
  };
  const results = await Promise.all(Array.from({ length: 8 }, () => runChild(options)));
  assert.equal(new Set(results.map((entry) => entry.directory)).size, 1);
  assert.equal(new Set(results.map((entry) => JSON.stringify(entry.receipt))).size, 1);
  assert.deepEqual(readdirSync(value.storeRoot), [`sha256-${value.expectedTree.sourceSetSha256}`]);
  assert.equal(existsSync(results[0].directory), true);
  assert.equal(
    readdirSync(value.storeRoot).some((name) => name.startsWith(".extract-")),
    false,
  );
  verifyScannerDatabaseCapsule({
    directory: results[0].directory,
    expectedTree: value.expectedTree,
  });
});
