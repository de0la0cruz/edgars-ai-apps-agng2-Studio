import { createHash } from "node:crypto";
import { lstatSync, readFileSync, readdirSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = resolve(root, "MANIFEST.sha256");
const lines = readFileSync(manifestPath, "utf8").trim().split("\n").filter(Boolean);
const listed = new Set();

for (const line of lines) {
  const match = /^([0-9a-f]{64})  (.+)$/.exec(line);
  if (!match) throw new Error(`Invalid manifest line: ${line}`);
  const [, expected, name] = match;
  if (name === "MANIFEST.sha256") throw new Error("Manifest must not list itself");
  if (listed.has(name)) throw new Error(`Duplicate manifest path: ${name}`);
  listed.add(name);
  const target = resolve(root, name);
  const stat = lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) {
    throw new Error(`Unsafe package entry: ${name}`);
  }
  const actual = createHash("sha256").update(readFileSync(target)).digest("hex");
  if (actual !== expected) throw new Error(`Digest mismatch: ${name}`);
}

function files(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(dir, entry.name);
    return entry.isDirectory() ? files(path) : [path];
  });
}

const actual = files(root)
  .map((path) => relative(root, path))
  .filter((name) => name !== "MANIFEST.sha256")
  .sort();
const missing = actual.filter((name) => !listed.has(name));
const absent = [...listed].filter((name) => !actual.includes(name));
if (missing.length || absent.length) {
  throw new Error(`Manifest coverage mismatch: unlisted=${missing.join(",")} absent=${absent.join(",")}`);
}

const packageJson = JSON.parse(readFileSync(resolve(root, "machine/aen-install-work-package.json"), "utf8"));
const tasks = packageJson.work_orders.flatMap((order) => order.waves.flatMap((wave) => wave.tasks));
if (tasks.some((task) => /audit v1\.0\.5|independent.*v1\.0\.5.*audit/i.test(`${task.title} ${task.description}`))) {
  throw new Error("Duplicate v1.0.5 semantic audit task is forbidden");
}
const forbidden = /\b(install|restart|runtime lease|provider wake|preferred.transport promotion|external effect)\b/i;
for (const task of tasks) {
  if (!/do not|without|no install|forbidden|authorizes no/i.test(task.description) && forbidden.test(task.description)) {
    throw new Error(`Potential effect authority in task ${task.key}`);
  }
}

console.log(JSON.stringify({
  terminal: "SECTOR9_POST_A0_AUDIT_WRITE_FORWARD_HEALTH_READBACK_PACKAGE_VERIFIED_NOT_SUBMITTED",
  manifestedFiles: listed.size,
  taskCount: tasks.length,
  semanticAuditTasks: 0,
  externalEffectsAuthorized: false
}));

