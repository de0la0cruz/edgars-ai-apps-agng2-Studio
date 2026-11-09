import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, open, rename } from "node:fs/promises";
import { dirname } from "node:path";

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const output = {};
    for (const key of Object.keys(value).sort()) output[key] = stableValue(value[key]);
    return output;
  }
  return value;
}

export function canonicalJson(value) {
  return `${JSON.stringify(stableValue(value))}\n`;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function stableId(prefix, ...parts) {
  return `${prefix}_${sha256(parts.join("\u0000")).slice(0, 32)}`;
}

export function randomHex(bytes = 12) {
  return randomBytes(bytes).toString("hex");
}

export async function atomicWrite(path, bytes, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp.${process.pid}.${randomHex(8)}`;
  const handle = await open(temporary, "wx", mode);
  try {
    await handle.chmod(mode);
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temporary, path);
  await chmod(path, mode);
}

export function nowIsoUtc() {
  return new Date().toISOString();
}
