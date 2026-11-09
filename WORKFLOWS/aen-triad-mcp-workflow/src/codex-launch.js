import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveServerIdentity } from "./identity.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
export const serverPath = resolve(moduleDir, "mcp-server.js");

const RECOVER_KEYS = [
  "AGENTASTIC_TERMINAL_ID",
  "AGENTASTIC_WORKSPACE_ID",
  "AGENTASTIC_APP_INSTANCE_ID",
];

function trim(value) {
  return typeof value === "string" ? value.trim() : "";
}

function parsePsCommandEnv(commandLine) {
  const out = {};
  if (typeof commandLine !== "string" || !commandLine) return out;
  for (const token of commandLine.split(/\s+/)) {
    const eq = token.indexOf("=");
    if (eq <= 0) continue;
    const key = token.slice(0, eq);
    if (RECOVER_KEYS.includes(key) && !out[key]) out[key] = token.slice(eq + 1);
  }
  return out;
}

export function readProcessCommandLine(pid, run = spawnSync) {
  const result = run("ps", ["-Eww", "-p", String(pid), "-o", "command="], {
    encoding: "utf8",
    timeout: 4000,
  });
  if (result.status !== 0) return "";
  return String(result.stdout || "").trim();
}

export function parentPid(pid, run = spawnSync) {
  const result = run("ps", ["-o", "ppid=", "-p", String(pid)], {
    encoding: "utf8",
    timeout: 2000,
  });
  if (result.status !== 0) return 0;
  const n = Number.parseInt(String(result.stdout || "").trim(), 10);
  return Number.isFinite(n) ? n : 0;
}

export function recoverAgentasticEnv(env = process.env, { readCommand = readProcessCommandLine, parentOf = parentPid, startPid = process.ppid } = {}) {
  const recovered = { ...env };
  if (trim(recovered.AGENTASTIC_TERMINAL_ID)) {
    return { env: recovered, source: "process_env", pid: null };
  }
  let pid = Number(startPid) || 0;
  for (let depth = 0; depth < 8 && pid > 1; depth += 1) {
    const found = parsePsCommandEnv(readCommand(pid));
    if (trim(found.AGENTASTIC_TERMINAL_ID)) {
      for (const key of RECOVER_KEYS) {
        if (trim(found[key]) && !trim(recovered[key])) recovered[key] = found[key];
      }
      return { env: recovered, source: "ancestor_process", pid };
    }
    pid = parentOf(pid);
  }
  return { env: recovered, source: "unrecovered", pid: null };
}

export function resolveCodexLaunchIdentity(env = process.env, hooks = {}) {
  const recovered = recoverAgentasticEnv(env, hooks);
  const identity = resolveServerIdentity(recovered.env);
  return { ...identity, recovery: { source: recovered.source, pid: recovered.pid } };
}

export function failClosed(identity) {
  const error = identity?.error || "AEN_ROOT_ID/AEN_CHILD_ID absent. Fail closed: no authority (not OWNER).";
  process.stderr.write(`${error}\n`);
  process.exit(identity?.code || 64);
}
