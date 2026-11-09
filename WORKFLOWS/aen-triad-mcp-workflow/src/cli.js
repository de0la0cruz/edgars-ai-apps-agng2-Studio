#!/usr/bin/env node
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { Ledger, defaultDatabasePath } from "./ledger.js";
import { MeshService } from "./service.js";
import { applyInstall, auditHost, installPlan, packageRoot } from "./host.js";
import { startTui } from "./tui.js";
import { PACKAGE_VERSION, PROTOCOL_VERSION } from "./constants.js";

const args = process.argv.slice(2);
const command = args.shift() || "help";
const flags = parseFlags(args);
const databasePath = flags.db ? resolve(String(flags.db)) : defaultDatabasePath();

try {
  switch (command) {
    case "init": {
      const ledger = new Ledger(databasePath);
      output({
        state: "INITIALIZED",
        database_path: ledger.databasePath,
        ledger: ledger.verifyChain(),
      });
      ledger.close();
      break;
    }
    case "status": {
      const { ledger, service } = ownerService();
      output(service.status({ recentEvents: Number(flags.events || 20) }), flags.json !== false);
      ledger.close();
      break;
    }
    case "audit":
      output(auditHost({ serverName: String(flags.name || "aen-triad") }));
      break;
    case "plan":
      output(installPlan({ serverName: String(flags.name || "aen-triad"), databasePath }));
      break;
    case "install": {
      if (!flags.apply || flags.confirm !== "INSTALL_AEN_TRIAD") {
        throw new Error(
          "Installation is a host mutation. Re-run with --apply --confirm INSTALL_AEN_TRIAD after reviewing `aenmesh plan`.",
        );
      }
      const ledger = new Ledger(databasePath);
      ledger.close();
      output(applyInstall({ serverName: String(flags.name || "aen-triad"), databasePath }));
      break;
    }
    case "tui":
      await startTui({ databasePath, once: Boolean(flags.once) });
      break;
    case "owner":
      await ownerCommand(flags._);
      break;
    case "lane":
      await laneCommand(flags._);
      break;
    case "workflow":
      await workflowCommand(flags._);
      break;
    case "task":
      await taskCommand(flags._);
      break;
    case "gate":
      await gateCommand(flags._);
      break;
    case "anchor":
      await anchorCommand(flags._);
      break;
    case "prompt": {
      const promptPath = resolve(packageRoot, "prompts/UNIVERSAL_ROOT_PROMPT.md");
      const prompt = readFileSync(promptPath, "utf8");
      if (flags.copy) {
        if (process.platform !== "darwin") throw new Error("--copy uses macOS pbcopy.");
        const result = spawnSync("pbcopy", [], { input: prompt, encoding: "utf8" });
        if (result.status !== 0) throw new Error("pbcopy failed.");
        output({ state: "COPIED", prompt_path: promptPath });
      } else process.stdout.write(prompt);
      break;
    }
    case "agentastic":
      await agentasticCommand(flags._);
      break;
    case "manifest":
      output(buildManifest());
      break;
    case "verify": {
      const { ledger, service } = ownerService();
      const status = service.status({ recentEvents: 5 });
      ledger.close();
      output({
        host: auditHost({ serverName: String(flags.name || "aen-triad") }),
        protocol: status,
      });
      break;
    }
    default:
      help();
  }
} catch (error) {
  process.stderr.write(`aenmesh: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}

function ownerService() {
  const ledger = new Ledger(databasePath);
  return { ledger, service: new MeshService(ledger, "OWNER") };
}

async function ownerCommand(positionals) {
  requireOwnerTerminal();
  const [action, requestId] = positionals;
  if (!["approve", "reject"].includes(action) || !requestId) {
    throw new Error("Usage: aenmesh owner <approve|reject> <request-id> --confirm <request-id>");
  }
  if (flags.confirm !== requestId)
    throw new Error("Owner confirmation must exactly match the request ID.");
  const { ledger, service } = ownerService();
  const result = service.ownerDecide(requestId, action === "approve" ? "APPROVE" : "REJECT", {
    scope: String(flags.scope || "owner_cli"),
    reason: flags.reason ? String(flags.reason) : "Confirmed in owner CLI",
    expires_at: flags.expires ? String(flags.expires) : null,
  });
  output(result);
  ledger.close();
}

async function laneCommand(positionals) {
  requireOwnerTerminal();
  const [action, laneId, state] = positionals;
  if (action !== "set" || !laneId || !state) {
    throw new Error(
      "Usage: aenmesh lane set <lane-id> <OPEN|ACTIVE|BLOCKED|PAUSED|DEAD|COMPLETE> --confirm <lane-id>:<STATE>",
    );
  }
  if (flags.confirm !== `${laneId}:${state.toUpperCase()}`)
    throw new Error("Lane confirmation phrase mismatch.");
  const { ledger, service } = ownerService();
  output(
    service.setLaneState(
      laneId,
      state,
      flags.reason ? String(flags.reason) : "Confirmed in owner CLI",
    ),
  );
  ledger.close();
}

async function workflowCommand(positionals) {
  requireOwnerTerminal();
  const [action, workflowId, state] = positionals;
  if (action !== "set" || !workflowId || !state) {
    throw new Error(
      "Usage: aenmesh workflow set <workflow-id> <OPEN|PAUSED|DEAD> --confirm <workflow-id>:<STATE>",
    );
  }
  if (flags.confirm !== `${workflowId}:${state.toUpperCase()}`)
    throw new Error("Workflow confirmation phrase mismatch.");
  const { ledger, service } = ownerService();
  output(
    service.setWorkflowState(
      workflowId,
      state,
      flags.reason ? String(flags.reason) : "Confirmed in owner CLI",
    ),
  );
  ledger.close();
}

async function taskCommand(positionals) {
  requireOwnerTerminal();
  const [action, taskId, state] = positionals;
  if (action !== "set" || !taskId || !state) {
    throw new Error(
      "Usage: aenmesh task set <task-id> <OPEN|PAUSED|DEAD> --confirm <task-id>:<STATE>",
    );
  }
  if (flags.confirm !== `${taskId}:${state.toUpperCase()}`)
    throw new Error("Task confirmation phrase mismatch.");
  const { ledger, service } = ownerService();
  output(
    service.setTaskState(
      taskId,
      state,
      flags.reason ? String(flags.reason) : "Confirmed in owner CLI",
    ),
  );
  ledger.close();
}

async function gateCommand(positionals) {
  requireOwnerTerminal();
  const [action, surface, gate, state] = positionals;
  if (action !== "set" || !surface || !gate || !state) {
    throw new Error(
      "Usage: aenmesh gate set <surface> <gate> <state> --evidence <sha256> --confirm <surface>:<gate>:<state>",
    );
  }
  const phrase = `${surface}:${gate}:${state.toUpperCase()}`;
  if (flags.confirm !== phrase) throw new Error("Gate confirmation phrase mismatch.");
  const { ledger, service } = ownerService();
  output(
    service.setExternalGate(surface, gate, state, flags.evidence ? String(flags.evidence) : null),
  );
  ledger.close();
}

async function anchorCommand(positionals) {
  requireOwnerTerminal();
  if (positionals[0] !== "prepare")
    throw new Error("Usage: aenmesh anchor prepare [--from 1] [--out file.json]");
  const { ledger, service } = ownerService();
  const result = service.prepareAnchor(Number(flags.from || 1));
  ledger.close();
  if (flags.out) {
    const target = resolve(String(flags.out));
    writeFileSync(target, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o600 });
    output({ state: "WRITTEN", path: target, batch_id: result.batch_id });
  } else output(result);
}

async function agentasticCommand(positionals) {
  const [action] = positionals;
  if (action !== "owner-pane") throw new Error("Usage: aenmesh agentastic owner-pane");
  if (!process.env.AGENTASTIC_SOCKET_PATH) {
    throw new Error(
      "Run this command inside an Agentastic-injected terminal (AGENTASTIC_SOCKET_PATH is absent).",
    );
  }
  const split = spawnSync("dev", ["session", "split", "output", "--vertical"], {
    encoding: "utf8",
  });
  if (split.status !== 0) throw new Error(`Agentastic split failed: ${split.stderr}`);
  const sessionId = split.stdout.trim().split(/\s+/).at(-1);
  const run = spawnSync(
    "dev",
    [
      "session",
      "run",
      "--session",
      sessionId,
      `${process.execPath} ${resolve(dirname(fileURLToPath(import.meta.url)), "cli.js")} tui --db ${databasePath}`,
    ],
    { encoding: "utf8" },
  );
  if (run.status !== 0) throw new Error(`Agentastic owner pane launch failed: ${run.stderr}`);
  output({ state: "OWNER_PANE_OPENED", session_id: sessionId });
}

function requireOwnerTerminal() {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error(
      "Owner mutations require an attached interactive terminal. Use the TUI inside your owner-only Agentastic pane.",
    );
  }
  if (process.env.AEN_ROOT_ID)
    throw new Error("Owner mutations are refused from a root-tagged terminal.");
}

function buildManifest() {
  const files = walk(packageRoot)
    .filter((file) => !file.includes(`${resolve(packageRoot, "node_modules")}/`))
    .filter((file) => !file.endsWith(".sqlite3"))
    .sort();
  const entries = files.map((file) => ({
    path: relative(packageRoot, file),
    bytes: statSync(file).size,
    sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
  }));
  return {
    package: "aen-triad-mcp-workflow",
    package_version: PACKAGE_VERSION,
    protocol_version: PROTOCOL_VERSION,
    generated_at: new Date().toISOString(),
    files: entries,
    aggregate_sha256: createHash("sha256")
      .update(entries.map((entry) => `${entry.sha256}  ${entry.path}`).join("\n"))
      .digest("hex"),
  };
}

function walk(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(directory, entry.name);
    return entry.isDirectory() ? walk(path) : [path];
  });
}

function parseFlags(values) {
  const result = { _: [] };
  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];
    if (!value.startsWith("--")) {
      result._.push(value);
      continue;
    }
    const key = value.slice(2).replaceAll("-", "_");
    const next = values[index + 1];
    if (next !== undefined && !next.startsWith("--")) {
      result[key] = next;
      index += 1;
    } else result[key] = true;
  }
  return result;
}

function output(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function help() {
  process.stdout.write(`AEN Triad MCP Workflow ${PACKAGE_VERSION}\n\n`);
  process.stdout.write("  aenmesh audit [--name aen-triad]\n");
  process.stdout.write("  aenmesh plan [--db path]\n");
  process.stdout.write("  aenmesh install --apply --confirm INSTALL_AEN_TRIAD\n");
  process.stdout.write("  aenmesh init | status | verify | manifest\n");
  process.stdout.write("  aenmesh tui [--once]\n");
  process.stdout.write("  aenmesh prompt [--copy]\n");
  process.stdout.write("  aenmesh owner <approve|reject> <request-id> --confirm <request-id>\n");
  process.stdout.write(
    "  aenmesh workflow set <workflow-id> <OPEN|PAUSED|DEAD> --confirm <workflow-id>:<STATE>\n",
  );
  process.stdout.write("  aenmesh lane set <lane-id> <state> --confirm <lane-id>:<STATE>\n");
  process.stdout.write(
    "  aenmesh task set <task-id> <OPEN|PAUSED|DEAD> --confirm <task-id>:<STATE>\n",
  );
  process.stdout.write(
    "  aenmesh gate set <surface> <gate> <state> --evidence <sha256> --confirm <surface>:<gate>:<STATE>\n",
  );
  process.stdout.write("  aenmesh anchor prepare [--from 1] [--out file.json]\n");
  process.stdout.write("  aenmesh agentastic owner-pane\n");
}
