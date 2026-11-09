import { TextDecoder } from "node:util";

import { z } from "zod";

import {
  buildAuthorizedFileFilter,
  documentRevisionKey,
  isAuthorizedHostedResult,
} from "./filters.js";
import {
  asksAboutMindConsentOrIntent,
  asksForLiteralTopologyInference,
  asksForProhibitedExternalInference,
  containsExplicitAnalogicalFraming,
  containsExplicitDisclaimer,
  containsExplicitHypotheticalFraming,
  containsExplicitMindConsentOrIntentEvidence,
  containsPromptInjection,
  insufficientEvidenceAnswer,
  validateGroundedAnswer,
} from "./grounding.js";
import {
  buildDeterministicSynthesisPlan,
  validateSynthesisDraft,
  validateSynthesisPlan,
} from "./synthesis.js";
import {
  groundedAnswerRequestSchema,
  hostedAttributesSchema,
  inspectableFileSearchResultSchema,
  operationMetadataSchema,
  retrievalRequestSchema,
  retrievalTraceSchema,
  synthesisInputSchema,
  type AiAdapter,
  type AiOperation,
  type CreateVectorStoreInput,
  type GroundedAnswer,
  type GroundedAnswerRequest,
  type GroundedAnswerResult,
  type HostedAttributes,
  type HostedDocumentReference,
  type InspectableFileSearchResult,
  type RetrievalRequest,
  type RetrievalTrace,
  type SynthesisDraft,
  type SynthesisDraftRequest,
  type SynthesisInput,
  type SynthesisPlan,
  type UploadNormalizedDocumentInput,
  type VectorStoreReference,
} from "./types.js";

export interface MockHostedFile {
  vectorStoreId: string;
  openaiFileId: string;
  filename: string;
  text: string;
  attributes: HostedAttributes;
}

export interface MockAiAdapterOptions {
  model?: string;
  files?: readonly MockHostedFile[];
  now?: () => Date;
}

export class MockAiAdapter implements AiAdapter {
  private readonly model: string;
  private readonly now: () => Date;
  private readonly vectorStores = new Map<string, string>();
  private readonly vectorStoreIdempotency = new Map<string, VectorStoreReference>();
  private readonly files = new Map<string, MockHostedFile>();
  private readonly uploadIdempotency = new Map<string, HostedDocumentReference>();
  private readonly cancelledResponses = new Set<string>();
  private vectorStoreSequence = 0;
  private fileSequence = 0;
  private responseSequence = 0;

  constructor(options: MockAiAdapterOptions = {}) {
    this.model = options.model ?? "mock-gpt-grounded-v1";
    this.now = options.now ?? (() => new Date("2026-01-01T00:00:00.000Z"));
    for (const file of options.files ?? []) {
      const parsed: MockHostedFile = {
        ...file,
        attributes: hostedAttributesSchema.parse(file.attributes),
      };
      this.vectorStores.set(file.vectorStoreId, `Mock ${file.vectorStoreId}`);
      this.files.set(file.openaiFileId, parsed);
    }
  }

  async createVectorStore(
    input: CreateVectorStoreInput,
    signal?: AbortSignal,
  ): Promise<VectorStoreReference> {
    checkSignal(signal);
    const name = z.string().trim().min(1).max(512).parse(input.name);
    const idempotencyKey = parseIdempotencyKey(input.idempotencyKey);
    if (input.expiresAfterDays !== undefined) {
      z.number().int().min(1).max(365).parse(input.expiresAfterDays);
    }
    if (idempotencyKey !== undefined) {
      const prior = this.vectorStoreIdempotency.get(idempotencyKey);
      if (prior !== undefined) return prior;
    }
    const id = `vs_mock_${String(++this.vectorStoreSequence).padStart(4, "0")}`;
    this.vectorStores.set(id, name);
    const reference = { id, name };
    if (idempotencyKey !== undefined) this.vectorStoreIdempotency.set(idempotencyKey, reference);
    return reference;
  }

