// Shared archive policy, not REGEX ownership: any component may consume the neutral JSON contract.
import { createHash } from "node:crypto";
import { createReadStream, lstatSync, readFileSync, readdirSync, realpathSync } from "node:fs";
import { basename, dirname, extname, join, resolve } from "node:path";

import { z } from "zod";

export const SOURCE_ARCHIVE_CONTRACT_RELATIVE_PATH = "knowledge/corpus/source-archive.v1.json";
export const SOURCE_ARCHIVE_CONTRACT_SHA256 =
  "b60cd2e34a185dfa2de10c4d1c254c8ca58f8b5a6f0697ec22349e06c7287bc9";
export const SOURCE_ARCHIVE_ROOT = "CERG-R(ASe)LDLOMLAN SOURCE";

const contractSchema = z.object({
  schema_version: z.literal("agng-shared-source-archive-v1"),
  canon_id: z.literal("cerg-rase-ldlomlan-growing-source-archive"),
  canon_version: z.literal("1.0.0"),
  status: z.literal("BINDING"),
  archive_id: z.literal("cerg-rase-ldlomlan-source"),
  root_relative_path: z.literal(SOURCE_ARCHIVE_ROOT),
  historical_root_aliases: z.tuple([z.literal("REGEX SOURCE")]),
  growth_policy: z.object({
    kind: z.literal("open_ended"),
    fixed_item_count: z.null(),
    maximum_item_count: z.null(),
    automatic_deletion: z.literal(false),
  }),
  inventory_policy: z.object({
    recursive: z.literal(true),
    include_all_document_formats: z.literal(true),
    operating_system_metadata_names: z.tuple([z.literal(".DS_Store")]),
    symlink_policy: z.literal("fail_closed_do_not_follow"),
  }),
  navigation_routes: z.object({
    obsidian: z.object({
      role: z.literal("local_read_only_metadata_and_lineage_map"),
      map_root_pattern: z.string(),
      source_bodies_copied: z.literal(false),
      source_writeback: z.literal(false),
      authority: z.string(),
    }),
    graphify: z.object({
      role: z.literal("repository_relationship_lens"),
      commands: z.tuple([
        z.literal("graphify query"),
        z.literal("graphify path"),
        z.literal("graphify explain"),
      ]),
      raw_graph_ingestion: z.literal(false),
      authority: z.string(),
    }),
    application: z.object({
      id: z.literal("CERG_RASE_LDLOMLAN_APP"),
      name: z.literal("CERG-R(ASe)LDLOMLAN app"),
      input_rule: z.string(),
      output_rule: z.string(),
    }),
    generations: z.object({
      route_contract: z.string(),
      lawful_root_pattern: z.string(),
      superseded_root: z.string(),
      source_writeback: z.literal(false),
      admission_rule: z.string(),
    }),
  }),
  consumers: z.array(z.object({ id: z.string(), source_role: z.string() })),
});

export function loadSourceArchiveContract(baseDatabasePath: string) {
  const path = resolve(dirname(baseDatabasePath), "..", "corpus", "source-archive.v1.json");
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== SOURCE_ARCHIVE_CONTRACT_SHA256) {
    throw new Error("Shared source archive canon integrity mismatch.");
  }
  const contract = contractSchema.parse(JSON.parse(bytes.toString("utf8")) as unknown);
  return { contract, checksum, path };
}

export function resolveSourceArchiveRoot(worktreeRoot: string): string {
  // Canonicalize the bound worktree itself (macOS /var -> /private/var); source
  // entries and the archive directory still may not be symlinks.
  return join(realpathSync(worktreeRoot), SOURCE_ARCHIVE_ROOT);
}

export interface SourceArchiveEntry {
  path: string;
  bytes: number;
  sha256: string;
  mediaType: string;
  classification: "source_document" | "operating_system_metadata";
}

function fingerprint(path: string): string {
  const stat = lstatSync(path, { bigint: true });
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.ctimeNs].join(":");
}

function listFiles(root: string): string[] {
  const files: string[] = [];
  function walk(directory: string, relative: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(join(directory, entry.name), path);
      else if (entry.isFile()) files.push(path);
      else throw new Error("Source archive contains a symlink or non-regular entry; not followed.");
    }
  }
  walk(root, "");
  return files.sort();
}

/** Explicit local read-only inventory. Registry loading never calls this or reads source bodies. */
export async function inventorySourceArchive(worktreeRoot: string) {
  const { contract, checksum } = loadSourceArchiveContract(
    join(resolve(worktreeRoot), "knowledge", "regex", "unused-database-path"),
  );
  const root = resolveSourceArchiveRoot(worktreeRoot);
  if (!lstatSync(root).isDirectory() || realpathSync(root) !== root) {
    throw new Error("Source archive root must be a real directory in the bound worktree.");
  }
  const names = listFiles(root);
  const fingerprints = names.map((name) => fingerprint(join(root, name)));
  const files: SourceArchiveEntry[] = [];
  for (const [index, name] of names.entries()) {
    const path = join(root, name);
    if (!lstatSync(path).isFile() || realpathSync(path) !== path) {
      throw new Error("Source entry changed or escaped its archive; inventory not emitted.");
    }
    const hash = createHash("sha256");
    let bytes = 0;
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk as Buffer);
      bytes += (chunk as Buffer).byteLength;
    }
    if (fingerprint(path) !== fingerprints[index]) {
      throw new Error("Source changed during inventory; retry a fresh snapshot.");
    }
    const extension = extname(name).toLowerCase();
    const mediaType =
      extension === ".txt"
        ? "text/plain"
        : extension === ".json"
          ? "application/json"
          : "application/octet-stream";
    files.push({
      path: name,
      bytes,
      sha256: hash.digest("hex"),
      mediaType,
      classification: contract.inventory_policy.operating_system_metadata_names.some(
        (metadataName) => metadataName === basename(name),
      )
        ? "operating_system_metadata"
        : "source_document",
    });
  }
  if (
    JSON.stringify(listFiles(root)) !== JSON.stringify(names) ||
    names.some((name, index) => fingerprint(join(root, name)) !== fingerprints[index])
  ) {
    throw new Error("Source membership or bytes changed during inventory; no frozen result.");
  }
  return {
    schemaVersion: "agng-source-archive-inventory-v1",
    archiveId: contract.archive_id,
    sourceArchiveCanonSha256: checksum,
    rootRelativePath: contract.root_relative_path,
    measuredAtUtc: new Date().toISOString(),
    totalFileCount: files.length,
    sourceDocumentCount: files.filter((file) => file.classification === "source_document").length,
    metadataFileCount: files.filter((file) => file.classification === "operating_system_metadata")
      .length,
    totalBytes: files.reduce((total, file) => total + file.bytes, 0),
    coverage: "INVENTORY_ONLY_NOT_INDEXED",
    inventorySha256: createHash("sha256").update(JSON.stringify(files)).digest("hex"),
    files,
  };
}
