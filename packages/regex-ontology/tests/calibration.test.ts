import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CALIBRATION_CANONICAL_TERMS,
  FIELD_MODULATION_OVERLAY_SHA256,
  ONTOLOGY_DATABASE_SHA256,
  REGEX_SCOPES,
  RegexOntology,
  calibrationOverlaySchema,
  findCalibrationDirectory,
  getCompiledOntologyCacheEntryCount,
  loadCalibrationManifest,
  loadCalibrationOverlay,
  loadDefaultCalibrationOverlays,
  loadOntologyDatabase,
} from "../src/index.js";

const BASE_ARTIFACT_CHECKSUMS = {
  "Phenomenological_Differential_Topologics_Regex_Database.json":
    "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9",
  "Phenomenological_Differential_Topologics_Regex_Guide.md":
    "c7730916ae1819045feb410a2172cb1280b8c5dd7f113a259b6655826936efcc",
  "Phenomenological_Differential_Topologics_Terms.txt":
    "673675af7ff6658ba350dacc3bde1d28917ba20a2df025db8d53926845d14607",
} as const;

const loadedBase = loadOntologyDatabase();
const calibrationDirectory = findCalibrationDirectory(loadedBase.path);
const loadedOverlays = loadDefaultCalibrationOverlays(loadedBase.path);
const ontology = new RegexOntology(loadedBase);
const context = { documentId: "document_calibration", revisionId: "revision_calibration" };

