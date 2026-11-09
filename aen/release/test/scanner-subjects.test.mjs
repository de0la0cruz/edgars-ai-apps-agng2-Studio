import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { sha256 } from "../scripts/lib.mjs";
import { canonicalScannerSourceBundleFromEntries } from "../scripts/scanner-subjects.mjs";
import { readVerifiedCommittedDirectory } from "../scripts/verify-source-lock.mjs";

function entry(filePath, text) {
  const body = Buffer.from(text, "utf8");
  return { path: filePath, body, bytes: body.byteLength, sha256: sha256(body) };
}

test("canonical source bundle is order-independent and records narrow binary exclusions", () => {
  const entries = [
    entry("aen/node/main.go", "package main\n"),
    entry("aen/release/policy.json", '{"status":"NONE"}\n'),
    entry("aen/evidence/a1/source.sbom.json.gz", "compressed-fixture\n"),
  ];
  const first = canonicalScannerSourceBundleFromEntries(entries);
  const second = canonicalScannerSourceBundleFromEntries([...entries].reverse());
  assert.equal(first.sha256, second.sha256);
  assert.deepEqual(first.files, second.files);
  assert.deepEqual(first.excludedFiles, [
    {
      path: "aen/evidence/a1/source.sbom.json.gz",
      bytes: 19,
      sha256: sha256(Buffer.from("compressed-fixture\n")),
      reason: "VERSIONED_COMPRESSED_EVIDENCE_NOT_SOURCE_TEXT",
    },
  ]);
  assert.equal(first.body.subarray(-1024).equals(Buffer.alloc(1024)), true);
});

test("bundle rejects aliases, drift, noncanonical text, and unclassified files", () => {
  const valid = entry("aen/node/main.go", "package main\n");
  assert.throws(
    () => canonicalScannerSourceBundleFromEntries([valid, valid]),
    /AEN_D1A_SOURCE_BUNDLE_INVALID/u,
  );
  assert.throws(
    () => canonicalScannerSourceBundleFromEntries([{ ...valid, sha256: "0".repeat(64) }]),
    /AEN_D1A_SOURCE_BUNDLE_INVALID/u,
  );
  for (const text of ["line\r\n", "\ufeffline\n", "line\0\n"]) {
    assert.throws(
      () => canonicalScannerSourceBundleFromEntries([entry("aen/node/main.go", text)]),
      /AEN_D1A_SOURCE_BUNDLE_INVALID/u,
    );
  }
  assert.throws(
    () => canonicalScannerSourceBundleFromEntries([entry("aen/node/opaque.bin", "opaque")]),
    /no reviewed text or binary-exclusion classification/u,
  );
});

test("committed scanner subjects come from independently verified Git object bytes", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "agng-aen-scanner-git-subject-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  execFileSync("/usr/bin/git", ["init", "--quiet", root]);
  execFileSync("/usr/bin/git", ["-C", root, "config", "user.name", "AEN fixture"]);
  execFileSync("/usr/bin/git", ["-C", root, "config", "user.email", "aen@invalid.local"]);
  mkdirSync(path.join(root, "aen/node"), { recursive: true });
  writeFileSync(path.join(root, "aen/node/main.go"), "package main\n", "utf8");
  execFileSync("/usr/bin/git", ["-C", root, "add", "aen/node/main.go"]);
  execFileSync("/usr/bin/git", ["-C", root, "commit", "--quiet", "-m", "fixture"]);
  const commit = execFileSync("/usr/bin/git", ["-C", root, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  writeFileSync(path.join(root, "aen/node/main.go"), "package tampered\n", "utf8");
  const entries = readVerifiedCommittedDirectory(root, "aen", commit);
  assert.equal(entries.length, 1);
  assert.equal(entries[0].path, "node/main.go");
  assert.equal(entries[0].body.toString("utf8"), "package main\n");
  assert.equal(entries[0].sha256, sha256(Buffer.from("package main\n")));
  assert.notEqual(entries[0].body.toString("utf8"), "package tampered\n");
});
