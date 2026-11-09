import { describe, expect, it } from "vitest";

import {
  createArtifactFilename,
  createProvenanceManifest,
  provenancePathForArtifact,
  serializeProvenanceManifest,
} from "../src/provenance.js";
import {
  buildDeterministicSynthesisPlan,
  buildSynthesisPrompt,
  SYNTHESIS_PROMPT_VERSION,
  SYNTHESIS_RECIPES,
  validateSynthesisPlan,
} from "../src/synthesis.js";
import {
  provenanceManifestSchema,
  synthesisInputSchema,
  type ProvenanceInput,
  type SynthesisInput,
} from "../src/types.js";
import { MockAiAdapter } from "../src/mock-adapter.js";
import { citationFixture, documentFixture } from "./fixtures.js";

function synthesisInput(): SynthesisInput {
  const source = documentFixture();
  return {
    runId: "run_synthesis_001",
    tenantId: "tenant_demo",
    workspaceId: "workspace_demo",
    corpusRootId: "corpus_demo",
    recipe: "synthetic_architecture",
    goal: "Create a source-grounded synthetic architecture.",
    outline: [],
    sources: [source],
    evidence: [citationFixture("citation_one", "The monad relates archive and trace.")],
    regexScope: "recommended_high_specificity_alternation",
    regexCategories: ["archive_trace"],
  };
}

