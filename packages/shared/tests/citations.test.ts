import { describe, expect, it } from "vitest";

import { formatCitation, sha256, validateCitationMarkers, type Citation } from "../src/index.js";

const citation: Citation = {
  id: "citation_passage_1",
  passageId: "passage_1",
  document: {
    tenantId: "tenant_demo",
    corpusRootId: "root_demo",
    documentId: "document_demo",
    dropboxFileId: "id:ontology",
    dropboxRevision: "a1b2c3",
    displayPath: "/Corpus/Ontology.txt",
    sourceChecksum: "a".repeat(64),
    normalizedChecksum: "b".repeat(64),
    extension: ".txt",
  },
  locator: { heading: "Canonical naming rule", lineStart: 31, lineEnd: 34 },
  excerpt: "The standard axiomatic name is • AntiGod_:_NotGod •.",
  passageHash: sha256("The standard axiomatic name is • AntiGod_:_NotGod •."),
};

describe("citations", () => {
  it("serializes only locators the source actually provides", () => {
    expect(formatCitation(citation)).toBe(
      "[Source: /Corpus/Ontology.txt · Dropbox rev a1b2c3 · “Canonical naming rule” · lines 31–34]",
    );
  });

  it("rejects unknown and unselected citation markers", () => {
    const validation = validateCitationMarkers(
      "Claim [CIT:citation_passage_1] another [CIT:invented]",
      [citation],
      new Set(),
    );
    expect(validation.valid).toBe(false);
    expect(validation.errors).toEqual([
      "Citation citation_passage_1 references an unauthorized revision.",
      "Unknown citation marker: invented",
    ]);
  });
});
