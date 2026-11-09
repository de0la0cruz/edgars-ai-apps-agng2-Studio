#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { canonicalLine } from "./canonical.mjs";
import { requestSocket } from "./client.mjs";
import { InboxEngine } from "./engine.mjs";
import { readStrictJsonFile, digestFile } from "./io.mjs";
import { normalizeCriticalMap, validateHostBinding, validatePolicy } from "./model.mjs";
import { startServers } from "./server.mjs";
import { JournalStore } from "./store.mjs";
import { parseStrictJson, publicError } from "./security.mjs";

const PACKAGE_ROOT = resolve(fileURLToPath(new URL("..", import.meta.url)));

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (!command || ["help", "--help", "-h"].includes(command)) return usage();
  if (command === "doctor") return doctor(flags);
  if (command === "serve") return serve(flags);
  const config = await readStrictJsonFile(requireFlag(flags, "config"), "host binding");
  const request = requestFrom(command, flags);
  const result = await requestSocket(config.socket_path, request);
  process.stdout.write(canonicalLine(result));
}

async function loadBound(flags) {
  const policyPath = resolve(flags.policy ?? resolve(PACKAGE_ROOT, "config/policy.v1.json"));
  const configPath = resolve(requireFlag(flags, "config"));
  const policy = validatePolicy(await readStrictJsonFile(policyPath, "policy"));
  const config = await readStrictJsonFile(configPath, "host binding");
  const criticalMapPath = resolve(flags["critical-map"] ?? config.critical_map_path);
  const criticalRaw = await readStrictJsonFile(criticalMapPath, "critical map", 20_000_000);
  const criticalMap = normalizeCriticalMap(criticalRaw);
  validateHostBinding(config, policy, criticalMap);
  return { policy, config, criticalMap, policyPath, configPath, criticalMapPath };
}

async function doctor(flags) {
  const loaded = await loadBound(flags);
  const dev = loaded.config.agentastic?.dev_path;
  const checks = {
    config_sha256: await digestFile(loaded.configPath),
    policy_sha256: await digestFile(loaded.policyPath),
    critical_map_sha256: await digestFile(loaded.criticalMapPath, 20_000_000),
    critical_map_binding_valid: loaded.criticalMap.digest === loaded.config.critical_map_sha256,
    lanes: loaded.config.lanes.length,
    local_sessions_bound: Object.keys(loaded.config.session_bindings ?? {}).filter((lane) => lane.startsWith(`${loaded.config.host_role}/`)).length,
    supported_dev_path_declared: typeof dev === "string" && dev.startsWith("/")
  };
  const ready = checks.critical_map_binding_valid && checks.local_sessions_bound >= 3 && checks.supported_dev_path_declared;
  process.stdout.write(canonicalLine({ terminal: ready ? "INBOX_SYMPHONY_HOST_PREFLIGHT_GREEN" : "INBOX_SYMPHONY_HOST_PREFLIGHT_BLOCKED", ready, checks, activates_service: false }));
  if (!ready) process.exitCode = 2;
}

async function serve(flags) {
  const { policy, config, criticalMap } = await loadBound(flags);
  const store = new JournalStore(config.runtime_root, config.journal_path);
  const engine = new InboxEngine({ policy, config, criticalMap, store });
  await engine.init();
  const servers = await startServers({ engine, config, policy });
  process.stdout.write(canonicalLine({ terminal: "INBOX_SYMPHONY_RUNNING", socket: config.socket_path, http: `http://${config.http.host}:${config.http.port}`, authority_established: false }));
  const close = async () => { await servers.close(); process.exit(0); };
  process.on("SIGINT", close);
  process.on("SIGTERM", close);
}

function requestFrom(command, flags) {
  const actor = flags.actor;
  const identity = { actor, terminal_id: flags["terminal-id"] ?? process.env.AGENTASTIC_TERMINAL_ID ?? null, instance_id: flags["instance-id"] ?? process.env.AGENTASTIC_APP_INSTANCE_ID ?? null };
  if (["health", "snapshot", "feed", "inbox", "symphony-issues"].includes(command)) {
    const mapped = command === "symphony-issues" ? "symphony_issues" : command;
    const options = {};
    if (flags.limit) options.limit = Number(flags.limit);
    if (flags.before) options.before = Number(flags.before);
    return { command: mapped, actor, options };
  }
  if (command === "ingest") return { command, ...identity, message: readInputSync(flags) };
  if (command === "observe" || command === "claim") return { command, ...identity, message_id: requireFlag(flags, "message") };
  if (command === "result") return { command, ...identity, result: readInputSync(flags) };
  if (command === "import-state") return { command: "import_state", ...identity, state: readInputSync(flags) };
  if (command === "intent-disposition") return { command: "intent_disposition", ...identity, intent_id: requireFlag(flags, "intent"), disposition: requireFlag(flags, "disposition"), receipt_sha256: requireFlag(flags, "receipt-sha256") };
  throw new Error(`UNKNOWN_COMMAND:${command}`);
}

function readInputSync(flags) {
  const path = resolve(requireFlag(flags, "input"));
  return parseStrictJson(readFileSync(path, "utf8"), path);
}

function parseArgs(args) {
  const command = args.shift();
  const flags = {};
  for (let index = 0; index < args.length; index += 1) {
    const item = args[index];
    if (!item.startsWith("--")) throw new Error(`UNEXPECTED_ARGUMENT:${item}`);
    const key = item.slice(2);
    if (key in flags) throw new Error(`DUPLICATE_FLAG:${key}`);
    const next = args[index + 1];
    if (next === undefined || next.startsWith("--")) flags[key] = true;
    else { flags[key] = next; index += 1; }
  }
  return { command, flags };
}

function requireFlag(flags, name) {
  if (typeof flags[name] !== "string" || !flags[name]) throw new Error(`--${name} required`);
  return flags[name];
}

function usage() {
  process.stdout.write(`agng-inbox-symphony commands:\n  doctor --config HOST.json [--policy POLICY.json] [--critical-map MAP.json]\n  serve --config HOST.json [--policy POLICY.json]\n  health|snapshot --config HOST.json\n  feed|inbox|symphony-issues --config HOST.json --actor MINI/A0\n  ingest --config HOST.json --actor MINI/A0 --input MESSAGE.json\n  observe|claim --config HOST.json --actor MINI/A0 --message ID\n  result --config HOST.json --actor MINI/A0 --input RESULT.json\n  import-state --config HOST.json --actor MINI/G0 --input STATE.json\n  intent-disposition --config HOST.json --actor LANE --intent ID --disposition STATE --receipt-sha256 HEX\n`);
}

main().catch((error) => { process.stderr.write(canonicalLine({ terminal: "INBOX_SYMPHONY_TYPED_NON_SUCCESS", error: publicError(error) })); process.exitCode = 1; });
