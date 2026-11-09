import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { ONTOLOGY_DATABASE_SHA256, loadOntologyDatabase } from "./loader.js";
import { loadSourceArchiveContract } from "./source-archive.js";
import {
  SOURCE_FOLDER_FILE_COUNT,
  SOURCE_FOLDER_OVERLAY_ID,
  SOURCE_FOLDER_OVERLAY_SHA256,
  SOURCE_FOLDER_OVERLAY_VERSION,
  sourceFolderCoverageSchema,
} from "./source-folder.js";
import { AUDITED_CORPUS_CONTRACT_ID, SOURCE_BOUNDARY_EXTENSION_SHA256 } from "./terminology.js";

export const LIBRARY_REGISTRY_FILENAME = "AGNG_COMPREHENSIVE_EDGAR_REGEX_REGISTRY.v2.json";
export const LIBRARY_REGISTRY_ID = "agng-comprehensive-edgar-regex-registry";
export const LIBRARY_REGISTRY_VERSION = "2.0.0";
export const LIBRARY_REGISTRY_SHA256 =
  "e333601177d87bb2755c4c61dd6f4582430abd6730b6bb4cbc3763cc9cde7027";
export const LIBRARY_REGISTRY_BYTES = 166_438;
export const LIBRARY_MANIFEST_FILENAME = "manifest.json";
export const LIBRARY_FOUNDATION_KIND = "regex_source_291";
// Frozen registry build membership, never a maximum for the current shared source archive.
export const LIBRARY_FOUNDATION_FILE_COUNT = SOURCE_FOLDER_FILE_COUNT;
export const LIBRARY_ARCHIVE_ID = "c01-c18-pinned-contract";
export const LIBRARY_ARCHIVE_VERSION = "1.0.0";
export const LIBRARY_ARCHIVE_CATALOG_FILENAME = "C01_C18_ARCHIVED_PINNED_CONTRACT.v1.json";
export const LIBRARY_ARCHIVE_CATALOG_SHA256 =
  "3c12d1bfb1b7702d3b5658324d0373a2340b157e2c56f30f836256cae723b4ad";
export const LIBRARY_ARCHIVE_CATALOG_BYTES = 10_467;
export const LIBRARY_ARCHIVE_STATUS = "archived_history_not_live_foundation";
export const LIBRARY_ARCHIVE_RELATIVE_PATH = "knowledge/regex/archive/c01-c18";
export const C18_NOTGOD_V5_FILENAME = "NotGod v5.docx";
export const C18_NOTGOD_V5_SOURCE_SHA256 =
  "9c012801d5717227c639c310f822bb494a946be68a05d779813a3dfa414c0618";
export const LIBRARY_PREDECESSOR_ARCHIVE_ID = "suite-registry-v1-regex-source-28";
export const LIBRARY_PREDECESSOR_ARCHIVE_VERSION = "1.0.0";
export const LIBRARY_PREDECESSOR_RELATIVE_PATH =
  "knowledge/regex/archive/suite-registry-v1-regex-source-28";
export const LIBRARY_PREDECESSOR_CATALOG_SHA256 =
  "a2cc53d6eeabdb74178f299d061bae8e661417923ab22c5d508e315eeb3dafb7";
export const LIBRARY_PREDECESSOR_CATALOG_BYTES = 12_571;
export const LIBRARY_PREDECESSOR_REGISTRY_ID = "agng-regex-library-suite-registry";
export const LIBRARY_PREDECESSOR_REGISTRY_VERSION = "1.0.0";
export const LIBRARY_PREDECESSOR_REGISTRY_SHA256 =
  "8d241e4d55979c637bf336f2d90659825b29ec731a9d209250b973e5f02eced7";
export const LIBRARY_PREDECESSOR_FOUNDATION_FILE_COUNT = 28;
export const DERIVATION_CANON_ID = "edgar-registry-derivation-canon";
export const DERIVATION_CANON_VERSION = "1.0.0";
export const DERIVATION_CANON_RELATIVE_PATH =
  "knowledge/regex/canon/EDGAR_REGISTRY_DERIVATION_CANON.v1.json";
export const DERIVATION_CANON_SHA256 =
  "b215537ba6f915d83884236487b85d28a6ccf4a5e0b73f8e6b99f40e09fd5c5b";
export const DERIVATION_CANON_BYTES = 4_977;
export const DERIVATION_CANON_RULE_IDS = ["EDC-01", "EDC-02", "EDC-03", "EDC-04"] as const;

