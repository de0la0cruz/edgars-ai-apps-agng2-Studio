import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  AUDITED_CORPUS_CONTRACT_ID,
  AUDITED_CORPUS_SOURCE_COUNT,
  FIELD_MODULATION_OVERLAY_SHA256,
  ONTOLOGY_DATABASE_SHA256,
  RegexOntology,
  CORPUS17_CORRECTION_COMPONENT_ID,
  CORPUS17_CORRECTION_BYTES,
  CORPUS17_CORRECTION_SHA256,
  SOURCE_BOUNDARY_EXTENSION_SHA256,
  auditedCorpusSourceContract,
  corpus17BlockedAliasEdges,
  corpus17Completeness,
  isBlockedAlias,
  SEED_TERMINOLOGY_BYTES,
  SEED_TERMINOLOGY_COMPONENT_ID,
  SEED_TERMINOLOGY_SHA256,
  loadDefaultTerminologyComponents,
  loadOntologyDatabase,
  loadSourceBoundaryExtension,
  resolveFieldModulationIdentity,
  terminologyLexicalTerms,
} from "../src/index.js";

const loadedBase = loadOntologyDatabase();
const context = { documentId: "doc-seed", revisionId: "rev-seed" };

describe("audited seed terminology component", () => {
  it("loads the exact versioned artifact and dependency identity", () => {
    const seed = loadDefaultTerminologyComponents(loadedBase.path).find(
      (component) => component.kind === "seed_terminology",
    );
    expect(seed?.kind).toBe("seed_terminology");
    expect(seed?.entry.component_id).toBe(SEED_TERMINOLOGY_COMPONENT_ID);
    expect(seed?.checksum).toBe(SEED_TERMINOLOGY_SHA256);
    expect(seed?.bytes).toBe(SEED_TERMINOLOGY_BYTES);
    expect(seed?.artifact.authoritative_terms).toHaveLength(1131);
    expect(seed?.artifact.source_named_surfaces).toHaveLength(2215);
    expect(seed?.entry.depends_on).toContain(
      `overlay:field-modulation:1.0.0:${FIELD_MODULATION_OVERLAY_SHA256}`,
    );
  });

  it("preserves immutable base bytes and composes the seed exactly once", () => {
    const ontology = new RegexOntology(loadedBase);
    expect(sha256(readFileSync(loadedBase.path))).toBe(ONTOLOGY_DATABASE_SHA256);
    expect(ontology.terminologyComponentIdentities).toEqual([
      expect.objectContaining({
        id: SEED_TERMINOLOGY_COMPONENT_ID,
        checksum: SEED_TERMINOLOGY_SHA256,
      }),
      expect.objectContaining({
        id: CORPUS17_CORRECTION_COMPONENT_ID,
        checksum: CORPUS17_CORRECTION_SHA256,
      }),
    ]);
    expect(ontology.componentChecksums).toEqual([
      ONTOLOGY_DATABASE_SHA256,
      FIELD_MODULATION_OVERLAY_SHA256,
      SEED_TERMINOLOGY_SHA256,
      CORPUS17_CORRECTION_SHA256,
      "639f0204d6c9019d9536a553fa7f3ff383f660b2253f1d085bcbc0bfd31c47fa",
    ]);
    expect(ontology.sourceFolderChecksums).toEqual([
      "639f0204d6c9019d9536a553fa7f3ff383f660b2253f1d085bcbc0bfd31c47fa",
    ]);
  });

  it("applies the correction identity to a seed concept with controlled dash variants", () => {
    const ontology = new RegexOntology(loadedBase);
    const [match] = ontology.match("Fortune–Past–Telling remains source-versioned.", context);
    expect(match).toEqual(
      expect.objectContaining({
        canonicalTerm: "Fortune-Past-Telling",
        matchedSurfaceForm: "Fortune–Past–Telling",
        origin: "critical_correction",
        componentId: CORPUS17_CORRECTION_COMPONENT_ID,
        stableConceptId: "corpus17-v1__fortune-past-telling__627df981557e",
      }),
    );
  });

  it("applies the exact single-token risk repair to an explicit base merge", () => {
    const ontology = new RegexOntology(loadedBase);
    const matches = ontology.match("AntiGod is a historical component name.", context);
    const match = matches.find((candidate) => candidate.matchedSurfaceForm === "AntiGod");
    expect(match).toEqual(
      expect.objectContaining({
        canonicalTerm: "AntiGod",
        origin: "corpus_database",
        componentId: CORPUS17_CORRECTION_COMPONENT_ID,
        matchRanking: "low_without_anchor",
        anchored: false,
      }),
    );
  });

  it("keeps regex metacharacters literal and supports disabling only the seed layer", () => {
    const ontology = new RegexOntology(loadedBase);
    const literal = ontology.match("Am I Yelling?", {
      ...context,
      scope: "comprehensive_named_phrases_alternation",
    });
    const nearMiss = ontology.match("Am I Yellingx", {
      ...context,
      scope: "comprehensive_named_phrases_alternation",
    });
    expect(literal.some((match) => match.canonicalTerm === "Am I Yelling?")).toBe(true);
    expect(nearMiss.some((match) => match.canonicalTerm === "Am I Yelling?")).toBe(false);

    const withoutSeed = new RegexOntology(loadedBase, { terminologyComponents: [] });
    expect(withoutSeed.terminologyComponents).toHaveLength(0);
    expect(withoutSeed.runtimeChecksum).not.toBe(ontology.runtimeChecksum);
  });
});

