#!/usr/bin/env node
/**
 * Copy (not move) incoming JSON with seated to[] into the dest sink if missing.
 * Does not invent to[]. Does not drain. Does not rewrite bodies.
 */
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const gbot = "/Users/edgardelacruz/Desktop/GbotAR0";
const code = `
from router.incoming import fan_repair_to_dest
import json
print(json.dumps(fan_repair_to_dest(), indent=2))
`;
const env = { ...process.env, PYTHONPATH: resolve(gbot, "lib") };
const proc = spawnSync("python3", ["-c", code], { cwd: gbot, env, encoding: "utf8" });
process.stdout.write(proc.stdout || "");
process.stderr.write(proc.stderr || "");
process.exitCode = proc.status ?? 1;