const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const nonEmptyString = z.string().trim().min(1);
// Filenames and paths are byte-exact: one owner file starts with a space.
const exactNonEmptyString = z.string().min(1);

const registerDisciplineSchema = z
  .object({
    category_regex_or_anchored_cooccurrence: z.literal(true),
    anchor_families: z.array(nonEmptyString).min(4),
    corpus_names_are_lexical_correspondences_not_truth_verdicts: z.literal(true),
    no_fifteenth_category: z.literal(true),
    no_generic_article_noun_promotion: z.literal(true),
  })
  .strict();

const authorizationSchema = z
  .object({
    basis: z.literal("owner_direct_instruction"),
    authorized_on: nonEmptyString,
    instruction: nonEmptyString,
  })
  .strict();

const foundationSourceSchema = z
  .object({
    filename: exactNonEmptyString,
    sha256: checksumSchema,
    bytes: z.number().int().positive(),
    unicode_logical_line_count: z.number().int().nonnegative(),
    word_count: z.number().int().nonnegative(),
    family: nonEmptyString,
    path: exactNonEmptyString,
    relation_to_archived_foundation: z.enum([
      "carried_forward_from_28_file_foundation",
      "new_in_291_file_foundation",
    ]),
  })
  .strict();

const archivedPredecessorSchema = z
  .object({
    archive_id: z.literal(LIBRARY_PREDECESSOR_ARCHIVE_ID),
    archive_version: z.literal(LIBRARY_PREDECESSOR_ARCHIVE_VERSION),
    status: z.literal("archived_not_live_pin"),
    path: z.literal(LIBRARY_PREDECESSOR_RELATIVE_PATH),
    catalog: nonEmptyString,
    catalog_sha256: z.literal(LIBRARY_PREDECESSOR_CATALOG_SHA256),
    catalog_bytes: z.literal(LIBRARY_PREDECESSOR_CATALOG_BYTES),
    former_registry_id: z.literal(LIBRARY_PREDECESSOR_REGISTRY_ID),
    former_registry_version: z.literal(LIBRARY_PREDECESSOR_REGISTRY_VERSION),
    former_registry_sha256: z.literal(LIBRARY_PREDECESSOR_REGISTRY_SHA256),
    former_registry_bytes: z.number().int().positive(),
    former_foundation_kind: z.literal("regex_source_28"),
    former_foundation_file_count: z.literal(LIBRARY_PREDECESSOR_FOUNDATION_FILE_COUNT),
    former_overlay_id: z.literal("regex-source-28-calibration"),
    former_overlay_sha256: checksumSchema,
    reason: nonEmptyString,
  })
  .strict();

const archivedSourceSchema = z
  .object({
    corpus_id: z.string().regex(/^C(?:0[1-9]|1[0-8])$/u),
    phase: z.enum(["seed", "later"]),
    filename: nonEmptyString,
    source_format: z.enum(["txt", "docx"]),
    word_count: z.number().int().positive(),
    unicode_logical_line_count: z.number().int().positive(),
    source_sha256: checksumSchema,
    analysis_sha256: checksumSchema,
  })
  .strict();

const suiteLayerSchema = z
  .object({
    order: z.number().int().positive(),
    role: z.enum([
      "immutable_base",
      "field_modulation_calibration",
      "archived_history_compiled_vocabulary",
      "live_foundation",
    ]),
    live_source_pin: z.boolean(),
    id: nonEmptyString,
    version: nonEmptyString,
    path: nonEmptyString,
    sha256: checksumSchema.optional(),
    bytes: z.number().int().positive().optional(),
    note: nonEmptyString.optional(),
    file_count: z.number().int().positive().optional(),
    overlay_id: nonEmptyString.optional(),
    overlay_sha256: checksumSchema.optional(),
  })
  .strict();

