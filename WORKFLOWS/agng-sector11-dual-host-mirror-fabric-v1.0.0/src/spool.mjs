import { mkdir, open, readFile, readdir, rename, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { verifyEnvelope } from "./envelope.mjs";
import { assertWithin, parseStrictJson } from "./security.mjs";

function slug(endpoint) { return endpoint.replace("/", "--"); }

async function exists(path) {
  try { await stat(path); return true; } catch (error) { if (error?.code === "ENOENT") return false; throw error; }
}

export async function acceptEnvelope({ runtimeRoot, envelopeBytes, topology, registry, now = new Date() }) {
  if (!Buffer.isBuffer(envelopeBytes)) envelopeBytes = Buffer.from(envelopeBytes);
  if (envelopeBytes.length < 2 || envelopeBytes.length > 2_000_000) throw new Error("INCOMING_ENVELOPE_FILE_SIZE_INVALID");
  const envelope = parseStrictJson(envelopeBytes.toString("utf8"), "incoming mirror envelope");
  if (canonicalJson(envelope) !== envelopeBytes.toString("utf8")) throw new Error("INCOMING_ENVELOPE_NOT_CANONICAL");
  const verified = verifyEnvelope(envelope, topology, registry, { now });
  const base = resolve(runtimeRoot);
  const endpointDirectory = assertWithin(base, resolve(base, "inbox", slug(envelope.destinationEndpoint)), "inbox endpoint");
  const messagesDirectory = assertWithin(base, resolve(base, "message-index"), "message index");
  await mkdir(resolve(endpointDirectory, "pending"), { recursive: true, mode: 0o700 });
  await mkdir(messagesDirectory, { recursive: true, mode: 0o700 });
  const envelopePath = resolve(endpointDirectory, "pending", `${envelope.messageId}.${verified.envelopeSha256}.json`);
  const indexPath = resolve(messagesDirectory, `${envelope.messageId}.sha256`);
  let duplicate = false;
  try {
    const handle = await open(indexPath, "wx", 0o600);
    try { await handle.writeFile(`${verified.envelopeSha256}\n`); await handle.sync(); } finally { await handle.close(); }
  } catch (error) {
    if (error?.code !== "EEXIST") throw error;
    const prior = (await readFile(indexPath, "utf8")).trim();
    if (prior !== verified.envelopeSha256) throw new Error("DIVERGENT_REPLAY_QUARANTINED");
    duplicate = true;
  }
  if (!(await exists(envelopePath))) await atomicWrite(envelopePath, envelopeBytes, 0o600);
  return { ...verified, envelopePath, duplicate };
}

export async function storeOutgoing({ runtimeRoot, envelope }) {
  const bytes = Buffer.from(canonicalJson(envelope));
  const digest = sha256(bytes);
  const base = resolve(runtimeRoot);
  const path = assertWithin(base, resolve(base, "outbox", slug(envelope.originEndpoint), "pending", `${envelope.messageId}.${digest}.json`), "outbox path");
  if (!(await exists(path))) await atomicWrite(path, bytes, 0o600);
  return { path, envelopeSha256: digest };
}

export async function listPending(runtimeRoot, endpoint, direction = "inbox") {
  if (!['inbox', 'outbox'].includes(direction)) throw new Error("SPOOL_DIRECTION_INVALID");
  const base = resolve(runtimeRoot);
  const directory = assertWithin(base, resolve(base, direction, slug(endpoint), "pending"), "pending directory");
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch (error) { if (error?.code === "ENOENT") return []; throw error; }
  return entries.filter((entry) => entry.isFile() && /^s11msg_[0-9a-f]{32}\.[0-9a-f]{64}\.json$/.test(entry.name)).map((entry) => ({ name: entry.name, path: resolve(directory, entry.name) })).sort((a, b) => a.name.localeCompare(b.name));
}

export async function markHandled(runtimeRoot, endpoint, envelopePath, disposition) {
  if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(disposition)) throw new Error("SPOOL_DISPOSITION_INVALID");
  const base = resolve(runtimeRoot);
  const pending = assertWithin(base, envelopePath, "pending envelope");
  const expectedPrefix = resolve(base, "inbox", slug(endpoint), "pending") + "/";
  if (!pending.startsWith(expectedPrefix)) throw new Error("SPOOL_ENDPOINT_PATH_MISMATCH");
  const handledDirectory = resolve(base, "inbox", slug(endpoint), "handled");
  await mkdir(handledDirectory, { recursive: true, mode: 0o700 });
  const destination = resolve(handledDirectory, pending.split("/").at(-1));
  await rename(pending, destination);
  const receipt = {
    schemaVersion: "1.0",
    documentClass: "SECTOR11_LOCAL_HANDLING_RECEIPT",
    handledAtUtc: new Date().toISOString(),
    endpoint,
    disposition,
    envelopeFilename: destination.split("/").at(-1),
    handlingEstablishesAenAuthority: false,
    handlingEstablishesSemanticOutcome: false
  };
  await atomicWrite(`${destination}.handling.json`, canonicalJson(receipt), 0o600);
  return receipt;
}
