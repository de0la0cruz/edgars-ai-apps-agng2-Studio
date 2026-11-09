import { open, readFile, rename } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { activationAllowsEndpoint, validateActivationRecord } from "./activation.mjs";
import { parseEndpoint } from "./contract.mjs";
import { verifyEnvelope } from "./envelope.mjs";
import { AgentasticAdapter } from "./agentastic.mjs";
import { listPending, markHandled } from "./spool.mjs";
import { assertWithin, parseStrictJson, publicError } from "./security.mjs";

export async function wakeOne({ runtimeRoot, endpoint, topology, registry, activation, devPath = undefined }) {
  const { host } = parseEndpoint(endpoint);
  validateActivationRecord(activation, topology, registry);
  if (!activationAllowsEndpoint(activation, endpoint)) return { state: "ENDPOINT_NOT_ACTIVE_IN_PHASE", endpoint };
  const pending = await listPending(runtimeRoot, endpoint, "inbox");
  if (pending.length === 0) return { state: "NO_PENDING_ENVELOPE", endpoint };
  const path = pending[0].path;
  const bytes = await readFile(path);
  const envelope = parseStrictJson(bytes.toString("utf8"), "pending envelope");
  if (canonicalJson(envelope) !== bytes.toString("utf8")) throw new Error("PENDING_ENVELOPE_NOT_CANONICAL");
  const verified = verifyEnvelope(envelope, topology, registry);
  if (envelope.destinationEndpoint !== endpoint || !activation.permittedKinds.includes(envelope.kind)) throw new Error("PENDING_ENVELOPE_NOT_WAKE_ELIGIBLE");
  const base = resolve(runtimeRoot);
  const endpointSlug = endpoint.replace("/", "--");
  const lockPath = assertWithin(base, resolve(base, "wake-locks", `${endpointSlug}.lock`), "wake lock");
  await atomicWrite(resolve(base, "wake-locks", ".keep"), "sector11\n", 0o600).catch(() => undefined);
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); } catch (error) { if (error?.code === "EEXIST") return { state: "ENDPOINT_WAKE_BUSY", endpoint }; throw error; }
  try {
    await lock.writeFile(canonicalJson({ pid: process.pid, endpoint, messageId: envelope.messageId, openedAtUtc: new Date().toISOString() }));
    await lock.sync();
    const adapter = new AgentasticAdapter(topology, host, { devPath });
    const delivery = await adapter.sendFixedDirective(endpoint, envelope.messageId, verified.envelopeSha256, envelope.kind);
    const receipt = {
      schemaVersion: "1.0",
      documentClass: "SECTOR11_AGENTASTIC_WAKE_RECEIPT",
      state: "DIRECTIVE_SENT_AWAITING_AGENT",
      sentAtUtc: new Date().toISOString(),
      endpoint,
      messageId: envelope.messageId,
      envelopeSha256: verified.envelopeSha256,
      terminalId: delivery.terminalId,
      instanceId: delivery.instanceId,
      directiveSha256: delivery.directiveSha256,
      activationPublicationSha256: activation.aenActivationPublicationSha256,
      wakeEstablishesAenAuthority: false,
      wakeEstablishesSemanticOutcome: false
    };
    await atomicWrite(resolve(base, "wake-receipts", endpointSlug, `${envelope.messageId}.json`), canonicalJson(receipt), 0o600);
    await markHandled(runtimeRoot, endpoint, path, "DIRECTIVE_SENT_AWAITING_AGENT");
    return receipt;
  } catch (error) {
    await atomicWrite(resolve(base, "wake-failures", endpointSlug, `${envelope.messageId}.${Date.now()}.json`), canonicalJson({ schemaVersion: "1.0", documentClass: "SECTOR11_WAKE_FAILURE", failedAtUtc: new Date().toISOString(), endpoint, messageId: envelope.messageId, envelopeSha256: sha256(bytes), error: publicError(error), retryRequiresReconciliation: true }), 0o600).catch(() => undefined);
    throw error;
  } finally {
    await lock.close();
    await rename(lockPath, `${lockPath}.released.${Date.now()}`).catch(() => undefined);
  }
}

export async function runWatcher({ runtimeRoot, hostRole, topology, registry, activation, devPath = undefined, signal = undefined, intervalMs = 2000 }) {
  const logicalIds = activation.phase === "ROOTS_ONLY" ? topology.requiredRoots : [...topology.requiredRoots, ...topology.children];
  while (!signal?.aborted) {
    for (const logicalId of logicalIds) {
      try { await wakeOne({ runtimeRoot, endpoint: `${hostRole}/${logicalId}`, topology, registry, activation, devPath }); } catch { /* durable failure receipts drive reconciliation */ }
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, intervalMs));
  }
}
