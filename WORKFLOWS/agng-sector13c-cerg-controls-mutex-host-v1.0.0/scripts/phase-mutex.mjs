#!/usr/bin/env node
/**
 * Exclusive phase lock. Does not start Ollama, MLX, or Spark.
 * Usage: node phase-mutex.mjs acquire|release|status [PHASE]
 */
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const host = JSON.parse(await readFile(resolve(root, "config/host-mutex.v1.json"), "utf8"));
const EXCLUSIVE = new Set(host.mutex.exclusive);
const wt = resolve(root, "../..");
const lockPath = resolve(wt, host.mutex.lockRel);
const verb = (process.argv[2] || "status").toLowerCase();
const phase = (process.argv[3] || "").toUpperCase();

async function readLock() {
  try {
    return JSON.parse(await readFile(lockPath, "utf8"));
  } catch {
    return null;
  }
}

if (verb === "status") {
  const cur = await readLock();
  process.stdout.write(JSON.stringify({ ok: true, held: cur, law: host.mutex.law }, null, 2) + "\n");
} else if (verb === "release") {
  const cur = await readLock();
  if (phase && cur && cur.phase !== phase) {
    process.stdout.write(JSON.stringify({ ok: false, error: "PHASE_MISMATCH", held: cur }, null, 2) + "\n");
    process.exitCode = 2;
  } else {
    await rm(lockPath, { force: true });
    process.stdout.write(JSON.stringify({ ok: true, released: cur?.phase || null }, null, 2) + "\n");
  }
} else if (verb === "acquire") {
  if (!EXCLUSIVE.has(phase)) {
    process.stdout.write(JSON.stringify({ ok: false, error: "UNKNOWN_EXCLUSIVE_PHASE", phase }, null, 2) + "\n");
    process.exitCode = 2;
  } else {
    const cur = await readLock();
    if (cur && cur.phase && cur.phase !== phase) {
      process.stdout.write(
        JSON.stringify({ ok: false, error: "MUTEX_HELD", held: cur, wanted: phase, law: host.mutex.law }, null, 2) + "\n",
      );
      process.exitCode = 3;
    } else {
      await mkdir(dirname(lockPath), { recursive: true });
      const rec = {
        schema: "agng.sector13c.phase-lock/1.0",
        phase,
        atUtc: new Date().toISOString().replace(/\.\d+Z$/, "Z"),
        keepAliveAfterExclusive: host.ollama.keepAliveAfterExclusive,
        spark: host.spark,
        mlxWriteAuthority: false,
        llamaIndexLlmPathExtraction: false,
      };
      await writeFile(lockPath, JSON.stringify(rec, null, 2) + "\n");
      process.stdout.write(JSON.stringify({ ok: true, acquired: rec }, null, 2) + "\n");
    }
  }
} else {
  process.stderr.write("usage: phase-mutex.mjs acquire|release|status [PHASE]\n");
  process.exitCode = 2;
}
