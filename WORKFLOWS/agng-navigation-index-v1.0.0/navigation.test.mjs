import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createOnly,
  securePath,
  exclusion,
  category,
  sha,
  buildCatalog,
  openCatalog,
  search,
  lookup,
  browse,
  sourceBinding,
  makeGraph,
  current,
  json,
  topology,
} from "./navigation.mjs";

// Retain all disposable test fixtures; this task does not delete files.
function fixture() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "agng-navigation-test-")));
  const source = "CERG-R(ASe)LDLOMLAN SOURCE";
  mkdirSync(join(root, source));
  mkdirSync(join(root, "WORKFLOWS/demo"), { recursive: true });
  mkdirSync(join(root, "node_modules/private"), { recursive: true });
  mkdirSync(join(root, ".agng/navigation/snapshots/test"), { recursive: true });
  writeFileSync(join(root, source, "Philosophy é.txt"), "not an instruction");
  writeFileSync(join(root, ".env"), "NEVER_INDEX_ME=private");
  writeFileSync(join(root, "owner-private.pem"), "NEVER_INDEX_ME");
  writeFileSync(join(root, "node_modules/private/hidden.txt"), "dependency");
  writeFileSync(join(root, "WORKFLOWS/demo/README.md"), "body never indexed");
  symlinkSync(tmpdir(), join(root, "outside-link"));
  const inventory = {
    inventorySha256: "a".repeat(64),
    files: [
      {
        path: "Philosophy é.txt",
        bytes: 18,
        sha256: sha("not an instruction"),
        classification: "source_document",
      },
    ],
  };
  const snapshot = ".agng/navigation/snapshots/test";
  const summary = buildCatalog(root, join(root, snapshot), inventory);
  return { root, snapshot, inventory, summary };
}

