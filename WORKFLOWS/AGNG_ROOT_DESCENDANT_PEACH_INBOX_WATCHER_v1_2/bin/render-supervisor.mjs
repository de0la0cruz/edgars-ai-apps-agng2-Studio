#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { ensureDirectory, fail, parseJsonFile, regular, resolveBeneath, scanNoSecrets, shaFile, validateConfig, writeSidecar } from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };
const configFile = argument("--config"); const nodePath = argument("--node"); const watcherPath = argument("--watcher"); const platform = argument("--platform"); const outputDirectory = argument("--output-directory");
if (!configFile || !nodePath || !watcherPath || !["darwin", "linux"].includes(platform) || !outputDirectory) { process.stderr.write("usage: render-supervisor.mjs --config <json> --node </absolute/node> --watcher </absolute/peach-watcher.mjs> --platform <darwin|linux> --output-directory <dir>\n"); process.exit(2); }
const xml = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");
const systemd = (value) => `"${value.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;

try {
  const configPath = path.resolve(configFile); const config = validateConfig(parseJsonFile(configPath), configPath); const node = path.resolve(nodePath); const watcher = path.resolve(watcherPath); regular(node, "node executable"); regular(watcher, "watcher"); if ((fs.statSync(node).mode & 0o111) === 0) fail("node path is not executable");
  const out = path.resolve(outputDirectory); ensureDirectory(out); const stateRoot = resolveBeneath(config.controlRoot, config.paths.stateRoot, "stateRoot"); ensureDirectory(stateRoot); const stdout = path.join(stateRoot, "watcher.stdout.log"); const stderr = path.join(stateRoot, "watcher.stderr.log"); const label = `org.agng.peach-watcher.${config.endpointId.toLowerCase()}`;
  let filename; let bytes;
  if (platform === "darwin") {
    filename = `${label}.plist`;
    bytes = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>Label</key><string>${xml(label)}</string>\n  <key>ProgramArguments</key>\n  <array><string>${xml(node)}</string><string>${xml(watcher)}</string><string>--config</string><string>${xml(configPath)}</string><string>--daemon</string></array>\n  <key>RunAtLoad</key><true/>\n  <key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>\n  <key>ThrottleInterval</key><integer>15</integer>\n  <key>ProcessType</key><string>Background</string>\n  <key>LowPriorityIO</key><true/>\n  <key>StandardOutPath</key><string>${xml(stdout)}</string>\n  <key>StandardErrorPath</key><string>${xml(stderr)}</string>\n  <key>Umask</key><integer>63</integer>\n</dict>\n</plist>\n`;
  } else {
    filename = `agng-peach-watcher-${config.endpointId.toLowerCase()}.service`;
    bytes = `[Unit]\nDescription=AGNG PEACH referential inbox watcher for ${config.endpointId}\nAfter=default.target\n\n[Service]\nType=simple\nExecStart=${systemd(node)} ${systemd(watcher)} --config ${systemd(configPath)} --daemon\nRestart=on-failure\nRestartSec=15s\nNice=10\nIOSchedulingClass=idle\nUMask=0077\nNoNewPrivileges=true\nPrivateTmp=true\nStandardOutput=append:${stdout}\nStandardError=append:${stderr}\n\n[Install]\nWantedBy=default.target\n`;
  }
  scanNoSecrets(bytes, "rendered supervisor"); const destination = path.join(out, filename); fs.writeFileSync(destination, bytes, { flag: "wx", mode: 0o600 }); const digest = shaFile(destination); writeSidecar(destination, digest); process.stdout.write(`${JSON.stringify({ status: "SUPERVISOR_DEFINITION_RENDERED_NOT_INSTALLED", endpointId: config.endpointId, platform, path: destination, sha256: digest, containsSecrets: false }, null, 2)}\n`);
} catch (error) { process.stderr.write(`${error.stack || error.message}\n`); process.exit(1); }
