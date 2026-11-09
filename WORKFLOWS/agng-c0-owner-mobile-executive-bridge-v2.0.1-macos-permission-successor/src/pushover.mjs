import { URLSearchParams } from "node:url";
import { mkdir, rmdir, readFile, rename, writeFile, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, publishNoClobber, sha256Json } from "./canonical.mjs";
import { parseStrictJson, secretFindings } from "./security.mjs";
import { EXTERNAL_EFFECT_CLASSES } from "./constants.mjs";

const ENDPOINT = "https://api.pushover.net/1/messages.json";

export function buildDeepLink(shortcutName, mode, requestId) {
  const parameters = new URLSearchParams({ name: shortcutName, input: "text", text: `${mode}||${requestId}` });
  return `shortcuts://run-shortcut?${parameters.toString()}`;
}

export function buildSafePush(request, configuration) {
  const remaining = Math.max(1, Math.floor((Date.parse(request.expiresAtUtc) - Date.now()) / 1000));
  const title = `AGNG mobile · ${request.effectClass}`;
  const summary = request.pushSafe && !EXTERNAL_EFFECT_CLASSES.has(request.effectClass) ? `\nSummary: ${request.subjectSummary}` : "";
  const executiveWarning = EXTERNAL_EFFECT_CLASSES.has(request.effectClass)
    ? "\nAPPROVE IN THE SHORTCUT EXECUTES THIS EXACT EFFECT AUTOMATICALLY; NO SECOND DESKTOP APPROVAL."
    : "";
  const message = `Owner decision requested\nID: ${request.requestId}\nExpires: ${request.expiresAtUtc}\nSuggested: ${request.suggestedRoute}${executiveWarning}${summary}`;
  const url = buildDeepLink(configuration.host.shortcutName, request.mode, request.requestId);
  if (Buffer.byteLength(title, "utf8") > 250 || Buffer.byteLength(message, "utf8") > 1024 || Buffer.byteLength(url, "utf8") > 512) {
    throw new Error("Pushover payload exceeds documented limits.");
  }
  if (secretFindings(`${title}\n${message}\n${url}`).length) throw new Error("Pushover payload failed the secret scan.");
  return {
    token: process.env.AGNG_PUSHOVER_TOKEN,
    user: process.env.AGNG_PUSHOVER_USER,
    title,
    message,
    url,
    url_title: "Open Owner decision",
    priority: String(request.priority),
    ttl: String(remaining),
  };
}

export async function sendPushover(request, configuration, options = {}) {
  const payload = buildSafePush(request, configuration);
  if (!/^[A-Za-z0-9]{30}$/.test(payload.token || "") || !/^[A-Za-z0-9]{30}$/.test(payload.user || "")) {
    return transportReceipt("PUSH_PREREQUISITE_UNAVAILABLE", { reason: "Pushover token/user environment values are absent or malformed." });
  }
  let releaseSlot = async () => undefined;
  try { releaseSlot = await acquireTransportSlot(configuration); }
  catch { return transportReceipt("NOTIFICATION_DELIVERY_UNKNOWN", { reason: "TRANSPORT_SLOT_STATE_UNAVAILABLE" }); }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), configuration.host.runtime.pushoverTimeoutMilliseconds);
  let response;
  try {
    const fetchImpl = options.fetchImpl || fetch;
    response = await fetchImpl(ENDPOINT, {
      method: "POST",
      redirect: "error",
      headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": `agng-owner-mobile/${configuration.host.protocol}` },
      body: new URLSearchParams(payload).toString(),
      signal: controller.signal,
    });
    const body = await readBoundedResponse(response, 16384);
    let parsed;
    try { parsed = parseStrictJson(body, "Pushover response"); } catch { parsed = null; }
    if (response.ok && parsed?.status === 1 && typeof parsed?.request === "string" && /^[A-Za-z0-9-]{8,80}$/.test(parsed.request)) {
      return transportReceipt("PUSH_QUEUED", {
        httpStatus: response.status,
        pushoverRequestId: parsed.request,
        quota: safeQuota(response.headers),
      });
    }
    if (response.status >= 500 || (response.ok && parsed?.status !== 0)) return transportReceipt("NOTIFICATION_DELIVERY_UNKNOWN", { reason: "SERVER_OR_MALFORMED_RESPONSE", httpStatus: response.status, quota: safeQuota(response.headers) });
    return transportReceipt(response.status === 429 ? "PUSH_REJECTED_RATE_LIMIT" : "PUSH_REJECTED", { httpStatus: response.status, quota: safeQuota(response.headers), responseStatus: parsed?.status ?? null });
  } catch (error) {
    return transportReceipt("NOTIFICATION_DELIVERY_UNKNOWN", { reason: error?.name === "AbortError" ? "TIMEOUT" : "NETWORK_OR_TLS_FAILURE" });
  } finally {
    clearTimeout(timeout);
    await releaseSlot();
  }
}

