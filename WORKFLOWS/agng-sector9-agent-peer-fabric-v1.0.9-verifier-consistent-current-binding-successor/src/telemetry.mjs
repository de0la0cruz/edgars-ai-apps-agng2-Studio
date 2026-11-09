import { appendFile, mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { canonicalJson, randomHex } from "./canonical.mjs";
import { assertRoot } from "./constants.mjs";

export class Sector9Telemetry {
  constructor(runtimeRoot, root, options = {}) {
    this.runtimeRoot = runtimeRoot;
    this.root = assertRoot(root);
    this.otlpEndpoint = options.otlpEndpoint ?? null;
    this.otlpEnabled = options.otlpEnabled === true;
  }

  async emit(name, attributes = {}, status = "OK") {
    if (!/^[a-z0-9_.-]{1,80}$/.test(name)) throw new Error("TELEMETRY_SPAN_NAME_INVALID");
    const safe = {};
    for (const [key, value] of Object.entries(attributes)) {
      if (!/^[a-zA-Z0-9_.-]{1,80}$/.test(key) || !["string", "number", "boolean"].includes(typeof value) || (typeof value === "string" && value.length > 256)) throw new Error("TELEMETRY_ATTRIBUTE_INVALID");
      safe[key] = value;
    }
    const now = new Date().toISOString();
    const span = {
      schemaVersion: "1.0",
      documentClass: "SECTOR9_TELEMETRY_SPAN",
      traceId: randomHex(16),
      spanId: randomHex(8),
      root: this.root,
      name,
      startTimeUtc: now,
      endTimeUtc: now,
      status,
      attributes: safe,
      authorityGranted: false,
      taskTriggered: false,
    };
    const directory = resolve(this.runtimeRoot, "telemetry");
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await appendFile(resolve(directory, `${this.root}.spans.jsonl`), canonicalJson(span), { mode: 0o600 });
    if (this.otlpEnabled && this.otlpEndpoint) await this.exportOtlp(span).catch(() => undefined);
    return span;
  }

  async exportOtlp(span) {
    const endpoint = new URL(this.otlpEndpoint);
    if (!["127.0.0.1", "localhost", "::1"].includes(endpoint.hostname)) throw new Error("OTLP_ENDPOINT_MUST_BE_LOOPBACK");
    const body = {
      resourceSpans: [{
        resource: { attributes: [{ key: "service.name", value: { stringValue: "agng-sector9" } }, { key: "service.instance.id", value: { stringValue: this.root } }] },
        scopeSpans: [{
          scope: { name: "agng-sector9", version: "1.0.0" },
          spans: [{
            traceId: span.traceId,
            spanId: span.spanId,
            name: span.name,
            startTimeUnixNano: String(BigInt(Date.parse(span.startTimeUtc)) * 1_000_000n),
            endTimeUnixNano: String(BigInt(Date.parse(span.endTimeUtc)) * 1_000_000n),
            attributes: Object.entries(span.attributes).map(([key, value]) => ({ key, value: typeof value === "string" ? { stringValue: value } : typeof value === "boolean" ? { boolValue: value } : { doubleValue: value } }))
          }]
        }]
      }]
    };
    const response = await fetch(new URL("/v1/traces", endpoint), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(2_000), redirect: "error" });
    if (!response.ok) throw new Error(`OTLP_EXPORT_FAILED:${response.status}`);
  }
}

