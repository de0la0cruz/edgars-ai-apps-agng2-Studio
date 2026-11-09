import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdir, open, rename } from "node:fs/promises";
import { dirname } from "node:path";

function assertNoLoneSurrogates(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) throw new Error("JCS_LONE_SURROGATE");
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) throw new Error("JCS_LONE_SURROGATE");
  }
}

function jcsValue(value) {
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("JCS_NONFINITE_NUMBER");
    return value;
  }
  if (typeof value === "string") {
    assertNoLoneSurrogates(value);
    return value;
  }
  if (Array.isArray(value)) return value.map(jcsValue);
  if (value && typeof value === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      assertNoLoneSurrogates(key);
      const member = value[key];
      if (["undefined", "function", "symbol", "bigint"].includes(typeof member)) throw new Error("JCS_UNSUPPORTED_VALUE");
      out[key] = jcsValue(member);
    }
    return out;
  }
  throw new Error("JCS_UNSUPPORTED_VALUE");
}

export function canonicalJson(value) {
  return JSON.stringify(jcsValue(value));
}

export function canonicalLine(value) {
  return `${canonicalJson(value)}\n`;
}

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function newId(prefix) {
  return `${prefix}_${randomBytes(16).toString("hex")}`;
}

export async function fsyncDirectory(path) {
  let handle;
  try {
    handle = await open(path, "r");
    await handle.sync();
  } catch (error) {
    if (!["EINVAL", "ENOTSUP", "EISDIR"].includes(error?.code)) throw error;
  } finally {
    await handle?.close();
  }
}

export async function atomicWrite(path, value, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const temp = `${path}.tmp.${process.pid}.${randomBytes(8).toString("hex")}`;
  const handle = await open(temp, "wx", mode);
  try {
    await handle.chmod(mode);
    await handle.writeFile(bytes);
    await handle.sync();
  } finally {
    await handle.close();
  }
  await rename(temp, path);
  await chmod(path, mode);
  await fsyncDirectory(dirname(path));
}
