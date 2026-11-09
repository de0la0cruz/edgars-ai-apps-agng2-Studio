import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { verifyWiring } from "../src/verify.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const packageDir = resolve(here, "..");
const worktreeRoot = resolve(packageDir, "../..");

test("worktree .mcp.json and .cursor/mcp.json match the lawful bridge pin", () => {
  const result = verifyWiring({ worktreeRoot, packageDir });
  assert.equal(result.ok, true);
  assert.equal(result.terminal, "WIRED_NOT_GREEN");
  assert.equal(result.productGreen, false);
  assert.equal(result.live, false);
  assert.equal(result.path1, "HOLD");
  assert.equal(result.agng3zGenerated, false);
});

test("verify fails closed on a worktree that omits gbotar0-bridge", () => {
  const root = mkdtempSync(resolve(tmpdir(), "c0-g0-mcp-"));
  mkdirSync(resolve(root, ".cursor"));
  writeFileSync(resolve(root, ".mcp.json"), JSON.stringify({ mcpServers: {} }));
  writeFileSync(resolve(root, ".cursor/mcp.json"), JSON.stringify({ mcpServers: {} }));
  assert.throws(() => verifyWiring({ worktreeRoot: root, packageDir }), /missing|gbotar0-bridge/);
});
