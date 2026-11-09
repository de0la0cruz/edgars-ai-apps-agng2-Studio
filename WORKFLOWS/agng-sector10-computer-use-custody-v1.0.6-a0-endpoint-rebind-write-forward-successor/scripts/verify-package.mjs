import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = readFileSync(resolve(root, "MANIFEST.sha256"), "utf8").trim().split("\n").filter(Boolean);
const listed = new Set();

for (const line of manifest) {
  const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
  if (!match) throw new Error(`Invalid manifest line: ${line}`);
  const [, expected, name] = match;
  if (name === "MANIFEST.sha256" || listed.has(name)) throw new Error(`Unsafe manifest entry: ${name}`);
  listed.add(name);
  const target = resolve(root, name);
  const stat = lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw new Error(`Unsafe package entry: ${name}`);
  const actual = createHash("sha256").update(readFileSync(target)).digest("hex");
  if (actual !== expected) throw new Error(`Digest mismatch: ${name}`);
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

const actual = files(root).map((path) => relative(root, path)).filter((name) => name !== "MANIFEST.sha256").sort();
const unlisted = actual.filter((name) => !listed.has(name));
const absent = [...listed].filter((name) => !actual.includes(name));
if (unlisted.length || absent.length) throw new Error(`Manifest coverage mismatch: unlisted=${unlisted} absent=${absent}`);

const workPackage = JSON.parse(readFileSync(resolve(root, "machine/aen-install-work-package.json"), "utf8"));
const tasks = workPackage.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks));
if (tasks.some((task) => /audit/.test(task.key))) throw new Error("This successor must contain zero semantic-audit tasks");
if (tasks.some((task) => task.scopes.some((scope) => scope.mode === "CONTROL"))) throw new Error("CONTROL scope is forbidden");
if (tasks.some((task) => task.scopes.some((scope) => /LaunchAgents/.test(scope.resource) && scope.mode !== "READ"))) throw new Error("LaunchAgent mutation scope is forbidden");

console.log(JSON.stringify({
  terminal: "SECTOR10_V106_A0_ENDPOINT_REBIND_WRITE_FORWARD_PACKAGE_VERIFIED_NOT_SUBMITTED",
  manifestedFiles: listed.size,
  taskCount: tasks.length,
  semanticAuditTasks: 0,
  w1ThroughW7Authorized: false,
  externalEffectsAuthorized: false
}));

