import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { canonicalJson } from "./canonical.mjs";
import { acceptEnvelope, storeOutgoing } from "./spool.mjs";
import { parseStrictJson } from "./security.mjs";
import { verifyEnvelope } from "./envelope.mjs";

export async function sendOverSsh({ sshPath = "/usr/bin/ssh", sshTarget, sshPort = 22, envelope, topology, registry, runtimeRoot, timeoutMs = 20_000 }) {
  if (!/^\/[A-Za-z0-9._/-]+$/.test(sshPath) || !/^[A-Za-z0-9._-]+@[A-Za-z0-9._:-]+$/.test(sshTarget) || !Number.isInteger(sshPort)) throw new Error("SSH_TRANSPORT_ARGUMENT_INVALID");
  const verified = verifyEnvelope(envelope, topology, registry);
  await storeOutgoing({ runtimeRoot, envelope });
  const child = spawn(sshPath, ["-T", "-o", "BatchMode=yes", "-o", "ClearAllForwardings=yes", "-o", "ConnectTimeout=10", "-p", String(sshPort), sshTarget, "agng-sector11-receive"], { stdio: ["pipe", "pipe", "pipe"], shell: false, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" } });
  const chunks = [];
  const errors = [];
  let stdoutBytes = 0;
  let stderrBytes = 0;
  child.stdout.on("data", (chunk) => { stdoutBytes += chunk.length; if (stdoutBytes <= 2_000_000) chunks.push(chunk); else child.kill("SIGKILL"); });
  child.stderr.on("data", (chunk) => { stderrBytes += chunk.length; if (stderrBytes <= 65_536) errors.push(chunk); });
  const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
  child.stdin.end(canonicalJson(envelope));
  const code = await new Promise((resolvePromise, reject) => { child.once("error", reject); child.once("close", resolvePromise); });
  clearTimeout(timer);
  if (code !== 0) throw new Error(`SSH_RELAY_FAILED:${code}:${Buffer.concat(errors).toString("utf8").replace(/[\r\n]+/g, " ").slice(0, 300)}`);
  const receiptBytes = Buffer.concat(chunks);
  const receipt = parseStrictJson(receiptBytes.toString("utf8"), "remote delivery receipt");
  if (canonicalJson(receipt) !== receiptBytes.toString("utf8")) throw new Error("REMOTE_DELIVERY_RECEIPT_NOT_CANONICAL");
  const checked = verifyEnvelope(receipt, topology, registry);
  if (receipt.kind !== "DELIVERY_RECEIPT" || receipt.originEndpoint !== envelope.destinationEndpoint || receipt.destinationEndpoint !== envelope.originEndpoint) throw new Error("REMOTE_DELIVERY_RECEIPT_ROUTE_INVALID");
  const payload = parseStrictJson(checked.payloadBytes.toString("utf8"), "delivery receipt payload");
  if (payload.receivedMessageId !== envelope.messageId || payload.receivedEnvelopeSha256 !== verified.envelopeSha256 || payload.receiptEstablishesAenAuthority !== false || payload.receiptEstablishesSemanticOutcome !== false) throw new Error("REMOTE_DELIVERY_RECEIPT_BINDING_INVALID");
  await acceptEnvelope({ runtimeRoot, envelopeBytes: receiptBytes, topology, registry });
  return { sentEnvelopeSha256: verified.envelopeSha256, receipt, receiptPayload: payload };
}

export async function readCanonicalEnvelope(path) {
  const bytes = await readFile(path);
  const envelope = parseStrictJson(bytes.toString("utf8"), "mirror envelope file");
  if (canonicalJson(envelope) !== bytes.toString("utf8")) throw new Error("ENVELOPE_FILE_NOT_CANONICAL");
  return { bytes, envelope };
}
