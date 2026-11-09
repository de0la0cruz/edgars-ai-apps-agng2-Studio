#!/usr/bin/env node

import process from "node:process";
import { fileURLToPath } from "node:url";

import { fail, printFailureAndExit } from "./lib.mjs";
import { materializeContexts } from "./materialize-contexts.mjs";
import { planBuilds } from "./plan-builds.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);

export function parsePrepareBuildArguments(argv) {
  if (
    !Array.isArray(argv) ||
    argv.length !== 2 ||
    argv.some(
      (argument) => typeof argument !== "string" || argument === "" || argument.includes("\0"),
    )
  ) {
    fail(
      "AEN_D1A_BUILD_PREPARE_ARGUMENTS_INVALID",
      "prepare-builds requires exactly the repository root and a fresh owner-local output root",
    );
  }
  return Object.freeze({ repository: argv[0], outputRoot: argv[1] });
}

export function prepareBuilds(repository, outputRoot) {
  const plan = planBuilds(repository, outputRoot);
  const contexts = materializeContexts(plan, repository);
  return Object.freeze({
    schemaVersion: 1,
    kind: "agng.aen.d1a.prepared-two-builds.v1",
    status: "PLAN_AND_TWO_CLOSED_CONTEXTS_PREPARED_NOT_EXECUTED",
    plan,
    contexts,
    activationAuthority: "NONE",
  });
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const { repository, outputRoot } = parsePrepareBuildArguments(process.argv.slice(2));
    process.stdout.write(`${JSON.stringify(prepareBuilds(repository, outputRoot), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
