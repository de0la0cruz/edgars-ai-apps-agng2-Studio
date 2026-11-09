import { describe, expect, it, vi } from "vitest";

import { documentRevisionKey } from "../src/filters.js";
import { MockAiAdapter } from "../src/mock-adapter.js";
import {
  OpenAIAiAdapter,
  OpenAIGroundedAnswerValidationError,
  OpenAIResponseStatusError,
  OpenAISynthesisValidationError,
} from "../src/openai-adapter.js";
import { buildDeterministicSynthesisPlan } from "../src/synthesis.js";
import type { SynthesisInput } from "../src/types.js";
import {
  attributesFixture,
  boundaryFixture,
  citationFixture,
  documentFixture,
} from "./fixtures.js";

function synthesisInputFixture(): SynthesisInput {
  const source = documentFixture();
  return {
    runId: "run_synthesis_001",
    tenantId: "tenant_demo",
    workspaceId: "workspace_demo",
    corpusRootId: "corpus_demo",
    recipe: "comprehensive_synthesis",
    goal: "Create a source-grounded synthesis.",
    outline: [],
    sources: [source],
    evidence: [citationFixture("citation_one", "The monad relates archive and trace.")],
    regexScope: "recommended_high_specificity_alternation",
    regexCategories: ["archive_trace"],
  };
}

