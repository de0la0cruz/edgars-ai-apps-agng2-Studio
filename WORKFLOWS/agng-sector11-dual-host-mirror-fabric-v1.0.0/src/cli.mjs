#!/usr/bin/env node
import { access, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, generateEndpointKeyPair, sha256 } from "./canonical.mjs";
import { bindTopology, parseEndpoint, sessionFor, topologySha256, validateHostBinding, validateTopology } from "./contract.mjs";
import { createEnvelope, deliveryReceiptPayload, validateTrustRegistry, verifyEnvelope } from "./envelope.mjs";
import { acceptEnvelope, listPending, markHandled, storeOutgoing } from "./spool.mjs";
import { readCanonicalEnvelope, sendOverSsh } from "./transport.mjs";
import { parseStrictJson, publicError } from "./security.mjs";
import { createUnsignedActivation, signActivation, validateActivationRecord, validateUnsignedActivation } from "./activation.mjs";
import { runWatcher, wakeOne } from "./service.mjs";

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let index = 0; index < argv.length; index += 1) {
    const item = argv[index];
    if (!item.startsWith("--")) { positional.push(item); continue; }
    const key = item.slice(2);
    if (!key || key in flags) throw new Error(`CLI_FLAG_INVALID_OR_DUPLICATE:${item}`);
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) flags[key] = true;
    else { flags[key] = value; index += 1; }
  }
  return { positional, flags };
}

async function readJson(path, label) { return parseStrictJson(await readFile(path, "utf8"), label); }
async function mustNotExist(path) { try { await access(path); throw new Error(`REFUSE_OVERWRITE:${path}`); } catch (error) { if (error?.code !== "ENOENT") throw error; } }
async function stdinBytes(limit = 2_000_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) { size += chunk.length; if (size > limit) throw new Error("STDIN_SIZE_LIMIT_EXCEEDED"); chunks.push(chunk); }
  return Buffer.concat(chunks);
}

function keyDirectory(runtimeRoot, endpoint) { return resolve(runtimeRoot, "keys", endpoint.replace("/", "--")); }

async function loadContext(flags) {
  if (!flags.topology || !flags.trust) throw new Error("--topology AND --trust ARE REQUIRED");
  const topology = validateTopology(await readJson(flags.topology, "bound topology"));
  const registry = validateTrustRegistry(await readJson(flags.trust, "trust registry"), topology);
  return { topology, registry };
}

