import { sha256 } from "@agng/shared";

export interface RetrievalCacheIdentity {
  tenantId: string;
  corpusRootId: string;
  documentRevisions: readonly { documentId: string; revision: string }[];
  query: string;
  ontologyChecksum: string;
  ontologyOverlayChecksums?: readonly string[];
  retrievalConfiguration: unknown;
  modelToolConfiguration: unknown;
}

export function retrievalCacheKey(identity: RetrievalCacheIdentity): string {
  const stable = {
    tenantId: identity.tenantId,
    corpusRootId: identity.corpusRootId,
    documentRevisions: [...identity.documentRevisions].sort((left, right) =>
      `${left.documentId}:${left.revision}`.localeCompare(`${right.documentId}:${right.revision}`),
    ),
    query: identity.query.normalize("NFC").trim(),
    ontologyChecksum: identity.ontologyChecksum,
    ontologyOverlayChecksums: [...(identity.ontologyOverlayChecksums ?? [])].sort(),
    retrievalConfiguration: identity.retrievalConfiguration,
    modelToolConfiguration: identity.modelToolConfiguration,
  };
  return `retrieval:${identity.tenantId}:${sha256(JSON.stringify(stable))}`;
}