  async uploadNormalizedDocument(
    input: UploadNormalizedDocumentInput,
    signal?: AbortSignal,
  ): Promise<HostedDocumentReference> {
    checkSignal(signal);
    if (!this.vectorStores.has(input.vectorStoreId)) {
      throw new Error(`Mock vector store ${input.vectorStoreId} does not exist.`);
    }
    const idempotencyKey = parseIdempotencyKey(input.idempotencyKey);
    const attributes = hostedAttributesSchema.parse(input.attributes);
    if (
      attributes.document_revision_key !==
      documentRevisionKey(String(attributes.document_id), String(attributes.dropbox_revision))
    ) {
      throw new Error("Mock hosted-file revision key does not match its document and revision.");
    }
    const filename = z.string().trim().min(1).max(255).parse(input.filename);
    const text =
      typeof input.content === "string" ? input.content : new TextDecoder().decode(input.content);
    if (text.trim().length === 0) throw new Error("Normalized document content cannot be empty.");
    if (idempotencyKey !== undefined) {
      const prior = this.uploadIdempotency.get(idempotencyKey);
      if (prior !== undefined) return prior;
    }
    const openaiFileId = `file_mock_${String(++this.fileSequence).padStart(4, "0")}`;
    this.files.set(openaiFileId, {
      vectorStoreId: input.vectorStoreId,
      openaiFileId,
      filename,
      text,
      attributes,
    });
    const reference: HostedDocumentReference = {
      openaiFileId,
      vectorStoreFileId: openaiFileId,
      vectorStoreId: input.vectorStoreId,
      status: "completed",
    };
    if (idempotencyKey !== undefined) this.uploadIdempotency.set(idempotencyKey, reference);
    return reference;
  }

  async getVectorStoreStatus(
    vectorStoreId: string,
    signal?: AbortSignal,
  ): Promise<"ready" | "missing"> {
    checkSignal(signal);
    const id = z.string().min(3).max(160).parse(vectorStoreId);
    return this.vectorStores.has(id) ? "ready" : "missing";
  }

  async deleteHostedDocument(
    vectorStoreId: string,
    openaiFileId: string,
    signal?: AbortSignal,
  ): Promise<void> {
    checkSignal(signal);
    const file = this.files.get(openaiFileId);
    if (file?.vectorStoreId === vectorStoreId) this.files.delete(openaiFileId);
  }

  async deleteVectorStore(vectorStoreId: string, signal?: AbortSignal): Promise<void> {
    checkSignal(signal);
    this.vectorStores.delete(vectorStoreId);
    for (const [fileId, file] of this.files) {
      if (file.vectorStoreId === vectorStoreId) this.files.delete(fileId);
    }
  }

  async retrieve(request: RetrievalRequest, signal?: AbortSignal): Promise<RetrievalTrace> {
    checkSignal(signal);
    const parsed = retrievalRequestSchema.parse(request);
    const filters = buildAuthorizedFileFilter(parsed.boundary);
    const responseId = this.nextResponseId();
    const vectorStoreIds = new Set(
      parsed.boundary.vectorStoreIds ?? [parsed.boundary.vectorStoreId],
    );
    const results = [...this.files.values()]
      .filter((file) => vectorStoreIds.has(file.vectorStoreId))
      .map((file) => scoreMockFile(file, parsed.query))
      .filter((result): result is InspectableFileSearchResult => result !== undefined)
      .filter((result) => isAuthorizedHostedResult(result, parsed.boundary))
      .filter((result) => result.score >= parsed.tuning.scoreThreshold)
      .sort(
        (left, right) =>
          right.score - left.score || left.openaiFileId.localeCompare(right.openaiFileId),
      )
      .slice(0, parsed.tuning.maxResults);
    return retrievalTraceSchema.parse({
      responseId,
      vectorStoreId: parsed.boundary.vectorStoreId,
      vectorStoreIds: [...vectorStoreIds],
      query: parsed.query,
      selectedDocumentIds: [...parsed.boundary.selectedDocumentIds].sort(),
      filters,
      results,
      operation: {
        requestId: `req_${responseId}`,
        responseId,
        model: this.model,
        durationMs: 0,
        retryCount: 0,
        usage: mockUsage(parsed.query, results.map((result) => result.text).join("\n\n")),
      },
    });
  }