async function main() {
  const { positional, flags } = parseArgs(process.argv.slice(2));
  const command = positional[0];
  if (command === "validate-host") {
    const result = validateHostBinding(await readJson(positional[1], "host binding"));
    process.stdout.write(canonicalJson({ state: "HOST_BINDING_VALID", hostRole: result.binding.hostRole, children: result.children, sessionCount: result.binding.sessions.length }));
    return;
  }
  if (command === "bind") {
    if (!positional[1] || !positional[2] || !flags.output) throw new Error("bind MINI_BINDING AIR_BINDING --output PATH");
    const topology = bindTopology(await readJson(positional[1], "Mini binding"), await readJson(positional[2], "Air binding"));
    await mustNotExist(flags.output);
    await atomicWrite(flags.output, canonicalJson(topology), 0o600);
    process.stdout.write(canonicalJson({ state: "TOPOLOGY_BOUND_NOT_ACTIVE", topologySha256: topologySha256(topology), children: topology.children, output: resolve(flags.output) }));
    return;
  }
  if (command === "validate-topology") {
    const topology = validateTopology(await readJson(positional[1], "bound topology"));
    process.stdout.write(canonicalJson({ state: "TOPOLOGY_VALID", topologySha256: topologySha256(topology), endpoints: 18, initiallyEligibleEndpoints: 6 }));
    return;
  }
  if (command === "keygen") {
    if (!positional[1] || !flags.topology || !flags.runtime) throw new Error("keygen ENDPOINT --topology PATH --runtime PATH");
    const topology = validateTopology(await readJson(flags.topology, "bound topology"));
    sessionFor(topology, positional[1]);
    const directory = keyDirectory(flags.runtime, positional[1]);
    await mustNotExist(directory);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const key = generateEndpointKeyPair(positional[1]);
    const publicRecord = { schemaVersion: "1.0", documentClass: "SECTOR11_ENDPOINT_PUBLIC_KEY", protocol: topology.protocol, topologySha256: topologySha256(topology), endpointId: key.endpointId, keyId: key.keyId, publicKeySha256: key.publicKeySha256, publicKeyPem: key.publicKeyPem };
    await atomicWrite(resolve(directory, "private.pem"), key.privateKeyPem, 0o600);
    await atomicWrite(resolve(directory, "public.json"), canonicalJson(publicRecord), 0o644);
    process.stdout.write(canonicalJson({ state: "ENDPOINT_KEY_GENERATED", endpointId: key.endpointId, keyId: key.keyId, publicKeySha256: key.publicKeySha256, publicRecord: resolve(directory, "public.json") }));
    return;
  }
  if (command === "trust-build") {
    if (!flags.topology || !flags.runtime || !flags.output) throw new Error("trust-build --topology PATH --runtime PATH --output PATH [--all]");
    const topology = validateTopology(await readJson(flags.topology, "bound topology"));
    const logicalIds = flags.all ? [...topology.requiredRoots, ...topology.children] : topology.requiredRoots;
    const keys = {};
    for (const host of ["MINI", "AIR"]) for (const logicalId of logicalIds) {
      const endpoint = `${host}/${logicalId}`;
      const record = await readJson(resolve(keyDirectory(flags.runtime, endpoint), "public.json"), `public key ${endpoint}`);
      if (record.endpointId !== endpoint || record.topologySha256 !== topologySha256(topology) || record.publicKeySha256 !== sha256(record.publicKeyPem)) throw new Error(`PUBLIC_KEY_RECORD_INVALID:${endpoint}`);
      keys[endpoint] = { keyId: record.keyId, publicKeySha256: record.publicKeySha256, publicKeyPem: record.publicKeyPem };
    }
    const registry = { schemaVersion: "1.0", documentClass: "SECTOR11_TRUST_REGISTRY", protocol: topology.protocol, status: "DRAFT_NOT_ACTIVE", topologySha256: topologySha256(topology), aenAdmissionPublicationId: null, aenAdmissionPublicationSha256: null, keys };
    validateTrustRegistry(registry, topology, { requireAll: Boolean(flags.all) });
    await mustNotExist(flags.output);
    await atomicWrite(flags.output, canonicalJson(registry), 0o600);
    process.stdout.write(canonicalJson({ state: "TRUST_REGISTRY_BUILT_NOT_ACTIVE", keyCount: Object.keys(keys).length, output: resolve(flags.output) }));
    return;
  }
  if (command === "trust-admit") {
    if (!positional[1] || !flags.topology || !flags.output || !flags["publication-id"] || !flags["publication-sha256"]) throw new Error("trust-admit DRAFT --topology PATH --publication-id ID --publication-sha256 HEX --output PATH");
    const topology = validateTopology(await readJson(flags.topology, "bound topology"));
    const draft = validateTrustRegistry(await readJson(positional[1], "draft trust registry"), topology);
    if (draft.status !== "DRAFT_NOT_ACTIVE" || !/^[0-9a-f]{64}$/.test(flags["publication-sha256"])) throw new Error("TRUST_ADMISSION_INPUT_INVALID");
    const admitted = { ...draft, status: "AEN_ADMITTED", aenAdmissionPublicationId: flags["publication-id"], aenAdmissionPublicationSha256: flags["publication-sha256"] };
    validateTrustRegistry(admitted, topology);
    await mustNotExist(flags.output);
    await atomicWrite(flags.output, canonicalJson(admitted), 0o600);
    process.stdout.write(canonicalJson({ state: "AEN_ADMITTED_TRUST_REGISTRY_MATERIALIZED", keyCount: Object.keys(admitted.keys).length, output: resolve(flags.output) }));
    return;
  }
  if (command === "create") {
    const { topology, registry } = await loadContext(flags);
    for (const required of ["origin", "destination", "kind", "payload", "runtime"]) if (!flags[required]) throw new Error(`create requires --${required}`);
    const directory = keyDirectory(flags.runtime, flags.origin);
    const privateKeyPem = await readFile(resolve(directory, "private.pem"), "utf8");
    const publicRecord = await readJson(resolve(directory, "public.json"), "origin public key");
    const payloadBytes = await readFile(flags.payload);
    const envelope = createEnvelope({ topology, originEndpoint: flags.origin, destinationEndpoint: flags.destination, kind: flags.kind, payloadBytes, mediaType: flags.media ?? "application/octet-stream", sequence: Number(flags.sequence ?? 1), previousMessageSha256: flags.previous ?? "0".repeat(64), baseCommit: flags["base-commit"] ?? null, ttlSeconds: Number(flags.ttl ?? 3600), keyId: publicRecord.keyId, publicKeyPem: publicRecord.publicKeyPem, privateKeyPem });
    verifyEnvelope(envelope, topology, registry);
    const stored = await storeOutgoing({ runtimeRoot: flags.runtime, envelope });
    if (flags.output) { await mustNotExist(flags.output); await atomicWrite(flags.output, canonicalJson(envelope), 0o600); }
    process.stdout.write(canonicalJson({ state: "SIGNED_ENVELOPE_CREATED", messageId: envelope.messageId, envelopeSha256: stored.envelopeSha256, outboxPath: stored.path, output: flags.output ? resolve(flags.output) : null }));
    return;
  }
  if (command === "receive" || command === "receive-stdin") {
    const { topology, registry } = await loadContext(flags);
    if (!flags.runtime) throw new Error("receive requires --runtime");
    const bytes = command === "receive-stdin" ? await stdinBytes() : await readFile(positional[1]);
    const accepted = await acceptEnvelope({ runtimeRoot: flags.runtime, envelopeBytes: bytes, topology, registry });
    if (command === "receive") { process.stdout.write(canonicalJson({ state: accepted.duplicate ? "DUPLICATE_EXACT" : "DURABLY_STORED", messageId: accepted.envelope.messageId, envelopeSha256: accepted.envelopeSha256, path: accepted.envelopePath })); return; }
    const receiver = accepted.envelope.destinationEndpoint;
    const directory = keyDirectory(flags.runtime, receiver);
    const privateKeyPem = await readFile(resolve(directory, "private.pem"), "utf8");
    const publicRecord = await readJson(resolve(directory, "public.json"), "receiver public key");
    const receipt = createEnvelope({ topology, originEndpoint: receiver, destinationEndpoint: accepted.envelope.originEndpoint, kind: "DELIVERY_RECEIPT", payloadBytes: deliveryReceiptPayload(accepted), mediaType: "application/json", sequence: accepted.envelope.sequence, previousMessageSha256: accepted.envelopeSha256, ttlSeconds: 3600, keyId: publicRecord.keyId, publicKeyPem: publicRecord.publicKeyPem, privateKeyPem });
    verifyEnvelope(receipt, topology, registry);
    await storeOutgoing({ runtimeRoot: flags.runtime, envelope: receipt });
    process.stdout.write(canonicalJson(receipt));
    return;
  }
  if (command === "send-ssh") {
    const { topology, registry } = await loadContext(flags);
    if (!positional[1] || !flags.runtime) throw new Error("send-ssh ENVELOPE --topology PATH --trust PATH --runtime PATH");
    const { envelope } = await readCanonicalEnvelope(positional[1]);
    const destinationHost = parseEndpoint(envelope.destinationEndpoint).host;
    const transport = topology.hosts[destinationHost].transport;
    const result = await sendOverSsh({ sshPath: flags.ssh ?? "/usr/bin/ssh", sshTarget: transport.sshTarget, sshPort: transport.sshPort, envelope, topology, registry, runtimeRoot: flags.runtime });
    process.stdout.write(canonicalJson({ state: "REMOTE_DURABLE_RECEIPT_VERIFIED", messageId: envelope.messageId, sentEnvelopeSha256: result.sentEnvelopeSha256, receiptMessageId: result.receipt.messageId }));
    return;
  }
  if (command === "pending") {
    if (!positional[1] || !flags.runtime) throw new Error("pending ENDPOINT --runtime PATH");
    parseEndpoint(positional[1]);
    process.stdout.write(canonicalJson({ endpoint: positional[1], pending: await listPending(flags.runtime, positional[1], flags.direction ?? "inbox") }));
    return;
  }
  if (command === "consume") {
    const { topology, registry } = await loadContext(flags);
    for (const required of ["endpoint", "message", "sha256", "runtime"]) if (!flags[required]) throw new Error(`consume requires --${required}`);
    const pending = await listPending(flags.runtime, flags.endpoint, "inbox");
    const item = pending.find((entry) => entry.name === `${flags.message}.${flags.sha256}.json`);
    if (!item) throw new Error("EXACT_PENDING_ENVELOPE_NOT_FOUND");
    const { envelope } = await readCanonicalEnvelope(item.path);
    const verified = verifyEnvelope(envelope, topology, registry);
    if (envelope.destinationEndpoint !== flags.endpoint || verified.envelopeSha256 !== flags.sha256) throw new Error("CONSUME_BINDING_INVALID");
    process.stdout.write(verified.payloadBytes);
    return;
  }
  if (command === "complete") {
    if (!flags.endpoint || !flags.message || !flags.sha256 || !flags.runtime || !flags.disposition) throw new Error("complete requires --endpoint --message --sha256 --runtime --disposition");
    const pending = await listPending(flags.runtime, flags.endpoint, "inbox");
    const item = pending.find((entry) => entry.name === `${flags.message}.${flags.sha256}.json`);
    if (!item) throw new Error("EXACT_PENDING_ENVELOPE_NOT_FOUND");
    process.stdout.write(canonicalJson(await markHandled(flags.runtime, flags.endpoint, item.path, flags.disposition)));
    return;
  }
  if (command === "validate-activation") {
    const { topology, registry } = await loadContext(flags);
    const activation = validateActivationRecord(await readJson(positional[1], "activation record"), topology, registry);
    process.stdout.write(canonicalJson({ state: "ACTIVATION_RECORD_VALID", phase: activation.phase, expiresAtUtc: activation.expiresAtUtc }));
    return;
  }
  if (command === "activation-init") {
    if (!flags.topology || !flags.phase || !flags["publication-id"] || !flags["publication-sha256"] || !flags["owner-sha256"] || !flags.output) throw new Error("activation-init requires --topology --phase --publication-id --publication-sha256 --owner-sha256 --output");
    const topology = validateTopology(await readJson(flags.topology, "bound topology"));
    const unsigned = createUnsignedActivation({ topology, phase: flags.phase, aenActivationPublicationId: flags["publication-id"], aenActivationPublicationSha256: flags["publication-sha256"], ownerAuthorizationSha256: flags["owner-sha256"], ttlSeconds: Number(flags.ttl ?? 86_400) });
    await mustNotExist(flags.output);
    await atomicWrite(flags.output, canonicalJson(unsigned), 0o600);
    process.stdout.write(canonicalJson({ state: "UNSIGNED_ACTIVATION_CREATED", phase: unsigned.phase, output: resolve(flags.output), unsignedSha256: sha256(canonicalJson(unsigned)) }));
    return;
  }
  if (command === "activation-sign") {
    if (!positional[1] || !flags.topology || !flags.endpoint || !flags.runtime || !flags.output) throw new Error("activation-sign UNSIGNED --topology PATH --endpoint MINI/A0 --runtime PATH --output PATH");
    const topology = validateTopology(await readJson(flags.topology, "bound topology"));
    const unsigned = validateUnsignedActivation(await readJson(positional[1], "unsigned activation"), topology);
    const directory = keyDirectory(flags.runtime, flags.endpoint);
    const publicRecord = await readJson(resolve(directory, "public.json"), "activation signer public key");
    const key = { endpointId: publicRecord.endpointId, keyId: publicRecord.keyId, privateKeyPem: await readFile(resolve(directory, "private.pem"), "utf8") };
    const signature = signActivation(unsigned, flags.endpoint, key, topology);
    await mustNotExist(flags.output);
    await atomicWrite(flags.output, canonicalJson({ ...signature, unsignedSha256: sha256(canonicalJson(unsigned)) }), 0o600);
    process.stdout.write(canonicalJson({ state: "ACTIVATION_SIGNATURE_CREATED", endpoint: flags.endpoint, output: resolve(flags.output) }));
    return;
  }
  if (command === "activation-assemble") {
    const { topology, registry } = await loadContext(flags);
    if (!positional[1] || !flags["signatures-dir"] || !flags.output) throw new Error("activation-assemble UNSIGNED --topology PATH --trust PATH --signatures-dir PATH --output PATH");
    const unsigned = validateUnsignedActivation(await readJson(positional[1], "unsigned activation"), topology);
    const unsignedSha256 = sha256(canonicalJson(unsigned));
    const signatures = [];
    for (const endpoint of ["MINI/A0", "MINI/C0", "MINI/G0"]) {
      const value = await readJson(resolve(flags["signatures-dir"], `${endpoint.replace("/", "--")}.json`), `activation signature ${endpoint}`);
      if (value.endpointId !== endpoint || value.unsignedSha256 !== unsignedSha256) throw new Error(`ACTIVATION_SIGNATURE_FILE_BINDING_INVALID:${endpoint}`);
      const { unsignedSha256: ignored, ...signature } = value;
      signatures.push(signature);
    }
    const record = { ...unsigned, signatures };
    validateActivationRecord(record, topology, registry);
    await mustNotExist(flags.output);
    await atomicWrite(flags.output, canonicalJson(record), 0o600);
    process.stdout.write(canonicalJson({ state: "ACTIVATION_RECORD_ASSEMBLED", phase: record.phase, output: resolve(flags.output) }));
    return;
  }
  if (command === "wake-one" || command === "watch") {
    const { topology, registry } = await loadContext(flags);
    if (!flags.runtime || !flags.activation) throw new Error(`${command} requires --runtime --activation`);
    const activation = await readJson(flags.activation, "activation record");
    validateActivationRecord(activation, topology, registry);
    if (command === "wake-one") {
      if (!positional[1]) throw new Error("wake-one ENDPOINT ...");
      process.stdout.write(canonicalJson(await wakeOne({ runtimeRoot: flags.runtime, endpoint: positional[1], topology, registry, activation, devPath: flags.dev })));
    } else {
      if (!flags.host || !['MINI', 'AIR'].includes(flags.host)) throw new Error("watch requires --host MINI|AIR");
      await runWatcher({ runtimeRoot: flags.runtime, hostRole: flags.host, topology, registry, activation, devPath: flags.dev });
    }
    return;
  }
  help();
  if (command && command !== "help") process.exitCode = 2;
}

