#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import { canonicalJson, sha256 } from "../src/canonical.mjs";
import { parseStrictJson, publicError } from "../src/security.mjs";

const LOGICAL_KEYS = ["logicalId", "logical_id", "roleId", "role_id", "rootId", "root_id", "label", "role"];
const TERMINAL_KEYS = ["terminalId", "terminal_id", "terminalUUID", "terminal_uuid"];
const LOGICAL_RE = /^[ACG][0-9]+$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function inspect(value, path = "$", out = []) {
  if (Array.isArray(value)) { value.forEach((item, index) => inspect(item, `${path}[${index}]`, out)); return out; }
  if (!value || typeof value !== "object") return out;
  const logical = LOGICAL_KEYS.map((key) => value[key]).find((item) => typeof item === "string" && LOGICAL_RE.test(item));
  const terminal = TERMINAL_KEYS.map((key) => value[key]).find((item) => typeof item === "string" && UUID_RE.test(item));
  if (logical || terminal) out.push({ path, logicalIdCandidate: logical ?? null, terminalIdCandidate: terminal ?? null });
  for (const [key, item] of Object.entries(value)) inspect(item, `${path}.${key}`, out);
  return out;
}

try {
  const path = process.argv[2];
  if (!path) throw new Error("usage: inspect-role-map.mjs PATH");
  const bytes = await readFile(path);
  const roleMap = parseStrictJson(bytes.toString("utf8"), "role-map.v5-triad");
  const candidates = inspect(roleMap);
  process.stdout.write(canonicalJson({ schemaVersion: "1.0", documentClass: "SECTOR11_ROLE_MAP_INSPECTION", sourcePath: path, sourceSha256: sha256(bytes), candidates, inspectionIsAuthority: false, operatorMustCorrelateWithLiveAgentasticSessions: true }));
} catch (error) {
  process.stderr.write(`${JSON.stringify({ state: "ROLE_MAP_INSPECTION_FAILED", error: publicError(error) })}\n`);
  process.exitCode = 1;
}
