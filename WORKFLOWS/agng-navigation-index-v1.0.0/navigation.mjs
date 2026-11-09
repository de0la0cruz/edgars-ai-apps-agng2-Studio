import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";

export const VERSION = "1.0.0";
export const SOURCE = "CERG-R(ASe)LDLOMLAN SOURCE";
export const STATE = ".agng/navigation";
export const BOUNDARY = "LOCAL_METADATA_NAVIGATION_NOT_EVIDENCE_OR_ACTIVATION";
const PRUNED = new Set([
  ".git",
  "node_modules",
  ".pnpm-store",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".turbo",
  ".pytest_cache",
  ".mypy_cache",
  ".ruff_cache",
  ".cache",
  "wheelhouse",
  "site-packages",
]);
const PRIVATE =
  /(^\.env($|\.)|\.(pem|key|p12|pfx|keystore)$|(^|[._-])(private|privkey|secret|credentials|mnemonic|token)([._-]|$)|^id_(rsa|ed25519)|^priv_validator_(key|state)\.json$|^node_key\.json$)/i;
export const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
export const json = (value) => JSON.stringify(value, null, 2) + "\n";

export function securePath(root, rel, { mayNotExist = false } = {}) {
  if (
    typeof rel !== "string" ||
    !rel ||
    isAbsolute(rel) ||
    rel.includes("\\") ||
    /[\x00-\x1f]/u.test(rel) ||
    rel.split("/").some((p) => !p || p === "." || p === "..")
  )
    throw new Error("INVALID_RELATIVE_PATH");
  const base = realpathSync(root);
  let cursor = base;
  for (const segment of rel.split("/")) {
    cursor = join(cursor, segment);
    try {
      if (lstatSync(cursor).isSymbolicLink()) throw new Error("SYMLINK_REFUSED");
    } catch (e) {
      if (e.code !== "ENOENT" || !mayNotExist) throw e;
    }
  }
  if (!cursor.startsWith(base + sep)) throw new Error("PATH_ESCAPE");
  return cursor;
}

export function createOnly(root, rel, bytes) {
  const path = securePath(root, rel, { mayNotExist: true });
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  securePath(root, rel, { mayNotExist: true });
  try {
    writeFileSync(path, bytes, { flag: "wx", mode: 0o600 });
  } catch (e) {
    if (e.code !== "EEXIST" || !readFileSync(path).equals(Buffer.from(bytes)))
      throw new Error("CREATE_ONCE_CONFLICT", { cause: e });
  }
  return path;
}

export function exclusion(rel, directory) {
  const name = basename(rel);
  if (rel === STATE || rel.startsWith(STATE + "/")) return "OWN_GENERATED_INDEX";
  if (directory && (PRUNED.has(name) || (rel.startsWith("runtime/") && name === "env")))
    return "DEPENDENCY_OR_TRANSIENT_TREE";
  if (PRIVATE.test(name) && name !== ".env.example") return "SENSITIVE_NAME";
  return null;
}

export function category(rel) {
  if (rel.startsWith(SOURCE + "/")) return "source";
  if (rel.startsWith(".context/") || rel.startsWith(".agng/state/")) return "receipts";
  if (
    /^(GENERATIONS|GENERATIONS_WAREHOUSE|REGEX GENERATIONS|RLDLOMLAN GENERATIONS|outputs)\//u.test(
      rel,
    )
  )
    return "generations";
  if (rel.startsWith("WORKFLOWS/")) return "workflows";
  if (rel.startsWith("docs/")) return "docs";
  if (rel.startsWith("knowledge/")) return "knowledge";
  if (rel.startsWith("runtime/")) return "runtime";
  if (rel.startsWith("graphify-out/")) return "graphs";
  if (/^(apps|packages|tests|bin)\//u.test(rel)) return "code";
  return "configuration-and-other";
}

export async function digestFile(path) {
  const h = createHash("sha256");
  for await (const part of createReadStream(path)) h.update(part);
  return h.digest("hex");
}

