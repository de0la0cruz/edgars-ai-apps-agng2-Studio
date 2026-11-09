import http from "node:http";
import { canonicalJson, sha256, verifyCanonical } from "./canonical.mjs";
import { agentCardEndpoint, verifyAgentCard } from "./cards.mjs";
import { A2A_EXTENSION_URI, MAX_ENVELOPE_BYTES, ROOTS, TASK_STATES, TERMINAL_STATES } from "./constants.mjs";
import { validateSignatureShape, verifyTaskEnvelopeSignature } from "./envelope.mjs";
import { assertExactKeys, assertIsoUtc, assertSafeText, parseStrictJson, publicError } from "./security.mjs";
import { readLiveAenReadback, validateTaskEnvelopeWithLiveAen } from "./worker.mjs";

export class A2APeer {
  constructor({ root, card, policy, registry, spool, taskStore, redis, telemetry = null, loadAenReadback = readLiveAenReadback }) {
    if (!ROOTS.includes(root)) throw new Error("A2A_ROOT_INVALID");
    this.root = root;
    this.card = card;
    this.policy = policy;
    this.registry = registry;
    this.spool = spool;
    this.tasks = taskStore;
    this.redis = redis;
    this.telemetry = telemetry;
    this.loadAenReadback = loadAenReadback;
    this.server = null;
    this.taskLocks = new Map();
  }

  async handle(method, params) {
    if (method === "SendMessage") return this.sendMessage(params);
    if (method === "GetTask") return this.getTask(params);
    if (method === "ListTasks") return this.listTasks(params);
    if (method === "CancelTask") return this.cancelTask(params);
    throw Object.assign(new Error("Unsupported operation"), { a2aCode: -32004 });
  }

  async sendMessage(params) {
    assertExactKeys(params, ["message", "configuration"], [], "A2A SendMessage parameters");
    const message = params.message;
    assertExactKeys(message, ["messageId", "role", "parts", "extensions", "metadata"], [], "A2A Message");
    if (message.role !== "ROLE_USER" || typeof message.messageId !== "string" || !Array.isArray(message.parts) || message.parts.length !== 1 || JSON.stringify(message.extensions) !== JSON.stringify([A2A_EXTENSION_URI])) throw Object.assign(new Error("message shape is invalid"), { a2aCode: -32602 });
    const part = message.parts[0];
    assertExactKeys(part, ["data", "mediaType"], [], "A2A Part");
    assertExactKeys(part.data, ["envelope"], [], "Sector 9 data part");
    if (part.mediaType !== "application/json" || !part.data.envelope) throw Object.assign(new Error("Sector 9 data part required"), { a2aCode: -32602 });
    assertExactKeys(message.metadata, [A2A_EXTENSION_URI], [], "A2A Message extension metadata");
    const extensionMetadata = message.metadata[A2A_EXTENSION_URI];
    assertExactKeys(extensionMetadata, ["payloadSha256", "authorityGrantedByA2A"], [], "Sector 9 A2A extension metadata");
    if (extensionMetadata.authorityGrantedByA2A !== false) throw Object.assign(new Error("A2A authority escalation forbidden"), { a2aCode: -32001 });
    assertExactKeys(params.configuration, ["acceptedOutputModes", "historyLength", "returnImmediately"], [], "A2A SendMessage configuration");
    if (JSON.stringify(params.configuration.acceptedOutputModes) !== JSON.stringify(["application/json"]) || params.configuration.historyLength !== 0 || params.configuration.returnImmediately !== true) throw Object.assign(new Error("Sector 9 requires non-blocking digest response profile"), { a2aCode: -32602 });
    const envelope = validateTaskEnvelopeWithLiveAen(part.data.envelope, this.policy, { loadAenReadback: this.loadAenReadback });
    if (message.messageId !== envelope.messageId || extensionMetadata.payloadSha256 !== sha256(canonicalJson(envelope))) throw Object.assign(new Error("A2A message-to-envelope binding mismatch"), { a2aCode: -32602 });
    if (!envelope.recipientRoots.includes(this.root)) throw Object.assign(new Error("recipient mismatch"), { a2aCode: -32001 });
    const peer = this.registry.peers[envelope.senderRoot];
    if (!peer || peer.publicKeySha256 !== envelope.signature.publicKeySha256) throw Object.assign(new Error("sender trust mismatch"), { a2aCode: -32001 });
    verifyTaskEnvelopeSignature(envelope, peer.publicKeyPem);
    return this.withTaskLock(envelope.taskId, async () => {
      const spooled = await this.spool.writeEnvelope("incoming", this.root, envelope);
      const task = await this.tasks.create(envelope, spooled.sha256);
      if (task.metadata.redisQueued === true) return { task };
      try {
        await this.redis.enqueue(this.root, { taskId: envelope.taskId, envelopeSha256: spooled.sha256, spoolPath: spooled.path });
        const queued = await this.tasks.update(envelope.taskId, "TASK_STATE_SUBMITTED", { redisQueued: true, recoveryRequired: false, redisError: null });
        await this.telemetry?.emit("a2a.task.accepted", { taskId: envelope.taskId, senderRoot: envelope.senderRoot, envelopeBytes: spooled.bytes });
        return { task: queued };
      } catch (error) {
        await this.tasks.update(envelope.taskId, "TASK_STATE_SUBMITTED", { redisQueued: false, recoveryRequired: true, redisError: publicError(error) });
        return { task: await this.tasks.get(envelope.taskId) };
      }
    });
  }

