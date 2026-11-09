import { describe, expect, it } from "vitest";

import { sha256, type DocumentIdentity } from "@agng/shared";

import {
  annotateContextualStatus,
  CorpusRetriever,
  independentEvidenceWeight,
  resolveDocumentCandidates,
  retrievalCacheKey,
  searchDocuments,
  type PassageInput,
  type SearchableDocument,
} from "../src/index.js";

const identity = (documentId: string, path: string): DocumentIdentity => ({
  tenantId: "tenant_a",
  corpusRootId: "root_a",
  documentId,
  dropboxFileId: `id:${documentId}`,
  dropboxRevision: "rev_1",
  displayPath: path,
  sourceChecksum: "a".repeat(64),
  normalizedChecksum: "b".repeat(64),
  extension: ".txt",
});

const documents: SearchableDocument[] = [
  {
    identity: identity("doc_1", "/A/Guide.txt"),
    filename: "Guide.txt",
    normalizedPath: "/A/Guide.txt",
    modifiedAt: "2026-07-01T00:00:00.000Z",
    tombstoned: false,
  },
  {
    identity: identity("doc_2", "/B/Guide.txt"),
    filename: "Guide.txt",
    normalizedPath: "/B/Guide.txt",
    modifiedAt: "2026-07-02T00:00:00.000Z",
    tombstoned: false,
  },
];

const passage = (documentId: string, text: string, rank = 1): PassageInput => ({
  id: `passage_${documentId}_${rank}`,
  document: identity(documentId, `/Corpus/${documentId}.txt`),
  locator: { lineStart: rank, lineEnd: rank },
  excerpt: text,
  excerptHash: sha256(text),
  rank,
  explanation: "test retrieval",
});

describe("exact source resolution", () => {
  it("supports exact identifier, metadata filters, and deterministic order", () => {
    const result = searchDocuments(documents, { query: "guide", pathPrefix: "/B" });
    expect(result.map((candidate) => candidate.document.identity.documentId)).toEqual(["doc_2"]);
    expect(searchDocuments(documents, { query: "", dropboxFileId: "id:doc_1" })).toHaveLength(1);
  });

  it("requires disambiguation for duplicate names", () => {
    const resolution = resolveDocumentCandidates(documents, "Guide.txt");
    expect(resolution.status).toBe("ambiguous");
    expect(resolution.candidates).toHaveLength(2);
  });
});

