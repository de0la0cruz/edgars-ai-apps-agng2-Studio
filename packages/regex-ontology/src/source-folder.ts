import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { ONTOLOGY_DATABASE_SHA256 } from "./loader.js";
import { REGEX_SCOPES } from "./schema.js";

export const SOURCE_FOLDER_OVERLAY_FILENAME = "regex-source-291-calibration.v1.json";
export const SOURCE_FOLDER_OVERLAY_ID = "regex-source-291-calibration";
export const SOURCE_FOLDER_OVERLAY_VERSION = "2.0.0";
export const SOURCE_FOLDER_OVERLAY_SHA256 =
  "639f0204d6c9019d9536a553fa7f3ff383f660b2253f1d085bcbc0bfd31c47fa";
export const SOURCE_FOLDER_OVERLAY_BYTES = 181_206;
// Exact historical overlay membership; not a count or cap for today's shared archive.
export const SOURCE_FOLDER_FILE_COUNT = 291;
export const SOURCE_FOLDER_MANIFEST_FILENAME = "manifest.json";

const checksumSchema = z.string().regex(/^[a-f0-9]{64}$/u);
const nonEmptyString = z.string().trim().min(1);
// Filenames are byte-exact: one owner file starts with a space, so trimming would rewrite its identity.
const exactNonEmptyString = z.string().min(1);

const surfaceFormSchema = z
  .object({
    value: z.string().trim().min(2).max(160),
    relationship: z.enum(["canonical", "alias", "inflection"]),
  })
  .strict();

export const sourceFolderTermSchema = z
  .object({
    canonical_term: z.string().trim().min(2).max(160),
    surface_forms: z.array(surfaceFormSchema).min(1).max(24),
    categories: z.array(z.string().trim().min(1)).min(1).max(4),
    scopes: z.array(z.enum(REGEX_SCOPES)).length(REGEX_SCOPES.length),
    specificity: z.literal("high"),
    origin: z.literal("source_folder_calibration"),
    overlay_version: z.literal(SOURCE_FOLDER_OVERLAY_VERSION),
    match_policy: z
      .object({
        mode: z.enum(["high_specificity_phrase", "context_required"]),
        ranking: z.enum(["low", "low_without_anchor", "normal", "source_local"]),
        requires_system_anchor: z.boolean(),
      })
      .strict(),
    merge_into_existing: z.boolean(),
    rationale: z.string().trim().min(24).max(500),
    evidence: z.array(nonEmptyString).min(1),
    corpus_occurrences: z.number().int().positive().optional(),
    corpus_document_count: z.number().int().positive().optional(),
  })
  .strict()
  .superRefine((term, context) => {
    const surfaces = term.surface_forms.map((surface) =>
      normalizeSourceFolderSurface(surface.value),
    );
    if (new Set(surfaces).size !== surfaces.length) {
      context.addIssue({
        code: "custom",
        path: ["surface_forms"],
        message: "Overlay surface forms must be unique after Unicode normalization.",
      });
    }
    const canonicalForms = term.surface_forms.filter(
      (surface) => surface.relationship === "canonical",
    );
    if (term.merge_into_existing) {
      if (canonicalForms.length !== 0) {
        context.addIssue({
          code: "custom",
          path: ["surface_forms"],
          message: "Merge-into-existing terms add only new alias or inflection surfaces.",
        });
      }
    } else if (canonicalForms.length !== 1) {
      context.addIssue({
        code: "custom",
        path: ["surface_forms"],
        message: "Each overlay term must declare its canonical form exactly once.",
      });
    }
  });

const sourceIdentitySchema = z
  .object({
    filename: exactNonEmptyString,
    sha256: checksumSchema,
    bytes: z.number().int().positive(),
    unicode_logical_line_count: z.number().int().nonnegative(),
    word_count: z.number().int().nonnegative(),
    family: nonEmptyString,
    relation_to_audited_contract: nonEmptyString,
  })
  .strict();

