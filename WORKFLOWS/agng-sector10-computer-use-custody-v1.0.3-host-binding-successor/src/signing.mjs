import { randomBytes, sign } from "node:crypto";
import { readFile, lstat } from "node:fs/promises";

import { canonicalize, sha256Json } from "./canonical.mjs";
import { invariant } from "./errors.mjs";

export async function readPrivateKey(path) {
  const metadata = await lstat(path);
  invariant(metadata.isFile() && metadata.nlink === 1, "PRIVATE_KEY_FILE_INVALID", "Private key must be one regular file.");
  invariant((metadata.mode & 0o077) === 0, "PRIVATE_KEY_PERMISSIONS_INVALID", "Private key must not be accessible to group or others.");
  const pem = await readFile(path, "utf8");
  invariant(pem.includes("BEGIN PRIVATE KEY") && pem.length <= 16_384, "PRIVATE_KEY_INVALID", "Expected a bounded PKCS#8 private key.");
  return pem;
}

export function makeCommandEnvelope({ config, operation, rootId, payload, privateKeyPem = null, now = new Date(), lifetimeMs = 120_000 }) {
  const root = config.roots.find((entry) => entry.rootId === rootId);
  invariant(root, "ROOT_NOT_CONFIGURED", "Root is not configured.");
  invariant(typeof operation === "string" && /^[A-Z][A-Z0-9_]{1,63}$/u.test(operation), "OPERATION_INVALID", "Operation name is invalid.");
  invariant(Number.isSafeInteger(lifetimeMs) && lifetimeMs > 0 && lifetimeMs <= 300_000, "COMMAND_LIFETIME_INVALID", "Command lifetime is invalid.");
  const unsigned = {
    protocolVersion: "AGNG-SECTOR10-CUSTODY/1",
    operation,
    commandId: `cmd_${randomBytes(16).toString("hex")}`,
    rootId,
    endpointId: root.endpointId,
    issuedAtUtc: now.toISOString(),
    expiresAtUtc: new Date(now.getTime() + lifetimeMs).toISOString(),
    payload,
    payloadSha256: sha256Json(payload)
  };
  if (config.runtimeMode !== "ACTIVE") return { ...unsigned, signatureBase64Url: "UNSIGNED_CANDIDATE" };
  invariant(privateKeyPem, "PRIVATE_KEY_REQUIRED", "Active command requires the authenticated root private key.");
  return { ...unsigned, signatureBase64Url: sign(null, Buffer.from(canonicalize(unsigned), "utf8"), privateKeyPem).toString("base64url") };
}
