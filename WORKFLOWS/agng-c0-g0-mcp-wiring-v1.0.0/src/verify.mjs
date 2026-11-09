import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  assertBridgeServer,
  assertNoSecrets,
  assertSharedMcpDocument,
  wiringClaims,
} from "./policy.mjs";

const moduleDir = dirname(fileURLToPath(import.meta.url));
export const packageRoot = resolve(moduleDir, "..");

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function defaultWorktreeRoot(from = packageRoot) {
  return resolve(from, "../..");
}

export function verifyWiring({
  worktreeRoot = defaultWorktreeRoot(),
  packageDir = packageRoot,
} = {}) {
  const wiringPath = resolve(packageDir, "WIRING.v1.json");
  const snippetPath = resolve(packageDir, "snippets/gbotar0-bridge.mcp.json");
  const tomlPath = resolve(packageDir, "snippets/codex.gbotar0-bridge.toml");
  const mcpPath = resolve(worktreeRoot, ".mcp.json");
  const cursorPath = resolve(worktreeRoot, ".cursor/mcp.json");

  const wiring = readJson(wiringPath);
  const snippet = readJson(snippetPath);
  const worktreeMcp = readJson(mcpPath);
  const cursorMcp = readJson(cursorPath);
  const toml = readFileSync(tomlPath, "utf8");

  assertNoSecrets(JSON.stringify(wiring), "WIRING.v1.json");
  assertNoSecrets(toml, "codex.gbotar0-bridge.toml");
  assertBridgeServer(snippet["gbotar0-bridge"], "snippet gbotar0-bridge");
  assertSharedMcpDocument(worktreeMcp, ".mcp.json");
  assertSharedMcpDocument(cursorMcp, ".cursor/mcp.json");

  if (wiring.productGreen !== false || wiring.live !== false || wiring.agng3zGenerated !== false) {
    throw new Error("WIRING.v1.json must not claim product GREEN, LIVE, or AGNG3z GENERATED");
  }
  if (wiring.path1 !== "HOLD") {
    throw new Error("WIRING.v1.json must keep Path-1 HOLD");
  }
  if (wiring.terminal !== "WIRED_NOT_GREEN") {
    throw new Error("WIRING.v1.json terminal must stay WIRED_NOT_GREEN");
  }

  return {
    ok: true,
    ...wiringClaims(),
    checked: {
      wiring: wiringPath,
      snippet: snippetPath,
      worktreeMcp: mcpPath,
      cursorMcp: cursorPath,
      servers: ["gbotar0-bridge"],
    },
  };
}

export function formatReport(result) {
  return JSON.stringify(result, null, 2);
}