describe("Corpus-17 critical correction", () => {
  const components = loadDefaultTerminologyComponents(loadedBase.path);
  const correction = components.find((component) => component.kind === "critical_correction");

  it("validates the exact correction, supporting evidence, and completeness contract", () => {
    expect(correction?.checksum).toBe(CORPUS17_CORRECTION_SHA256);
    expect(correction?.bytes).toBe(CORPUS17_CORRECTION_BYTES);
    expect(correction?.supporting.map((artifact) => artifact.key)).toEqual([
      "rhizomic_crosslinks",
      "explicit_relation_graph",
      "document_overlap",
    ]);
    expect(correction && corpus17Completeness(correction.artifact)).toEqual({
      identityRepairs: 3,
      blockedAliases: 17,
      schemaRepairs: 8,
      roleRepairs: 4,
      essentialTerms: 119,
      developmentalRecords: 42,
      relationRecords: 107,
      recursionArchitectures: 7,
      recallOnly: 8,
      constrained: 5,
    });
    expect(correction?.artifact.corpus_contract).toMatchObject({
      source_identities: 17,
      word_count_all_identities: 842164,
      word_count_unique_text: 816409,
      reading_chunks: 81,
    });
    const duplicateSources = correction?.artifact.corpus_contract.sources.filter((source) =>
      ["C12", "C13"].includes(String(source.corpus_id)),
    );
    expect(duplicateSources).toHaveLength(2);
    expect(new Set(duplicateSources?.map((source) => source.analysis_sha256))).toEqual(
      new Set(["820defa2b04b277a81e0a848e4fa0f4662744e868bd2e569a9cdceb028f652b9"]),
    );
    const overlap = correction?.supporting.find(
      (artifact) => artifact.key === "document_overlap",
    )?.artifact;
    expect(overlap).toMatchObject({
      exact_duplicate_pairs: [
        expect.objectContaining({
          left: "C12",
          right: "C13",
          exact_normalized_duplicate: true,
        }),
      ],
    });
  });

  it("keeps identity merges and the protected/protective split executable", () => {
    const ontology = new RegexOntology(loadedBase);
    const broad = "comprehensive_named_phrases_alternation" as const;
    const field = ontology.match("Field Custody and Field-Custody", {
      ...context,
      scope: broad,
    });
    expect(new Set(field.map((match) => match.stableConceptId))).toEqual(
      new Set(["corpus17-v1__field-custody__4764c9740ad2"]),
    );
    const protectedObject = ontology.match("Protected Element", { ...context, scope: broad })[0];
    const protectiveRole = ontology.match("Protective Element", { ...context, scope: broad })[0];
    expect(protectedObject?.stableConceptId).not.toBe(protectiveRole?.stableConceptId);
  });

  it("enforces all blocked aliases without preventing comparative matching", () => {
    expect(corpus17BlockedAliasEdges(components)).toHaveLength(17);
    expect(isBlockedAlias(components, "Introjection", "Outrojection")).toBe(true);
    expect(isBlockedAlias(components, "Topologicratics", "topologics")).toBe(true);
    const ontology = new RegexOntology(loadedBase);
    const matches = ontology.match("Introjection differs from Outrojection.", {
      ...context,
      scope: "comprehensive_named_phrases_alternation",
    });
    expect(matches.some((match) => match.matchedSurfaceForm === "Introjection")).toBe(true);
    expect(matches.some((match) => match.matchedSurfaceForm === "Outrojection")).toBe(true);
    expect(new Set(matches.map((match) => match.stableConceptId)).size).toBe(2);
  });

  it("applies the 86 anchoring repairs, 41 category unions, and four role repairs", () => {
    const lexical = terminologyLexicalTerms(components);
    const antiGod = lexical.find((term) => term.canonicalTerm === "AntiGod");
    expect(antiGod).toMatchObject({ ranking: "low_without_anchor", requiresAnchor: true });
    expect(antiGod?.categories).toContain("system_names_and_operators");
    const livingContext = lexical.find((term) => term.canonicalTerm === "Living Context");
    expect(livingContext?.roles).toEqual(
      expect.arrayContaining(["protected_unit", "context_condition"]),
    );
    for (const name of ["Mode", "Mood", "Node", "Situation", "Token"]) {
      expect(lexical.find((term) => term.canonicalTerm === name)?.roles).not.toContain(
        "protected_unit",
      );
    }
    expect(
      lexical.find((term) => term.canonicalTerm === "Differential Topologicratics"),
    ).toMatchObject({
      categories: expect.arrayContaining(["discipline_and_method"]),
      roles: expect.arrayContaining(["framework_operator", "source_defined_extension"]),
    });
    expect(lexical.find((term) => term.canonicalTerm === "Topologicracy")).toMatchObject({
      categories: expect.arrayContaining(["system_names_and_operators", "discipline_and_method"]),
      roles: expect.arrayContaining([
        "framework_operator",
        "relational_operator",
        "social_operator",
      ]),
    });
  });

  it("keeps adjudicated near-names separate and source-aware", () => {
    const ontology = new RegexOntology(loadedBase);
    const broad = "comprehensive_named_phrases_alternation" as const;
    const operationMatches = ontology.match("Notalization differs from Nodalization.", {
      ...context,
      scope: broad,
    });
    const notalization = operationMatches.find(
      (match) => match.canonicalTerm.toLocaleLowerCase("en-US") === "notalization",
    );
    const nodalization = operationMatches.find(
      (match) => match.canonicalTerm.toLocaleLowerCase("en-US") === "nodalization",
    );
    expect(notalization?.stableConceptId).toMatch(/^corpus17-v1__/u);
    expect(nodalization?.stableConceptId).toMatch(
      new RegExp(`^${ONTOLOGY_DATABASE_SHA256}#/categories/`, "u"),
    );
    expect(notalization?.stableConceptId).not.toBe(nodalization?.stableConceptId);

    const theoryMatches = ontology.match(
      "Transcendent Encryption Theory is not Transcendental Encryption Theory.",
      { ...context, scope: broad },
    );
    const transcendent = theoryMatches.find(
      (match) => match.canonicalTerm === "Transcendent Encryption Theory",
    );
    const transcendental = theoryMatches.find(
      (match) => match.canonicalTerm === "Transcendental Encryption Theory",
    );
    expect(transcendent?.stableConceptId).toBeTruthy();
    expect(transcendental?.stableConceptId).toBeTruthy();
    expect(transcendent?.stableConceptId).not.toBe(transcendental?.stableConceptId);
  });

  it("repairs the malformed post-PhD key while retaining its exact source surface", () => {
    const lexical = terminologyLexicalTerms(components);
    const syllabus = lexical.find((term) =>
      term.canonicalTerm.includes("Post-PhD Research Syllabus"),
    );
    expect(syllabus).toMatchObject({
      canonicalTerm: "🧧Differential Topologicratics (Post-PhD Research Syllabus)",
      component: expect.objectContaining({ id: CORPUS17_CORRECTION_COMPONENT_ID }),
    });
    expect(syllabus?.surfaces).toContain(
      "🧧Differential Topologicratics (Post-PhD Research Syllabus)",
    );
    expect(syllabus?.canonicalTerm.endsWith(")")).toBe(true);
    const matches = new RegexOntology(loadedBase).match(syllabus!.canonicalTerm, {
      ...context,
      scope: "comprehensive_named_phrases_alternation",
    });
    expect(matches.some((match) => match.matchedSurfaceForm === syllabus?.canonicalTerm)).toBe(
      true,
    );
  });

  it("promotes all 13 formal minimal-event components to exact normal rank", () => {
    if (!correction) throw new Error("Correction fixture missing.");
    const lexical = terminologyLexicalTerms(components);
    const formalTerms =
      correction.artifact.essential_term_updates.formal_minimal_event_components_to_normal_rank;
    expect(formalTerms).toHaveLength(13);
    for (const name of formalTerms) {
      expect(lexical.find((term) => term.canonicalTerm === name)).toMatchObject({
        ranking: "normal",
        origin: "critical_correction",
        component: expect.objectContaining({ id: CORPUS17_CORRECTION_COMPONENT_ID }),
      });
    }
  });

  it("reuses the checksum-plus-pointer field-modulation identity at exact normal rank", () => {
    const ontology = new RegexOntology(loadedBase);
    const match = ontology.match("field modulation", context)[0];
    expect(match).toMatchObject({
      canonicalTerm: "field modulation",
      stableConceptId: `${FIELD_MODULATION_OVERLAY_SHA256}#/terms/0`,
      componentId: CORPUS17_CORRECTION_COMPONENT_ID,
      matchRanking: "normal",
    });
  });

  it("fails field dependency resolution before writes and covers every identity branch", () => {
    expect(() => resolveFieldModulationIdentity(undefined)).toThrow(/dependency is absent/iu);
    expect(() =>
      resolveFieldModulationIdentity({
        overlayId: "field-modulation",
        overlayVersion: "1.0.0",
        checksum: "0".repeat(64),
      }),
    ).toThrow(/unidentifiable|checksum-mismatched/iu);

    const existing = resolveFieldModulationIdentity({
      overlayId: "field-modulation",
      overlayVersion: "1.0.0",
      checksum: FIELD_MODULATION_OVERLAY_SHA256,
      candidates: [
        {
          canonicalTerm: "field modulation",
          stableConceptId: "overlay-owned-field-concept",
        },
      ],
    });
    expect(existing).toEqual({
      stableConceptId: "overlay-owned-field-concept",
      strategy: "existing_stable_id",
    });

    const pointer = resolveFieldModulationIdentity({
      overlayId: "field-modulation",
      overlayVersion: "1.0.0",
      checksum: FIELD_MODULATION_OVERLAY_SHA256,
      candidates: [{ canonicalTerm: "field modulation", jsonPointer: "/terms/0" }],
    });
    expect(pointer).toEqual({
      stableConceptId: `${FIELD_MODULATION_OVERLAY_SHA256}#/terms/0`,
      strategy: "checksum_json_pointer",
    });

    const absentConcept = resolveFieldModulationIdentity({
      overlayId: "field-modulation",
      overlayVersion: "1.0.0",
      checksum: FIELD_MODULATION_OVERLAY_SHA256,
      candidates: [],
    });
    expect(absentConcept).toMatchObject({
      stableConceptId: expect.stringMatching(/^corpus17-v1__field-modulation__/u),
      strategy: "correction_layer",
    });
    expect(() =>
      resolveFieldModulationIdentity({
        overlayId: "field-modulation",
        overlayVersion: "1.0.0",
        checksum: FIELD_MODULATION_OVERLAY_SHA256,
        candidates: [
          { canonicalTerm: "field modulation", jsonPointer: "/terms/0" },
          { canonicalTerm: "Field Modulation", jsonPointer: "/terms/1" },
        ],
      }),
    ).toThrow(/ambiguous/iu);
  });

  it("disables and restores only the correction identity deterministically", () => {
    const enabled = new RegexOntology(loadedBase);
    const seedOnlyComponents = components.filter(
      (component) => component.kind !== "critical_correction",
    );
    const disabled = new RegexOntology(loadedBase, { terminologyComponents: seedOnlyComponents });
    const restored = new RegexOntology(loadedBase);
    expect(disabled.runtimeChecksum).not.toBe(enabled.runtimeChecksum);
    expect(restored.runtimeChecksum).toBe(enabled.runtimeChecksum);
    const phrase = "Atmosphere Must Not Write Conduct";
    expect(
      enabled.match(phrase, context).some((match) => match.origin === "critical_correction"),
    ).toBe(true);
    expect(
      disabled.match(phrase, context).some((match) => match.origin === "critical_correction"),
    ).toBe(false);
  });

  it("fails dependency preflight when the field overlay or seed prerequisite is absent", () => {
    expect(() => new RegexOntology(loadedBase, { overlays: [] })).toThrow(
      /dependency is unavailable.*field-modulation/iu,
    );
    const correctionOnly = components.filter(
      (component) => component.kind === "critical_correction",
    );
    expect(() => new RegexOntology(loadedBase, { terminologyComponents: correctionOnly })).toThrow(
      /dependency is unavailable.*agng-seed-corpus-terminology/iu,
    );
  });

  it("keeps every Cxx line locator within the source ledger bounds", () => {
    if (!correction) throw new Error("Correction fixture missing.");
    const lineBounds = new Map(
      correction.artifact.corpus_contract.sources.map((source) => [
        String(source.corpus_id),
        Number(source.unicode_logical_line_count),
      ]),
    );
    for (const locator of collectLocatorStrings(correction.artifact)) {
      const match = /^(C\d{2}):L(\d+)(?:-L?(\d+))?$/u.exec(locator);
      if (!match) continue;
      const maximum = lineBounds.get(match[1] ?? "") ?? 0;
      expect(Number(match[2])).toBeGreaterThan(0);
      expect(Number(match[3] ?? match[2])).toBeLessThanOrEqual(maximum);
    }
  });
});