  async withTaskLock(taskId, operation) {
    const predecessor = this.taskLocks.get(taskId) ?? Promise.resolve();
    let release;
    const gate = new Promise((resolvePromise) => { release = resolvePromise; });
    const tail = predecessor.then(() => gate);
    this.taskLocks.set(taskId, tail);
    await predecessor;
    try { return await operation(); }
    finally {
      release();
      if (this.taskLocks.get(taskId) === tail) this.taskLocks.delete(taskId);
    }
  }

  async getTask(params) {
    if (!params || typeof params.id !== "string") throw Object.assign(new Error("task id required"), { a2aCode: -32602 });
    return this.tasks.get(params.id);
  }

  async listTasks(params = {}) {
    if (params.status !== undefined && !TASK_STATES.includes(params.status)) throw Object.assign(new Error("status invalid"), { a2aCode: -32602 });
    return this.tasks.list(params);
  }

  async cancelTask(params) {
    assertExactKeys(params, ["id", "metadata"], [], "A2A CancelTask parameters");
    assertExactKeys(params.metadata, ["agngCancellation"], [], "A2A CancelTask metadata");
    const cancellation = params.metadata.agngCancellation;
    assertExactKeys(cancellation, ["id", "requesterRoot", "reason", "createdAtUtc", "signature"], [], "Sector 9 signed cancellation request");
    if (cancellation.id !== params.id) throw Object.assign(new Error("cancellation task binding mismatch"), { a2aCode: -32602 });
    assertSafeText(cancellation.reason, "cancel.reason", 160);
    assertIsoUtc(cancellation.createdAtUtc, "cancel.createdAtUtc");
    if (Math.abs(Date.now() - Date.parse(cancellation.createdAtUtc)) > 300_000) throw Object.assign(new Error("cancellation request stale"), { a2aCode: -32602 });
    const current = await this.tasks.get(params.id);
    if (TERMINAL_STATES.has(current.status.state)) return current;
    if (cancellation.requesterRoot !== current.metadata.senderRoot) throw Object.assign(new Error("cancellation requester is not task origin"), { a2aCode: -32001 });
    const requester = this.registry.peers[cancellation.requesterRoot];
    validateSignatureShape(cancellation.signature);
    if (!requester || requester.publicKeySha256 !== cancellation.signature.publicKeySha256) throw Object.assign(new Error("cancellation requester not trusted"), { a2aCode: -32001 });
    const { signature, ...unsigned } = cancellation;
    if (!verifyCanonical(unsigned, signature.value, requester.publicKeyPem)) throw Object.assign(new Error("cancellation signature invalid"), { a2aCode: -32001 });
    return this.tasks.update(params.id, current.status.state, { cancelRequestedByA2A: true, cancelRequestSha256: sha256(canonicalJson(cancellation)), aenCancellationEstablished: false, executionHeldPendingAenCancelReadback: current.status.state === "TASK_STATE_SUBMITTED" });
  }

