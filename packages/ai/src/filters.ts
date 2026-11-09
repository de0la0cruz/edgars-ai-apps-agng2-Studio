import { sha256 } from "@agng/shared";

import { sourceBoundarySchema, type OpenAIFilter, type SourceBoundary } from "./types.js";

export const HOSTED_ATTRIBUTE_KEYS = {
  tenantId: "tenant_id",
  corpusRootId: "corpus_root_id",
  documentId: "document_id",
  dropboxRevision: "dropbox_revision",
  documentRevisionKey: "document_revision_key",
} as const;

export function documentRevisionKey(documentId: string, dropboxRevision: string): string {
  return sha256(`${documentId}\u0000${dropboxRevision}`);
}

export function buildAuthorizedFileFilter(input: SourceBoundary): OpenAIFilter {
  const boundary = sourceBoundarySchema.parse(input);
  const versionKeys = boundary.authorizedFiles
    .map((file) => documentRevisionKey(file.documentId, file.dropboxRevision))
    .sort();
  const exactRevisionFilter: OpenAIFilter =
    versionKeys.length === 1
      ? {
          type: "eq",
          key: HOSTED_ATTRIBUTE_KEYS.documentRevisionKey,
          value: versionKeys[0] ?? "",
        }
      : {
          type: "in",
          key: HOSTED_ATTRIBUTE_KEYS.documentRevisionKey,
          value: versionKeys,
        };
  const corpusRoots = [...new Set(boundary.corpusRootIds ?? [boundary.corpusRootId])].sort();
  const corpusRootFilter: OpenAIFilter =
    corpusRoots.length === 1
      ? {
          type: "eq",
          key: HOSTED_ATTRIBUTE_KEYS.corpusRootId,
          value: corpusRoots[0] ?? boundary.corpusRootId,
        }
      : {
          type: "in",
          key: HOSTED_ATTRIBUTE_KEYS.corpusRootId,
          value: corpusRoots,
        };

  return {
    type: "and",
    filters: [
      {
        type: "eq",
        key: HOSTED_ATTRIBUTE_KEYS.tenantId,
        value: boundary.tenantId,
      },
      corpusRootFilter,
      exactRevisionFilter,
    ],
  };
}

export function isAuthorizedHostedResult(
  result: {
    openaiFileId: string;
    attributes: Readonly<Record<string, string | number | boolean>>;
  },
  input: SourceBoundary,
): boolean {
  const boundary = sourceBoundarySchema.parse(input);
  const mapping = boundary.authorizedFiles.find(
    (file) => file.openaiFileId === result.openaiFileId,
  );
  if (!mapping) return false;
  const expectedRootId = mapping.corpusRootId ?? boundary.corpusRootId;
  const expectedVectorStoreId = mapping.vectorStoreId ?? boundary.vectorStoreId;
  const allowedVectorStores = new Set(boundary.vectorStoreIds ?? [boundary.vectorStoreId]);

  return (
    result.attributes[HOSTED_ATTRIBUTE_KEYS.tenantId] === boundary.tenantId &&
    result.attributes[HOSTED_ATTRIBUTE_KEYS.corpusRootId] === expectedRootId &&
    result.attributes[HOSTED_ATTRIBUTE_KEYS.documentId] === mapping.documentId &&
    result.attributes[HOSTED_ATTRIBUTE_KEYS.dropboxRevision] === mapping.dropboxRevision &&
    result.attributes[HOSTED_ATTRIBUTE_KEYS.documentRevisionKey] ===
      documentRevisionKey(mapping.documentId, mapping.dropboxRevision) &&
    boundary.selectedDocumentIds.includes(mapping.documentId) &&
    allowedVectorStores.has(expectedVectorStoreId)
  );
}