describe("owner-authorized Corpus-18 source-boundary extension", () => {
  it("preserves C01-C17 and appends the exact NotGod v5 identity as C18", () => {
    const extension = loadSourceBoundaryExtension();
    const sources = auditedCorpusSourceContract();

    expect(extension.checksum).toBe(SOURCE_BOUNDARY_EXTENSION_SHA256);
    expect(extension.extension.base_contract).toMatchObject({
      contract_id: "audited-corpus17-v1",
      source_count: 17,
      preserve_immutable: true,
    });
    expect(extension.extension.extended_contract).toMatchObject({
      contract_id: AUDITED_CORPUS_CONTRACT_ID,
      source_count: AUDITED_CORPUS_SOURCE_COUNT,
    });
    expect(sources).toHaveLength(AUDITED_CORPUS_SOURCE_COUNT);
    expect(sources.at(-1)).toMatchObject({
      corpus_id: "C18",
      filename: "NotGod v5.docx",
      source_sha256: "9c012801d5717227c639c310f822bb494a946be68a05d779813a3dfa414c0618",
      analysis_sha256: "7aee688de3f15fe4dbb9a29df41c31576c19a952f4199a411f61652ff12db4a9",
    });
  });
});

function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function collectLocatorStrings(value: unknown): string[] {
  if (typeof value === "string") return /^C\d{2}:L/u.test(value) ? [value] : [];
  if (Array.isArray(value)) return value.flatMap(collectLocatorStrings);
  if (typeof value === "object" && value !== null) {
    return Object.values(value as Record<string, unknown>).flatMap(collectLocatorStrings);
  }
  return [];
}
