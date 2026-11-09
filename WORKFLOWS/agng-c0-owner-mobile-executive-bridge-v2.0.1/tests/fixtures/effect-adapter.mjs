#!/usr/bin/env node
import { appendFile, readFile, writeFile } from "node:fs/promises";

const [mode, statePath, counterPath, effectClass, surface, operation, environment, idempotencyKey, expectedPoststateSha256, result = "COMMITTED"] = process.argv.slice(2);

if (mode === "effect") {
  await appendFile(counterPath, `${idempotencyKey}\n`, { encoding: "utf8" });
  await writeFile(statePath, `${expectedPoststateSha256}\n`, { encoding: "utf8" });
  process.stdout.write(`${JSON.stringify({ state: "DISPATCHED", idempotencyKey })}\n`);
  process.exit(0);
}

if (mode === "readback") {
  const observed = (await readFile(statePath, "utf8").catch(() => "")).trim() || "0".repeat(64);
  const record = {
    schemaVersion: "2.0",
    documentClass: "OWNER_MOBILE_EFFECT_READBACK",
    effectClass,
    surface,
    operation,
    environment,
    idempotencyKey,
    result,
    observedPoststateSha256: observed,
    observedAtUtc: new Date().toISOString(),
    providerReceiptReference: `fixture:${idempotencyKey}`,
  };
  process.stdout.write(`${JSON.stringify(record)}\n`);
  process.exit(0);
}

process.stderr.write("unsupported fixture adapter mode\n");
process.exit(64);
