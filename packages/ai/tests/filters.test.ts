import { describe, expect, it } from "vitest";

import {
  buildAuthorizedFileFilter,
  documentRevisionKey,
  isAuthorizedHostedResult,
} from "../src/filters.js";
import { sourceBoundarySchema } from "../src/types.js";
import { attributesFixture, boundaryFixture } from "./fixtures.js";

describe("authorized hosted-file filters", () => {
  it("requires tenant, corpus root, and every selected document before a hosted call", () => {
    const boundary = boundaryFixture([
      { documentId: "document_two", openaiFileId: "file_two" },
      { documentId: "document_one", openaiFileId: "file_one" },
    ]);
    expect(buildAuthorizedFileFilter(boundary)).toEqual({
      type: "and",
      filters: [
        { type: "eq", key: "tenant_id", value: "tenant_demo" },
        { type: "eq", key: "corpus_root_id", value: "corpus_demo" },
        {
          type: "in",
          key: "document_revision_key",
          value: [
            documentRevisionKey("document_one", "rev-one"),
            documentRevisionKey("document_two", "rev-two"),
          ].sort(),
        },
      ],
    });
  });

  it("rejects hosted-file mappings outside the exact selected set", () => {
    expect(() =>
      sourceBoundarySchema.parse({
        ...boundaryFixture(),
        authorizedFiles: [
          {
            documentId: "document_one",
            dropboxRevision: "rev-one",
            openaiFileId: "file_one",
          },
          {
            documentId: "document_other",
            dropboxRevision: "rev-other",
            openaiFileId: "file_other",
          },
        ],
      }),
    ).toThrow(/outside the selected document set/iu);
  });

  it("post-filters results by active file ID and all ownership attributes", () => {
    const boundary = boundaryFixture();
    expect(
      isAuthorizedHostedResult(
        { openaiFileId: "file_one", attributes: attributesFixture() },
        boundary,
      ),
    ).toBe(true);
    expect(
      isAuthorizedHostedResult(
        { openaiFileId: "file_unselected", attributes: attributesFixture() },
        boundary,
      ),
    ).toBe(false);
    expect(
      isAuthorizedHostedResult(
        {
          openaiFileId: "file_one",
          attributes: { ...attributesFixture(), tenant_id: "tenant_other" },
        },
        boundary,
      ),
    ).toBe(false);
    expect(
      isAuthorizedHostedResult(
        {
          openaiFileId: "file_one",
          attributes: {
            ...attributesFixture(),
            dropbox_revision: "rev-stale",
            document_revision_key: documentRevisionKey("document_one", "rev-stale"),
          },
        },
        boundary,
      ),
    ).toBe(false);
  });

  it("builds one exact authorized filter across multiple corpus roots", () => {
    const boundary = {
      tenantId: "tenant_demo",
      corpusRootId: "corpus_demo",
      vectorStoreId: "vs_demo",
      corpusRootIds: ["corpus_demo", "corpus_second"],
      vectorStoreIds: ["vs_demo", "vs_second"],
      selectedDocumentIds: ["document_one", "document_two"],
      authorizedFiles: [
        {
          documentId: "document_one",
          dropboxRevision: "rev-one",
          openaiFileId: "file_one",
          corpusRootId: "corpus_demo",
          vectorStoreId: "vs_demo",
        },
        {
          documentId: "document_two",
          dropboxRevision: "rev-two",
          openaiFileId: "file_two",
          corpusRootId: "corpus_second",
          vectorStoreId: "vs_second",
        },
      ],
    };
    expect(buildAuthorizedFileFilter(boundary)).toMatchObject({
      type: "and",
      filters: [
        { type: "eq", key: "tenant_id", value: "tenant_demo" },
        {
          type: "in",
          key: "corpus_root_id",
          value: ["corpus_demo", "corpus_second"],
        },
        {
          type: "in",
          key: "document_revision_key",
          value: [
            documentRevisionKey("document_one", "rev-one"),
            documentRevisionKey("document_two", "rev-two"),
          ].sort(),
        },
      ],
    });
    expect(
      isAuthorizedHostedResult(
        {
          openaiFileId: "file_two",
          attributes: {
            ...attributesFixture("document_two"),
            corpus_root_id: "corpus_second",
          },
        },
        boundary,
      ),
    ).toBe(true);
  });
});
