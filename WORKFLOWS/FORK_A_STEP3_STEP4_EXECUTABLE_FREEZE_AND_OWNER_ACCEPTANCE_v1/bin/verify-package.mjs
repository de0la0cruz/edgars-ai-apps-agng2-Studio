#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = path.join(root, "PACKAGE_MANIFEST.v1.json");
const manifestSidecarPath = `${manifestPath}.sha256`;

function die(message) {
  process.stderr.write(`PACKAGE_VERIFY_FAIL: ${message}\n`);
  process.exit(1);
}

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function sha256File(filePath) {
  return sha256(fs.readFileSync(filePath));
}

class StrictJsonParser {
  constructor(text, label) { this.text = text; this.label = label; this.i = 0; }
  error(message) { throw new Error(`${this.label}: ${message} at byte ${this.i}`); }
  ws() { while (/\s/.test(this.text[this.i] || "")) this.i += 1; }
  parse() { this.ws(); const result = this.value(); this.ws(); if (this.i !== this.text.length) this.error("trailing content"); return result; }
  value() {
    this.ws();
    const char = this.text[this.i];
    if (char === "{") return this.object();
    if (char === "[") return this.array();
    if (char === "\"") return this.string();
    if (this.text.slice(this.i, this.i + 4) === "true") { this.i += 4; return true; }
    if (this.text.slice(this.i, this.i + 5) === "false") { this.i += 5; return false; }
    if (this.text.slice(this.i, this.i + 4) === "null") { this.i += 4; return null; }
    const match = this.text.slice(this.i).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/);
    if (!match) this.error("invalid value");
    this.i += match[0].length;
    const number = Number(match[0]);
    if (!Number.isFinite(number)) this.error("non-finite number");
    return number;
  }
  string() {
    const start = this.i;
    this.i += 1;
    let escaped = false;
    while (this.i < this.text.length) {
      const char = this.text[this.i];
      if (!escaped && char === "\"") {
        this.i += 1;
        try { return JSON.parse(this.text.slice(start, this.i)); } catch { this.error("invalid string"); }
      }
      if (!escaped && char === "\\") escaped = true; else escaped = false;
      if (char.charCodeAt(0) < 0x20) this.error("control character in string");
      this.i += 1;
    }
    this.error("unterminated string");
  }
  object() {
    const value = {};
    const keys = new Set();
    this.i += 1;
    this.ws();
    if (this.text[this.i] === "}") { this.i += 1; return value; }
    while (true) {
      this.ws();
      if (this.text[this.i] !== "\"") this.error("object key must be a string");
      const key = this.string();
      if (keys.has(key)) this.error(`duplicate key ${JSON.stringify(key)}`);
      keys.add(key);
      this.ws();
      if (this.text[this.i] !== ":") this.error("missing colon");
      this.i += 1;
      value[key] = this.value();
      this.ws();
      if (this.text[this.i] === "}") { this.i += 1; return value; }
      if (this.text[this.i] !== ",") this.error("missing comma");
      this.i += 1;
    }
  }
  array() {
    const value = [];
    this.i += 1;
    this.ws();
    if (this.text[this.i] === "]") { this.i += 1; return value; }
    while (true) {
      value.push(this.value());
      this.ws();
      if (this.text[this.i] === "]") { this.i += 1; return value; }
      if (this.text[this.i] !== ",") this.error("missing comma");
      this.i += 1;
    }
  }
}

function parseStrict(filePath) {
  return new StrictJsonParser(fs.readFileSync(filePath, "utf8"), filePath).parse();
}

function safeRelative(relativePath) {
  return typeof relativePath === "string"
    && relativePath.length > 0
    && !path.isAbsolute(relativePath)
    && !relativePath.split("/").includes("..")
    && relativePath === relativePath.replaceAll("\\", "/");
}

function walk(directory, prefix = "") {
  const result = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => Buffer.from(a.name).compare(Buffer.from(b.name)))) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolute = path.join(directory, entry.name);
    const stat = fs.lstatSync(absolute);
    if (stat.isSymbolicLink()) die(`symbolic link is forbidden: ${relative}`);
    if (stat.isDirectory()) result.push(...walk(absolute, relative));
    else if (stat.isFile()) result.push(relative);
    else die(`special file is forbidden: ${relative}`);
  }
  return result;
}

function verifyTarGz(filePath) {
  const bytes = zlib.gunzipSync(fs.readFileSync(filePath));
  let offset = 0;
  let count = 0;
  while (offset + 512 <= bytes.length) {
    const header = bytes.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;
    const readString = (start, length) => header.subarray(start, start + length).toString("utf8").replace(/\0.*$/, "");
    const name = readString(0, 100);
    const prefix = readString(345, 155);
    const member = prefix ? `${prefix}/${name}` : name;
    if (!safeRelative(member.replace(/\/$/, ""))) die(`unsafe dependency archive member: ${member}`);
    const type = String.fromCharCode(header[156] || 48);
    if (!["0", "\0", "5", "L"].includes(type)) die(`link or special dependency archive member: ${member}`);
    const sizeText = readString(124, 12).trim();
    if (!/^[0-7]*$/.test(sizeText)) die(`invalid dependency archive size: ${member}`);
    const size = sizeText ? Number.parseInt(sizeText, 8) : 0;
    if (type === "L") {
      if (member !== "././@LongLink") die(`unexpected GNU long-name metadata member: ${member}`);
      const longName = bytes.subarray(offset + 512, offset + 512 + size).toString("utf8").replace(/\0.*$/, "").replace(/\/$/, "");
      if (!safeRelative(longName)) die(`unsafe dependency long-name member: ${longName}`);
    }
    offset += 512 + Math.ceil(size / 512) * 512;
    count += 1;
  }
  if (count === 0) die(`empty dependency archive: ${filePath}`);
  return count;
}