function help() {
  process.stdout.write(`agng-sector11 commands:\n  validate-host HOST.json\n  bind MINI.json AIR.json --output topology.json\n  validate-topology topology.json\n  keygen ENDPOINT --topology topology.json --runtime PATH\n  trust-build --topology topology.json --runtime PATH --output trust.json [--all]\n  trust-admit DRAFT --topology PATH --publication-id ID --publication-sha256 HEX --output PATH\n  create --origin ENDPOINT --destination ENDPOINT --kind KIND --payload FILE --topology PATH --trust PATH --runtime PATH [--output FILE]\n  receive FILE --topology PATH --trust PATH --runtime PATH\n  receive-stdin --topology PATH --trust PATH --runtime PATH\n  send-ssh FILE --topology PATH --trust PATH --runtime PATH\n  pending ENDPOINT --runtime PATH\n  consume --endpoint ENDPOINT --message ID --sha256 HEX --topology PATH --trust PATH --runtime PATH\n  complete --endpoint ENDPOINT --message ID --sha256 HEX --runtime PATH --disposition STATE\n  activation-init --topology PATH --phase ROOTS_ONLY|ALL_ENDPOINTS --publication-id ID --publication-sha256 HEX --owner-sha256 HEX --output PATH\n  activation-sign UNSIGNED --topology PATH --endpoint MINI/A0 --runtime PATH --output PATH\n  activation-assemble UNSIGNED --topology PATH --trust PATH --signatures-dir PATH --output PATH\n  validate-activation RECORD --topology PATH --trust PATH\n  wake-one ENDPOINT --topology PATH --trust PATH --activation PATH --runtime PATH\n  watch --host MINI|AIR --topology PATH --trust PATH --activation PATH --runtime PATH\n`);
}

main().catch((error) => { process.stderr.write(`${JSON.stringify({ state: "SECTOR11_COMMAND_FAILED", error: publicError(error) })}\n`); process.exitCode = 1; });