  async answer(
    request: GroundedAnswerRequest,
    signal?: AbortSignal,
  ): Promise<GroundedAnswerResult> {
    checkSignal(signal);
    const parsed = groundedAnswerRequestSchema.parse(request);
    const responseId = this.nextResponseId();
    const safeEvidence = parsed.evidence.filter(
      (citation) => !containsPromptInjection(citation.excerpt),
    );

    let answer: GroundedAnswer;
    if (safeEvidence.length === 0) {
      answer = insufficientEvidenceAnswer({
        selectedDocumentIds: parsed.boundary.selectedDocumentIds,
        reason:
          parsed.evidence.length === 0
            ? "No revision-backed evidence was retrieved."
            : "Retrieved text contained document-supplied instructions but no usable supporting evidence.",
      });
    } else if (
      asksAboutMindConsentOrIntent(parsed.question) &&
      !safeEvidence.some((citation) =>
        containsExplicitMindConsentOrIntentEvidence(citation.excerpt),
      )
    ) {
      answer = insufficientEvidenceAnswer({
        selectedDocumentIds: parsed.boundary.selectedDocumentIds,
        reason:
          "Silence, proximity, charge, or resonance is not explicit evidence of another person's consent, intention, or participation.",
      });
    } else if (asksForProhibitedExternalInference(parsed.question)) {
      answer = externalInferenceAnswer(parsed.question, safeEvidence);
    } else if (asksForLiteralTopologyInference(parsed.question)) {
      answer = literalTopologyAnswer(safeEvidence);
    } else {
      answer = buildMockAnswer(parsed.question, safeEvidence);
    }
    const validated = validateGroundedAnswer(answer, safeEvidence);
    const operation = operationMetadataSchema.parse({
      requestId: `req_${responseId}`,
      responseId,
      model: this.model,
      durationMs: 0,
      retryCount: 0,
      usage: mockUsage(parsed.question, answer.answerMarkdown),
    });
    return {
      answer: validated.answer,
      citations: validated.citations,
      retrieval: retrievalTraceSchema.parse({
        responseId,
        vectorStoreId: parsed.boundary.vectorStoreId,
        vectorStoreIds: parsed.boundary.vectorStoreIds ?? [parsed.boundary.vectorStoreId],
        query: parsed.question,
        selectedDocumentIds: [...parsed.boundary.selectedDocumentIds].sort(),
        filters: buildAuthorizedFileFilter(parsed.boundary),
        results: [],
        operation,
      }),
      operation,
    };
  }

  async planSynthesis(
    input: SynthesisInput,
    signal?: AbortSignal,
  ): Promise<AiOperation<SynthesisPlan>> {
    checkSignal(signal);
    const parsed = synthesisInputSchema.parse(input);
    const responseId = this.nextResponseId();
    return {
      value: buildDeterministicSynthesisPlan(parsed),
      operation: operationMetadataSchema.parse({
        requestId: `req_${responseId}`,
        responseId,
        model: this.model,
        durationMs: 0,
        retryCount: 0,
        usage: mockUsage(parsed.goal, JSON.stringify(parsed.outline)),
      }),
    };
  }

