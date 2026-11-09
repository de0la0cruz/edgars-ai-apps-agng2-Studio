#!/usr/bin/env node

import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { fail, inventoryRegularFiles, printFailureAndExit, sourceSetDigest } from "./lib.mjs";
import { RELEASE_BINARY_PACKAGES } from "./release-binaries.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);

export function deriveSourceLock(repository) {
  if (typeof repository !== "string" || repository === "" || repository.includes("\0")) {
    fail("AEN_D1A_SOURCE_LOCK_DERIVATION_INVALID", "repository path is required");
  }
  const files = inventoryRegularFiles(path.join(path.resolve(repository), "aen/node")).filter(
    (entry) => entry.path !== "source-lock.v1.json",
  );
  if (files.length === 0) {
    fail("AEN_D1A_SOURCE_LOCK_DERIVATION_INVALID", "AEN node source inventory is empty");
  }
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.node.source-lock.v1",
    entrypointPackages: RELEASE_BINARY_PACKAGES,
    sourceSetSha256: sourceSetDigest(files),
    files,
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    if (process.argv.length !== 3) {
      fail(
        "AEN_D1A_SOURCE_LOCK_DERIVATION_INVALID",
        "derive-source-lock requires exactly one repository path",
      );
    }
    process.stdout.write(`${JSON.stringify(deriveSourceLock(process.argv[2]), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
