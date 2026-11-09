import { createHash, generateKeyPairSync, randomBytes, sign, verify } from "node:crypto";
import { chmod, mkdir, open, rename } from "node:fs/promises";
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

export function canonicalJson(value) { return `${JSON.stringify(stableValue(value))}\n`; }
export function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
export function randomHex(bytes = 16) { return randomBytes(bytes).toString("hex"); }
export function newMessageId() { return `s11msg_${randomHex(16)}`; }

export function generateEndpointKeyPair(endpointId) {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  const privateKeyPem = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const publicKeySha256 = sha256(publicKeyPem);
  return {
    endpointId,
    keyId: `s11-${endpointId.replace("/", "-")}-${publicKeySha256.slice(0, 16)}`,
    publicKeySha256,
    publicKeyPem,
    privateKeyPem
  };
}

export function signCanonical(value, privateKeyPem) {
  return sign(null, Buffer.from(canonicalJson(value)), privateKeyPem).toString("base64url");
}

export function verifyCanonical(value, signature, publicKeyPem) {
  if (typeof signature !== "string" || !/^[A-Za-z0-9_-]{86}$/.test(signature)) return false;
  return verify(null, Buffer.from(canonicalJson(value)), publicKeyPem, Buffer.from(signature, "base64url"));
}

export async function atomicWrite(path, bytes, mode = 0o600) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.tmp.${process.pid}.${randomHex(8)}`;
  const handle = await open(temporary, "wx", mode);
  try {
    await handle.chmod(mode);
    await handle.writeFile(bytes);
    await handle.sync();
  } finally { await handle.close(); }
  await rename(temporary, path);
  await chmod(path, mode);
}