if (!fs.statSync(manifestPath, { throwIfNoEntry: false })?.isFile()) die("PACKAGE_MANIFEST.v1.json is missing");
const manifest = parseStrict(manifestPath);
if (manifest.documentClass !== "FORK_A_STEP3_STEP4_EXECUTION_PACKAGE_MANIFEST" || manifest.packageStatus !== "OWNER_AUTHORIZED_EXECUTION_ORDER_READY_NO_LIVE_EFFECT") die("manifest class/status mismatch");
const payload = manifest.payloadFiles;
if (!Array.isArray(payload) || payload.length === 0) die("manifest payload is empty");
const paths = payload.map((entry) => entry.path);
if (new Set(paths).size !== paths.length || [...paths].sort().join("\n") !== paths.join("\n")) die("payload paths are not unique and lexically sorted");
let totalBytes = 0;
const aggregateLines = [];
for (const entry of payload) {
  if (!safeRelative(entry.path) || !/^[0-9a-f]{64}$/.test(entry.sha256) || !Number.isSafeInteger(entry.bytes) || entry.bytes < 0) die(`invalid payload entry: ${JSON.stringify(entry)}`);
  const absolute = path.resolve(root, entry.path);
  if (!absolute.startsWith(`${root}${path.sep}`)) die(`payload path escapes package: ${entry.path}`);
  const stat = fs.lstatSync(absolute, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink()) die(`payload member missing or not a regular file: ${entry.path}`);
  if (stat.size !== entry.bytes || sha256File(absolute) !== entry.sha256) die(`payload digest/size mismatch: ${entry.path}`);
  if ((stat.mode & 0o777) !== 0o644) die(`payload file mode must be 0644: ${entry.path}`);
  totalBytes += stat.size;
  aggregateLines.push(`${entry.sha256}  ${entry.bytes}  ${entry.path}\n`);
  if (entry.path.endsWith(".json")) parseStrict(absolute);
}
const aggregate = sha256(Buffer.from(aggregateLines.join("")));
if (manifest.payloadAggregateSha256 !== aggregate || manifest.payloadBytes !== totalBytes || manifest.payloadCount !== payload.length) die("payload aggregate/count/byte total mismatch");
const actualFiles = walk(root).filter((relative) => !["PACKAGE_MANIFEST.v1.json", "PACKAGE_MANIFEST.v1.json.sha256"].includes(relative));
if (actualFiles.join("\n") !== paths.join("\n")) die("package inventory differs from exact manifest payload");
const manifestSha = sha256File(manifestPath);
const sidecar = fs.readFileSync(manifestSidecarPath, "utf8");
if (sidecar !== `${manifestSha}  PACKAGE_MANIFEST.v1.json\n`) die("manifest sidecar mismatch");
const dependency = manifest.embeddedDependencies?.step1AuthorizationV2;
if (!dependency || dependency.sha256 !== "b913a6bd9ffaa84cff9517733f72edb7dae041d433a360ea0a3cd47d389b71f8") die("embedded Step 1 authorization pin mismatch");
const dependencyPath = path.join(root, dependency.path);
if (sha256File(dependencyPath) !== dependency.sha256) die("embedded Step 1 authorization bytes mismatch");
const dependencyMemberCount = verifyTarGz(dependencyPath);
const selfTest = spawnSync(process.execPath, [path.join(root, "bin/finalize-step3-step4.mjs"), "--self-test"], { encoding: "utf8" });
if (selfTest.status !== 0 || selfTest.stdout.trim() !== "FINALIZER_SELF_TEST_PASS") die(`finalizer self-test failed: ${selfTest.stderr || selfTest.stdout}`);
const receipt = {
  schemaVersion: "1.0.0",
  documentClass: "FORK_A_STEP3_STEP4_PACKAGE_VERIFICATION_RECEIPT",
  status: "PACKAGE_VERIFY_GREEN",
  packageManifestSha256: manifestSha,
  payloadAggregateSha256: aggregate,
  payloadCount: payload.length,
  payloadBytes: totalBytes,
  embeddedStep1AuthorizationSha256: dependency.sha256,
  embeddedStep1ArchiveMemberCount: dependencyMemberCount,
  strictJsonCount: paths.filter((entry) => entry.endsWith(".json")).length + 1,
  duplicateKeyCount: 0,
  symlinkOrSpecialFileCount: 0,
  finalizerSelfTest: "PASS",
  liveEffectAuthorizedByPackage: false
};
process.stdout.write(`${JSON.stringify(receipt, null, 2)}\n`);
