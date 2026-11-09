import assert from "node:assert/strict";
import test from "node:test";
import {
  assertBridgeServer,
  assertGate4HoldTool,
  assertNoSecrets,
  assertSharedMcpDocument,
  classifyTool,
  wiringClaims,
} from "../src/policy.mjs";

const lawfulBridge = {
  type: "stdio",
  command: "/Users/edgardelacruz/Desktop/GbotAR0/lib/wf/.venv/bin/python",
  args: ["-m", "bridge.stdio"],
  env: {
    GBOTAR0_HOME: "/Users/edgardelacruz/Desktop/GbotAR0",
    PYTHONPATH: "/Users/edgardelacruz/Desktop/GbotAR0/lib",
  },
};

test("lawful bridge server is accepted", () => {
  assert.equal(assertBridgeServer(lawfulBridge), true);
});

test("bridge rejects extra env, AEN identity, and secret keys", () => {
  assert.throws(
    () => assertBridgeServer({ ...lawfulBridge, env: { ...lawfulBridge.env, EXTRA: "1" } }),
    /env keys/,
  );
  assert.throws(
    () =>
      assertBridgeServer({
        ...lawfulBridge,
        env: { ...lawfulBridge.env, AEN_ROOT_ID: "C0" },
      }),
    /env keys|AEN identity/,
  );
  assert.throws(
    () =>
      assertBridgeServer({
        ...lawfulBridge,
        env: { ...lawfulBridge.env, AUTHORIZATION: "Bearer x" },
      }),
    /secret|env keys/,
  );
});

test("shared MCP must include gbotar0-bridge and must not pin C0 on aen-triad", () => {
  assert.equal(
    assertSharedMcpDocument({ mcpServers: { "gbotar0-bridge": lawfulBridge } }),
    true,
  );
  assert.throws(
    () =>
      assertSharedMcpDocument({
        mcpServers: {
          "gbotar0-bridge": lawfulBridge,
          "aen-triad": { env: { AEN_ROOT_ID: "C0" } },
        },
      }),
    /AEN_ROOT_ID=C0/,
  );
});

test("Gate4 HOLD allow-list excludes Face paste and inject", () => {
  assert.equal(assertGate4HoldTool("ping_from_cursor"), "GATE4_HOLD_ALLOWED");
  assert.equal(assertGate4HoldTool("bridge_status"), "GATE4_HOLD_ALLOWED");
  assert.equal(classifyTool("ping_grok"), "GATE4_HOLD_FORBIDDEN");
  assert.throws(() => assertGate4HoldTool("ping_grok"), /Gate4 HOLD/);
  assert.throws(() => assertGate4HoldTool("lane_send"), /Gate4 HOLD/);
  assert.throws(() => assertGate4HoldTool("triad_fire"), /Gate4 HOLD/);
});

test("secret scanner catches bearer-like keys without printing values", () => {
  assert.equal(assertNoSecrets('{"command":"python"}'), true);
  assert.throws(() => assertNoSecrets('{"Authorization":"redacted"}'), /secret material/);
  assert.throws(() => assertNoSecrets("WF_MCP_TOKEN=1"), /secret material/);
});

test("package claims stay WIRED_NOT_GREEN with Path-1 HOLD", () => {
  assert.deepEqual(wiringClaims(), {
    terminal: "WIRED_NOT_GREEN",
    productGreen: false,
    live: false,
    path1: "HOLD",
    agng3zGenerated: false,
  });
});