export const regexLibraryRegistrySchema = z
  .object({
    schema_version: z.literal("agng-comprehensive-edgar-regex-registry-v2"),
    registry_id: z.literal(LIBRARY_REGISTRY_ID),
    registry_version: z.literal(LIBRARY_REGISTRY_VERSION),
    created: z.literal("2026-08-19"),
    title: nonEmptyString,
    authorization: authorizationSchema,
    register_discipline: registerDisciplineSchema,
    live_foundation: z
      .object({
        kind: z.literal(LIBRARY_FOUNDATION_KIND),
        source_folder: z.literal("REGEX SOURCE"),
        file_count: z.literal(LIBRARY_FOUNDATION_FILE_COUNT),
        path: z.literal("REGEX SOURCE"),
        overlay_id: z.literal(SOURCE_FOLDER_OVERLAY_ID),
        overlay_version: z.literal(SOURCE_FOLDER_OVERLAY_VERSION),
        overlay_sha256: z.literal(SOURCE_FOLDER_OVERLAY_SHA256),
        overlay_bytes: z.number().int().positive(),
        overlay_path: nonEmptyString,
        corpus_bytes: z.number().int().positive(),
        corpus_words: z.number().int().positive(),
        corpus_unicode_logical_lines: z.number().int().positive(),
        carried_forward_from_28_file_foundation: z.literal(
          LIBRARY_PREDECESSOR_FOUNDATION_FILE_COUNT,
        ),
        new_in_291_file_foundation: z.number().int().positive(),
        sources: z.array(foundationSourceSchema).length(LIBRARY_FOUNDATION_FILE_COUNT),
      })
      .strict(),
    archived_history: z
      .object({
        archive_id: z.literal(LIBRARY_ARCHIVE_ID),
        archive_version: z.literal(LIBRARY_ARCHIVE_VERSION),
        status: z.literal("archived_not_live_pin"),
        path: z.literal("knowledge/regex/archive/c01-c18"),
        catalog: z.literal(
          "knowledge/regex/archive/c01-c18/C01_C18_ARCHIVED_PINNED_CONTRACT.v1.json",
        ),
        catalog_sha256: z.literal(LIBRARY_ARCHIVE_CATALOG_SHA256),
        catalog_bytes: z.literal(LIBRARY_ARCHIVE_CATALOG_BYTES),
        former_contract_id: z.literal(AUDITED_CORPUS_CONTRACT_ID),
        source_count: z.literal(18),
        includes_c18_notgod_v5: z.literal(true),
        c18_filename: z.literal(C18_NOTGOD_V5_FILENAME),
        c18_source_sha256: z.literal(C18_NOTGOD_V5_SOURCE_SHA256),
        sources: z.array(archivedSourceSchema).length(18),
      })
      .strict(),
    archived_predecessors: z.array(archivedPredecessorSchema).length(1),
    coverage: sourceFolderCoverageSchema,
    derivation_canon: z
      .object({
        canon_id: z.literal(DERIVATION_CANON_ID),
        canon_version: z.literal(DERIVATION_CANON_VERSION),
        status: z.literal("BINDING"),
        path: z.literal(DERIVATION_CANON_RELATIVE_PATH),
        sha256: z.literal(DERIVATION_CANON_SHA256),
        bytes: z.literal(DERIVATION_CANON_BYTES),
        rule_ids: z.tuple([
          z.literal("EDC-01"),
          z.literal("EDC-02"),
          z.literal("EDC-03"),
          z.literal("EDC-04"),
        ]),
        summary: z.string().trim().min(40),
        alternation_ledger: nonEmptyString,
      })
      .strict(),
    graphify_path: z
      .object({
        document: z.literal("graphify-out/REGEX_REGISTRY_PATH.md"),
        commands: z.array(nonEmptyString).min(6),
        do_not: z.string().trim().min(20),
      })
      .strict(),
    suite: z
      .object({
        composition_note: nonEmptyString,
        layers: z.array(suiteLayerSchema).min(4),
      })
      .strict(),
    load: z
      .object({
        manifest: nonEmptyString,
        registry: nonEmptyString,
        module: z.literal("@agng/regex-ontology"),
        function: z.literal("loadRegexLibrarySuiteRegistry"),
        matcher: nonEmptyString,
        app_pointer: nonEmptyString,
        verify: z.literal("pnpm knowledge:verify"),
        recipe: nonEmptyString,
      })
      .strict(),
  })
  .strict()
  .superRefine((registry, context) => {
    const names = registry.live_foundation.sources.map((source) => source.filename);
    if (new Set(names).size !== names.length) {
      context.addIssue({
        code: "custom",
        path: ["live_foundation", "sources"],
        message: "Foundation filenames must be unique.",
      });
    }
    const expectedIds = Array.from(
      { length: 18 },
      (_, index) => `C${String(index + 1).padStart(2, "0")}`,
    );
    if (
      registry.archived_history.sources.some(
        (source, index) => source.corpus_id !== expectedIds[index],
      )
    ) {
      context.addIssue({
        code: "custom",
        path: ["archived_history", "sources"],
        message: "Archived history must remain ordered C01 through C18.",
      });
    }
    const c18 = registry.archived_history.sources[17];
    if (
      !c18 ||
      c18.filename !== C18_NOTGOD_V5_FILENAME ||
      c18.source_sha256 !== C18_NOTGOD_V5_SOURCE_SHA256
    ) {
      context.addIssue({
        code: "custom",
        path: ["archived_history", "sources"],
        message: "Archived C18 must remain the NotGod v5.docx identity.",
      });
    }
    const livePins = registry.suite.layers.filter((layer) => layer.live_source_pin);
    if (livePins.length !== 1 || livePins[0]?.role !== "live_foundation") {
      context.addIssue({
        code: "custom",
        path: ["suite", "layers"],
        message: "Exactly one live source pin is allowed, and it must be the 291-file foundation.",
      });
    }
  });

