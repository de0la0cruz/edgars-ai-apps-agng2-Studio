import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { sha256, sourceSetDigest } from "../scripts/lib.mjs";
import { deriveSourceLock } from "../scripts/derive-source-lock.mjs";

const REPOSITORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

test("the committed source-lock bytes match deterministic derivation", () => {
  const sourceLock = JSON.parse(
    readFileSync(path.join(REPOSITORY, "aen/node/source-lock.v1.json"), "utf8"),
  );
  assert.deepEqual(sourceLock, deriveSourceLock(REPOSITORY));
});

test("derive-source-lock inventories every node file except the lock itself", (t) => {
  const repository = mkdtempSync(path.join(os.tmpdir(), "agng-aen-source-lock-"));
  t.after(() => rmSync(repository, { force: true, recursive: true }));
  const nodeRoot = path.join(repository, "aen/node");
  mkdirSync(path.join(nodeRoot, "cmd/aend"), { recursive: true });
  writeFileSync(path.join(nodeRoot, "cmd/aend/main.go"), "package main\n");
  writeFileSync(path.join(nodeRoot, "go.mod"), "module example.invalid/aen\n");
  writeFileSync(path.join(nodeRoot, "source-lock.v1.json"), "stale lock excluded\n");

  const files = [
    {
      path: "cmd/aend/main.go",
      bytes: 13,
      sha256: sha256(Buffer.from("package main\n")),
    },
    {
      path: "go.mod",
      bytes: 27,
      sha256: sha256(Buffer.from("module example.invalid/aen\n")),
    },
  ];
  assert.deepEqual(deriveSourceLock(repository), {
    schemaVersion: 1,
    kind: "agng.aen.node.source-lock.v1",
    entrypointPackages: ["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"],
    sourceSetSha256: sourceSetDigest(files),
    files,
  });
});

test("derive-source-lock rejects unsafe or missing roots", () => {
  assert.throws(() => deriveSourceLock(""), /AEN_D1A_SOURCE_LOCK_DERIVATION_INVALID/u);
  assert.throws(() => deriveSourceLock("/definitely/absent"), /AEN_RELEASE_DIRECTORY_UNSAFE/u);
});