export function buildCatalog(root, output, inventory) {
  const dbPath = join(output, "catalog.sqlite");
  if (existsSync(dbPath)) throw new Error("CATALOG_ALREADY_EXISTS");
  writeFileSync(dbPath, "", { flag: "wx", mode: 0o600 });
  const db = new DatabaseSync(dbPath);
  db.exec(`PRAGMA journal_mode=MEMORY; PRAGMA synchronous=FULL;
    CREATE TABLE files (id INTEGER PRIMARY KEY, path TEXT UNIQUE NOT NULL, search_path TEXT NOT NULL, parent TEXT NOT NULL, category TEXT NOT NULL, extension TEXT, bytes INTEGER, mtime_ms REAL, source_sha256 TEXT);
    CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE INDEX files_parent ON files(parent,path);
    CREATE INDEX files_category ON files(category,path);
    CREATE VIRTUAL TABLE paths USING fts5(search_path, content='files', content_rowid='id', tokenize='unicode61');
    BEGIN;`);
  const insert = db.prepare(
    "INSERT INTO files(path,search_path,parent,category,extension,bytes,mtime_ms,source_sha256) VALUES (?,?,?,?,?,?,?,?)",
  );
  const sourceHashes = new Map(inventory.files.map((f) => [SOURCE + "/" + f.path, f.sha256]));
  const summary = {
    files: 0,
    bytes: 0,
    categories: {},
    excludedRoots: [],
    excludedFiles: 0,
    skippedSymlinks: [],
    scanErrors: [],
    scope: "METADATA_ONLY_WITH_EXPLICIT_EXCLUSIONS",
  };
  const start = performance.now();
  function walk(rel = "") {
    let entries;
    try {
      entries = readdirSync(join(root, rel), { withFileTypes: true });
    } catch (e) {
      summary.scanErrors.push({ path: rel, code: e.code });
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const path = rel ? rel + "/" + entry.name : entry.name;
      const why = exclusion(path, entry.isDirectory());
      if (why) {
        if (entry.isDirectory()) summary.excludedRoots.push({ path, reason: why });
        else summary.excludedFiles++;
        continue;
      }
      if (entry.isSymbolicLink()) {
        summary.skippedSymlinks.push(path);
        continue;
      }
      if (entry.isDirectory()) {
        walk(path);
        continue;
      }
      if (!entry.isFile()) continue;
      let s;
      try {
        s = lstatSync(securePath(root, path));
      } catch (e) {
        summary.scanErrors.push({ path, code: e.code || e.message });
        continue;
      }
      if (!s.isFile()) {
        summary.scanErrors.push({ path, code: "CHANGED_DURING_SCAN" });
        continue;
      }
      const kind = category(path);
      insert.run(
        path,
        path.normalize("NFC").replace(/[_/.-]+/gu, " "),
        dirname(path),
        kind,
        extname(path).toLowerCase(),
        s.size,
        s.mtimeMs,
        sourceHashes.get(path) || null,
      );
      summary.files++;
      summary.bytes += s.size;
      summary.categories[kind] = (summary.categories[kind] || 0) + 1;
      if (summary.files > 1_000_000 || performance.now() - start > 300_000)
        throw new Error("CATALOG_BUDGET_EXCEEDED");
    }
  }
  try {
    walk();
    db.exec("INSERT INTO paths(paths) VALUES('rebuild'); COMMIT;");
    summary.buildMs = Math.round(performance.now() - start);
    db.prepare("INSERT INTO meta VALUES (?,?)").run("root", realpathSync(root));
    db.prepare("INSERT INTO meta VALUES (?,?)").run("summary", JSON.stringify(summary));
    if (db.prepare("PRAGMA integrity_check").get().integrity_check !== "ok")
      throw new Error("SQLITE_INTEGRITY_FAILED");
    return summary;
  } finally {
    db.close();
  }
}

export function openCatalog(root, snapshotPath) {
  const path = securePath(root, snapshotPath + "/catalog.sqlite");
  const db = new DatabaseSync(path, { readOnly: true });
  if (db.prepare("SELECT value FROM meta WHERE key='root'").get()?.value !== realpathSync(root)) {
    db.close();
    throw new Error("WORKTREE_BINDING_MISMATCH");
  }
  return db;
}

