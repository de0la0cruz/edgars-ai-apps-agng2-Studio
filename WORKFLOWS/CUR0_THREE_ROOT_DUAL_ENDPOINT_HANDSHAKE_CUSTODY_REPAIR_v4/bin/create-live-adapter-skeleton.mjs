#!/usr/bin/env node

import path from "node:path";
import { fileURLToPath } from "node:url";
import { argument, fail, readStrictJson, writeJsonAtomic } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

try {
  const outputInput = argument("--output");
  if (!outputInput) fail("usage: node bin/create-live-adapter-skeleton.mjs --output /absolute/LIVE_ADAPTER.v4.json");
  const output = path.resolve(outputInput);
  const order = readStrictJson(path.join(root, "execution/CUR0_DUAL_ENDPOINT_REPAIR_MACHINE_ORDER.v4.json"));
  const operations = {};
  for (const action of order.waves.flatMap((wave) => wave.actions)) {
    operations[action.id] = {
      execute: ["FILL_AUTHENTICATED_EXECUTE_COMMAND", action.id],
      readBack: ["FILL_AUTHORITATIVE_READBACK_COMMAND", action.id],
      reconcileUnknown: ["FILL_UNKNOWN_RECONCILIATION_COMMAND", action.id],
      timeoutMs: 300000,
      maxKnownConflictRetries: 2
    };
  }
  writeJsonAtomic(output, {
    schemaVersion: "4.0.0", documentClass: "CUR0_LIVE_DUAL_ENDPOINT_REPAIR_ADAPTER", effectMode: "LIVE",
    cur0Identity: { rootId: "CUR0", authenticated: false, sessionBindingSha256: "FILL_64_HEX_AFTER_AUTHENTICATION" },
    operations
  });
  process.stdout.write(`${JSON.stringify({ status: "LIVE_ADAPTER_SKELETON_WRITTEN_NOT_ADMITTED", output, operationCount: Object.keys(operations).length, next: "CUR0 implements every placeholder command, authenticates the session, sets authenticated=true, validates against the adapter schema, and resumes the same run." }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`LIVE_ADAPTER_SKELETON_FAIL: ${error.message}\n`);
  process.exitCode = error.exitCode || 1;
}