async function acquireTransportSlot(configuration) {
  const base = resolve(configuration.paths.runtimeRoot, "transport-locks");
  await mkdir(base, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + configuration.host.runtime.pushoverTimeoutMilliseconds;
  while (Date.now() < deadline) {
    for (let index = 0; index < 2; index += 1) {
      const slot = resolve(base, `pushover-${index}.lock`);
      try {
        await mkdir(slot, { mode: 0o700 });
        await writeFile(resolve(slot, "lease.json"), JSON.stringify({ pid: process.pid, acquiredAtMs: Date.now() }), { mode: 0o600, flag: "wx" });
        return async () => { await unlink(resolve(slot, "lease.json")).catch(() => undefined); await rmdir(slot).catch(() => undefined); };
      } catch (error) {
        if (error?.code !== "EEXIST") throw error;
        await reclaimStaleSlot(slot, configuration.host.runtime.pushoverTimeoutMilliseconds);
      }
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));
  }
  throw new Error("PUSHOVER_CONNECTION_SLOTS_UNAVAILABLE");
}

async function reclaimStaleSlot(slot, timeoutMs) {
  try {
    const lease = parseStrictJson(await readFile(resolve(slot, "lease.json"), "utf8"), "Pushover slot lease");
    if (!Number.isInteger(lease.pid) || !Number.isFinite(lease.acquiredAtMs) || Date.now() - lease.acquiredAtMs < timeoutMs * 2) return;
    try { process.kill(lease.pid, 0); return; } catch (error) { if (error?.code !== "ESRCH") return; }
    const stale = `${slot}.stale.${process.pid}.${Date.now()}`;
    await rename(slot, stale);
    await readFile(resolve(stale, "lease.json")).catch(() => undefined);
    await import("node:fs/promises").then(({ rm }) => rm(stale, { recursive: true, force: true }));
  } catch { /* malformed/active lock fails closed until manual reconciliation */ }
}

async function readBoundedResponse(response, limit) {
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text, "utf8") > limit) throw new Error("PUSHOVER_RESPONSE_OVERSIZE");
    return text;
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new Error("PUSHOVER_RESPONSE_OVERSIZE"); }
      chunks.push(Buffer.from(value));
    }
  } finally { reader.releaseLock?.(); }
  return Buffer.concat(chunks, total).toString("utf8");
}

function transportReceipt(state, details = {}) {
  const receipt = {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_PUSH_RECEIPT",
    state,
    recordedAtUtc: new Date().toISOString(),
    ...details,
    provesDeviceDelivery: false,
    provesHumanReceipt: false,
    provesOwnerApproval: false,
  };
  return { ...receipt, receiptSha256: sha256Json(receipt) };
}

function safeQuota(headers) {
  const output = {};
  for (const [source, target] of [["x-limit-app-limit", "limit"], ["x-limit-app-remaining", "remaining"], ["x-limit-app-reset", "reset"]]) {
    const value = headers?.get?.(source);
    if (value && /^\d+$/.test(value)) output[target] = value;
  }
  return output;
}

export async function storePushReceipt(directory, receipt) {
  await publishNoClobber(`${directory}/pushover.v2.json`, canonicalJson(receipt));
}
