import { readFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { INVOCATION_PERMIT_RE, PROTOCOL, ROOTS, SHA256_RE, TASK_ID_RE } from "./constants.mjs";
import { assertExactKeys, assertIsoUtc, parseStrictJson } from "./security.mjs";
import { validatePreLeaseHealthReceipt } from "./pre-lease-health.mjs";

export function validateRuntimeLease(lease, root, hostConfig, policy, envelope = null, nowMs = Date.now()) {
  assertExactKeys(lease, ["schemaVersion", "documentClass", "protocol", "rootId", "endpointSubject", "issuedAtUtc", "expiresAtUtc", "epochId", "epochFence", "aenTaskId", "aenStatusSha256", "acceptedCustodySha256", "allowedRiskClasses", "maximumDeliveries", "invocationPermits", "providerInvocationAuthorized", "newProviderSessionAuthorized", "externalSurfaceEffectsAuthorized", "source"], [], "Runtime lease");
  if (!ROOTS.includes(root) || lease.schemaVersion !== "1.0" || lease.documentClass !== "SECTOR9_RUNTIME_LEASE" || lease.protocol !== PROTOCOL || lease.rootId !== root) throw new Error("RUNTIME_LEASE_IDENTITY_INVALID");
  if (lease.endpointSubject !== hostConfig.agentastic.roots[root].endpointSubject) throw new Error("RUNTIME_LEASE_ENDPOINT_MISMATCH");
  assertIsoUtc(lease.issuedAtUtc, "lease.issuedAtUtc");
  assertIsoUtc(lease.expiresAtUtc, "lease.expiresAtUtc");
  const issued = Date.parse(lease.issuedAtUtc);
  const expires = Date.parse(lease.expiresAtUtc);
  if (nowMs < issued - 60_000 || expires <= issued || expires - issued > policy.automaticDelivery.maximumRuntimeLeaseSeconds * 1000 || nowMs >= expires) throw new Error("RUNTIME_LEASE_EXPIRED_OR_OVERSIZED");
  if (!Number.isInteger(lease.epochFence) || lease.epochFence < 1 || !SHA256_RE.test(lease.aenStatusSha256) || !SHA256_RE.test(lease.acceptedCustodySha256)) throw new Error("RUNTIME_LEASE_AEN_BINDING_INVALID");
  if (JSON.stringify(lease.allowedRiskClasses) !== JSON.stringify(["READ_ONLY", "LOCAL_LOW"]) || !Number.isInteger(lease.maximumDeliveries) || lease.maximumDeliveries < 1 || lease.maximumDeliveries > policy.automaticDelivery.maxAutomaticDeliveriesPerRootPerHour) throw new Error("RUNTIME_LEASE_LIMITS_INVALID");
  if (!Array.isArray(lease.invocationPermits) || lease.invocationPermits.length !== lease.maximumDeliveries || new Set(lease.invocationPermits).size !== lease.invocationPermits.length || lease.invocationPermits.some((permit) => !INVOCATION_PERMIT_RE.test(permit))) throw new Error("RUNTIME_LEASE_PERMIT_SET_INVALID");
  if (lease.providerInvocationAuthorized !== true || lease.newProviderSessionAuthorized !== false || lease.externalSurfaceEffectsAuthorized !== false || lease.source !== "AEN_MCP_AND_OWNER_ACTIVATION_READBACK") throw new Error("RUNTIME_LEASE_AUTHORITY_FLAGS_INVALID");
  if (envelope && (envelope.aen.epochId !== lease.epochId || envelope.aen.epochFence !== lease.epochFence || !lease.allowedRiskClasses.includes(envelope.riskClass))) throw new Error("RUNTIME_LEASE_TASK_BINDING_MISMATCH");
  return lease;
}

export async function installRuntimeLease(runtimeRoot, lease, root, hostConfig, policy, options = {}) {
  validateRuntimeLease(lease, root, hostConfig, policy);
  if (!options.preLeaseHealth || !SHA256_RE.test(options.packageManifestSha256 ?? "")) throw new Error("PRE_LEASE_HEALTH_REQUIRED");
  validatePreLeaseHealthReceipt(options.preLeaseHealth, lease, hostConfig, options.packageManifestSha256);
  const bytes = canonicalJson(lease);
  const digest = sha256(bytes);
  const historyDirectory = resolve(runtimeRoot, "authority", "history", root);
  await mkdir(historyDirectory, { recursive: true, mode: 0o700 });
  const history = resolve(historyDirectory, `${digest}.json`);
  try {
    const existing = await readFile(history);
    if (!existing.equals(Buffer.from(bytes))) throw new Error("RUNTIME_LEASE_HISTORY_COLLISION");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
    await atomicWrite(history, bytes, 0o600);
  }
  await atomicWrite(resolve(runtimeRoot, "authority", `${root}.runtime-lease.v1.json`), bytes, 0o600);
  return { terminal: "SECTOR9_RUNTIME_LEASE_INSTALLED", root, leaseSha256: digest, expiresAtUtc: lease.expiresAtUtc, externalSurfaceEffectsAuthorized: false };
}

export async function loadRuntimeLease(runtimeRoot, root, hostConfig, policy, envelope = null) {
  const path = resolve(runtimeRoot, "authority", `${root}.runtime-lease.v1.json`);
  const lease = parseStrictJson(await readFile(path, "utf8"), "Runtime lease");
  validateRuntimeLease(lease, root, hostConfig, policy, envelope);
  return lease;
}

export async function consumeInvocationPermit(runtimeRoot, lease, { taskId, envelopeSha256, purpose }) {
  if (!TASK_ID_RE.test(taskId) || !SHA256_RE.test(envelopeSha256) || !["TASK_DELIVERY", "RESULT_DELIVERY"].includes(purpose)) throw new Error("INVOCATION_PERMIT_BINDING_INVALID");
  const leaseSha256 = sha256(canonicalJson(lease));
  const base = resolve(runtimeRoot, "authority", "consumed", lease.rootId, leaseSha256);
  await mkdir(base, { recursive: true, mode: 0o700 });
  for (const permitId of lease.invocationPermits) {
    const claim = resolve(base, permitId);
    try {
      await mkdir(claim, { recursive: false, mode: 0o700 });
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
    const receipt = {
      schemaVersion: "1.0",
      documentClass: "SECTOR9_INVOCATION_PERMIT_CONSUMPTION",
      protocol: PROTOCOL,
      consumedAtUtc: new Date().toISOString(),
      rootId: lease.rootId,
      leaseSha256,
      permitId,
      taskId,
      envelopeSha256,
      purpose,
      oneShotConsumed: true,
      externalSurfaceEffectsAuthorized: false,
    };
    await atomicWrite(resolve(claim, "consumption.v1.json"), canonicalJson(receipt), 0o600);
    return receipt;
  }
  throw new Error("RUNTIME_LEASE_INVOCATION_PERMITS_EXHAUSTED");
}