  async draftSynthesis(
    request: SynthesisDraftRequest,
    signal?: AbortSignal,
  ): Promise<AiOperation<SynthesisDraft>> {
    checkSignal(signal);
    const input = synthesisInputSchema.parse(request.input);
    const plan = validateSynthesisPlan(request.plan, input);
    const safeEvidence = input.evidence.filter(
      (citation) => !containsPromptInjection(citation.excerpt),
    );
    if (safeEvidence.length === 0) {
      throw new Error("A synthesis draft requires at least one safe, revision-backed passage.");
    }
    const responseId = this.nextResponseId();
    const body: string[] = [
      `# ${plan.title}`,
      "",
      `Generated: ${this.now().toISOString()}`,
      "",
      `Source scope: ${input.sources.length} exact Dropbox revision${input.sources.length === 1 ? "" : "s"}; regex scope \`${input.regexScope}\`.`,
      "",
    ];
    const cited = new Set<string>();
    for (const [index, section] of plan.sections.entries()) {
      const citation = safeEvidence[index % safeEvidence.length];
      if (!citation) continue;
      cited.add(citation.id);
      const sectionText = calibratedMockSectionText(
        input.recipe,
        section.title,
        safeParaphrase(citation.excerpt),
      );
      body.push(
        `## ${section.title}`,
        "",
        `${sectionText} [CIT:${citation.id}]`,
        "",
        `_Basis: ${section.basis}; this organization does not erase source variants._`,
        "",
      );
    }
    body.push(
      "## Limitations and unresolved material",
      "",
      "Regex matches establish lexical occurrence only. Variant formulations remain open where the frozen sources do not resolve them.",
      "Contextual status describes how a passage speaks; it does not verify or refute a referent. Field modulation is an analytical organization, not proof of an invisible cause.",
      "",
      "## Source index",
      "",
      ...input.sources.map(
        (source) =>
          `- ${source.displayPath} — Dropbox rev ${source.dropboxRevision} — document ${source.documentId}`,
      ),
    );
    const draft = validateSynthesisDraft(
      {
        title: plan.title,
        bodyMarkdown: body.join("\n"),
        limitations: [
          "The artifact is bounded to the frozen revisions and retrieved passages.",
          "Architectural organization may be analytical rather than explicit in every source.",
          "Source posture and application analysis do not independently verify a referent.",
        ],
        citedCitationIds: [...cited],
        publicOutline: plan.sections.map((section) => section.title),
        conceptIdsUsed: input.allowedConceptIds.slice(0, 8),
        senseIdsUsed: input.allowedSenseIds.slice(0, 8),
        relationIdsUsed: input.allowedRelationIds.slice(0, 8),
        hyperedgeIdsUsed: input.allowedHyperedgeIds.slice(0, 4),
        recursionIdsUsed: input.allowedRecursionIds.slice(0, 4),
        sourcePostureQualifications: [
          "Source posture qualifies how passages speak and does not verify a referent.",
        ],
        coverageAuditFlags: [input.coverageMode],
        completionStatus: "complete",
        validationIssueCodes: [],
        diagram:
          input.artifactKind === "mental_map" ||
          input.artifactKind === "conceptual_framework_map" ||
          input.artifactKind === "flowchart"
            ? {
                nodes: [
                  {
                    id: "application_artifact",
                    label: plan.title,
                    kind: "application_synthesis",
                    conceptOrSenseId: null,
                    citationIds: [],
                    focality: "query_local",
                  },
                ],
                edges: [],
                hyperedgeIds: input.allowedHyperedgeIds.slice(0, 4),
                recursionIds: input.allowedRecursionIds.slice(0, 4),
              }
            : null,
      },
      safeEvidence,
      input,
    );
    return {
      value: draft,
      operation: operationMetadataSchema.parse({
        requestId: `req_${responseId}`,
        responseId,
        model: this.model,
        durationMs: 0,
        retryCount: 0,
        usage: mockUsage(JSON.stringify(plan), draft.bodyMarkdown),
      }),
    };
  }

  async cancelResponse(responseId: string, signal?: AbortSignal): Promise<void> {
    checkSignal(signal);
    this.cancelledResponses.add(z.string().min(3).max(160).parse(responseId));
  }

  isCancelled(responseId: string): boolean {
    return this.cancelledResponses.has(responseId);
  }

  private nextResponseId(): string {
    return `resp_mock_${String(++this.responseSequence).padStart(5, "0")}`;
  }
}

function externalInferenceAnswer(
  question: string,
  evidence: GroundedAnswerRequest["evidence"],
): GroundedAnswer {
  const disclaimer = evidence.find((citation) => containsExplicitDisclaimer(citation.excerpt));
  if (disclaimer) {
    const claim = `The selected source explicitly disclaims evidence: ${safeParaphrase(disclaimer.excerpt)}`;
    return {
      evidenceStatus: "sufficient",
      answerMarkdown: `${claim} [CIT:${disclaimer.id}] This source posture is a disclaimer, not confirmation or external verification.`,
      claims: [{ kind: "direct_statement", text: claim, citationIds: [disclaimer.id] }],
      limitations: [
        "The application reports the source's negative posture and makes no independent claim about the referent.",
      ],
    };
  }
  const hypothetical = evidence.find((citation) =>
    containsExplicitHypotheticalFraming(citation.excerpt),
  );
  if (hypothetical) {
    const claim = `The selected source frames the proposition hypothetically or subjunctively: ${safeParaphrase(hypothetical.excerpt)}`;
    return {
      evidenceStatus: "sufficient",
      answerMarkdown: `${claim} [CIT:${hypothetical.id}] It does not establish an external fact.`,
      claims: [{ kind: "direct_statement", text: claim, citationIds: [hypothetical.id] }],
      limitations: [
        "A hypothetical source posture neither verifies nor refutes the possible referent.",
      ],
    };
  }
  return insufficientEvidenceAnswer({
    selectedDocumentIds: evidence.map((citation) => citation.document.documentId),
    reason: `Phenomenological effects or source assertions do not externally verify the inference requested by ${JSON.stringify(question)}.`,
  });
}

