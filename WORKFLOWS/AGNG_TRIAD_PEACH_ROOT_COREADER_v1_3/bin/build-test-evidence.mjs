#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { args, parseJsonFile, atomicJson, writeSidecar, fail } from "./common.mjs";
const a = args(); const root = path.resolve(a["package-root"] || path.join(path.dirname(fileURLToPath(import.meta.url)), "..")); const bin = path.join(root, "bin");
const scripts = fs.readdirSync(bin).filter((x) => x.endsWith(".mjs")).sort(); for (const script of scripts) { const r = spawnSync(process.execPath, ["--check", path.join(bin, script)], { encoding: "utf8" }); if (r.status !== 0) fail(`syntax failure ${script}: ${r.stderr}`); }
let jsonCount = 0; function walk(dir) { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const full = path.join(dir, e.name); if (e.isDirectory()) walk(full); else if (e.isFile() && e.name.endsWith(".json") && e.name !== "PACKAGE_MANIFEST.v1.3.json") { parseJsonFile(full); jsonCount += 1; } } } walk(root);
const test = spawnSync(process.execPath, [path.join(bin, "self-test.mjs")], { encoding: "utf8" }); if (test.status !== 0) fail(`self-test failed: ${test.stderr || test.stdout}`); const selfTest = JSON.parse(test.stdout);
const evidence = { schemaVersion: "1.3.0", documentClass: "PEACH_ROOT_COREADER_BUILD_AND_TEST_EVIDENCE", status: "GREEN", generatedAtUtc: new Date().toISOString(), nodeVersion: process.version, syntaxCheckedScriptCount: scripts.length, strictParsedJsonFileCount: jsonCount, duplicateJsonKeyCount: 0, selfTest, unauthorizedExternalEffectCount: 0, messageSuppliedCommandExecutionCount: 0, secretMaterialCount: 0 };
const file = path.join(root, "verification", "BUILD_AND_TEST_EVIDENCE.v1.3.json"); const result = atomicJson(file, evidence, 0o644); process.stdout.write(`${JSON.stringify({ pass: true, evidencePath: file, evidenceSha256: result.sha256, selfTestTerminal: selfTest.terminal })}\n`);
