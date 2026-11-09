import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { nowIsoUtc, randomHex } from "./canonical.mjs";

export async function acquireSingleWriterLock(runtimeRoot, options = {}) {
  await mkdir(runtimeRoot, { recursive: true, mode: 0o700 });
  const lockPath = resolve(runtimeRoot, ".sector12-writer.lock");
  const leaseId = `s12lease_${randomHex(16)}`;
  try {
    await mkdir(lockPath, { recursive: false, mode: 0o700 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let holder = "UNKNOWN";
    try { holder = (await readFile(resolve(lockPath, "holder.json"), "utf8")).trim(); } catch {}
    throw new Error(`SINGLE_WRITER_LOCK_HELD:${holder.slice(0, 500)}`);
  }
  await writeFile(resolve(lockPath, "holder.json"), `${JSON.stringify({ leaseId, pid: process.pid, createdAtUtc: nowIsoUtc() })}\n`, { mode: 0o600 });
  let released = false;
  return {
    leaseId,
    lockPath,
    async release() {
      if (released) return;
      released = true;
      await rm(lockPath, { recursive: true, force: false });
    }
  };
}