  listen(port) {
    if (this.server) throw new Error("A2A_SERVER_ALREADY_STARTED");
    this.server = http.createServer(async (request, response) => {
      try {
        const remote = request.socket.remoteAddress;
        if (!["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(remote)) return sendJson(response, 403, { error: "LOOPBACK_ONLY" });
        if (request.method === "GET" && request.url === "/.well-known/agent-card.json") {
          const etag = `\"${sha256(canonicalJson(this.card))}\"`;
          if (request.headers["if-none-match"] === etag) {
            response.writeHead(304, { etag, "cache-control": "private, max-age=300" });
            return response.end();
          }
          return sendJson(response, 200, this.card, { etag, "cache-control": "private, max-age=300" });
        }
        if (request.method !== "POST" || request.url !== "/a2a") return sendJson(response, 404, { error: "NOT_FOUND" });
        if (request.headers["a2a-version"] !== "1.0") return sendRpcError(response, null, -32009, "A2A version 1.0 required");
        const body = await readBoundedBody(request, MAX_ENVELOPE_BYTES + 16_384);
        const rpc = parseStrictJson(body, "A2A JSON-RPC request");
        if (rpc.jsonrpc !== "2.0" || !("id" in rpc) || typeof rpc.method !== "string") return sendRpcError(response, rpc.id ?? null, -32600, "Invalid Request");
        if (["SendMessage", "CancelTask"].includes(rpc.method)) {
          const extensions = String(request.headers["a2a-extensions"] ?? "").split(",").map((value) => value.trim()).filter(Boolean);
          if (!extensions.includes(A2A_EXTENSION_URI)) return sendRpcError(response, rpc.id, -32008, "Required Sector 9 A2A extension not declared");
        }
        try {
          const result = await this.handle(rpc.method, rpc.params ?? {});
          return sendJson(response, 200, { jsonrpc: "2.0", id: rpc.id, result });
        } catch (error) {
          const code = error.a2aCode ?? (error.message === "TASK_NOT_FOUND" ? -32001 : -32602);
          return sendRpcError(response, rpc.id, code, publicError(error));
        }
      } catch (error) {
        return sendRpcError(response, null, -32700, publicError(error));
      }
    });
    return new Promise((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(port, "127.0.0.1", () => resolve(this.server.address()));
    });
  }

  close() {
    if (!this.server) return Promise.resolve();
    return new Promise((resolve, reject) => this.server.close((error) => error ? reject(error) : resolve()));
  }
}

export async function dispatchA2A(card, envelope, options = {}) {
  if (!options.publicPem || !options.keyId) throw new Error("A2A_CARD_TRUST_INPUT_REQUIRED");
  verifyAgentCard(card, options.publicPem, options.keyId);
  const request = {
    jsonrpc: "2.0",
    id: envelope.messageId,
    method: "SendMessage",
    params: {
      message: {
        messageId: envelope.messageId,
        role: "ROLE_USER",
        parts: [{ data: { envelope }, mediaType: "application/json" }],
        extensions: [A2A_EXTENSION_URI],
        metadata: { [A2A_EXTENSION_URI]: { payloadSha256: sha256(canonicalJson(envelope)), authorityGrantedByA2A: false } }
      },
      configuration: { acceptedOutputModes: ["application/json"], historyLength: 0, returnImmediately: true }
    }
  };
  const response = await (options.fetch ?? fetch)(agentCardEndpoint(card), {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", "A2A-Extensions": A2A_EXTENSION_URI },
    body: canonicalJson(request),
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    redirect: "error",
  });
  const text = await response.text();
  if (Buffer.byteLength(text) > 1_000_000) throw new Error("A2A_RESPONSE_TOO_LARGE");
  const value = parseStrictJson(text, "A2A response");
  if (!response.ok || value.error) throw new Error(`A2A_DISPATCH_FAILED:${value.error?.message ?? response.status}`);
  if (!value.result?.task || value.result.message || value.result.task.id !== envelope.taskId) throw new Error("A2A_DISPATCH_RESPONSE_INVALID");
  return value.result;
}

export async function dispatchA2ACancel(card, cancellation, options = {}) {
  if (!options.publicPem || !options.keyId) throw new Error("A2A_CARD_TRUST_INPUT_REQUIRED");
  verifyAgentCard(card, options.publicPem, options.keyId);
  const request = { jsonrpc: "2.0", id: `cancel-${cancellation.id}`, method: "CancelTask", params: { id: cancellation.id, metadata: { agngCancellation: cancellation } } };
  const response = await (options.fetch ?? fetch)(agentCardEndpoint(card), {
    method: "POST",
    headers: { "content-type": "application/json", "A2A-Version": "1.0", "A2A-Extensions": A2A_EXTENSION_URI },
    body: canonicalJson(request),
    signal: AbortSignal.timeout(options.timeoutMs ?? 10_000),
    redirect: "error",
  });
  const text = await response.text();
  if (Buffer.byteLength(text) > 1_000_000) throw new Error("A2A_RESPONSE_TOO_LARGE");
  const value = parseStrictJson(text, "A2A cancellation response");
  if (!response.ok || value.error) throw new Error(`A2A_CANCEL_REQUEST_FAILED:${value.error?.message ?? response.status}`);
  return value.result;
}

async function readBoundedBody(request, maximum) {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > maximum) throw new Error("REQUEST_BODY_TOO_LARGE");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function sendRpcError(response, id, code, message) {
  return sendJson(response, 200, { jsonrpc: "2.0", id, error: { code, message } });
}

function sendJson(response, status, body, additionalHeaders = {}) {
  const bytes = Buffer.from(canonicalJson(body));
  response.writeHead(status, { "content-type": "application/json", "content-length": bytes.length, "cache-control": "no-store", ...additionalHeaders });
  response.end(bytes);
}