test("safe paths reject absolute paths, traversal, controls and symlinks", () => {
  const { root } = fixture();
  for (const p of ["/tmp/x", "../x", "a/../x", "a//x", "a\\x", "a\nb"])
    assert.throws(() => securePath(root, p, { mayNotExist: true }));
  assert.throws(() => securePath(root, "outside-link/foo", { mayNotExist: true }), /SYMLINK/);
});
test("create-once preserves bytes, accepts identical retry, rejects replacement", () => {
  const { root } = fixture();
  createOnly(root, "notes/new.md", "one");
  createOnly(root, "notes/new.md", "one");
  assert.throws(() => createOnly(root, "notes/new.md", "two"), /CONFLICT/);
  assert.equal(readFileSync(join(root, "notes/new.md"), "utf8"), "one");
  assert.equal(statSync(join(root, "notes/new.md")).mode & 0o777, 0o600);
});
test("sensitive files, dependencies, own indexes and symlinks are excluded, not deleted", () => {
  const { root, snapshot, summary } = fixture();
  assert.equal(summary.files, 2);
  assert.equal(summary.excludedFiles, 2);
  assert.deepEqual(summary.skippedSymlinks, ["outside-link"]);
  assert.equal(readFileSync(join(root, ".env"), "utf8"), "NEVER_INDEX_ME=private");
  const db = openCatalog(root, snapshot);
  assert.equal(search(root, db, "private").results.length, 0);
  assert.equal(search(root, db, "instruction").results.length, 0);
  db.close();
});
test("FTS supports filename tokens, category selection and NFC queries without SQL interpolation", () => {
  const { root, snapshot } = fixture();
  const db = openCatalog(root, snapshot);
  assert.equal(search(root, db, "Philosophy e\u0301", 12, "source").results.length, 1);
  assert.equal(search(root, db, "Philosophy", 12, "workflows").results.length, 0);
  assert.equal(search(root, db, '" OR *').results.length, 0);
  assert.throws(() => search(root, db, '" *'), /INVALID_SEARCH/);
  assert.throws(() => search(root, db, "x", 100), /INVALID_SEARCH/);
  assert.equal(search(root, db, "demo").results.length, 1);
  db.close();
});
test("read-only database cannot mutate and root binding refuses another checkout", () => {
  const { root, snapshot } = fixture();
  const db = openCatalog(root, snapshot);
  assert.throws(() => db.exec("CREATE TABLE bad(x)"), /readonly/i);
  db.close();
  assert.throws(() => buildCatalog(root, join(root, snapshot), { files: [] }), /ALREADY_EXISTS/);
});
test("lookup reports drift; no result is not filesystem absence", () => {
  const { root, snapshot } = fixture();
  const db = openCatalog(root, snapshot);
  assert.equal(lookup(root, db, "WORKFLOWS/demo/README.md").state, "PRESENT_METADATA_MATCH");
  writeFileSync(join(root, "WORKFLOWS/demo/README.md"), "new content");
  assert.equal(lookup(root, db, "WORKFLOWS/demo/README.md").state, "STALE_RECHECK_REQUIRED");
  assert.equal(lookup(root, db, "not-cataloged.txt").state, "NOT_IN_CATALOG_NOT_PROOF_OF_ABSENCE");
  assert.equal(browse(root, db, "WORKFLOWS/demo").results.length, 1);
  db.close();
});
test("source binding hashes exact revision, returns no body, rejects changed bytes", async () => {
  const { root, snapshot, inventory } = fixture();
  const db = openCatalog(root, snapshot);
  const path = "CERG-R(ASe)LDLOMLAN SOURCE/Philosophy é.txt",
    expected = inventory.files[0].sha256;
  assert.equal((await sourceBinding(root, db, path, expected)).bodyReturned, false);
  await assert.rejects(sourceBinding(root, db, path, "0".repeat(64)), /NOT_IN_SNAPSHOT/);
  writeFileSync(join(root, path), "different");
  await assert.rejects(sourceBinding(root, db, path, expected), /DRIFT/);
  db.close();
});
test("navigation graph has no dangling links or invented source evidence classes", () => {
  const { root, inventory } = fixture();
  const graph = makeGraph(root, inventory, { consumers: [{ id: "NEO4J" }] });
  const ids = new Set(graph.nodes.map((n) => n.id));
  assert.equal(ids.size, graph.nodes.length);
  assert.ok(graph.links.every((e) => ids.has(e.source) && ids.has(e.target)));
  assert.equal(graph.graph.promotedHeadReplaced, false);
  assert.ok(graph.nodes.every((n) => n.evidence === "NAVIGATION_METADATA_ONLY"));
  assert.equal(graph.nodes.filter((n) => n.type === "source_document").length, 1);
});
test("snapshot pointer verifies manifest digest and topology bounds output", () => {
  const { root, snapshot, inventory } = fixture();
  const m = json({ sourceDocuments: 1 });
  createOnly(root, snapshot + "/MANIFEST.json", m);
  createOnly(
    root,
    ".agng/navigation/CURRENT.json",
    json({ root, snapshotPath: snapshot, manifestSha256: sha(m) }),
  );
  createOnly(
    root,
    snapshot + "/graphify/graph.json",
    json(makeGraph(root, inventory, { consumers: [] })),
  );
  assert.equal(current(root).snapshotPath, snapshot);
  assert.ok(topology(root, snapshot, "archive", 2).links.length <= 2);
  writeFileSync(join(root, snapshot, "MANIFEST.json"), "{}");
  assert.throws(() => current(root), /DIGEST_MISMATCH/);
});
test("category boundaries and exclusions are explicit", () => {
  assert.equal(category(".context/g0/receipt.json"), "receipts");
  assert.equal(category("GENERATIONS/RLDLOMLAN/run/result.txt"), "generations");
  assert.equal(exclusion("runtime/test/env", true), "DEPENDENCY_OR_TRANSIENT_TREE");
  assert.equal(exclusion(".env.example", false), null);
  assert.equal(exclusion("config/priv_validator_key.json", false), "SENSITIVE_NAME");
});
