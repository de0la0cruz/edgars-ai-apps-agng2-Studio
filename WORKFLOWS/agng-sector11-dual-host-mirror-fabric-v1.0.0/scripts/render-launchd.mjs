#!/usr/bin/env node
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseStrictJson, publicError } from "../src/security.mjs";
import { validateTopology } from "../src/contract.mjs";
import { readFile } from "node:fs/promises";

function flags(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith("--") || argv[index + 1] === undefined) throw new Error("RENDER_FLAGS_INVALID");
    out[argv[index].slice(2)] = argv[index + 1];
  }
  return out;
}

function xml(value) { return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;"); }
function absolute(value, label) { if (typeof value !== "string" || !value.startsWith("/") || /[\r\n]/.test(value)) throw new Error(`${label}_ABSOLUTE_PATH_REQUIRED`); return resolve(value); }

try {
  const f = flags(process.argv.slice(2));
  const host = f.host;
  if (!['MINI', 'AIR'].includes(host)) throw new Error("--host MINI_OR_AIR_REQUIRED");
  const node = absolute(f.node, "NODE");
  const cli = absolute(f.cli, "CLI");
  const topologyPath = absolute(f.topology, "TOPOLOGY");
  const trust = absolute(f.trust, "TRUST");
  const activation = absolute(f.activation, "ACTIVATION");
  const runtime = absolute(f.runtime, "RUNTIME");
  const output = absolute(f.output, "OUTPUT");
  for (const path of [node, cli, topologyPath, trust, activation]) await access(path);
  const topology = validateTopology(parseStrictJson(await readFile(topologyPath, "utf8"), "bound topology"));
  if (topology.hosts[host].worktreeAbsPath.length < 2) throw new Error("HOST_WORKTREE_BINDING_INVALID");
  const label = `org.agng.sector11.${host.toLowerCase()}.watcher`;
  const args = [node, cli, "watch", "--host", host, "--topology", topologyPath, "--trust", trust, "--activation", activation, "--runtime", runtime];
  const argumentsXml = args.map((arg) => `      <string>${xml(arg)}</string>`).join("\n");
  const plist = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>Label</key><string>${label}</string>\n  <key>ProgramArguments</key>\n  <array>\n${argumentsXml}\n  </array>\n  <key>WorkingDirectory</key><string>${xml(topology.hosts[host].worktreeAbsPath)}</string>\n  <key>RunAtLoad</key><true/>\n  <key>KeepAlive</key><true/>\n  <key>ThrottleInterval</key><integer>10</integer>\n  <key>ProcessType</key><string>Background</string>\n  <key>StandardOutPath</key><string>${xml(resolve(runtime, "logs", "watcher.stdout.log"))}</string>\n  <key>StandardErrorPath</key><string>${xml(resolve(runtime, "logs", "watcher.stderr.log"))}</string>\n</dict>\n</plist>\n`;
  try { await access(output); throw new Error("REFUSE_OVERWRITE_OUTPUT"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  await writeFile(output, plist, { mode: 0o600, flag: "wx" });
  process.stdout.write(`${JSON.stringify({ state: "LAUNCHD_PLIST_RENDERED_NOT_LOADED", host, label, output })}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({ state: "LAUNCHD_RENDER_FAILED", error: publicError(error) })}\n`);
  process.exitCode = 1;
}
