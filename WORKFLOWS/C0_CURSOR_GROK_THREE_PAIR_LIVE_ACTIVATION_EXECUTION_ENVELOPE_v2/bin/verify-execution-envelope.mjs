#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const scriptPath = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(scriptPath), "..");
const writeReceipt = process.argv.includes("--write-receipt");

const expected = {
  baseArchive: {
    relativePath: "dependencies/C0_CURSOR_TWO_HANDSHAKE_CANONICAL_PATH_v1.tar.gz",
    sidecarPath: "dependencies/C0_CURSOR_TWO_HANDSHAKE_CANONICAL_PATH_v1.tar.gz.sha256",
    archiveSha256: "6b9701bf43d1714a1a69b01a2c0c905d02f5debb3d089173b0b6cd87ea7b3d0c",
    manifestRelativePath: "C0_CURSOR_TWO_HANDSHAKE_CANONICAL_PATH_v1/PACKAGE_MANIFEST.v1.json",
    manifestSha256: "7a7d8197f9f6cbb477286ad2d7bf2a0d3c6e3184e4c4d81e4a893406e957bb20"
  },
  successorArchive: {
    relativePath: "dependencies/C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1.tar.gz",
    sidecarPath: "dependencies/C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1.tar.gz.sha256",
    archiveSha256: "cb7142111b8299b9957e213e8ff2d6a0fe449ccc1c74b707e1f7a9a95715aef1",
    manifestRelativePath: "C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1/PACKAGE_MANIFEST.v1.json",
    manifestSha256: "0d1624c563ddb763fc6a0232734a6c46b0d8ed4af6fc6e13ba972b21cf3ca8f0",
    schemaMapRelativePath: "C0_CURSOR_GROK_THREE_PAIR_CUSTODY_SUCCESSOR_ADDENDUM_v1/schemas/THREE_PAIR_SCHEMA_SPECIALIZATION_MAP.v1.json",
    schemaMapSha256: "3b26065ded10e4986c0e4653dd9f50779b9fa280ed0980f77e37528b8038766c"
  }
};