export const sourceFolderCoverageSchema = z
  .object({
    measured_on: nonEmptyString,
    corpus: z
      .object({
        files: z.literal(SOURCE_FOLDER_FILE_COUNT),
        bytes: z.number().int().positive(),
        words: z.number().int().positive(),
        unicode_logical_lines: z.number().int().positive(),
      })
      .strict(),
    prior_registry_inputs: z
      .array(
        z
          .object({
            input: nonEmptyString,
            surfaces_contributed: z.number().int().positive(),
            path: nonEmptyString,
          })
          .strict(),
      )
      .min(2),
    composed_prior_surfaces: z.number().int().positive(),
    normalized_prior_terms: z.number().int().positive(),
    prior_terms_attested_in_corpus: z.number().int().positive(),
    high_specificity_terms_attested: z.number().int().positive(),
    total_prior_term_occurrences: z.number().int().positive(),
    high_specificity_occurrences: z.number().int().positive(),
    unattested_prior_terms: z.number().int().nonnegative(),
    terms_carried_forward_from_28_file_overlay: z.number().int().positive(),
    method: z.string().trim().min(40),
    top_attested_terms: z
      .array(
        z
          .object({
            term: nonEmptyString,
            occurrences: z.number().int().positive(),
            document_count: z.number().int().positive(),
            evidence: z.array(nonEmptyString).min(1),
          })
          .strict(),
      )
      .min(1),
    non_claim: z.string().trim().min(40),
  })
  .strict();

export const sourceFolderOverlaySchema = z
  .object({
    schema_version: z.literal("agng-source-folder-calibration-v1"),
    overlay_id: z.literal(SOURCE_FOLDER_OVERLAY_ID),
    overlay_version: z.literal(SOURCE_FOLDER_OVERLAY_VERSION),
    origin: z.literal("source_folder_calibration"),
    created: z.literal("2026-08-19"),
    default_enabled: z.boolean(),
    source_folder: z.literal("REGEX SOURCE"),
    file_count: z.literal(SOURCE_FOLDER_FILE_COUNT),
    base_database_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
    authorization: z
      .object({
        basis: z.literal("owner_direct_instruction"),
        authorized_on: nonEmptyString,
        instruction: nonEmptyString,
      })
      .strict(),
    register_discipline: z
      .object({
        category_regex_or_anchored_cooccurrence: z.literal(true),
        anchor_families: z.array(nonEmptyString).min(4),
        corpus_names_are_lexical_correspondences_not_truth_verdicts: z.literal(true),
        no_fifteenth_category: z.literal(true),
        no_generic_article_noun_promotion: z.literal(true),
      })
      .strict(),
    provenance_note: z.string().trim().min(40),
    surface_variant_policy: z
      .object({
        unicode_whitespace: z.literal(true),
        hyphen_and_unicode_dash_separators: z.literal(true),
        case_insensitive: z.literal(true),
        note: z.string().trim().min(20),
      })
      .strict(),
    sources: z.array(sourceIdentitySchema).length(SOURCE_FOLDER_FILE_COUNT),
    terms: z.array(sourceFolderTermSchema).min(1),
    criteria: z
      .array(
        z
          .object({
            id: nonEmptyString,
            statement: nonEmptyString,
            rationale: nonEmptyString,
          })
          .strict(),
      )
      .min(1),
    left_as_is: z
      .array(
        z
          .object({
            artifact: nonEmptyString,
            reason: nonEmptyString,
          })
          .strict(),
      )
      .min(1),
    coverage: sourceFolderCoverageSchema.optional(),
  })
  .strict()
  .superRefine((overlay, context) => {
    const names = overlay.sources.map((source) => source.filename);
    if (new Set(names).size !== names.length) {
      context.addIssue({
        code: "custom",
        path: ["sources"],
        message: "Source filenames must be unique.",
      });
    }
    const surfaces = overlay.terms.flatMap((term) =>
      term.surface_forms.map((surface) => normalizeSourceFolderSurface(surface.value)),
    );
    if (new Set(surfaces).size !== surfaces.length) {
      context.addIssue({
        code: "custom",
        path: ["terms"],
        message: "Surface forms must be unique across the source-folder overlay.",
      });
    }
    const forbidden = new Set(["field", "availability", "mode", "trace", "monad", "archive"]);
    for (const surface of surfaces) {
      if (forbidden.has(surface)) {
        context.addIssue({
          code: "custom",
          path: ["terms"],
          message: `Ambiguous component token ${surface} cannot be an overlay surface form.`,
        });
      }
    }
  });

