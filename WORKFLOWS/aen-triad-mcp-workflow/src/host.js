import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import os from "node:os";
import { defaultDatabasePath } from "./ledger.js";
import { redact } from "./util.js";

const moduleDir = dirname(fileURLToPath(import.meta.url));
export const packageRoot = resolve(moduleDir, "..");
export const serverPath = resolve(moduleDir, "mcp-server.js");
export const codexLaunchPath = resolve(moduleDir, "..", "bin", "aen-triad-codex-launch.mjs");

function executable(name) {
  const result = spawnSync("/usr/bin/env", ["which", name], { encoding: "utf8", timeout: 5000 });
  return result.status === 0 ? result.stdout.trim() : null;
}

function run(command, args, timeout = 20_000) {
  const result = spawnSync(command, args, {
    encoding: "utf8",
    timeout,
    env: { ...process.env, NO_COLOR: "1" },
  });
  return {
    command: [command, ...args],
    exit_code: result.status,
    signal: result.signal,
    stdout: redact(result.stdout),
    stderr: redact(result.stderr),
    error: result.error?.message || null,
  };
}

function fileEvidence(path) {
  if (!existsSync(path)) return { path, exists: false };
  const bytes = readFileSync(path);
  return {
    path,
    exists: true,
    size: statSync(path).size,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    contents_read_into_report: false,
  };
}

export function installPlan({
  serverName = "aen-triad",
  databasePath = defaultDatabasePath(),
} = {}) {
  const node = process.execPath;
  const db = resolve(databasePath);
  return {
    server_name: serverName,
    database_path: db,
    server_path: serverPath,
    preservation_policy:
      "Additive only. Existing same-name servers stop installation; no automatic replacement.",
    commands: {
      C0: [
        "codex",
        "mcp",
        "add",
        serverName,
        "--env",
        "AEN_ROOT_ID=C0",
        "--env",
        `AEN_MESH_DB=${db}`,
        "--",
        node,
        codexLaunchPath,
      ],
      A0: [
        "claude",
        "mcp",
        "add",
        "--env",
        "AEN_ROOT_ID=A0",
        "--env",
        `AEN_MESH_DB=${db}`,
        "--scope",
        "user",
        "--transport",
        "stdio",
        serverName,
        "--",
        node,
        serverPath,
      ],
      G0: [
        "grok",
        "mcp",
        "add",
        serverName,
        "--",
        "/usr/bin/env",
        "AEN_ROOT_ID=G0",
        `AEN_MESH_DB=${db}`,
        node,
        serverPath,
      ],
    },
    verification: {
      C0: ["codex", "mcp", "list"],
      A0: ["claude", "mcp", "list"],
      G0: ["grok", "mcp", "doctor", serverName, "--json"],
    },
  };
}

export function auditHost({ serverName = "aen-triad" } = {}) {
  const home = os.homedir();
  const providers = {
    C0: {
      name: "Codex",
      binary: executable("codex"),
      config_evidence: [fileEvidence(resolve(home, ".codex/config.toml"))],
    },
    A0: {
      name: "Claude Code",
      binary: executable("claude"),
      config_evidence: [
        fileEvidence(resolve(home, ".claude.json")),
        fileEvidence(
          resolve(home, "Library/Application Support/Claude/claude_desktop_config.json"),
        ),
      ],
    },
    G0: {
      name: "Grok Build",
      binary: executable("grok"),
      config_evidence: [fileEvidence(resolve(home, ".grok/config.toml"))],
    },
  };
  for (const [root, provider] of Object.entries(providers)) {
    if (!provider.binary) {
      provider.installed = false;
      provider.server_status = "BINARY_MISSING";
      continue;
    }
    provider.installed = true;
    provider.version = run(provider.binary, ["--version"], 10_000);
    provider.mcp =
      root === "G0"
        ? run(provider.binary, ["mcp", "list", "--json"])
        : run(provider.binary, ["mcp", "list"]);
    provider.server_status = new RegExp(`(^|\\W)${escapeRegex(serverName)}($|\\W)`, "i").test(
      `${provider.mcp.stdout}\n${provider.mcp.stderr}`,
    )
      ? "CONFIGURED_OR_DISCOVERED"
      : "NOT_DISCOVERED";
    if (root === "G0") provider.discovery = run(provider.binary, ["inspect", "--json"], 30_000);
  }

  const dev = executable("dev");
  const agentastic = {
    detected_inside_terminal: Boolean(
      process.env.AGENTASTIC_SOCKET_PATH && process.env.AGENTASTIC_TERMINAL_ID,
    ),
    system_cli: dev,
    injected: {
      terminal_id_present: Boolean(process.env.AGENTASTIC_TERMINAL_ID),
      socket_path_present: Boolean(process.env.AGENTASTIC_SOCKET_PATH),
      app_instance_id_present: Boolean(process.env.AGENTASTIC_APP_INSTANCE_ID),
    },
  };
  if (dev) agentastic.ping = run(dev, ["ping"], 10_000);

  return {
    audit_mode: "READ_ONLY",
    audited_at: new Date().toISOString(),
    host: {
      platform: process.platform,
      release: os.release(),
      arch: process.arch,
      node: process.version,
    },
    agentastic,
    providers,
    all_three_provider_binaries_present: Object.values(providers).every(
      (provider) => provider.installed,
    ),
    all_three_server_entries_discovered: Object.values(providers).every(
      (provider) => provider.server_status === "CONFIGURED_OR_DISCOVERED",
    ),
    caveat:
      "A config entry is not a live root proof. Each root must still complete aen_attest and the pair/readiness ceremonies.",
  };
}