describe("field-modulation calibration overlay", () => {
  it("leaves every authoritative base artifact byte-identical", () => {
    const knowledgeDirectory = dirname(loadedBase.path);
    for (const [filename, expected] of Object.entries(BASE_ARTIFACT_CHECKSUMS)) {
      const checksum = createHash("sha256")
        .update(readFileSync(join(knowledgeDirectory, filename)))
        .digest("hex");
      expect(checksum, filename).toBe(expected);
    }
    expect(loadedBase.checksum).toBe(ONTOLOGY_DATABASE_SHA256);
    expect(loadedBase.database.counts.comprehensive_unique_terms).toBe(1996);
    expect(Object.keys(loadedBase.database.categories)).toHaveLength(14);
  });

  it("validates the separate manifest, checksum, provenance, and exact concept set", () => {
    const { manifest } = loadCalibrationManifest(calibrationDirectory);
    expect(manifest.overlays).toEqual([
      expect.objectContaining({
        overlay_id: "field-modulation",
        overlay_version: "1.0.0",
        origin: "calibration_addendum",
        sha256: FIELD_MODULATION_OVERLAY_SHA256,
      }),
    ]);
    expect(loadedOverlays).toHaveLength(1);
    expect(loadedOverlays[0]?.checksum).toBe(FIELD_MODULATION_OVERLAY_SHA256);
    expect(loadedOverlays[0]?.overlay.terms.map((term) => term.canonical_term)).toEqual(
      CALIBRATION_CANONICAL_TERMS,
    );
    for (const term of loadedOverlays[0]?.overlay.terms ?? []) {
      expect(term).toMatchObject({
        origin: "calibration_addendum",
        overlay_version: "1.0.0",
        specificity: "high",
      });
      expect(term.rationale.length).toBeGreaterThan(24);
      expect(term.categories.every((category) => ontology.categories.includes(category))).toBe(
        true,
      );
    }
  });

  it("matches overlay phrases through every base scope with distinct provenance", () => {
    for (const scope of REGEX_SCOPES) {
      const [match] = ontology.match("Observed field modulation followed withdrawal.", {
        ...context,
        scope,
      });
      expect(match).toMatchObject({
        canonicalTerm: "field modulation",
        matchedSurfaceForm: "field modulation",
        origin: "calibration_addendum",
        ontologyVersion: "1.0.0",
        overlayId: "field-modulation",
        overlayVersion: "1.0.0",
        overlayChecksum: FIELD_MODULATION_OVERLAY_SHA256,
        overlayRationale: expect.stringContaining("preferred analytical object"),
        specificity: "high",
        overlayBoostEligible: true,
      });
    }
  });

  it("supports conservative plural, inflection, Unicode whitespace, and dash variants", () => {
    const text =
      "Field–modulations and relational neighborhoods permit renodalized modes-of-nodalization.";
    const matches = ontology.match(text, context);
    expect(matches.map((match) => [match.canonicalTerm, match.matchedSurfaceForm])).toEqual([
      ["field modulation", "Field–modulations"],
      ["relational neighborhood", "relational neighborhoods"],
      ["renodalization", "renodalized"],
      ["mode of nodalization", "modes-of-nodalization"],
    ]);
    expect(matches.every((match) => match.origin === "calibration_addendum")).toBe(true);
  });

  it("prioritizes the longer calibrated expression over its contained phrase", () => {
    const matches = ontology.match(
      "A modulation of relational availability was described.",
      context,
    );
    expect(matches).toHaveLength(1);
    expect(matches[0]?.canonicalTerm).toBe("modulation of relational availability");
  });

  it("makes overlay concepts available through existing category filters only", () => {
    const [match] = ontology.match("An accessibility transition occurred.", {
      ...context,
      categories: ["phenomenology_attention_and_situation"],
    });
    expect(match).toMatchObject({
      canonicalTerm: "accessibility transition",
      category: "phenomenology_attention_and_situation",
      origin: "calibration_addendum",
    });
    expect(() =>
      ontology.match("field modulation", { ...context, categories: ["calibration"] }),
    ).toThrow("Unknown ontology category");
  });

  it("does not promote ambiguous component words into overlay matches", () => {
    const matches = ontology.match(
      "The field, availability, mode, trace, attention, memory, and threshold were listed.",
      { ...context, categories: ontology.categories },
    );
    expect(matches.some((match) => match.origin === "calibration_addendum")).toBe(false);
    const field = matches.find((match) => match.canonicalTerm === "field");
    expect(field).toMatchObject({
      origin: "corpus_database",
      ambiguous: true,
      anchored: false,
      overlayBoostEligible: false,
    });
  });

  it("keys the compiled cache by the base and enabled-overlay checksum set", () => {
    const enabledCount = getCompiledOntologyCacheEntryCount();
    const secondEnabled = new RegexOntology(loadedBase);
    expect(getCompiledOntologyCacheEntryCount()).toBe(enabledCount);
    expect(secondEnabled.compiledCacheKey).toBe(ontology.compiledCacheKey);
    expect(ontology.baseChecksum).toBe(ONTOLOGY_DATABASE_SHA256);
    expect(ontology.overlayChecksums).toEqual([FIELD_MODULATION_OVERLAY_SHA256]);
    expect(ontology.runtimeChecksum).not.toBe(ontology.baseChecksum);

    const withoutOverlay = new RegexOntology(loadedBase, {
      overlays: [],
      terminologyComponents: [],
    });
    expect(withoutOverlay.runtimeChecksum).not.toBe(ontology.runtimeChecksum);
    expect(
      withoutOverlay
        .match("field modulation", context)
        .some((match) => match.origin === "calibration_addendum"),
    ).toBe(false);
  });

  it("rejects checksum drift and generic-token additions", () => {
    const overlayPath = join(calibrationDirectory, "field-modulation.v1.json");
    expect(() => loadCalibrationOverlay(overlayPath, "0".repeat(64))).toThrow(
      "Calibration overlay checksum mismatch",
    );

    const unsafe = structuredClone(loadedOverlays[0]?.overlay);
    expect(unsafe).toBeDefined();
    if (!unsafe) return;
    unsafe.terms[0]?.surface_forms.push({ value: "field", relationship: "alias" });
    expect(calibrationOverlaySchema.safeParse(unsafe).success).toBe(false);
  });
});