function fail(message) {
  throw new Error(message);
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function assertRegularFile(relativePath) {
  const absolutePath = path.join(root, relativePath);
  const stat = fs.lstatSync(absolutePath, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.isSymbolicLink()) {
    fail(`required regular file missing or unsafe: ${relativePath}`);
  }
  return absolutePath;
}

function parseJson(relativePath) {
  const absolutePath = assertRegularFile(relativePath);
  try {
    return JSON.parse(fs.readFileSync(absolutePath, "utf8"));
  } catch (error) {
    fail(`invalid JSON ${relativePath}: ${error.message}`);
  }
}

function validateSidecar(sidecarPath, archivePath, expectedHash) {
  const sidecarBytes = fs.readFileSync(assertRegularFile(sidecarPath), "utf8");
  const expectedLine = `${expectedHash}  ${path.basename(archivePath)}\n`;
  if (sidecarBytes !== expectedLine) {
    fail(`detached checksum mismatch or noncanonical bytes: ${sidecarPath}`);
  }
}

function listArchive(absoluteArchivePath) {
  const listed = spawnSync("tar", ["-tzf", absoluteArchivePath], { encoding: "utf8" });
  if (listed.status !== 0) {
    fail(`cannot list archive ${absoluteArchivePath}: ${listed.stderr.trim()}`);
  }
  const members = listed.stdout.split("\n").filter(Boolean);
  if (members.length === 0) fail(`archive is empty: ${absoluteArchivePath}`);
  for (const member of members) {
    if (member.startsWith("/") || member.split("/").includes("..") || member.includes("\\")) {
      fail(`unsafe archive member: ${member}`);
    }
  }
  return members;
}

function extractArchive(absoluteArchivePath, destination) {
  const extracted = spawnSync("tar", ["-xzf", absoluteArchivePath, "-C", destination], { encoding: "utf8" });
  if (extracted.status !== 0) {
    fail(`cannot extract archive ${absoluteArchivePath}: ${extracted.stderr.trim()}`);
  }
}

function verifyEmbeddedArchive(label, spec, tempRoot) {
  const archivePath = assertRegularFile(spec.relativePath);
  const archiveHash = sha256File(archivePath);
  if (archiveHash !== spec.archiveSha256) {
    fail(`${label} archive SHA-256 mismatch: ${archiveHash}`);
  }
  validateSidecar(spec.sidecarPath, spec.relativePath, spec.archiveSha256);
  const members = listArchive(archivePath);
  const extractionRoot = path.join(tempRoot, label);
  fs.mkdirSync(extractionRoot, { recursive: true, mode: 0o700 });
  extractArchive(archivePath, extractionRoot);
  const manifestPath = path.join(extractionRoot, spec.manifestRelativePath);
  if (sha256File(manifestPath) !== spec.manifestSha256) {
    fail(`${label} internal manifest SHA-256 mismatch`);
  }
  JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  if (spec.schemaMapRelativePath) {
    const schemaMapPath = path.join(extractionRoot, spec.schemaMapRelativePath);
    if (sha256File(schemaMapPath) !== spec.schemaMapSha256) {
      fail(`${label} schema-map SHA-256 mismatch`);
    }
    JSON.parse(fs.readFileSync(schemaMapPath, "utf8"));
  }
  return { archiveHash, memberCount: members.length };
}

function verifyEnvelopeManifest() {
  const manifestPath = "verification/EXECUTION_ENVELOPE_MANIFEST.v2.json";
  const manifest = parseJson(manifestPath);
  if (manifest.status !== "DIRECT_OWNER_AUTHORIZED_EXECUTION_ENVELOPE__LIVE_EFFECT_REQUIRED_ON_RUN") {
    fail("envelope manifest has wrong effect status");
  }
  if (manifest.analysis_only !== false || manifest.execution_authorized !== true) {
    fail("envelope manifest authority flags are not executable");
  }
  if (!Array.isArray(manifest.entries) || manifest.entries.length === 0) {
    fail("envelope manifest has no payload entries");
  }
  const seen = new Set();
  const aggregateLines = [];
  let totalBytes = 0;
  for (const entry of manifest.entries) {
    if (!entry || typeof entry.path !== "string" || typeof entry.sha256 !== "string" || !Number.isInteger(entry.bytes)) {
      fail("malformed envelope manifest entry");
    }
    if (entry.path.startsWith("/") || entry.path.split("/").includes("..") || seen.has(entry.path)) {
      fail(`unsafe or duplicate manifest path: ${entry.path}`);
    }
    seen.add(entry.path);
    const absolutePath = assertRegularFile(entry.path);
    const bytes = fs.statSync(absolutePath).size;
    const digest = sha256File(absolutePath);
    if (bytes !== entry.bytes || digest !== entry.sha256) {
      fail(`envelope payload mismatch: ${entry.path}`);
    }
    totalBytes += bytes;
    aggregateLines.push(`${digest}  ${bytes}  ${entry.path}\n`);
  }
  aggregateLines.sort((a, b) => Buffer.from(a).compare(Buffer.from(b)));
  const aggregate = crypto.createHash("sha256").update(aggregateLines.join("")).digest("hex");
  if (aggregate !== manifest.payload_aggregate_sha256 || totalBytes !== manifest.payload_total_bytes) {
    fail("envelope payload aggregate mismatch");
  }
  const manifestHash = sha256File(assertRegularFile(manifestPath));
  const manifestSidecarPath = "verification/EXECUTION_ENVELOPE_MANIFEST.v2.json.sha256";
  const sidecar = fs.readFileSync(assertRegularFile(manifestSidecarPath), "utf8");
  if (sidecar !== `${manifestHash}  EXECUTION_ENVELOPE_MANIFEST.v2.json\n`) {
    fail("envelope manifest sidecar mismatch");
  }
  return { manifestHash, aggregate, entryCount: manifest.entries.length, totalBytes };
}

let tempRoot;
try {
  tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "three-pair-envelope-verify-"));
  const envelope = verifyEnvelopeManifest();
  const base = verifyEmbeddedArchive("base", expected.baseArchive, tempRoot);
  const successor = verifyEmbeddedArchive("successor", expected.successorArchive, tempRoot);
  const machineOrder = parseJson("execution/THREE_PAIR_LIVE_ACTIVATION_MACHINE_ORDER.v2.json");
  if (machineOrder.execution_authorized !== true || machineOrder.live_effect_required !== true) {
    fail("machine order is not live-executable");
  }
  const authorizationHash = sha256File(assertRegularFile("OWNER_DIRECT_THREE_PAIR_LIVE_ACTIVATION_AUTHORIZATION.v2.md"));
  const machineOrderHash = sha256File(assertRegularFile("execution/THREE_PAIR_LIVE_ACTIVATION_MACHINE_ORDER.v2.json"));
  const result = {
    schema_version: "2.0.0",
    document_class: "EXECUTION_ENVELOPE_VERIFICATION_GATE_RECEIPT",
    status: "VERIFICATION_GATE_PASS",
    verified_at_utc: new Date().toISOString(),
    envelope_manifest_sha256: envelope.manifestHash,
    envelope_payload_aggregate_sha256: envelope.aggregate,
    envelope_payload_entry_count: envelope.entryCount,
    envelope_payload_total_bytes: envelope.totalBytes,
    owner_authorization_sha256: authorizationHash,
    machine_order_sha256: machineOrderHash,
    embedded_base_archive_sha256: base.archiveHash,
    embedded_base_archive_member_count: base.memberCount,
    embedded_successor_archive_sha256: successor.archiveHash,
    embedded_successor_archive_member_count: successor.memberCount,
    embedded_successor_schema_map_sha256: expected.successorArchive.schemaMapSha256,
    external_archive_or_sidecar_required_count: 0,
    source_verification_passes_live_state: false,
    next_required_operation: "BOOTSTRAP_AND_EXECUTE_LIVE_ACTIVATION_RUN"
  };
  if (writeReceipt) {
    const receiptPath = path.join(root, "verification", "VERIFICATION_GATE_PASS.v2.json");
    fs.writeFileSync(receiptPath, `${JSON.stringify(result, null, 2)}\n`, { mode: 0o644 });
  }
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`VERIFICATION_GATE_FAIL: ${error.message}\n`);
  process.exitCode = 1;
} finally {
  if (tempRoot) fs.rmSync(tempRoot, { recursive: true, force: true });
}
