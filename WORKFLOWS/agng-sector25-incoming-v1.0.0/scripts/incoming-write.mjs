#!/usr/bin/env node
/**
 * One dest write. Requires seated to[]. Writes dest incoming/ + sha.
 * Never sends. Never fans nine. office/lane_id is not dest.
 *
 * Usage: node incoming-write.mjs --to A0 --from C0 --name FILE.json --payload '{"documentClass":"LANE_MAIL"}'
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const contract = JSON.parse(
  await (await import("node:fs/promises")).readFile(resolve(root, "config/incoming.v1.json"), "utf8"),
);
const SEATS = contract.seats;
const SINK = contract.sink;

function arg(flag) {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : "";
}

function normalize(raw) {
  if (!raw) return null;
  let key = String(raw).trim();
  if (key.includes("/")) key = key.split("/").pop();
  key = key.toUpperCase().replace(/_/g, "-");
  if (key.startsWith("M-")) key = key.slice(2);
  return SEATS.includes(key) ? key : null;
}

const dest = normalize(arg("--to"));
const from = String(arg("--from") || "GbotAR0");
const name = arg("--name");
let payload = {};
if (arg("--payload")) {
  payload = JSON.parse(arg("--payload"));
}

if (!dest) {
  process.stdout.write(JSON.stringify({ ok: false, error: "NO_SEATED_DEST — to[] required" }) + "\n");
  process.exitCode = 2;
} else if (!name || name.includes("/") || name.includes("..")) {
  process.stdout.write(JSON.stringify({ ok: false, error: "NAME_REQUIRED" }) + "\n");
  process.exitCode = 2;
} else {
  const wt = resolve(root, "../..");
  const destDir = resolve(wt, ".agng/inbox", SINK[dest], "incoming");
  await mkdir(destDir, { recursive: true });
  const body = {
    ...payload,
    to: [`M-${dest}`],
    issuedBy: payload.issuedBy || from,
    issuedAtUtc: payload.issuedAtUtc || new Date().toISOString().replace(/\.\d+Z$/, "Z"),
    pointer: true,
    fansCopyOfBody: false,
    law: "to[] required · dest sink · pointer not body · incoming ≠ actuator",
  };
  const text = JSON.stringify(body, null, 2) + "\n";
  const destPath = resolve(destDir, name);
  await writeFile(destPath, text);
  const digest = createHash("sha256").update(text).digest("hex");
  await writeFile(resolve(destDir, `${name}.sha256`), `${digest}  ${name}\n`);
  process.stdout.write(
    JSON.stringify({ ok: true, wrote: true, lane: dest, path: destPath, digest }, null, 2) + "\n",
  );
}
