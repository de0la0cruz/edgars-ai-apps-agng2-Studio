import { createHash } from "node:crypto";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import { loadRegexLibrarySuiteRegistry } from "../src/library.js";
import { loadOntologyDatabase } from "../src/loader.js";
import {
  SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH,
  SOURCE_ARCHIVE_CONTRACT_SHA256,
  inventorySourceArchive,
  loadSourceArchiveContract,
  resolveSourceArchiveRoot,
} from "../src/source-archive.js";

const base = loadOntologyDatabase();
const repoRoot = dirname(dirname(dirname(base.path)));

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "agng-growing-source-test-"));
  mkdirSync(join(root, "knowledge", "corpus"), { recursive: true });
  copyFileSync(
    join(repoRoot, SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH),
    join(root, SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH),
  );
  mkdirSync(resolveSourceArchiveRoot(root));
  // Retain these small temp fixtures: this Owner turn permits no deletion.
  return root;
}

describe("growing shared source archive", () => {
  it("binds the current root and every structural responsibility, never a fixed count", () => {
    const { contract, checksum } = loadSourceArchiveContract(base.path);
    expect(checksum).toBe(SOURCE_ARCHIVE_CONTRACT_SHA256);
    expect(contract.root_relative_path).toBe("CERG-R(ASe)LDLOMLAN SOURCE");
    expect(contract.growth_policy).toEqual({
      kind: "open_ended",
      fixed_item_count: null,
      maximum_item_count: null,
      automatic_deletion: false,
    });
    expect(new Set(contract.consumers.map((consumer) => consumer.id))).toEqual(
      new Set([
        "RASE_ORCHESTRATION",
        "REGULAR_EXPRESSION_REGISTRY",
        "REGULAR_EXCHANGE",
        "AST_STRUCTURAL_PARSING",
        "SEMANTIC_SEARCH_EMBEDDINGS",
        "SPARK_CANDIDATE_LAYER",
        "LINKML",
        "DELTA",
        "LLAMAINDEX",
        "OLLAMA",
        "MLX",
        "LANCEDB",
        "APACHE_SPARK",
        "NEO4J",
        "M01_CORPUS_WITNESS",
        "M02_CONCEPT_SENSE",
        "M03_ARGUMENT_DISCOURSE",
        "M04_CONTEXT_PLANNER",
        "M05_EPISTEMIC_EVALUATION",
        "M06_HOST_RESOURCE_GOVERNOR",
        "M07_DERIVATIVE_LIFECYCLE",
      ]),
    );
  });

  it("surfaces the amendment on registry load without rewriting the pinned registry", () => {
    const { registry, sourceArchive } = loadRegexLibrarySuiteRegistry(base.path);
    expect(registry.live_foundation.file_count).toBe(291);
    expect(registry.live_foundation.source_folder).toBe("REGEX SOURCE");
    expect(sourceArchive.contract.root_relative_path).not.toBe(registry.live_foundation.path);
    expect(sourceArchive.contract.growth_policy.maximum_item_count).toBeNull();
  });

  it("accepts 311, 312 and larger inventories, including JSON and non-REGEX content", async () => {
    const root = fixture();
    const source = resolveSourceArchiveRoot(root);
    for (let index = 0; index < 311; index += 1) {
      writeFileSync(join(source, `source-${index}.txt`), "ordinary source with no ontology term");
    }
    const first = await inventorySourceArchive(root);
    expect(first.sourceDocumentCount).toBe(311);
    writeFileSync(join(source, "later.json"), '{"source":"new witness"}');
    const second = await inventorySourceArchive(root);
    expect(second.sourceDocumentCount).toBe(312);
    expect(second.inventorySha256).not.toBe(first.inventorySha256);
    for (let index = 0; index < 20; index += 1) {
      writeFileSync(join(source, `future-${index}.txt`), "future archive member");
    }
    expect((await inventorySourceArchive(root)).sourceDocumentCount).toBe(332);
    expect((await inventorySourceArchive(root)).files).toEqual(expect.arrayContaining(first.files));
  });

  it("retains OS metadata separately and includes nested and unsupported files", async () => {
    const root = fixture();
    const source = resolveSourceArchiveRoot(root);
    mkdirSync(join(source, "nested"));
    writeFileSync(join(source, "nested", "witness.future-format"), "pending adapter");
    writeFileSync(join(source, ".DS_Store"), "finder metadata");
    const inventory = await inventorySourceArchive(root);
    expect(inventory).toMatchObject({
      totalFileCount: 2,
      sourceDocumentCount: 1,
      metadataFileCount: 1,
    });
    expect(inventory.files.find((file) => file.path.startsWith("nested/"))).toMatchObject({
      classification: "source_document",
      mediaType: "application/octet-stream",
    });
    expect(readFileSync(join(source, ".DS_Store"), "utf8")).toBe("finder metadata");
  });

  it("records changed revisions without rewriting sources or pretending old digests still match", async () => {
    const root = fixture();
    const path = join(resolveSourceArchiveRoot(root), "edition.txt");
    writeFileSync(path, "old version");
    const first = await inventorySourceArchive(root);
    writeFileSync(path, "a longer Owner-supplied successor version");
    const bytes = readFileSync(path);
    const second = await inventorySourceArchive(root);
    expect(second.files[0]?.sha256).not.toBe(first.files[0]?.sha256);
    expect(second.files[0]?.sha256).toBe(createHash("sha256").update(bytes).digest("hex"));
    expect(readFileSync(path)).toEqual(bytes);
    expect(second.coverage).toBe("INVENTORY_ONLY_NOT_INDEXED");
  });

  it("fails closed on altered canon bytes", async () => {
    const root = fixture();
    const path = join(root, SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH);
    writeFileSync(path, `${readFileSync(path, "utf8")} `);
    await expect(inventorySourceArchive(root)).rejects.toThrow("integrity mismatch");
  });

  it("fails closed on a source symlink without following it", async () => {
    const root = fixture();
    const source = resolveSourceArchiveRoot(root);
    writeFileSync(join(root, "outside.txt"), "not admitted");
    symlinkSync(join(root, "outside.txt"), join(source, "link.txt"));
    await expect(inventorySourceArchive(root)).rejects.toThrow("symlink or non-regular");
  });

  it("does not silently fall back to a missing or old root", async () => {
    const root = mkdtempSync(join(tmpdir(), "agng-missing-source-test-"));
    mkdirSync(join(root, "knowledge", "corpus"), { recursive: true });
    copyFileSync(
      join(repoRoot, SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH),
      join(root, SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH),
    );
    mkdirSync(join(root, "REGEX SOURCE"));
    await expect(inventorySourceArchive(root)).rejects.toThrow("ENOENT");
  });
});
