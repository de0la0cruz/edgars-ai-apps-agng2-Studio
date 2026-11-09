import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { z } from "zod";

import { ONTOLOGY_DATABASE_SHA256 } from "./loader.js";
import { REGEX_SCOPES } from "./schema.js";

export const FIELD_MODULATION_OVERLAY_FILENAME = "field-modulation.v1.json";
export const FIELD_MODULATION_OVERLAY_ID = "field-modulation";
export const FIELD_MODULATION_OVERLAY_VERSION = "1.0.0";
export const FIELD_MODULATION_OVERLAY_SHA256 =
  "dfca8ee43152842d121d5711e53412a5ac7e3fbf101093545f9ab1da63225457";
export const CALIBRATION_OVERLAY_MANIFEST_FILENAME = "manifest.json";

export const CALIBRATION_CANONICAL_TERMS = [
  "field modulation",
  "relational availability",
  "modulation of relational availability",
  "topology of availability",
  "changing topology of availability",
  "relationally local",
  "relational neighborhood",
  "mode of nodalization",
  "renodalization",
  "differential trace",
  "structural incompletion",
  "accessibility transition",
] as const;

const calibrationOriginSchema = z.literal("calibration_addendum");
const surfaceFormSchema = z
  .object({
    value: z.string().trim().min(2).max(160),
    relationship: z.enum(["canonical", "alias", "inflection"]),
  })
  .strict();

export const calibrationTermSchema = z
  .object({
    canonical_term: z.string().trim().min(2).max(160),
    surface_forms: z.array(surfaceFormSchema).min(1).max(24),
    categories: z.array(z.string().trim().min(1)).min(1).max(4),
    scopes: z.array(z.enum(REGEX_SCOPES)).length(REGEX_SCOPES.length),
    specificity: z.literal("high"),
    origin: calibrationOriginSchema,
    overlay_version: z.literal("1.0.0"),
    rationale: z.string().trim().min(24).max(500),
  })
  .strict()
  .superRefine((term, context) => {
    const canonical = normalizeCalibrationSurface(term.canonical_term);
    const canonicalForms = term.surface_forms.filter(
      (surface) =>
        surface.relationship === "canonical" &&
        normalizeCalibrationSurface(surface.value) === canonical,
    );
    if (canonicalForms.length !== 1) {
      context.addIssue({
        code: "custom",
        path: ["surface_forms"],
        message: "Each overlay term must declare its canonical form exactly once.",
      });
    }
    const normalizedSurfaces = term.surface_forms.map((surface) =>
      normalizeCalibrationSurface(surface.value),
    );
    if (new Set(normalizedSurfaces).size !== normalizedSurfaces.length) {
      context.addIssue({
        code: "custom",
        path: ["surface_forms"],
        message: "Overlay surface forms must be unique after Unicode normalization.",
      });
    }
    if (!sameSet(term.scopes, REGEX_SCOPES)) {
      context.addIssue({
        code: "custom",
        path: ["scopes"],
        message: "High-specificity calibration terms must participate in all four base scopes.",
      });
    }
  });

export const calibrationOverlaySchema = z
  .object({
    schema_version: z.literal("agng-calibration-overlay-v1"),
    overlay_id: z.literal("field-modulation"),
    overlay_version: z.literal("1.0.0"),
    origin: calibrationOriginSchema,
    created: z.literal("2026-07-14"),
    default_enabled: z.boolean(),
    base_database_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
    provenance_note: z.string().trim().min(40),
    surface_variant_policy: z
      .object({
        unicode_whitespace: z.literal(true),
        hyphen_and_unicode_dash_separators: z.literal(true),
        case_insensitive: z.literal(true),
        note: z.string().trim().min(20),
      })
      .strict(),
    terms: z.array(calibrationTermSchema).length(CALIBRATION_CANONICAL_TERMS.length),
  })
  .strict()
  .superRefine((overlay, context) => {
    const actual = overlay.terms.map((term) => term.canonical_term);
    if (!sameSet(actual, CALIBRATION_CANONICAL_TERMS)) {
      context.addIssue({
        code: "custom",
        path: ["terms"],
        message: "The overlay must contain exactly the twelve calibrated canonical concepts.",
      });
    }
    const surfaces = overlay.terms.flatMap((term) =>
      term.surface_forms.map((surface) => normalizeCalibrationSurface(surface.value)),
    );
    if (new Set(surfaces).size !== surfaces.length) {
      context.addIssue({
        code: "custom",
        path: ["terms"],
        message: "Surface forms must be unique across the calibration overlay.",
      });
    }
    const forbiddenGenericTokens = new Set([
      "field",
      "availability",
      "mode",
      "trace",
      "attention",
      "memory",
      "threshold",
    ]);
    for (const surface of surfaces) {
      if (forbiddenGenericTokens.has(surface)) {
        context.addIssue({
          code: "custom",
          path: ["terms"],
          message: `Ambiguous component token ${surface} cannot be an overlay surface form.`,
        });
      }
    }
  });