export function applyInstall({
  serverName = "aen-triad",
  databasePath = defaultDatabasePath(),
} = {}) {
  if (process.platform !== "darwin")
    throw new Error("The canonical host installer is intentionally restricted to macOS.");
  const audit = auditHost({ serverName });
  if (!audit.all_three_provider_binaries_present) {
    throw new Error(
      "Codex, Claude Code, and Grok Build binaries must all be installed before triad installation.",
    );
  }
  const existing = Object.entries(audit.providers)
    .filter(([, provider]) => provider.server_status === "CONFIGURED_OR_DISCOVERED")
    .map(([root]) => root);
  if (existing.length) {
    throw new Error(
      `Server '${serverName}' is already discovered for ${existing.join(", ")}. Audit and reconcile it; this installer will not replace history.`,
    );
  }

  const plan = installPlan({ serverName, databasePath });
  const backupDir = backupKnownConfigs();
  const results = {};
  for (const [root, command] of Object.entries(plan.commands)) {
    results[root] = run(command[0], command.slice(1), 60_000);
    if (results[root].exit_code !== 0) {
      return {
        state: "PARTIAL_FAILURE",
        failed_root: root,
        backup_directory: backupDir,
        results,
        recovery:
          "No existing config was overwritten by this package. Inspect the provider error and the timestamped backups before retrying; do not blindly remove other MCP entries.",
      };
    }
  }
  const verification = Object.fromEntries(
    Object.entries(plan.verification).map(([root, command]) => [
      root,
      run(command[0], command.slice(1), 60_000),
    ]),
  );
  return {
    state: Object.values(verification).every((result) => result.exit_code === 0)
      ? "CONFIGURED_PENDING_ROOT_ATTESTATION"
      : "CONFIGURED_HEALTHCHECK_FAILED",
    backup_directory: backupDir,
    results,
    verification,
    next: "Launch C0, A0, and G0 under Agentastic, give each the same UNIVERSAL_ROOT_PROMPT.md, then complete each two-step aen_attest challenge.",
  };
}

function backupKnownConfigs() {
  const home = os.homedir();
  const timestamp = new Date().toISOString().replaceAll(":", "").replaceAll(".", "-");
  const backupDir = resolve(home, ".aen-mesh", "backups", timestamp);
  mkdirSync(backupDir, { recursive: true, mode: 0o700 });
  const candidates = [
    resolve(home, ".codex/config.toml"),
    resolve(home, ".claude.json"),
    resolve(home, "Library/Application Support/Claude/claude_desktop_config.json"),
    resolve(home, ".grok/config.toml"),
  ];
  for (const source of candidates) {
    if (!existsSync(source)) continue;
    const safeName = source.replace(home, "home").replaceAll("/", "__").replaceAll(" ", "_");
    copyFileSync(source, resolve(backupDir, safeName));
  }
  return backupDir;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