describe("real OpenAI adapter request boundaries", () => {
  it("preserves safe status and request metadata for an output-token incomplete answer", async () => {
    const parse = vi.fn(async () => ({
      id: "resp_incomplete",
      _request_id: "req_incomplete",
      model: "gpt-5.6-terra",
      status: "incomplete",
      incomplete_details: { reason: "max_output_tokens" },
      usage: { input_tokens: 100, output_tokens: 4_096, total_tokens: 4_196 },
      output_parsed: null,
      output: [],
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          search: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    const failure = await adapter
      .answer({
        boundary: boundaryFixture(),
        question: "Return a bounded monograph.",
        evidence: [citationFixture("citation_one", "Grounded evidence.")],
        tuning: {},
        maxOutputTokens: 4_096,
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(OpenAIResponseStatusError);
    expect(failure).toMatchObject({
      code: "provider_incomplete_max_output_tokens",
      providerStatus: "incomplete",
      operation: {
        requestId: "req_incomplete",
        responseId: "resp_incomplete",
        usage: { inputTokens: 100, outputTokens: 4_096, totalTokens: 4_196 },
      },
    });
  });

  it("preserves completed invalid output privately with redacted grounding issue counts", async () => {
    const privateOutput = {
      evidenceStatus: "sufficient",
      answerMarkdown: "A corpus claim. [CIT:citation_one]",
      claims: [],
      limitations: [],
    };
    const parse = vi.fn(async () => ({
      id: "resp_invalid_grounding",
      _request_id: "req_invalid_grounding",
      model: "gpt-5.6-terra",
      status: "completed",
      usage: { input_tokens: 100, output_tokens: 50, total_tokens: 150 },
      output_parsed: privateOutput,
      output: [],
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          search: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    const failure = await adapter
      .answer({
        boundary: boundaryFixture(),
        question: "Return a bounded answer.",
        evidence: [citationFixture("citation_one", "Grounded evidence.")],
        tuning: {},
      })
      .catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(OpenAIGroundedAnswerValidationError);
    if (!(failure instanceof OpenAIGroundedAnswerValidationError)) {
      throw new Error("Expected OpenAIGroundedAnswerValidationError.");
    }
    expect(failure).toMatchObject({
      privateOutput,
      issueCounts: { marker_claim_missing: 1, sufficient_claim_missing: 1 },
      operation: {
        requestId: "req_invalid_grounding",
        responseId: "resp_invalid_grounding",
        usage: { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      },
    });
    expect(String(failure.message)).not.toContain("A corpus claim");
  });

  it("preserves exact billed operation metadata when completed structured output is missing", async () => {
    const parse = vi.fn(async () => ({
      id: "resp_missing_structured",
      _request_id: "req_missing_structured",
      model: "gpt-5.6-terra",
      status: "completed",
      usage: { input_tokens: 80, output_tokens: 10, total_tokens: 90 },
      output_parsed: null,
      output: [],
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: { create: vi.fn(), delete: vi.fn(), files: {} },
        files: {},
      } as never,
      retryAttempts: 1,
    });

    await expect(
      adapter.answer({
        boundary: boundaryFixture(),
        question: "Return a bounded answer.",
        evidence: [citationFixture("citation_one", "Grounded evidence.")],
        tuning: {},
      }),
    ).rejects.toMatchObject({
      code: "structured_output_missing",
      operation: {
        model: "gpt-5.6-terra",
        usage: { inputTokens: 80, outputTokens: 10, totalTokens: 90 },
      },
    });
  });

  it("carries exact billed operation metadata through synthesis validation failure", async () => {
    const input = synthesisInputFixture();
    const plan = buildDeterministicSynthesisPlan(input);
    const privateOutput = {
      title: plan.title,
      bodyMarkdown: "# Synthesis\n\nAn uncited synthesis claim.",
      limitations: ["Bounded to the frozen source revision."],
      citedCitationIds: ["citation_one"],
      diagram: null,
    };
    const parse = vi.fn(async () => ({
      id: "resp_invalid_synthesis",
      _request_id: "req_invalid_synthesis",
      model: "gpt-5.6-terra",
      status: "completed",
      usage: { input_tokens: 120, output_tokens: 30, total_tokens: 150 },
      output_parsed: privateOutput,
      output: [],
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: { create: vi.fn(), delete: vi.fn(), files: {} },
        files: {},
      } as never,
      retryAttempts: 1,
    });

    const failure = await adapter.draftSynthesis({ input, plan }).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(OpenAISynthesisValidationError);
    expect(failure).toMatchObject({
      phase: "draft",
      privateOutput,
      operation: {
        requestId: "req_invalid_synthesis",
        responseId: "resp_invalid_synthesis",
        model: "gpt-5.6-terra",
        usage: { inputTokens: 120, outputTokens: 30, totalTokens: 150 },
      },
    });
  });

  it("generates only from mapped evidence without issuing an untracked second search", async () => {
    const parse = vi.fn(async (_request: Record<string, unknown>) => ({
      id: "resp_live_shape",
      model: "gpt-5.6-terra",
      usage: { input_tokens: 10, output_tokens: 20, total_tokens: 30 },
      output_parsed: {
        evidenceStatus: "sufficient",
        answerMarkdown: "The source states the canonical name. [CIT:citation_one]",
        claims: [
          {
            kind: "faithful_paraphrase",
            text: "The source states the canonical name.",
            citationIds: ["citation_one"],
          },
        ],
        limitations: ["Bounded to the source."],
      },
      output: [],
    }));
    const fakeClient = {
      responses: { parse, cancel: vi.fn() },
      vectorStores: {
        create: vi.fn(),
        delete: vi.fn(),
        search: vi.fn(),
        files: { createAndPoll: vi.fn(), delete: vi.fn() },
      },
      files: { create: vi.fn(), delete: vi.fn() },
    };
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: fakeClient as never,
      retryAttempts: 1,
    });
    const citation = citationFixture("citation_one", "The canonical name is attested here.");
    const result = await adapter.answer({
      boundary: boundaryFixture(),
      question: "What is the canonical name?",
      evidence: [citation],
      tuning: {},
      maxOutputTokens: 1_000,
    });

    const request = parse.mock.calls[0]![0];
    expect(request).not.toHaveProperty("tools");
    expect(request).not.toHaveProperty("include");
    expect(request).toHaveProperty("store", false);
    expect(String(request.input)).toContain("passage_citation_one");
    expect(result.retrieval.results).toEqual([]);
    expect(result.operation.usage.totalTokens).toBe(30);
  });

  it("uses Responses file_search and filters to exact document revisions before the call", async () => {
    const create = vi.fn(async (_request: { tools?: Array<Record<string, unknown>> }) => ({
      id: "resp_search",
      model: "gpt-5.6-terra",
      usage: { input_tokens: 5, output_tokens: 2, total_tokens: 7 },
      output: [
        {
          id: "search_call_one",
          type: "file_search_call",
          status: "completed",
          queries: ["current revision"],
          results: [
            {
              file_id: "file_one",
              filename: "One.md",
              score: 0.9,
              text: "Current revision passage.",
              attributes: attributesFixture(),
            },
            {
              file_id: "file_stale",
              filename: "One-old.md",
              score: 1,
              text: "Stale revision passage.",
              attributes: {
                ...attributesFixture(),
                dropbox_revision: "rev-stale",
                document_revision_key: documentRevisionKey("document_one", "rev-stale"),
              },
            },
            { file_id: "file_partial" },
          ],
        },
      ],
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { create, parse: vi.fn(), cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });
    const trace = await adapter.retrieve({
      boundary: boundaryFixture(),
      query: "current revision",
      tuning: {},
    });
    const request = create.mock.calls[0]?.[0];
    expect(request?.tools).toHaveLength(1);
    expect(request?.tools?.[0]).toMatchObject({
      type: "file_search",
      vector_store_ids: ["vs_demo"],
      filters: {
        type: "and",
        filters: [
          { type: "eq", key: "tenant_id", value: "tenant_demo" },
          { type: "eq", key: "corpus_root_id", value: "corpus_demo" },
          {
            type: "eq",
            key: "document_revision_key",
            value: documentRevisionKey("document_one", "rev-one"),
          },
        ],
      },
    });
    expect(request).toMatchObject({
      include: ["file_search_call.results"],
      parallel_tool_calls: false,
      tool_choice: { type: "file_search" },
      store: false,
    });
    expect(trace.responseId).toBe("resp_search");
    expect(trace.results.map((result) => result.openaiFileId)).toEqual(["file_one"]);
  });

  it("searches every explicitly authorized vector store without broadening the file set", async () => {
    const create = vi.fn(async (_request: { tools?: Array<Record<string, unknown>> }) => ({
      id: "resp_multi_search",
      model: "gpt-5.6-terra",
      output: [
        {
          type: "file_search_call",
          status: "completed",
          results: [
            {
              file_id: "file_two",
              filename: "Two.md",
              score: 0.8,
              text: "Second-root evidence.",
              attributes: {
                ...attributesFixture("document_two"),
                corpus_root_id: "corpus_second",
              },
            },
          ],
        },
      ],
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { create, parse: vi.fn(), cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });
    const trace = await adapter.retrieve({
      boundary: {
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
      },
      query: "evidence",
      tuning: {},
    });
    expect(create.mock.calls[0]?.[0].tools?.[0]).toMatchObject({
      vector_store_ids: ["vs_demo", "vs_second"],
      filters: {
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
      },
    });
    expect(trace.results.map((result) => result.openaiFileId)).toEqual(["file_two"]);
  });

  it("rejects evidence from a stale revision before calling Responses", async () => {
    const parse = vi.fn();
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    await expect(
      adapter.answer({
        boundary: boundaryFixture(),
        question: "What is the canonical name?",
        evidence: [
          citationFixture(
            "citation_stale",
            "Stale evidence.",
            documentFixture({ dropboxRevision: "rev-stale" }),
          ),
        ],
        tuning: {},
        maxOutputTokens: 1_000,
      }),
    ).rejects.toThrow(/active authorized document revision/u);
    expect(parse).not.toHaveBeenCalled();
  });

  it("returns safely without calling Responses when evidence is empty", async () => {
    const parse = vi.fn();
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { parse, cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          delete: vi.fn(),
          search: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });
    const result = await adapter.answer({
      boundary: boundaryFixture(),
      question: "Unsupported question",
      evidence: [],
      tuning: {},
      maxOutputTokens: 1_000,
    });
    expect(parse).not.toHaveBeenCalled();
    expect(result.answer.evidenceStatus).toBe("insufficient");
  });

  it("disables Responses storage for synthesis planning and drafting", async () => {
    const input = synthesisInputFixture();
    const plan = buildDeterministicSynthesisPlan(input);
    const draft = {
      title: plan.title,
      bodyMarkdown: "# Synthesis\n\nThe source relates archive and trace. [CIT:citation_one]",
      limitations: ["Bounded to the frozen source revision."],
      citedCitationIds: ["citation_one"],
      diagram: null,
    };
    const parse = vi
      .fn()
      .mockResolvedValueOnce({
        id: "resp_plan",
        model: "gpt-5.6-terra",
        usage: null,
        output: [],
        output_parsed: plan,
      })
      .mockResolvedValueOnce({
        id: "resp_draft",
        model: "gpt-5.6-terra",
        usage: null,
        output: [],
        output_parsed: draft,
      });
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { create: vi.fn(), parse, cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          retrieve: vi.fn(),
          delete: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    await adapter.planSynthesis(input);
    await adapter.draftSynthesis({ input, plan });

    expect(parse).toHaveBeenCalledTimes(2);
    expect(parse.mock.calls[0]![0]).toHaveProperty("store", false);
    expect(parse.mock.calls[1]![0]).toHaveProperty("store", false);
  });

  it("passes durable idempotency keys to vector-store creation, file upload, and attachment", async () => {
    const createVectorStore = vi.fn(async (_body: unknown, _options: unknown) => ({
      id: "vs_created",
      name: "Created",
    }));
    const createFile = vi.fn(async (_body: unknown, _options: unknown) => ({
      id: "file_created",
    }));
    const attachFile = vi.fn(async (_storeId: unknown, _body: unknown, _options: unknown) => ({
      id: "file_created",
      status: "completed",
    }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { create: vi.fn(), parse: vi.fn(), cancel: vi.fn() },
        vectorStores: {
          create: createVectorStore,
          retrieve: vi.fn(),
          delete: vi.fn(),
          files: { createAndPoll: attachFile, delete: vi.fn() },
        },
        files: { create: createFile, delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    await adapter.createVectorStore({
      name: "Corpus store",
      idempotencyKey: "vector-reservation-001",
    });
    await adapter.uploadNormalizedDocument({
      vectorStoreId: "vs_created",
      filename: "document.md",
      content: "Normalized source text.",
      attributes: attributesFixture(),
      idempotencyKey: "upload-reservation-001",
    });

    expect(createVectorStore.mock.calls[0]![1]).toMatchObject({
      idempotencyKey: "vector-reservation-001",
    });
    expect(createFile.mock.calls[0]![1]).toMatchObject({
      idempotencyKey: "upload-reservation-001:file",
    });
    expect(attachFile.mock.calls[0]![2]).toMatchObject({
      idempotencyKey: "upload-reservation-001:attach",
    });
  });

  it("surfaces both an attachment failure and an uploaded-file cleanup failure", async () => {
    const attachmentFailure = new Error("attachment failed");
    const cleanupFailure = new Error("cleanup failed");
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { create: vi.fn(), parse: vi.fn(), cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          retrieve: vi.fn(),
          delete: vi.fn(),
          files: {
            createAndPoll: vi.fn(async () => Promise.reject(attachmentFailure)),
            delete: vi.fn(),
          },
        },
        files: {
          create: vi.fn(async () => ({ id: "file_orphan_candidate" })),
          delete: vi.fn(async () => Promise.reject(cleanupFailure)),
        },
      } as never,
      retryAttempts: 1,
    });

    let failure: unknown;
    try {
      await adapter.uploadNormalizedDocument({
        vectorStoreId: "vs_created",
        filename: "document.md",
        content: "Normalized source text.",
        attributes: attributesFixture(),
        idempotencyKey: "upload-reservation-002",
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(AggregateError);
    expect((failure as AggregateError).errors).toEqual([attachmentFailure, cleanupFailure]);
    expect((failure as Error).message).toMatch(/cleanup also failed/iu);
  });

  it("reports completed vector stores as ready and expired or deleted stores as missing", async () => {
    const retrieve = vi
      .fn()
      .mockResolvedValueOnce({ id: "vs_ready", status: "completed" })
      .mockResolvedValueOnce({ id: "vs_expired", status: "expired" })
      .mockRejectedValueOnce(Object.assign(new Error("not found"), { status: 404 }));
    const adapter = new OpenAIAiAdapter({
      apiKey: "test-key-never-sent",
      model: "gpt-5.6-terra",
      client: {
        responses: { create: vi.fn(), parse: vi.fn(), cancel: vi.fn() },
        vectorStores: {
          create: vi.fn(),
          retrieve,
          delete: vi.fn(),
          files: { createAndPoll: vi.fn(), delete: vi.fn() },
        },
        files: { create: vi.fn(), delete: vi.fn() },
      } as never,
      retryAttempts: 1,
    });

    await expect(adapter.getVectorStoreStatus("vs_ready")).resolves.toBe("ready");
    await expect(adapter.getVectorStoreStatus("vs_expired")).resolves.toBe("missing");
    await expect(adapter.getVectorStoreStatus("vs_deleted")).resolves.toBe("missing");
  });

  it("keeps mock vector-store and upload operations deterministic under idempotent retries", async () => {
    const adapter = new MockAiAdapter();
    const vectorInput = { name: "Corpus store", idempotencyKey: "vector-reservation-003" };
    const firstVector = await adapter.createVectorStore(vectorInput);
    const secondVector = await adapter.createVectorStore(vectorInput);
    expect(secondVector).toEqual(firstVector);

    const uploadInput = {
      vectorStoreId: firstVector.id,
      filename: "document.md",
      content: "Normalized source text.",
      attributes: attributesFixture(),
      idempotencyKey: "upload-reservation-003",
    };
    const firstUpload = await adapter.uploadNormalizedDocument(uploadInput);
    const secondUpload = await adapter.uploadNormalizedDocument(uploadInput);
    expect(secondUpload).toEqual(firstUpload);
    await expect(adapter.getVectorStoreStatus(firstVector.id)).resolves.toBe("ready");
    await adapter.deleteVectorStore(firstVector.id);
    await expect(adapter.getVectorStoreStatus(firstVector.id)).resolves.toBe("missing");
  });
});
