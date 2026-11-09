import { access, readFile } from "node:fs/promises";
import { constants } from "node:fs";
import { arch, platform } from "node:os";
import { resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { sha256 } from "./canonical.mjs";
import { buildRegularExchangeProjection, projectionDigest } from "./registry.mjs";

export async function runDoctor(options = {}) {
  const checks = [];
  const add = (id, state, detail) => checks.push({ id, state, detail });
  add("NODE_RUNTIME", Number(process.versions.node.split(".")[0]) >= 24 ? "PASS" : "FAIL", process.versions.node);
  add("HOST_ARCHITECTURE", platform() === "darwin" && arch() === "arm64" ? "PASS" : "HOST_BINDING_REQUIRED", `${platform()}/${arch()}`);
  try {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE VIRTUAL TABLE probe USING fts5(body); INSERT INTO probe(body) VALUES('sector twelve');");
    const hit = db.prepare("SELECT COUNT(*) AS count FROM probe WHERE probe MATCH 'sector'").get().count;
    db.close();
    add("SQLITE_FTS5", hit === 1 ? "PASS" : "FAIL", `hits=${hit}`);
  } catch (error) {
    add("SQLITE_FTS5", "FAIL", error.message);
  }
  if (options.sourceRegistryPath) {
    try {
      await access(options.sourceRegistryPath, constants.R_OK);
      const bytes = await readFile(options.sourceRegistryPath);
      const projection = buildRegularExchangeProjection(bytes, { expectedSha256: options.expectedSourceSha256 });
      add("REGULAR_EXPRESSION_SOURCE", "PASS", `source=${sha256(bytes)} projection=${projectionDigest(projection)}`);
    } catch (error) {
      add("REGULAR_EXPRESSION_SOURCE", "FAIL", error.message);
    }
  } else add("REGULAR_EXPRESSION_SOURCE", "HOST_BINDING_REQUIRED", "Pass --source-registry.");
  const blockers = checks.filter((check) => check.state === "FAIL");
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_HOST_DOCTOR",
    state: blockers.length ? "BLOCKED" : "HOST_PROBE_COMPLETE_NOT_ACTIVATED",
    checks,
    activationPerformed: false
  };
}