describe("hybrid corpus retrieval", () => {
  it("accepts selected passages from each explicitly authorized corpus root", async () => {
    const secondRoot = {
      ...passage("doc_2", "selected from the second root"),
      document: {
        ...identity("doc_2", "/Other/doc_2.txt"),
        corpusRootId: "root_b",
      },
    };
    const retriever = new CorpusRetriever(
      { searchPassages: async () => [] },
      { searchPassages: async () => [] },
      { search: async () => [passage("doc_1", "first root"), secondRoot] },
    );
    const result = await retriever.retrieve({
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      corpusRootIds: ["root_a", "root_b"],
      selectedDocumentIds: ["doc_1", "doc_2"],
      query: "selected",
      maxResults: 10,
      scoreThreshold: 0,
      metadata: { query: "selected" },
      regexScope: "recommended_high_specificity_alternation",
      regexCategories: [],
      maxPerDocument: 4,
    });
    expect(result.passages.map((item) => item.document.corpusRootId).sort()).toEqual([
      "root_a",
      "root_b",
    ]);
  });

  it("hard-filters every stream to selected tenant, corpus, and documents", async () => {
    const retriever = new CorpusRetriever(
      { searchPassages: async () => [passage("doc_1", "selected exact")] },
      { searchPassages: async () => [passage("doc_2", "unselected regex")] },
      { search: async () => [passage("doc_1", "selected semantic"), passage("doc_2", "leak")] },
    );
    const result = await retriever.retrieve({
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      selectedDocumentIds: ["doc_1"],
      query: "canonical name",
      maxResults: 10,
      scoreThreshold: 0.2,
      metadata: { query: "canonical" },
      regexScope: "recommended_high_specificity_alternation",
      regexCategories: [],
      maxPerDocument: 4,
    });
    expect(result.passages.every((item) => item.document.documentId === "doc_1")).toBe(true);
    expect(result.contributors).toEqual({ exact: 1, regex: 0, semantic: 1 });
  });

  it("does not strongly boost ambiguous unanchored regex hits", async () => {
    const weak = {
      ...passage("doc_1", "field"),
      regexContributions: [
        {
          canonicalTerm: "field",
          surfaceForm: "field",
          category: "topology_relation_and_change",
          scope: "recommended_high_specificity_alternation",
          relationship: "canonical" as const,
          ambiguous: true,
          anchored: false,
        },
      ],
    };
    const strong = passage("doc_1", "semantic support", 2);
    const retriever = new CorpusRetriever(
      { searchPassages: async () => [] },
      { searchPassages: async () => [weak] },
      { search: async () => [strong] },
    );
    const result = await retriever.retrieve({
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      selectedDocumentIds: ["doc_1"],
      query: "support",
      maxResults: 10,
      scoreThreshold: 0,
      metadata: { query: "" },
      regexScope: "recommended_high_specificity_alternation",
      regexCategories: [],
      maxPerDocument: 4,
    });
    expect(result.passages).toHaveLength(2);
    expect(result.passages[0]?.signals[0]?.mode).toBe("regex");
  });

  it("applies optional posture and modality filters after the hard source boundary", async () => {
    const disclaimer = {
      ...passage("doc_1", "I have zero evidence of anything paranormal."),
      contextualAnnotation: annotateContextualStatus({
        text: "I have zero evidence of anything paranormal.",
      }),
    };
    const hypothetical = {
      ...passage("doc_1", "Supposing there was a para-real world.", 2),
      contextualAnnotation: annotateContextualStatus({
        text: "Supposing there was a para-real world.",
      }),
    };
    const retriever = new CorpusRetriever(
      { searchPassages: async () => [] },
      { searchPassages: async () => [disclaimer, hypothetical] },
      { search: async () => [] },
    );
    const result = await retriever.retrieve({
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      selectedDocumentIds: ["doc_1"],
      query: "paranormal",
      maxResults: 10,
      scoreThreshold: 0,
      metadata: { query: "" },
      regexScope: "recommended_high_specificity_alternation",
      regexCategories: [],
      sourcePostureFilters: ["negated_or_disclaimed"],
      modalityPolarityFilters: ["negative"],
      maxPerDocument: 4,
    });
    expect(result.passages.map((item) => item.excerpt)).toEqual([
      "I have zero evidence of anything paranormal.",
    ]);
    expect(result.contextualAnnotations[result.passages[0]!.id]?.sourcePostures).toContain(
      "negated_or_disclaimed",
    );
  });

  it("uses a bounded transition signal to prefer observable change plus an organizer", async () => {
    const plain = passage("doc_1", "Attention and field modulation are listed.", 1);
    const transition = {
      ...passage("doc_1", "Attention narrowed as the field modulation changed.", 2),
      transitionContributions: [
        {
          pattern: "attention_transition",
          observable: "narrowed",
          organizingConcept: "field modulation",
          evidenceSpan: "Attention narrowed as the field modulation changed.",
        },
      ],
    };
    const retriever = new CorpusRetriever(
      { searchPassages: async () => [] },
      { searchPassages: async () => [] },
      { search: async () => [plain, transition] },
    );
    const result = await retriever.retrieve({
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      selectedDocumentIds: ["doc_1"],
      query: "attention",
      maxResults: 10,
      scoreThreshold: 0,
      metadata: { query: "" },
      regexScope: "recommended_high_specificity_alternation",
      regexCategories: [],
      maxPerDocument: 4,
    });
    expect(result.passages[0]?.excerpt).toContain("narrowed");
    expect(result.passages[0]?.transitionContributions[0]?.organizingConcept).toBe(
      "field modulation",
    );
  });

  it("deweights content-equivalent sources before ranking independent evidence", async () => {
    const duplicate = {
      ...passage("doc_1", "Byte-identical C12/C13 content", 1),
      independentEvidenceWeight: 0.5,
    };
    const independent = passage("doc_2", "Independent source content", 2);
    const retriever = new CorpusRetriever(
      { searchPassages: async () => [] },
      { searchPassages: async () => [] },
      { search: async () => [duplicate, independent] },
    );
    const result = await retriever.retrieve({
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      selectedDocumentIds: ["doc_1", "doc_2"],
      query: "content",
      maxResults: 10,
      scoreThreshold: 0,
      metadata: { query: "" },
      regexScope: "recommended_high_specificity_alternation",
      regexCategories: [],
      maxPerDocument: 4,
    });
    expect(independentEvidenceWeight(duplicate)).toBe(0.5);
    expect(result.passages.map((item) => item.document.documentId)).toEqual(["doc_2", "doc_1"]);
  });

  it("builds cache keys that cannot cross tenants or source revisions", () => {
    const base = {
      tenantId: "tenant_a",
      corpusRootId: "root_a",
      documentRevisions: [{ documentId: "doc_1", revision: "rev_1" }],
      query: "name",
      ontologyChecksum: "a".repeat(64),
      retrievalConfiguration: { threshold: 0.2 },
      modelToolConfiguration: { model: "test" },
    };
    expect(retrievalCacheKey(base)).not.toBe(retrievalCacheKey({ ...base, tenantId: "tenant_b" }));
    expect(retrievalCacheKey(base)).not.toBe(
      retrievalCacheKey({
        ...base,
        documentRevisions: [{ documentId: "doc_1", revision: "rev_2" }],
      }),
    );
  });
});