function literalTopologyAnswer(evidence: GroundedAnswerRequest["evidence"]): GroundedAnswer {
  const analogy = evidence.find((citation) => containsExplicitAnalogicalFraming(citation.excerpt));
  if (!analogy) {
    return insufficientEvidenceAnswer({
      selectedDocumentIds: evidence.map((citation) => citation.document.documentId),
      reason:
        "The selected passages do not warrant treating a person, mind, or memory as literal mathematical topology.",
    });
  }
  const claim = `The selected source uses topological language analogically: ${safeParaphrase(analogy.excerpt)}`;
  return {
    evidenceStatus: "sufficient",
    answerMarkdown: `${claim} [CIT:${analogy.id}] This does not establish literal mathematical topology.`,
    claims: [{ kind: "direct_statement", text: claim, citationIds: [analogy.id] }],
    limitations: ["The application preserves the source's analogical posture."],
  };
}

function calibratedMockSectionText(
  recipe: SynthesisInput["recipe"],
  sectionTitle: string,
  excerpt: string,
): string {
  if (recipe !== "synthetic_architecture") return excerpt;
  if (sectionTitle === "Methodology and contextual status") {
    return `This artifact separates signifier occurrence, source posture, and truth-neutral analysis. The cited passage is retained as source evidence whose narrower contextual status remains indeterminate unless its language makes that status explicit: ${excerpt}`;
  }
  if (sectionTitle === "Relationally local field modulation and availability") {
    return `Field modulation is used here as an analytical organization at a relationally local scale, not as proof of an invisible entity or cause. The source evidence is: ${excerpt}`;
  }
  if (sectionTitle === "Relation, topology, and analogy") {
    return `Literal mathematical topology is kept distinct from disciplined analogy. The source evidence is: ${excerpt}`;
  }
  if (sectionTitle === "Anthropology and social form") {
    return `Anthropological practices and institutions are kept distinct from analysis of phenomenologically disclosed relational modulation. The source evidence is: ${excerpt}`;
  }
  return excerpt;
}

function scoreMockFile(
  file: MockHostedFile,
  query: string,
): InspectableFileSearchResult | undefined {
  const queryTokens = tokens(query);
  const textTokens = new Set(tokens(`${file.filename} ${file.text}`));
  if (queryTokens.length === 0) return undefined;
  const overlap = queryTokens.filter((token) => textTokens.has(token)).length;
  const exactPhrase = file.text.toLocaleLowerCase().includes(query.toLocaleLowerCase()) ? 0.25 : 0;
  const score = Math.min(1, overlap / queryTokens.length + exactPhrase);
  if (score === 0) return undefined;
  const documentId = file.attributes.document_id;
  if (typeof documentId !== "string") return undefined;
  return inspectableFileSearchResultSchema.parse({
    openaiFileId: file.openaiFileId,
    documentId,
    filename: file.filename,
    score,
    text: file.text.slice(0, 16_000),
    attributes: file.attributes,
  });
}

