import { describe, expect, it } from "vitest";

import {
  loadDefaultTerminologyComponents,
  loadOntologyDatabase,
  type LoadedCorpus17Correction,
  type LoadedSeedTerminology,
} from "@agng/regex-ontology";

import {
  buildCorpus17InstallRows,
  buildCorrectionRecordRows,
  buildSeedInstallRows,
} from "../src/install-terminology.js";

describe("seed terminology installation mapping", () => {
  it("accounts for every audited concept, sense, surface, and relation exactly once", () => {
    const base = loadOntologyDatabase();
    const seed = loadDefaultTerminologyComponents(base.path).find(
      (component): component is LoadedSeedTerminology => component.kind === "seed_terminology",
    );
    expect(seed).toBeDefined();
    const rows = buildSeedInstallRows(seed as LoadedSeedTerminology);

    expect(rows.concepts).toHaveLength(1131);
    expect(rows.senses).toHaveLength(1147);
    expect(rows.surfaces).toHaveLength(1392);
    expect(rows.relations).toHaveLength(25);
    expect(new Set(rows.concepts.map((row) => row.stableConceptId)).size).toBe(1131);
    expect(new Set(rows.senses.map((row) => row.stableSenseId)).size).toBe(1147);
    expect(new Set(rows.surfaces.map((row) => row.stableSurfaceId)).size).toBe(1392);
    expect(new Set(rows.relations.map((row) => row.stableRelationId)).size).toBe(25);
  });

  it("normalizes the undeclared seed posture without changing source text", () => {
    const base = loadOntologyDatabase();
    const seed = loadDefaultTerminologyComponents(base.path)[0] as LoadedSeedTerminology;
    const rows = buildSeedInstallRows(seed);
    expect(rows.senses.some((row) => row.sourcePostures.includes("phenomenological_report"))).toBe(
      true,
    );
    expect(
      rows.senses.some((row) =>
        row.sourcePostures.includes("phenomenological_report_or_description"),
      ),
    ).toBe(false);
    expect(
      seed.artifact.authoritative_terms.filter((term) =>
        term.default_source_postures.includes("phenomenological_report_or_description"),
      ),
    ).toHaveLength(73);
  });
});

