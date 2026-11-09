import { sha256, type Citation, type DocumentIdentity } from "@agng/shared";

import { documentRevisionKey } from "../src/filters.js";
import type { SourceBoundary } from "../src/types.js";

export function documentFixture(overrides: Partial<DocumentIdentity> = {}): DocumentIdentity {
  return {
    tenantId: "tenant_demo",
    corpusRootId: "corpus_demo",
    documentId: "document_one",
    dropboxFileId: "id:dropbox-one",
    dropboxRevision: "rev-one",
    displayPath: "/Corpus/One.md",
    sourceChecksum: "a".repeat(64),
    normalizedChecksum: "b".repeat(64),
    extension: ".md",
    ...overrides,
  };
}

export function citationFixture(
  id: string,
  excerpt: string,
  document: DocumentIdentity = documentFixture(),
): Citation {
  return {
    id,
    passageId: `passage_${id}`,
    document,
    locator: { heading: "Naming", lineStart: 1, lineEnd: 3 },
    excerpt,
    passageHash: sha256(excerpt),
  };
}

export function boundaryFixture(
  mappings: Array<{ documentId: string; dropboxRevision?: string; openaiFileId: string }> = [
    { documentId: "document_one", dropboxRevision: "rev-one", openaiFileId: "file_one" },
  ],
): SourceBoundary {
  return {
    tenantId: "tenant_demo",
    corpusRootId: "corpus_demo",
    vectorStoreId: "vs_demo",
    selectedDocumentIds: mappings.map((mapping) => mapping.documentId),
    authorizedFiles: mappings.map((mapping) => ({
      ...mapping,
      dropboxRevision:
        mapping.dropboxRevision ?? (mapping.documentId === "document_one" ? "rev-one" : "rev-two"),
    })),
  };
}

export function attributesFixture(documentId = "document_one") {
  const dropboxRevision = documentId === "document_one" ? "rev-one" : "rev-two";
  return {
    tenant_id: "tenant_demo",
    corpus_root_id: "corpus_demo",
    document_id: documentId,
    dropbox_revision: dropboxRevision,
    document_revision_key: documentRevisionKey(documentId, dropboxRevision),
    extension: ".md",
    ingestion_version: "normalize-v1",
  };
}