describe("synthesis recipes and provenance", () => {
  it("implements all seven first-class recipes", () => {
    const recipeIds = Object.keys(SYNTHESIS_RECIPES) as Array<SynthesisInput["recipe"]>;
    expect(recipeIds.sort()).toEqual(
      [
        "chronology",
        "comprehensive_synthesis",
        "contradiction_variant_map",
        "cross_document_comparison",
        "custom_synthesis",
        "glossary",
        "synthetic_architecture",
      ].sort(),
    );
    for (const recipe of recipeIds) {
      const input = {
        ...synthesisInput(),
        recipe,
        outline: recipe === "custom_synthesis" ? ["User frame", "User findings"] : [],
      };
      const definition = SYNTHESIS_RECIPES[recipe];
      const requiredSections =
        input.outline.length > 0 ? input.outline : definition.defaultSections;
      const recipePlan = buildDeterministicSynthesisPlan(input);
      const recipePrompt = buildSynthesisPrompt(input);
      expect(recipePlan.sections.map((section) => section.title)).toEqual(requiredSections);
      for (const section of requiredSections) expect(recipePrompt).toContain(section);
      for (const requirement of definition.requirements)
        expect(recipePrompt).toContain(requirement);
      expect(() =>
        validateSynthesisPlan({ ...recipePlan, sections: recipePlan.sections.slice(1) }, input),
      ).toThrow(/omitted required section/iu);
    }
    const plan = buildDeterministicSynthesisPlan(synthesisInput());
    expect(plan.sections[0]?.title).toBe("Methodology and contextual status");
    expect(plan.sections.map((section) => section.title)).toContain(
      "Canonical operators and naming",
    );
    expect(plan.sections.map((section) => section.title)).toContain(
      "Relationally local field modulation and availability",
    );
    expect(plan.sections.map((section) => section.title)).toContain("Operational hygiene");
    expect(plan.guardrails.join(" ")).toMatch(/regex hits as lexical occurrence/iu);
    expect(plan.guardrails.join(" ")).toMatch(/signifier occurrence, source posture/iu);
    const prompt = buildSynthesisPrompt(synthesisInput());
    expect(prompt).toContain("Recipe contract:");
    expect(prompt).toContain("Canonical operators and naming");
    expect(prompt).toContain("Operational hygiene");
    expect(prompt).toContain("field modulation as the preferred primitive analytical object");
    expect(prompt).toContain("external assertion is never external verification");
    expect(prompt).toContain(
      "monad -> nodal capacity -> mode of nodalization -> observed field modulation",
    );
    expect(prompt).toContain("attention -> salience -> charge -> resonance -> action only as");
    expect(prompt.indexOf("Relationally local field modulation")).toBeLessThan(
      prompt.indexOf("speculative entity language"),
    );
  });

  it("produces a calibrated Synthetic Architecture methodology section in mock mode", async () => {
    const input = synthesisInput();
    const adapter = new MockAiAdapter({ now: () => new Date("2026-07-13T12:00:00.000Z") });
    const draft = await adapter.draftSynthesis({
      input,
      plan: buildDeterministicSynthesisPlan(input),
    });
    expect(draft.value.bodyMarkdown).toContain("## Methodology and contextual status");
    expect(draft.value.bodyMarkdown).toContain(
      "separates signifier occurrence, source posture, and truth-neutral analysis",
    );
    expect(draft.value.bodyMarkdown).toContain(
      "Field modulation is used here as an analytical organization at a relationally local scale",
    );
    expect(draft.value.bodyMarkdown).toContain(
      "Contextual status describes how a passage speaks; it does not verify or refute a referent.",
    );
  });

  it("rejects real-model plans that omit recipe-mandated sections", () => {
    const input = synthesisInput();
    const plan = buildDeterministicSynthesisPlan(input);
    expect(() =>
      validateSynthesisPlan(
        {
          ...plan,
          sections: plan.sections.filter((section) => section.title !== "Operational hygiene"),
        },
        input,
      ),
    ).toThrow(/omitted required section: Operational hygiene/iu);
  });

  it("rejects cross-tenant and non-frozen evidence at the synthesis schema boundary", () => {
    const input = synthesisInput();
    expect(() =>
      synthesisInputSchema.parse({
        ...input,
        evidence: [
          citationFixture(
            "citation_wrong_revision",
            "A passage from a different revision.",
            documentFixture({ dropboxRevision: "rev-stale" }),
          ),
        ],
      }),
    ).toThrow(/does not match the frozen source dropboxRevision/iu);
    expect(() =>
      synthesisInputSchema.parse({
        ...input,
        sources: [documentFixture({ tenantId: "tenant_other" })],
      }),
    ).toThrow(/different tenant/iu);
  });

  it("supports exact frozen sources from multiple explicitly authorized corpus roots", () => {
    const input = synthesisInput();
    const secondSource = documentFixture({
      corpusRootId: "corpus_second",
      documentId: "document_two",
      dropboxFileId: "id:dropbox-two",
      dropboxRevision: "rev-two",
      displayPath: "/Second/Two.md",
      sourceChecksum: "e".repeat(64),
      normalizedChecksum: "f".repeat(64),
    });
    const multiRoot = {
      ...input,
      corpusRootIds: ["corpus_demo", "corpus_second"],
      sources: [...input.sources, secondSource],
      evidence: [
        ...input.evidence,
        citationFixture("citation_two", "A second-root source passage.", secondSource),
      ],
    };
    expect(synthesisInputSchema.parse(multiRoot).sources).toHaveLength(2);
    expect(() =>
      synthesisInputSchema.parse({ ...multiRoot, corpusRootIds: ["corpus_demo"] }),
    ).toThrow(/unauthorized corpus root/iu);
    expect(
      synthesisInputSchema.parse({ ...multiRoot, corpusRootIds: undefined }).sources,
    ).toHaveLength(2);
  });

  it("creates collision-resistant artifact and adjacent manifest names", () => {
    const filename = createArtifactFilename({
      title: "Synthetic Architecture: AG:NG",
      runId: "run_synthesis_001",
      generatedAt: new Date("2026-07-13T12:00:00.000Z"),
    });
    expect(filename).toBe("2026-07-13__synthetic-architecture-ag-ng__nthesis001.md");
    expect(provenancePathForArtifact(`/Output/${filename}`)).toBe(
      `/Output/${filename}.provenance.json`,
    );
  });

  it("builds a deterministic reconstructable manifest and rejects stale passages", () => {
    const input = synthesisInput();
    const plan = buildDeterministicSynthesisPlan(input);
    const base: ProvenanceInput = {
      runId: input.runId,
      tenantRef: input.tenantId,
      workspaceRef: input.workspaceId,
      corpusRootRef: input.corpusRootId,
      outputPath: "/Output/synthesis.md",
      outputDropboxRevision: "output-rev-one",
      artifactMarkdown: "# Artifact\n",
      model: "gpt-5.6-terra",
      usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
      vectorStoreId: "vs_demo",
      retrievalConfiguration: {
        tuning: {
          maxResults: 20,
          scoreThreshold: 0.15,
          ranker: "auto",
          embeddingWeight: 0.6,
          textWeight: 0.4,
        },
        maxPerDocument: 5,
        regexScope: "recommended_high_specificity_alternation",
        categories: ["archive_trace"],
      },
      passages: [
        {
          citationId: "citation_one",
          passageId: "passage_citation_one",
          documentId: "document_one",
          dropboxFileId: "id:dropbox-one",
          dropboxRevision: "rev-one",
          displayPath: "/Corpus/One.md",
          locator: { lineStart: 1, lineEnd: 3 },
          passageHash: "c".repeat(64),
          retrievalSignals: [{ mode: "semantic" as const, rank: 1, explanation: "file_search" }],
          openaiFileId: "file_one",
          vectorStoreId: "vs_demo",
        },
      ],
      regexDatabaseSha256: "d".repeat(64),
      calibrationOverlaySha256: "e".repeat(64),
      calibrationOverlayVersion: "field-modulation.v1",
      ontologyRuntimeSha256: "f".repeat(64),
      ontologyComponents: [
        {
          kind: "base",
          id: "immutable-regex-database",
          version: "2026-07-13",
          sha256: "d".repeat(64),
        },
        {
          kind: "calibration",
          id: "field-modulation",
          version: "1.0.0",
          sha256: "e".repeat(64),
        },
        {
          kind: "seed_terminology",
          id: "agng-seed-corpus-terminology-v1",
          version: "1.0.0",
          sha256: "a".repeat(64),
        },
        {
          kind: "critical_correction",
          id: "agng-corpus17-critical-correction-v1",
          version: "1.0.0",
          sha256: "9".repeat(64),
        },
      ],
      contextualAnnotationVersion: "contextual-status.v1",
      contextualAnnotationMethods: ["rule-derived", "model-derived"],
      selectedSourcePostureFilters: ["phenomenological_report", "negated_or_disclaimed"],
      selectedModalityFilters: ["affirmative", "negative"],
      queryExpansionProfile: "field-modulation.v1",
      regexScopes: ["recommended_high_specificity_alternation"],
      regexCategories: ["archive_trace"],
      sources: input.sources,
      recipe: input.recipe,
      plan,
      synthesisSettings: {
        preserveVariants: true,
        model: { reasoning: { effort: "medium" }, maxOutputTokens: 16_000 },
        retrieval: {
          tuning: {
            maxResults: 20,
            scoreThreshold: 0.15,
            ranker: "auto",
            embeddingWeight: 0.6,
            textWeight: 0.4,
          },
          maxPerDocument: 5,
          regexScope: "recommended_high_specificity_alternation",
          categories: ["archive_trace"],
        },
      },
      promptVersion: SYNTHESIS_PROMPT_VERSION,
      applicationVersion: "0.1.0",
      createdAt: "2026-07-13T12:00:00.000Z",
      approvedAt: "2026-07-13T12:01:00.000Z",
      writtenAt: "2026-07-13T12:02:00.000Z",
      phase7: {
        artifact: { kind: "synthesis", title: "Artifact", coverageMode: "focused" },
        readingProtocol: {
          id: "agng-corpus18-reading-protocol-v2",
          version: "2.0.0",
          sha256: "8".repeat(64),
        },
        corpus17BindingSha256: "7".repeat(64),
        readingPlanSha256: "6".repeat(64),
        evidencePacketSha256: "5".repeat(64),
        evidenceContentFingerprint: "4".repeat(64),
        methodTrace: {
          conceptIds: ["concept_one"],
          senseIds: ["sense_one"],
          relationIds: ["relation_one"],
          hyperedgeIds: [],
          recursionIds: [],
          coverage: [],
          validationIssueCodes: [],
          repairCount: 0,
        },
        approval: {
          runId: input.runId,
          approvedByUserRef: "user_owner",
          approvedAt: "2026-07-13T12:01:00.000Z",
        },
      },
    };
    const manifest = createProvenanceManifest(base);
    expect(manifest.schemaVersion).toBe("agng-provenance-v2");
    expect(manifest.output.artifactSha256).toHaveLength(64);
    expect(manifest.synthesis.plan).toEqual(plan);
    expect(manifest.synthesis.settings).toEqual(base.synthesisSettings);
    expect(manifest.retrieval.configuration).toEqual(base.retrievalConfiguration);
    expect(manifest.model.configuration).toEqual(
      (base.synthesisSettings as { model: Record<string, unknown> }).model,
    );
    expect(manifest.regex.baseDatabaseSha256).toBe(base.regexDatabaseSha256);
    expect(manifest.ontology?.runtimeSha256).toBe(base.ontologyRuntimeSha256);
    expect(manifest.ontology?.components).toHaveLength(4);
    expect(manifest.phase7).toEqual(base.phase7);
    expect(manifest.calibration).toEqual({
      overlay: {
        sha256: base.calibrationOverlaySha256,
        version: base.calibrationOverlayVersion,
      },
      contextualAnnotation: {
        version: base.contextualAnnotationVersion,
        methods: ["model-derived", "rule-derived"],
      },
      selectedFilters: {
        sourcePostures: ["negated_or_disclaimed", "phenomenological_report"],
        modalities: ["affirmative", "negative"],
      },
      queryExpansionProfile: "field-modulation.v1",
    });
    expect(serializeProvenanceManifest(manifest)).toBe(serializeProvenanceManifest(manifest));
    expect(() =>
      createProvenanceManifest({
        ...base,
        synthesisSettings: {
          ...base.synthesisSettings,
          retrieval: { tuning: { maxResults: 10 } },
        },
      }),
    ).toThrow(/must reproduce the actual retrieval configuration/iu);
    expect(() =>
      createProvenanceManifest({
        ...base,
        passages: [{ ...base.passages[0]!, dropboxRevision: "stale-revision" }],
      }),
    ).toThrow(/outside the frozen synthesis revisions/iu);

    const legacyManifest = structuredClone(manifest) as unknown as Record<string, unknown>;
    legacyManifest.schemaVersion = "agng-provenance-v1";
    delete legacyManifest.calibration;
    const legacyRetrieval = legacyManifest.retrieval as Record<string, unknown>;
    delete legacyRetrieval.vectorStoreIds;
    const legacyRegex = legacyManifest.regex as Record<string, unknown>;
    legacyRegex.databaseSha256 = legacyRegex.baseDatabaseSha256;
    delete legacyRegex.baseDatabaseSha256;
    expect(() => provenanceManifestSchema.parse(legacyManifest)).not.toThrow();
  });
});