describe("Corpus-17 correction installation mapping", () => {
  const base = loadOntologyDatabase();
  const components = loadDefaultTerminologyComponents(base.path);
  const seed = components.find(
    (component): component is LoadedSeedTerminology => component.kind === "seed_terminology",
  )!;
  const correction = components.find(
    (component): component is LoadedCorpus17Correction => component.kind === "critical_correction",
  )!;
  const rows = buildCorpus17InstallRows(components, correction, seed);

  it("accounts for every audited correction record exactly once", () => {
    const records = buildCorrectionRecordRows(correction);
    expect(records).toHaveLength(345);
    expect(new Set(records.map((record) => record.stableRecordId)).size).toBe(345);
    expect(
      records.filter(
        (record) => record.section === "developmental_sense_ledger.tranche_c_conflicts",
      ),
    ).toHaveLength(9);
    expect(rows.correctionRecords).toEqual(records);
  });

  it("installs stable graph endpoints, source evidence, and no generic arrow causality", () => {
    const conceptIds = new Set(rows.concepts.map((concept) => concept.stableConceptId));
    expect(rows.relations).toHaveLength(207);
    expect(
      rows.relations.every(
        (relation) =>
          relation.sourceRef.startsWith("concept:") &&
          relation.targetRef.startsWith("concept:") &&
          conceptIds.has(relation.sourceRef.slice("concept:".length)) &&
          conceptIds.has(relation.targetRef.slice("concept:".length)),
      ),
    ).toBe(true);
    expect(
      rows.relations.filter((relation) => relation.predicate === "blocked_alias"),
    ).toHaveLength(17);
    expect(
      rows.relations.some((relation) => relation.predicate === "precedes_or_transforms_to"),
    ).toBe(false);
    expect(
      rows.relations.filter(
        (relation) =>
          relation.predicate === "analogical_translation" &&
          typeof relation.metadata === "object" &&
          relation.metadata !== null &&
          "rawClause" in relation.metadata,
      ),
    ).toHaveLength(35);
    expect(rows.evidence).toHaveLength(166);
    expect(rows.evidence.every((item) => item.evidenceOnly)).toBe(true);

    const allowedRelationPredicates = new Set([
      "analogical_translation",
      "blocked_alias",
      "corrective_response_or_demotion",
      "not_identical_to",
      "operational_sequence",
      "register_mediation",
      "same_concept_identity_as",
    ]);
    expect(
      rows.relations.every((relation) => allowedRelationPredicates.has(relation.predicate)),
    ).toBe(true);
  });

  it("retains all rhizomic structures and raw clauses without synonym collapse", () => {
    expect(rows.hyperedges).toHaveLength(166);
    expect(rows.hyperedges.filter((edge) => edge.predicate === "rhizomic_hyperedge")).toHaveLength(
      128,
    );
    expect(
      rows.hyperedges.filter((edge) => edge.predicate === "unparsed_relation_clause"),
    ).toHaveLength(17);
    expect(rows.hyperedges.filter((edge) => edge.runtimeExpandable)).toHaveLength(149);
    const allowedHyperedgePredicates = new Set([
      "architectonic_correspondence",
      "operational_sequence",
      "reciprocal_tension",
      "rhizomic_hyperedge",
      "risk_progression",
      "threshold_crossing",
      "unparsed_relation_clause",
    ]);
    expect(rows.hyperedges.every((edge) => allowedHyperedgePredicates.has(edge.predicate))).toBe(
      true,
    );
    expect(
      rows.hyperedges
        .filter((edge) => edge.predicate === "rhizomic_hyperedge")
        .every((edge) =>
          edge.endpointRefs.every((endpoint) => conceptIds(rows).has(String(endpoint))),
        ),
    ).toBe(true);
  });

  it("keeps merged identities source-versioned and uses only controlled sense dimensions", () => {
    const field = rows.concepts.find((concept) => concept.canonicalTerm === "Field Custody")!;
    const fortune = rows.concepts.find(
      (concept) => concept.canonicalTerm === "Fortune Past-Telling",
    )!;
    expect(
      rows.senses.filter((sense) => sense.stableConceptId === field.stableConceptId).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      rows.senses.filter((sense) => sense.stableConceptId === fortune.stableConceptId).length,
    ).toBeGreaterThanOrEqual(2);
    expect(
      rows.senses.some((sense) =>
        sense.sourcePostures.includes("phenomenological_report_or_description"),
      ),
    ).toBe(false);
    expect(rows.senses.some((sense) => sense.authorityRank === "source_audited")).toBe(false);
    expect(rows.senses.some((sense) => sense.scale === "relationally_local")).toBe(false);
    const fieldModulation = rows.concepts.filter(
      (concept) => concept.canonicalTerm === "field modulation",
    );
    expect(fieldModulation).toHaveLength(1);
    expect(fieldModulation[0]?.stableConceptId).toMatch(/^[a-f0-9]{64}#\/terms\/0$/u);
    expect(fieldModulation[0]?.foreignStableRef).toMatch(/^overlay:field-modulation:/u);
    const sourceLocalConcept = rows.concepts.find(
      (concept) => concept.canonicalTerm === "Empty-Thumb Signification",
    );
    const sourceLocal = rows.senses.find(
      (sense) => sense.stableConceptId === sourceLocalConcept?.stableConceptId,
    );
    expect(sourceLocal).toMatchObject({
      authorityRank: "source_local_provisional",
      sourcePostures: ["phenomenological_report"],
    });
  });
});

function conceptIds(rows: ReturnType<typeof buildCorpus17InstallRows>): Set<string> {
  return new Set(rows.concepts.map((concept) => concept.stableConceptId));
}