const calibrationManifestEntrySchema = z
  .object({
    overlay_id: z.literal("field-modulation"),
    overlay_version: z.literal("1.0.0"),
    origin: calibrationOriginSchema,
    filename: z.literal(FIELD_MODULATION_OVERLAY_FILENAME),
    sha256: z.literal(FIELD_MODULATION_OVERLAY_SHA256),
    default_enabled: z.boolean(),
  })
  .strict();

export const calibrationManifestSchema = z
  .object({
    schema_version: z.literal("agng-calibration-manifest-v1"),
    base_database_sha256: z.literal(ONTOLOGY_DATABASE_SHA256),
    provenance_note: z.string().trim().min(40),
    overlays: z.array(calibrationManifestEntrySchema).length(1),
  })
  .strict();

export type CalibrationOverlay = z.infer<typeof calibrationOverlaySchema>;
export type CalibrationTerm = z.infer<typeof calibrationTermSchema>;
export type CalibrationManifest = z.infer<typeof calibrationManifestSchema>;

export interface LoadedCalibrationOverlay {
  overlay: CalibrationOverlay;
  checksum: string;
  path: string;
}

export interface LoadedCalibrationManifest {
  manifest: CalibrationManifest;
  path: string;
}

export function findCalibrationDirectory(baseDatabasePath: string): string {
  return join(dirname(baseDatabasePath), "calibration");
}

export function loadCalibrationManifest(calibrationDirectory: string): LoadedCalibrationManifest {
  const path = join(calibrationDirectory, CALIBRATION_OVERLAY_MANIFEST_FILENAME);
  if (!existsSync(path)) throw new Error(`Calibration manifest not found: ${path}.`);
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return { manifest: calibrationManifestSchema.parse(parsed), path };
}

export function loadCalibrationOverlay(
  path: string,
  expectedChecksum = FIELD_MODULATION_OVERLAY_SHA256,
): LoadedCalibrationOverlay {
  const bytes = readFileSync(path);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  if (checksum !== expectedChecksum) {
    throw new Error(
      `Calibration overlay checksum mismatch: expected ${expectedChecksum}, received ${checksum}.`,
    );
  }
  const parsed: unknown = JSON.parse(bytes.toString("utf8"));
  return { overlay: calibrationOverlaySchema.parse(parsed), checksum, path };
}

export function loadDefaultCalibrationOverlays(
  baseDatabasePath: string,
): LoadedCalibrationOverlay[] {
  const directory = findCalibrationDirectory(baseDatabasePath);
  const { manifest } = loadCalibrationManifest(directory);
  return manifest.overlays
    .filter((entry) => entry.default_enabled)
    .map((entry) => {
      const loaded = loadCalibrationOverlay(join(directory, entry.filename), entry.sha256);
      if (
        loaded.overlay.overlay_id !== entry.overlay_id ||
        loaded.overlay.overlay_version !== entry.overlay_version ||
        loaded.overlay.origin !== entry.origin ||
        loaded.overlay.default_enabled !== entry.default_enabled
      ) {
        throw new Error(`Calibration manifest metadata mismatch for ${entry.filename}.`);
      }
      return loaded;
    });
}

export function normalizeCalibrationSurface(value: string): string {
  return value
    .normalize("NFKC")
    .replace(/[-‐‑‒–—]/gu, "-")
    .replace(/\s+/gu, " ")
    .trim()
    .toLocaleLowerCase("en-US");
}

function sameSet(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value) => right.includes(value));
}
