import { createHash, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { mkdir, open, readFile, rename, chmod } from "node:fs/promises";
import { dirname } from "node:path";

export function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = stableValue(value[key]);
    return out;
  }
  return value;
}

export function canonicalJson(value) {
  return `${JSON.stringify(stableValue(value))}\n`;
}

// RFC 8785 JSON Canonicalization Scheme for the narrow JSON domain used by
// signed A2A Agent Cards. JSON.stringify implements the required ECMAScript
// primitive serialization; recursive UTF-16 key sorting supplies JCS member
// ordering. I-JSON-invalid numbers, values, and lone surrogates are rejected.
export function jcsCanonical(value) {
  return JSON.stringify(jcsValue(value));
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
  if (value && typeof value === "object" && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      assertNoLoneSurrogates(key);
      if (value[key] === undefined || typeof value[key] === "function" || typeof value[key] === "symbol") throw new Error("JCS_UNSUPPORTED_VALUE");
      out[key] = jcsValue(value[key]);
    }
    return out;
  }
  throw new Error("JCS_UNSUPPORTED_VALUE");
}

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

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function sha256Json(value) {
  return sha256(canonicalJson(value));
}

export function randomHex(bytes = 16) {
  return randomBytes(bytes).toString("hex");
}

export function newTaskId() {
  return `s9task_${randomHex(16)}`;
}

export function newMessageId() {
  return `s9msg_${randomHex(16)}`;
}

export function generatePeerKeyPair(root) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privatePem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  return {
    keyId: `sector9-${root}-${sha256(publicPem).slice(0, 16)}`,
    publicKeySha256: sha256(publicPem),
    publicPem,
    privatePem,
  };
}

export function signCanonical(value, privatePem) {
  return sign(null, Buffer.from(canonicalJson(value)), privatePem).toString("base64url");
}

export function verifyCanonical(value, signature, publicPem) {
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  return verify(null, Buffer.from(canonicalJson(value)), publicPem, Buffer.from(signature, "base64url"));
}

export async function atomicWrite(path, bytes, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temp = `${path}.tmp.${process.pid}.${randomHex(8)}`;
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

export async function readAndDigest(path) {
  const bytes = await readFile(path);
  return { bytes, sha256: sha256(bytes) };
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