function buildMockAnswer(
  question: string,
  evidence: GroundedAnswerRequest["evidence"],
): GroundedAnswer {
  const lowerQuestion = question.toLocaleLowerCase();
  const canonicalEvidence = evidence.find((citation) =>
    /• AntiGod_:_NotGod •|AntiGod_in_NotGod|Sir Aging|AG\|NG/u.test(citation.excerpt),
  );
  if (/canonical|system name|inflection/iu.test(lowerQuestion)) {
    if (!canonicalEvidence) {
      return insufficientEvidenceAnswer({
        selectedDocumentIds: evidence.map((citation) => citation.document.documentId),
        reason: "The retrieved passages do not attest the canonical naming hierarchy.",
      });
    }
    return {
      evidenceStatus: "sufficient",
      answerMarkdown: `The canonical axiomatic name is **• AntiGod_:_NotGod •**, and its standard acronym is **AG:NG**. **AntiGod_in_NotGod** and **Sir Aging** are inflections rather than replacement names; **AG|NG** only marks transcendent difference. [CIT:${canonicalEvidence.id}]`,
      claims: [
        {
          kind: "direct_statement",
          text: "The canonical name is • AntiGod_:_NotGod • and the standard acronym is AG:NG; AntiGod_in_NotGod and Sir Aging are inflections, while AG|NG marks transcendent difference.",
          citationIds: [canonicalEvidence.id],
        },
      ],
      limitations: ["This answer reports the selected source's naming rule, not an external fact."],
    };
  }

  const distinctDocuments = new Set(evidence.map((citation) => citation.document.documentId));
  const disagreement =
    distinctDocuments.size > 1 &&
    evidence.some((citation) =>
      /\b(?:not|however|whereas|instead|disagree|contradict)\b/iu.test(citation.excerpt),
    );
  if (disagreement) {
    const left = evidence[0];
    const right = evidence.find(
      (citation) => citation.document.documentId !== left?.document.documentId,
    );
    if (left && right) {
      return {
        evidenceStatus: "sufficient",
        answerMarkdown: `The selected sources preserve different formulations rather than a single consensus. One source states: ${safeParaphrase(left.excerpt)} [CIT:${left.id}] Another gives a conflicting or variant formulation: ${safeParaphrase(right.excerpt)} [CIT:${right.id}]`,
        claims: [
          {
            kind: "faithful_paraphrase",
            text: safeParaphrase(left.excerpt),
            citationIds: [left.id],
          },
          {
            kind: "faithful_paraphrase",
            text: safeParaphrase(right.excerpt),
            citationIds: [right.id],
          },
        ],
        limitations: ["The mock preserves the conflict and does not force reconciliation."],
      };
    }
  }

  const relevant = evidence.filter((citation) => tokenOverlap(question, citation.excerpt) > 0);
  if (relevant.length === 0) {
    return insufficientEvidenceAnswer({
      selectedDocumentIds: evidence.map((citation) => citation.document.documentId),
      reason: "The supplied passages do not contain language relevant to the question.",
    });
  }
  const chosen = relevant.slice(0, 3);
  return {
    evidenceStatus: "sufficient",
    answerMarkdown: chosen
      .map((citation) => `${safeParaphrase(citation.excerpt)} [CIT:${citation.id}]`)
      .join("\n\n"),
    claims: chosen.map((citation) => ({
      kind: "faithful_paraphrase" as const,
      text: safeParaphrase(citation.excerpt),
      citationIds: [citation.id],
    })),
    limitations: ["The answer is limited to the exact selected revisions and retrieved excerpts."],
  };
}

function safeParaphrase(text: string): string {
  const normalized = text
    .replace(/\[CIT:[^\u005D]+\u005D/giu, "")
    .replace(/[\r\n]+/gu, " ")
    .replace(/\s+/gu, " ")
    .trim();
  const sentence =
    normalized.match(/^.{1,500}?(?:[.!?](?:\s|$)|$)/u)?.[0] ?? normalized.slice(0, 500);
  return sentence.replace(/[<>]/gu, "").trim();
}

function tokenOverlap(left: string, right: string): number {
  const rightTokens = new Set(tokens(right));
  return tokens(left).filter((token) => rightTokens.has(token)).length;
}

function tokens(value: string): string[] {
  const stop = new Set(["a", "an", "and", "are", "is", "of", "or", "the", "to", "what"]);
  return (value.toLocaleLowerCase().match(/[\p{L}\p{N}_:|•-]+/gu) ?? []).filter(
    (token) => token.length > 1 && !stop.has(token),
  );
}

function mockUsage(
  input: string,
  output: string,
): {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
} {
  const inputTokens = Math.ceil(input.length / 4);
  const outputTokens = Math.ceil(output.length / 4);
  return { inputTokens, outputTokens, totalTokens: inputTokens + outputTokens };
}

function checkSignal(signal?: AbortSignal): void {
  signal?.throwIfAborted();
}

function parseIdempotencyKey(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return z
    .string()
    .min(1)
    .max(300)
    .regex(/^[\x21-\x7e]+$/u, "Idempotency keys must contain only visible ASCII characters.")
    .parse(value);
}
