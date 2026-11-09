import test from "node:test";
import assert from "node:assert/strict";
import { buildDeepLink, buildSafePush, sendPushover } from "../src/pushover.mjs";
import { testConfiguration } from "./helpers.mjs";

function request(overrides = {}) {
  return {
    requestId: "C0-20260814T165300Z-" + "a".repeat(32), effectClass: "AEN_EXTERNAL_REQUEST", mode: "BINARY",
    expiresAtUtc: new Date(Date.now() + 900000).toISOString(), suggestedRoute: "ROUTE:G0", subjectSummary: "Sensitive internal details",
    priority: 1, pushSafe: false, ...overrides,
  };
}

test("deep link percent-encodes the entire Shortcut input", () => {
  const link = buildDeepLink("AGNG_C0_OwnerAction", "BINARY", request().requestId);
  assert.match(link, /^shortcuts:\/\/run-shortcut\?/);
  assert.match(link, /text=BINARY%7C%7CC0-/);
});

test("push payload is bounded and omits non-push-safe summary", async () => {
  const configuration = await testConfiguration();
  const payload = buildSafePush(request(), configuration);
  assert.equal(payload.message.includes("Sensitive internal details"), false);
  assert.equal(payload.message.includes("EXECUTES THIS EXACT EFFECT AUTOMATICALLY"), true);
  assert.equal(payload.priority, "1");
  assert.ok(Buffer.byteLength(payload.message) <= 1024);
});

test("HTTP 200 requires Pushover status 1 and proves queueing only", async () => {
  const configuration = await testConfiguration();
  await withPushoverCredentials(async () => {
    const ok = await sendPushover(request(), configuration, { fetchImpl: async () => new Response(JSON.stringify({ status: 1, request: "req-push" }), { status: 200 }) });
    assert.equal(ok.state, "PUSH_QUEUED");
    assert.equal(ok.provesOwnerApproval, false);
    const bad = await sendPushover(request(), configuration, { fetchImpl: async () => new Response(JSON.stringify({ status: 0 }), { status: 200 }) });
    assert.equal(bad.state, "PUSH_REJECTED");
  });
});

test("Pushover distinguishes definitive 4xx, rate limiting, 5xx, and malformed success", async () => {
  const configuration = await testConfiguration();
  await withPushoverCredentials(async () => {
    const cases = [
      {
        name: "definitive 400",
        response: new Response(JSON.stringify({ status: 0, errors: ["bad request"] }), { status: 400 }),
        state: "PUSH_REJECTED",
      },
      {
        name: "rate limited 429",
        response: new Response(JSON.stringify({ status: 0, errors: ["rate limited"] }), { status: 429 }),
        state: "PUSH_REJECTED_RATE_LIMIT",
      },
      {
        name: "temporary 503",
        response: new Response(JSON.stringify({ status: 0 }), { status: 503 }),
        state: "NOTIFICATION_DELIVERY_UNKNOWN",
      },
      {
        name: "malformed 200",
        response: new Response("not-json", { status: 200 }),
        state: "NOTIFICATION_DELIVERY_UNKNOWN",
      },
    ];
    for (const entry of cases) {
      const receipt = await sendPushover(request(), configuration, { fetchImpl: async () => entry.response.clone() });
      assert.equal(receipt.state, entry.state, entry.name);
      assert.equal(receipt.provesDeviceDelivery, false, entry.name);
      assert.equal(receipt.provesOwnerApproval, false, entry.name);
    }
  });
});

test("Pushover timeout is delivery-unknown and releases its connection slot", async () => {
  const configuration = await testConfiguration();
  configuration.host.runtime.pushoverTimeoutMilliseconds = 20;
  await withPushoverCredentials(async () => {
    const timeoutFetch = async (_url, options) => new Promise((_resolve, reject) => {
      options.signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    });
    const first = await sendPushover(request(), configuration, { fetchImpl: timeoutFetch });
    assert.equal(first.state, "NOTIFICATION_DELIVERY_UNKNOWN");
    assert.equal(first.reason, "TIMEOUT");

    const next = await sendPushover(request(), configuration, {
      fetchImpl: async () => new Response(JSON.stringify({ status: 1, request: "after-timeout" }), { status: 200 }),
    });
    assert.equal(next.state, "PUSH_QUEUED");
  });
});

async function withPushoverCredentials(callback) {
  const oldToken = process.env.AGNG_PUSHOVER_TOKEN;
  const oldUser = process.env.AGNG_PUSHOVER_USER;
  process.env.AGNG_PUSHOVER_TOKEN = "A".repeat(30);
  process.env.AGNG_PUSHOVER_USER = "B".repeat(30);
  try {
    return await callback();
  } finally {
    if (oldToken === undefined) delete process.env.AGNG_PUSHOVER_TOKEN; else process.env.AGNG_PUSHOVER_TOKEN = oldToken;
    if (oldUser === undefined) delete process.env.AGNG_PUSHOVER_USER; else process.env.AGNG_PUSHOVER_USER = oldUser;
  }
}