export function current(root) {
  const pointer = JSON.parse(readFileSync(securePath(root, STATE + "/CURRENT.json"), "utf8"));
  if (
    pointer.root !== realpathSync(root) ||
    !/^\.agng\/navigation\/snapshots\/[A-Za-z0-9_-]+$/u.test(pointer.snapshotPath)
  )
    throw new Error("WORKTREE_BINDING_MISMATCH");
  const bytes = readFileSync(securePath(root, pointer.snapshotPath + "/MANIFEST.json"));
  if (sha(bytes) !== pointer.manifestSha256) throw new Error("MANIFEST_DIGEST_MISMATCH");
  return { ...pointer, manifest: JSON.parse(bytes) };
}

function live(root, row) {
  let state = "PRESENT_METADATA_MATCH";
  try {
    const s = lstatSync(securePath(root, row.path));
    if (!s.isFile() || s.size !== row.bytes || s.mtimeMs !== row.mtime_ms)
      state = "STALE_RECHECK_REQUIRED";
  } catch (e) {
    state = e.code === "ENOENT" ? "MISSING_SINCE_SNAPSHOT" : "UNAVAILABLE_OR_SYMLINK";
  }
  return { ...row, state, evidence: "PATH_METADATA_NOT_SOURCE_PROOF" };
}

export function search(root, db, query, limit = 12, group) {
  if (
    typeof query !== "string" ||
    query.length > 256 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50
  )
    throw new Error("INVALID_SEARCH");
  const tokens = query.normalize("NFC").match(/[\p{L}\p{N}]+/gu) || [];
  if (!tokens.length || tokens.length > 16) throw new Error("INVALID_SEARCH");
  const expression = tokens.map((t) => '"' + t + '"*').join(" AND ");
  const rows = db
    .prepare(
      `SELECT files.path,files.category,files.bytes,files.mtime_ms,files.source_sha256 FROM paths JOIN files ON files.id=paths.rowid WHERE paths MATCH ? AND (? IS NULL OR files.category=?) ORDER BY bm25(paths), files.path LIMIT ?`,
    )
    .all(expression, group || null, group || null, limit);
  return {
    boundary: BOUNDARY,
    query,
    results: rows.map((row) => live(root, row)),
    truncatedAt: limit,
  };
}

export function lookup(root, db, path) {
  securePath(root, path, { mayNotExist: true });
  const row = db
    .prepare("SELECT path,category,bytes,mtime_ms,source_sha256 FROM files WHERE path=?")
    .get(path);
  if (!row) return { boundary: BOUNDARY, state: "NOT_IN_CATALOG_NOT_PROOF_OF_ABSENCE" };
  return { boundary: BOUNDARY, ...live(root, row) };
}

export function browse(root, db, parent = ".", limit = 30) {
  if (parent !== ".") securePath(root, parent, { mayNotExist: true });
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("INVALID_LIMIT");
  return {
    boundary: BOUNDARY,
    results: db
      .prepare(
        "SELECT path,category,bytes,mtime_ms,source_sha256 FROM files WHERE parent=? ORDER BY path LIMIT ?",
      )
      .all(parent, limit)
      .map((row) => live(root, row)),
    truncatedAt: limit,
  };
}

export async function sourceBinding(root, db, path, expectedSha256) {
  if (!/^[a-f0-9]{64}$/u.test(expectedSha256)) throw new Error("EXPECTED_DIGEST_REQUIRED");
  const row = lookup(root, db, path);
  if (row.category !== "source" || row.source_sha256 !== expectedSha256)
    throw new Error("SOURCE_REVISION_NOT_IN_SNAPSHOT");
  if (row.bytes > 512 * 1024 * 1024)
    throw new Error("BOUNDED_HASH_LIMIT_REQUIRES_SEPARATE_INVENTORY");
  const file = securePath(root, path);
  const before = lstatSync(file, { bigint: true });
  const actual = await digestFile(file);
  const after = lstatSync(securePath(root, path), { bigint: true });
  if (
    ["dev", "ino", "size", "mtimeNs", "ctimeNs"].some((k) => before[k] !== after[k]) ||
    actual !== expectedSha256
  )
    throw new Error("SOURCE_REVISION_DRIFT");
  return {
    path,
    sha256: actual,
    bytes: Number(after.size),
    state: "EXACT_REVISION_VERIFIED_NOT_ADMITTED",
    boundary: BOUNDARY,
    bodyReturned: false,
  };
}

