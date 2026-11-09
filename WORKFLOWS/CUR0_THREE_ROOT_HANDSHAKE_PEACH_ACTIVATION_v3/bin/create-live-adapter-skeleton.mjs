#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { argument, readStrictJson, writeJsonAtomic } from "./lib.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
try {
  const outputInput = argument("--output");
  const bridgeInput = argument("--bridge");
  if (!outputInput || !bridgeInput) throw new Error("usage: node bin/create-live-adapter-skeleton.mjs --output /absolute/adapter.json --bridge /absolute/cur0-live-bridge[.mjs]");
  const output = path.resolve(outputInput);
  const bridge = path.resolve(bridgeInput);
  const prefix = bridge.endsWith(".mjs") || bridge.endsWith(".js") ? [process.execPath, bridge] : [bridge];
  const order = readStrictJson(path.join(root, "execution", "CUR0_THREE_ROOT_HANDSHAKE_MACHINE_ORDER.v3.json"));
  const precompleted = new Set(["V3_PACKAGE_VERIFY_GREEN", "CUR0_RUN_JOURNAL_CURRENT"]);
  const operations = {};
  for (const action of order.waves.flatMap((wave) => wave.actions)) {
    if (precompleted.has(action.output)) continue;
    operations[action.id] = {
      execute: [...prefix, "execute", action.id],
      readBack: [...prefix, "read-back", action.id],
      reconcileUnknown: [...prefix, "reconcile-unknown", action.id],
      timeoutMs: 300000,
      maxKnownConflictRetries: 3
    };
  }
  writeJsonAtomic(output, {
    adapterVersion: "3.0.0",
    effectMode: "LIVE",
    cur0Identity: { rootId: "CUR0", authenticated: true, sessionEpoch: "FILL_AUTHENTICATED_CUR0_SESSION_EPOCH" },
    operations
  });
  process.stdout.write(`${JSON.stringify({ status: "LIVE_ADAPTER_SKELETON_WRITTEN", output, operationCount: Object.keys(operations).length, bridge }, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`LIVE_ADAPTER_SKELETON_BUILD_FAIL: ${error.message}\n`);
  process.exitCode = 1;
}
