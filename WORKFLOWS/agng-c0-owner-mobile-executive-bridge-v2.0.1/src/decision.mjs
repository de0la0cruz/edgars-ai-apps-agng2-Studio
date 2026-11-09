import { createPrivateKey, sign as signBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chmod, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, fsyncDirectory, publishNoClobber, sha256 } from "./canonical.mjs";
import { parseStrictJson } from "./security.mjs";
import { verifyTrustedDecision } from "./trust.mjs";
import { assertSafeRequestId } from "./security.mjs";

export async function commitGatewayDecision(configuration, payload, options = {}) {
  assertSafeRequestId(payload.requestId);
  const trust = configuration.trust;
  if (!trust) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  const finalDirectory = resolve(trust.decisionSpool, payload.requestId);
  const claimDirectory = resolve(trust.decisionSpool, ".claims", payload.requestId);
  await mkdir(resolve(trust.decisionSpool, ".claims"), { recursive: true, mode: 0o700 });
  try {
    await mkdir(claimDirectory, { mode: 0o700 });
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    let existing = null;
    for (let attempt = 0; attempt < 100 && !existing; attempt += 1) {
      existing = await verifyTrustedDecision(configuration, payload.requestId, payload.requestSha256);
      if (!existing) await new Promise((resolvePromise) => setTimeout(resolvePromise, 10));
    }
    if (!existing) throw new Error("GATEWAY_DECISION_CLAIM_INCOMPLETE_QUARANTINED");
    if (existing.payload.responseEnvelopeSha256 === payload.responseEnvelopeSha256) return { ...existing, idempotentReplay: true };
    throw new Error("DIVERGENT_REPLAY_REJECTED");
  }
  await mkdir(finalDirectory, { mode: 0o750 });
  await chmod(finalDirectory, 0o750);
  const privatePem = options.privateKeyPem || await readFile(trust.signingPrivateKeyPath, "utf8");
  const signature = signBytes(null, Buffer.from(canonicalJson(payload), "utf8"), createPrivateKey(privatePem)).toString("base64url");
  const decision = {
    payload,
    signatureAlgorithm: "Ed25519",
    signerPublicKeySha256: trust.decisionPublicKeySha256,
    signatureBase64url: signature,
  };
  const bytes = canonicalJson(decision);
  const digest = sha256(bytes);
  await publishNoClobber(resolve(finalDirectory, "decision.v2.json"), bytes, 0o640);
  await publishNoClobber(resolve(finalDirectory, ".ready"), `${digest}\n`, 0o640);
  await fsyncDirectory(finalDirectory);
  return { decision, payload, digest, idempotentReplay: false };
}

export async function readGatewayDecision(configuration, requestId, requestSha256) {
  assertSafeRequestId(requestId);
  return verifyTrustedDecision(configuration, requestId, requestSha256);
}

export async function readExistingDecisionUnsafeForGateway(configuration, requestId) {
  const path = resolve(configuration.trust.decisionSpool, requestId, "decision.v2.json");
  if (!existsSync(path)) return null;
  return parseStrictJson(await readFile(path, "utf8"), "Existing gateway decision");
}