export function makeGraph(root, inventory, contract) {
  const nodes = new Map();
  const links = [];
  const add = (id, label, file = "", type = "navigation") =>
    nodes.set(id, {
      id,
      label,
      file,
      file_path: file,
      source_file: file,
      source_location: "",
      file_type: "document",
      type,
      community: 0,
      evidence: "NAVIGATION_METADATA_ONLY",
    });
  const edge = (source, target, relation) =>
    links.push({
      source,
      target,
      relation,
      confidence: "EXTRACTED",
      weight: 1,
      evidence: "EXPLICIT_PATH_OR_DECLARED_ROLE_NOT_SEMANTIC_ENTAILMENT",
    });
  add("root", "AGNG2 navigation", "AGNG2 START HERE.md");
  add("archive", SOURCE, SOURCE, "archive");
  edge("root", "archive", "HAS_ARCHIVE");
  add("generations", "GENERATIONS governed output route", "GENERATIONS/RLDLOMLAN", "output");
  add("application", "CERG-R(ASe)LDLOMLAN app S13", "bin/cerg", "entrypoint");
  add("s26", "S26 harness membrane", "bin/cerg-s26", "entrypoint");
  add("obsidian", "Obsidian source map", "knowledge/corpus/source-archive.v1.json", "navigation");
  add("graphify", "Graphify compact navigation projection", STATE, "navigation");
  add("mcp", "MCP read-only navigation", ".mcp.json", "navigation");
  for (const id of ["application", "s26", "obsidian", "graphify", "mcp", "generations"])
    edge("root", id, "NAVIGATES_TO");
  edge("obsidian", "archive", "MAPS_REVISION_METADATA");
  edge("graphify", "archive", "MAPS_MEMBERSHIP");
  edge("mcp", "graphify", "EXPOSES_NAVIGATION");
  edge("archive", "application", "ELIGIBLE_FOR_SCOPED_SELECTION");
  edge("application", "s26", "OPTIONAL_GOVERNED_ANALYSIS_ROUTE");
  edge("application", "generations", "DECLARED_OUTPUT_ROUTE");
  for (const c of contract.consumers) {
    add("component:" + c.id, c.id, "knowledge/corpus/source-archive.v1.json", "component");
    edge("archive", "component:" + c.id, "DECLARED_CONSUMER_NOT_PROCESSING_PROOF");
  }
  for (const f of inventory.files) {
    const id = "source:" + sha(f.path + "\0" + f.sha256);
    add(id, f.path, SOURCE + "/" + f.path, f.classification);
    nodes.get(id).source_sha256 = f.sha256;
    edge("archive", id, "SNAPSHOT_CONTAINS");
  }
  for (const name of readdirSync(join(root, "WORKFLOWS"), { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()) {
    const file = "WORKFLOWS/" + name;
    if (exclusion(file, true)) continue;
    add("workflow:" + name, name, file, "workflow_package");
    edge("root", "workflow:" + name, "HAS_PACKAGE_NOT_SELECTION");
  }
  return {
    directed: true,
    multigraph: false,
    graph: {
      scope: BOUNDARY,
      sourceSnapshotSha256: inventory.inventorySha256,
      promotedHeadReplaced: false,
    },
    nodes: [...nodes.values()],
    links,
  };
}

export function topology(root, snapshot, concept, limit = 20) {
  if (
    typeof concept !== "string" ||
    concept.length > 256 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 50
  )
    throw new Error("INVALID_TOPOLOGY_QUERY");
  const graph = JSON.parse(
    readFileSync(securePath(root, snapshot + "/graphify/graph.json"), "utf8"),
  );
  const matches = graph.nodes
    .filter((n) => n.id === concept || n.label.toLowerCase().includes(concept.toLowerCase()))
    .slice(0, 8);
  const ids = new Set(matches.map((n) => n.id));
  const links = graph.links.filter((e) => ids.has(e.source) || ids.has(e.target)).slice(0, limit);
  const all = new Set([...ids, ...links.flatMap((e) => [e.source, e.target])]);
  return {
    boundary: BOUNDARY,
    nodes: graph.nodes.filter((n) => all.has(n.id)),
    links,
    truncatedAt: limit,
  };
}