const sourceFolderManifestEntrySchema = z
  .object({
    overlay_id: z.literal(SOURCE_FOLDER_OVERLAY_ID),
    overlay_version: z.literal(SOURCE_FOLDER_OVERLAY_VERSION),
    origin: z.literal("source_folder_calibration"),
    filename: z.literal(SOURCE_FOLDER_OVERLAY_FILENAME),
    sha256: z.literal(SOURCE_FOLDER_OVERLAY_SHA256),
    bytes: z.literal(SOURCE_FOLDER_OVERLAY_BYTES),
    file_count: z.literal(SOURCE_FOLDER_FILE_COUNT),
    default_enabled: z.boolean(),
  })
  .strict();

export const sourceFolderManifestSchema = z
  .object({
    schema_version: z.literal("agng-source-folder-calibration-manifest-v1"),
    base_database_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
    provenance_note: z.string().trim().min(40),
    overlays: z.array(sourceFolderManifestEntrySchema).length(1),
  })
  .strict();

export type SourceFolderOverlay = z.infer<typeof sourceFolderOverlaySchema>;
export type SourceFolderTerm = z.infer<typeof sourceFolderTermSchema>;
export type SourceFolderManifest = z.infer<typeof sourceFolderManifestSchema>;

export interface LoadedSourceFolderOverlay {
  overlay: SourceFolderOverlay;
  checksum: string;
  path: string;
}

export interface LoadedSourceFolderManifest {
  manifest: SourceFolderManifest;
  path: string;
}

export function normalizeSourceFolderSurface(value: string): string {
  return value.normalize("NFKC").replaceAll(/\s+/gu, " ").trim().toLocaleLowerCase();
}

export function findSourceFolderDirectory(baseDatabasePath: string): string {
  return join(dirname(baseDatabasePath), "source-folder");
}

export function loadSourceFolderManifest(directory: string): LoadedSourceFolderManifest {
  const path = join(directory, SOURCE_FOLDER_MANIFEST_FILENAME);
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return { manifest: sourceFolderManifestSchema.parse(parsed), path };
}

export function loadSourceFolderOverlay(
  directory: string,
  filename: string,
): LoadedSourceFolderOverlay {
  const path = join(directory, filename);
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (
    checksum !== SOURCE_FOLDER_OVERLAY_SHA256 ||
    bytes.byteLength !== SOURCE_FOLDER_OVERLAY_BYTES
  ) {
    throw new Error(
      `Source-folder overlay integrity mismatch: expected ${SOURCE_FOLDER_OVERLAY_SHA256}/${SOURCE_FOLDER_OVERLAY_BYTES}, received ${checksum}/${bytes.byteLength}.`,
    );
  }
  return {
    overlay: sourceFolderOverlaySchema.parse(JSON.parse(bytes.toString("utf8"))),
    checksum,
    path,
  };
}

export function loadDefaultSourceFolderOverlays(
  baseDatabasePath: string,
): LoadedSourceFolderOverlay[] {
  const directory = findSourceFolderDirectory(baseDatabasePath);
  if (!existsSync(join(directory, SOURCE_FOLDER_MANIFEST_FILENAME))) return [];
  const { manifest } = loadSourceFolderManifest(directory);
  return manifest.overlays
    .filter((entry) => entry.default_enabled)
    .map((entry) => loadSourceFolderOverlay(directory, entry.filename));
}
