#!/usr/bin/env node

import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { executeProductionScanners, prepareProductionScannerCapsule } from "./execute-scanners.mjs";
import { assertExactKeys, fail, parseJsonFile, printFailureAndExit } from "./lib.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const PREPARE_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "scannerStateRoot",
  "osvGoArchivePath",
  "osvAlpineArchivePath",
  "goVulndbArchivePath",
  "goVulndbStoreRoot",
  "licenseModuleCacheRoot",
  "stdlibLicensePath",
  "stdlibPatentsPath",
]);
const EXECUTE_KEYS = Object.freeze([
  "repository",
  "buildOutputRoot",
  "scannerStateRoot",
  "readOnlyCapsuleRoot",
]);

function pathOnlyOptions(value, keys, label) {
  assertExactKeys(value, keys, label);
  const options = Object.fromEntries(
    keys.map((key) => {
      const candidate = value[key];
      if (
        typeof candidate !== "string" ||
        candidate.includes("\0") ||
        !path.isAbsolute(candidate) ||
        path.resolve(candidate) !== candidate
      ) {
        fail(
          "AEN_D1A_SCANNER_COMMAND_INVALID",
          `${label}.${key} must be a canonical absolute path`,
        );
      }
      return [key, candidate];
    }),
  );
  return Object.freeze(options);
}

export function parseProductionScannerCommand(value) {
  assertExactKeys(value, ["schemaVersion", "kind", "action", "options"], "scanner command");
  if (
    value.schemaVersion !== 1 ||
    value.kind !== "agng.aen.d1a.production-scanner-command.v1" ||
    !["prepare", "execute"].includes(value.action)
  ) {
    fail("AEN_D1A_SCANNER_COMMAND_INVALID", "scanner command identity or action is invalid");
  }
  const keys = value.action === "prepare" ? PREPARE_KEYS : EXECUTE_KEYS;
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.production-scanner-command.v1",
    action: value.action,
    options: pathOnlyOptions(value.options, keys, `${value.action} scanner command options`),
  });
}

export async function runProductionScannerCommand(value) {
  const command = parseProductionScannerCommand(value);
  return command.action === "prepare"
    ? prepareProductionScannerCapsule(command.options)
    : executeProductionScanners(command.options);
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    if (process.argv.length !== 3) {
      fail(
        "AEN_D1A_SCANNER_COMMAND_INVALID",
        "usage: run-production-scanners.mjs /canonical/absolute/path/to/scanner-command.json",
      );
    }
    const commandPath = process.argv[2];
    if (
      typeof commandPath !== "string" ||
      !path.isAbsolute(commandPath) ||
      path.resolve(commandPath) !== commandPath ||
      path.extname(commandPath) !== ".json"
    ) {
      fail(
        "AEN_D1A_SCANNER_COMMAND_INVALID",
        "scanner command file must be one canonical absolute JSON path",
      );
    }
    const command = parseJsonFile(commandPath, "AEN_D1A_SCANNER_COMMAND_INVALID").value;
    const result = await runProductionScannerCommand(command);
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