export const regexLibraryManifestSchema = z
  .object({
    schema_version: z.literal("agng-regex-library-suite-registry-manifest-v1"),
    base_database_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
    provenance_note: z.string().trim().min(40),
    registries: z
      .array(
        z
          .object({
            registry_id: z.literal(LIBRARY_REGISTRY_ID),
            registry_version: z.literal(LIBRARY_REGISTRY_VERSION),
            filename: z.literal(LIBRARY_REGISTRY_FILENAME),
            sha256: z.literal(LIBRARY_REGISTRY_SHA256),
            bytes: z.literal(LIBRARY_REGISTRY_BYTES),
            foundation: z.literal(LIBRARY_FOUNDATION_KIND),
            foundation_file_count: z.literal(LIBRARY_FOUNDATION_FILE_COUNT),
            archived_history: z.literal(LIBRARY_ARCHIVE_ID),
            archived_predecessor: z.literal(LIBRARY_PREDECESSOR_ARCHIVE_ID),
            default_enabled: z.literal(true),
          })
          .strict(),
      )
      .length(1),
  })
  .strict();

export const regexArchiveCatalogSchema = z
  .object({
    schema_version: z.literal("agng-c01-c18-archived-contract-v1"),
    archive_id: z.literal(LIBRARY_ARCHIVE_ID),
    archive_version: z.literal(LIBRARY_ARCHIVE_VERSION),
    status: z.literal(LIBRARY_ARCHIVE_STATUS),
    archived_on: z.literal("2026-08-19"),
    authorization: authorizationSchema,
    register_discipline: registerDisciplineSchema,
    former_live_contract: z
      .object({
        contract_id: z.literal(AUDITED_CORPUS_CONTRACT_ID),
        source_count: z.literal(18),
        includes_c18_notgod_v5: z.literal(true),
        c18_filename: z.literal(C18_NOTGOD_V5_FILENAME),
        c18_source_sha256: z.literal(C18_NOTGOD_V5_SOURCE_SHA256),
        composition: nonEmptyString,
      })
      .strict(),
    compiled_layer_identities: z
      .array(
        z
          .object({
            role: z.literal("archived_history_compiled_vocabulary"),
            live_source_pin: z.literal(false),
            kind: nonEmptyString,
            id: nonEmptyString,
            version: nonEmptyString,
            path: nonEmptyString,
            archive_copy: nonEmptyString.optional(),
            sha256: checksumSchema,
            bytes: z.number().int().positive(),
          })
          .strict(),
      )
      .min(3),
    sources: z.array(archivedSourceSchema).length(18),
    original_artifact_locations: z.record(z.string(), nonEmptyString),
    preservation_note: nonEmptyString,
  })
  .strict();

export const regexArchiveManifestSchema = z
  .object({
    schema_version: z.literal("agng-c01-c18-archive-manifest-v1"),
    archive_id: z.literal(LIBRARY_ARCHIVE_ID),
    archive_version: z.literal(LIBRARY_ARCHIVE_VERSION),
    status: z.literal(LIBRARY_ARCHIVE_STATUS),
    archived_on: z.literal("2026-08-19"),
    catalog: z
      .object({
        filename: z.literal(LIBRARY_ARCHIVE_CATALOG_FILENAME),
        sha256: z.literal(LIBRARY_ARCHIVE_CATALOG_SHA256),
        bytes: z.literal(LIBRARY_ARCHIVE_CATALOG_BYTES),
        source_count: z.literal(18),
        includes_c18_notgod_v5: z.literal(true),
      })
      .strict(),
    snapshots: z
      .array(
        z
          .object({
            filename: z.literal("notgod-v5-c18-extension.v1.json"),
            sha256: z.literal(SOURCE_BOUNDARY_EXTENSION_SHA256),
            bytes: z.literal(1_631),
            role: z.literal("byte_identical_c18_extension_snapshot"),
          })
          .strict(),
      )
      .length(1),
  })
  .strict();

