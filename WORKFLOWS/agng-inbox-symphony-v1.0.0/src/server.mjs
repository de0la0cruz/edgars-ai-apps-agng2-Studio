import { chmod, mkdir, readFile, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import { createServer as createSocketServer } from "node:net";
import { dirname, extname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalLine } from "./canonical.mjs";
import { LocalDeliveryWorker } from "./delivery.mjs";
import { publicError, parseStrictJson } from "./security.mjs";

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export async function startServers({ engine, config, policy }) {
  if (config.http.host !== "127.0.0.1" && config.http.host !== "::1") throw new Error("HTTP_MUST_BIND_LOOPBACK");
  await mkdir(dirname(config.socket_path), { recursive: true, mode: 0o700 });
  await rm(config.socket_path, { force: true });
  const socketServer = createSocketServer((socket) => serveSocket(socket, engine, config, policy));
  await new Promise((resolvePromise, reject) => {
    socketServer.once("error", reject);
    socketServer.listen(config.socket_path, () => { socketServer.off("error", reject); resolvePromise(); });
  });
  await chmod(config.socket_path, 0o600);
  const httpServer = createHttpServer((request, response) => serveHttp(request, response, engine, policy).catch((error) => sendJson(response, 500, { error: publicError(error) })));
  await new Promise((resolvePromise, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(config.http.port, config.http.host, () => { httpServer.off("error", reject); resolvePromise(); });
  });
  const worker = new LocalDeliveryWorker({ engine, config });
  const interval = config.automatic_delivery?.enabled ? setInterval(() => worker.tick().catch(() => undefined), config.automatic_delivery.poll_interval_ms) : null;
  return {
    socketServer,
    httpServer,
    close: async () => {
      if (interval) clearInterval(interval);
      await Promise.all([new Promise((resolvePromise) => socketServer.close(resolvePromise)), new Promise((resolvePromise) => httpServer.close(resolvePromise))]);
      await rm(config.socket_path, { force: true });
    }
  };
}

function serveSocket(socket, engine, config, policy) {
  socket.setEncoding("utf8");
  let buffer = "";
  let answered = false;
  socket.on("data", async (chunk) => {
    if (answered) return;
    buffer += chunk;
    if (Buffer.byteLength(buffer) > policy.limits.http_body_bytes) {
      answered = true;
      socket.end(canonicalLine({ ok: false, error: "REQUEST_TOO_LARGE" }));
      return;
    }
    const newline = buffer.indexOf("\n");
    if (newline < 0) return;
    answered = true;
    try {
      const request = parseStrictJson(buffer.slice(0, newline), "socket request");
      authorizeSession(request, config);
      const result = await dispatchRequest(request, engine);
      socket.end(canonicalLine({ ok: true, result }));
    } catch (error) {
      socket.end(canonicalLine({ ok: false, error: publicError(error) }));
    }
  });
}

function authorizeSession(request, config) {
  const readOnly = new Set(["health", "snapshot", "feed", "inbox", "symphony_issues"]);
  if (readOnly.has(request.command)) return;
  if (typeof request.actor !== "string") throw new Error("MUTATION_ACTOR_REQUIRED");
  const binding = config.session_bindings?.[request.actor];
  if (!binding) throw new Error("ACTOR_SESSION_NOT_BOUND");
  if (request.terminal_id !== binding.terminal_id || request.instance_id !== binding.instance_id) throw new Error("ACTOR_SESSION_BINDING_MISMATCH");
}

async function dispatchRequest(request, engine) {
  switch (request.command) {
    case "health": return { terminal: "INBOX_SYMPHONY_SERVICE_HEALTHY", ...engine.snapshot() };
    case "snapshot": return engine.snapshot();
    case "feed": return engine.feed(request.actor, request.options ?? {});
    case "inbox": return engine.inbox(request.actor);
    case "symphony_issues": return engine.symphonyIssues(request.actor);
    case "ingest": return engine.ingest(request.actor, request.message);
    case "observe": return engine.observe(request.actor, request.message_id);
    case "claim": return engine.claim(request.actor, request.message_id);
    case "result": return engine.returnResult(request.actor, request.result);
    case "import_state": return engine.importNodeState(request.actor, request.state);
    case "intent_disposition": return engine.setIntentDisposition(request.actor, request.intent_id, request.disposition, request.receipt_sha256);
    default: throw new Error(`UNKNOWN_COMMAND:${request.command}`);
  }
}

async function serveHttp(request, response, engine, policy) {
  if (request.method !== "GET") return sendJson(response, 405, { error: "READ_ONLY_HTTP_SURFACE" }, { allow: "GET" });
  const url = new URL(request.url, "http://127.0.0.1");
  if (url.pathname === "/api/v1/status") return sendJson(response, 200, engine.snapshot());
  if (url.pathname === "/api/v1/ready") return sendJson(response, 200, { ready: engine.readySet() });
  if (url.pathname === "/api/v1/feed") return sendJson(response, 200, engine.feed(requiredActor(url), { limit: numberParam(url, "limit", policy.limits.history_page_size), before: numberParam(url, "before", Infinity) }));
  if (url.pathname === "/api/v1/inbox") return sendJson(response, 200, engine.inbox(requiredActor(url)));
  if (url.pathname === "/api/v1/symphony/issues") return sendJson(response, 200, engine.symphonyIssues(requiredActor(url)));
  if (url.pathname === "/" || url.pathname.startsWith("/ui/")) return serveStatic(url.pathname === "/" ? "/ui/index.html" : url.pathname, response);
  return sendJson(response, 404, { error: "NOT_FOUND" });
}

function requiredActor(url) {
  const actor = url.searchParams.get("actor");
  if (!actor) throw new Error("actor query parameter required");
  return actor;
}

function numberParam(url, name, fallback) {
  const raw = url.searchParams.get(name);
  if (raw === null) return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} invalid`);
  return value;
}

async function serveStatic(pathname, response) {
  const path = resolve(PACKAGE_ROOT, `.${pathname}`);
  if (!path.startsWith(resolve(PACKAGE_ROOT, "ui") + "/")) return sendJson(response, 404, { error: "NOT_FOUND" });
  try {
    const bytes = await readFile(path);
    const type = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8" }[extname(path)] ?? "application/octet-stream";
    response.writeHead(200, { "content-type": type, "cache-control": "no-store", "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'", "x-content-type-options": "nosniff" });
    response.end(bytes);
  } catch (error) {
    if (error?.code === "ENOENT") return sendJson(response, 404, { error: "NOT_FOUND" });
    throw error;
  }
}

function sendJson(response, status, value, extra = {}) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...extra });
  response.end(canonicalLine(value));
}

export { dispatchRequest, authorizeSession, serveHttp };
