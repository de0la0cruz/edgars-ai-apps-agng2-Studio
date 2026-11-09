#!/usr/bin/env node
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { publicError } from "../src/security.mjs";

function flags(argv) {
  const out = {};
  for (let index = 0; index < argv.length; index += 2) {
    if (!argv[index]?.startsWith("--") || argv[index + 1] === undefined) throw new Error("RENDER_FLAGS_INVALID");
    out[argv[index].slice(2)] = argv[index + 1];
  }
  return out;
}

function safeAbsolute(value, label) {
  if (typeof value !== "string" || !value.startsWith("/") || /[\r\n'\u0000]/.test(value)) throw new Error(`${label}_SAFE_ABSOLUTE_PATH_REQUIRED`);
  return resolve(value);
}

function quoted(value) { return `'${value}'`; }

try {
  const f = flags(process.argv.slice(2));
  const node = safeAbsolute(f.node, "NODE");
  const cli = safeAbsolute(f.cli, "CLI");
  const topology = safeAbsolute(f.topology, "TOPOLOGY");
  const trust = safeAbsolute(f.trust, "TRUST");
  const runtime = safeAbsolute(f.runtime, "RUNTIME");
  const output = safeAbsolute(f.output, "OUTPUT");
  for (const path of [node, cli, topology, trust]) await access(path);
  const script = `#!/bin/sh\nset -eu\nif [ "\${SSH_ORIGINAL_COMMAND:-}" != "agng-sector11-receive" ]; then\n  printf '%s\\n' '{"state":"FORCED_COMMAND_REJECTED"}' >&2\n  exit 64\nfi\nexec ${quoted(node)} ${quoted(cli)} receive-stdin --topology ${quoted(topology)} --trust ${quoted(trust)} --runtime ${quoted(runtime)}\n`;
  try { await access(output); throw new Error("REFUSE_OVERWRITE_OUTPUT"); } catch (error) { if (error?.code !== "ENOENT") throw error; }
  await mkdir(dirname(output), { recursive: true, mode: 0o700 });
  await writeFile(output, script, { mode: 0o700, flag: "wx" });
  process.stdout.write(`${JSON.stringify({ state: "FORCED_COMMAND_RENDERED_NOT_INSTALLED", output })}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({ state: "FORCED_COMMAND_RENDER_FAILED", error: publicError(error) })}\n`);
  process.exitCode = 1;
}