export type RegexLibraryRegistry = z.infer<typeof regexLibraryRegistrySchema>;
export type RegexLibraryManifest = z.infer<typeof regexLibraryManifestSchema>;
export type RegexArchiveCatalog = z.infer<typeof regexArchiveCatalogSchema>;

export interface LoadedRegexLibraryRegistry {
  registry: RegexLibraryRegistry;
  checksum: string;
  path: string;
  archivePath: string;
  predecessorArchivePath: string;
  sourceArchive: ReturnType<typeof loadSourceArchiveContract>;
}

export function findRegexLibraryDirectory(baseDatabasePath: string): string {
  return join(dirname(baseDatabasePath), "library");
}

export function findRegexArchiveDirectory(baseDatabasePath: string): string {
  return join(dirname(baseDatabasePath), "archive", "c01-c18");
}

export function findRegexPredecessorArchiveDirectory(baseDatabasePath: string): string {
  return join(dirname(baseDatabasePath), "archive", LIBRARY_PREDECESSOR_ARCHIVE_ID);
}

function readChecksummedJson(path: string, expectedSha: string, expectedBytes: number): Buffer {
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== expectedSha || bytes.byteLength !== expectedBytes) {
    throw new Error(
      `Integrity mismatch for ${path}: expected ${expectedSha}/${expectedBytes}, received ${checksum}/${bytes.byteLength}.`,
    );
  }
  return bytes;
}

export function loadRegexArchiveCatalog(baseDatabasePath: string): RegexArchiveCatalog {
  const directory = findRegexArchiveDirectory(baseDatabasePath);
  const manifest = regexArchiveManifestSchema.parse(
    JSON.parse(readFileSync(join(directory, "manifest.json"), "utf8")) as unknown,
  );
  const catalogBytes = readChecksummedJson(
    join(directory, manifest.catalog.filename),
    LIBRARY_ARCHIVE_CATALOG_SHA256,
    LIBRARY_ARCHIVE_CATALOG_BYTES,
  );
  const snapshot = manifest.snapshots[0]!;
  readChecksummedJson(join(directory, snapshot.filename), snapshot.sha256, snapshot.bytes);
  return regexArchiveCatalogSchema.parse(JSON.parse(catalogBytes.toString("utf8")) as unknown);
}

export function loadRegexLibrarySuiteRegistry(
  baseDatabasePath?: string,
): LoadedRegexLibraryRegistry {
  const start = baseDatabasePath ?? loadOntologyDatabase().path;
  const directory = findRegexLibraryDirectory(start);
  const manifest = regexLibraryManifestSchema.parse(
    JSON.parse(readFileSync(join(directory, LIBRARY_MANIFEST_FILENAME), "utf8")) as unknown,
  );
  const entry = manifest.registries[0]!;
  const path = join(directory, entry.filename);
  const bytes = readChecksummedJson(path, LIBRARY_REGISTRY_SHA256, LIBRARY_REGISTRY_BYTES);
  const registry = regexLibraryRegistrySchema.parse(JSON.parse(bytes.toString("utf8")) as unknown);
  const archive = loadRegexArchiveCatalog(start);
  if (archive.archive_id !== registry.archived_history.archive_id) {
    throw new Error("Library archived-history pointer does not match the C01–C18 archive catalog.");
  }
  const predecessorArchivePath = findRegexPredecessorArchiveDirectory(start);
  const predecessor = registry.archived_predecessors[0]!;
  readChecksummedJson(
    join(predecessorArchivePath, "SUITE_REGISTRY_V1_ARCHIVED_CONTRACT.v1.json"),
    predecessor.catalog_sha256,
    predecessor.catalog_bytes,
  );
  readChecksummedJson(
    join(predecessorArchivePath, "AGNG_REGEX_LIBRARY_SUITE_REGISTRY.v1.json"),
    predecessor.former_registry_sha256,
    predecessor.former_registry_bytes,
  );
  // The derivation canon governs every artifact derived from this registry, so it is
  // re-checksummed on load: a drifted canon fails closed instead of silently relaxing.
  readChecksummedJson(
    join(dirname(start), "canon", "EDGAR_REGISTRY_DERIVATION_CANON.v1.json"),
    registry.derivation_canon.sha256,
    registry.derivation_canon.bytes,
  );
  // Additive Owner amendment: keep the original registry/canon bytes pinned, but expose
  // and reverify the current shared source identity without reading the source archive.
  const sourceArchive = loadSourceArchiveContract(start);
  return {
    registry,
    checksum: LIBRARY_REGISTRY_SHA256,
    path,
    archivePath: findRegexArchiveDirectory(start),
    predecessorArchivePath,
    sourceArchive,
  };
}
