import {
  citationSchema,
  documentIdentitySchema,
  opaqueIdSchema,
  relationContributionSchema,
  retrievalSignalSchema,
  synthesisRecipeSchema,
  type Citation,
  type DocumentIdentity,
  type SynthesisRecipe,
} from "@agng/shared";
import { z } from "zod";

import {
  artifactKindSchema,
  coverageModeSchema,
  validationIssueCodeSchema,
} from "./reading-protocol.js";

export const OPENAI_ADAPTER_VERSION = "agng-openai-adapter-v1";
export const DEFAULT_PROMPT_VERSION = "agng-grounded-prompt-v2";

export const hostedAttributeValueSchema = z.union([z.string().max(256), z.number(), z.boolean()]);

export const hostedAttributesSchema = z
  .record(z.string().min(1).max(64), hostedAttributeValueSchema)
  .refine((attributes) => Object.keys(attributes).length <= 16, {
    message: "OpenAI vector-store files support at most 16 attributes.",
  });

export type HostedAttributes = z.infer<typeof hostedAttributesSchema>;

export const authorizedHostedFileSchema = z.object({
  documentId: opaqueIdSchema,
  dropboxRevision: z.string().min(1).max(256),
  openaiFileId: z.string().min(3).max(160),
  corpusRootId: opaqueIdSchema.optional(),
  vectorStoreId: z.string().min(3).max(160).optional(),
});

export type AuthorizedHostedFile = z.infer<typeof authorizedHostedFileSchema>;

export const sourceBoundarySchema = z
  .object({
    tenantId: opaqueIdSchema,
    corpusRootId: opaqueIdSchema,
    vectorStoreId: z.string().min(3).max(160),
    corpusRootIds: z.array(opaqueIdSchema).min(1).max(100).optional(),
    vectorStoreIds: z.array(z.string().min(3).max(160)).min(1).max(100).optional(),
    selectedDocumentIds: z.array(opaqueIdSchema).min(1).max(100),
    authorizedFiles: z.array(authorizedHostedFileSchema).min(1).max(100),
  })
  .superRefine((boundary, context) => {
    const corpusRootIds = new Set(boundary.corpusRootIds ?? [boundary.corpusRootId]);
    const vectorStoreIds = new Set(boundary.vectorStoreIds ?? [boundary.vectorStoreId]);
    if (!corpusRootIds.has(boundary.corpusRootId)) {
      context.addIssue({
        code: "custom",
        path: ["corpusRootIds"],
        message: "The primary corpus root must be present in the authorized root set.",
      });
    }
    if (!vectorStoreIds.has(boundary.vectorStoreId)) {
      context.addIssue({
        code: "custom",
        path: ["vectorStoreIds"],
        message: "The primary vector store must be present in the authorized store set.",
      });
    }
    const selected = new Set(boundary.selectedDocumentIds);
    if (selected.size !== boundary.selectedDocumentIds.length) {
      context.addIssue({
        code: "custom",
        path: ["selectedDocumentIds"],
        message: "Selected document IDs must be unique.",
      });
    }

    const documentIds = new Set<string>();
    const fileIds = new Set<string>();
    for (const [index, file] of boundary.authorizedFiles.entries()) {
      const fileRootId = file.corpusRootId ?? boundary.corpusRootId;
      const fileVectorStoreId = file.vectorStoreId ?? boundary.vectorStoreId;
      if (!corpusRootIds.has(fileRootId)) {
        context.addIssue({
          code: "custom",
          path: ["authorizedFiles", index, "corpusRootId"],
          message: "A hosted-file mapping references an unauthorized corpus root.",
        });
      }
      if (!vectorStoreIds.has(fileVectorStoreId)) {
        context.addIssue({
          code: "custom",
          path: ["authorizedFiles", index, "vectorStoreId"],
          message: "A hosted-file mapping references an unauthorized vector store.",
        });
      }
      if (documentIds.has(file.documentId)) {
        context.addIssue({
          code: "custom",
          path: ["authorizedFiles", index, "documentId"],
          message: "Each selected document must map to exactly one active hosted file.",
        });
      }
      if (fileIds.has(file.openaiFileId)) {
        context.addIssue({
          code: "custom",
          path: ["authorizedFiles", index, "openaiFileId"],
          message: "Hosted file IDs must be unique within a source boundary.",
        });
      }
      documentIds.add(file.documentId);
      fileIds.add(file.openaiFileId);
    }

    for (const documentId of selected) {
      if (!documentIds.has(documentId)) {
        context.addIssue({
          code: "custom",
          path: ["authorizedFiles"],
          message: `Selected document ${documentId} has no active hosted-file mapping.`,
        });
      }
    }
    for (const documentId of documentIds) {
      if (!selected.has(documentId)) {
        context.addIssue({
          code: "custom",
          path: ["authorizedFiles"],
          message: `Hosted-file mapping ${documentId} is outside the selected document set.`,
        });
      }
    }
  });

export type SourceBoundary = z.infer<typeof sourceBoundarySchema>;

export type OpenAIComparisonFilter = {
  type: "eq" | "ne" | "gt" | "gte" | "lt" | "lte";
  key: string;
  value: string | number | boolean;
};

export type OpenAISetFilter = {
  type: "in" | "nin";
  key: string;
  value: Array<string | number>;
};

export type OpenAICompoundFilter = {
  type: "and" | "or";
  filters: OpenAIFilter[];
};

export type OpenAIFilter = OpenAIComparisonFilter | OpenAISetFilter | OpenAICompoundFilter;

export const retrievalTuningSchema = z.object({
  maxResults: z.number().int().min(1).max(50).default(20),
  scoreThreshold: z.number().min(0).max(1).default(0.15),
  ranker: z.enum(["auto", "default-2024-11-15"]).default("auto"),
  embeddingWeight: z.number().min(0).max(1).default(0.6),
  textWeight: z.number().min(0).max(1).default(0.4),
});

export type RetrievalTuning = z.infer<typeof retrievalTuningSchema>;
export const DEFAULT_RETRIEVAL_TUNING: RetrievalTuning = retrievalTuningSchema.parse({});

export const aiUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
});

export type AiUsage = z.infer<typeof aiUsageSchema>;

export const operationMetadataSchema = z.object({
  requestId: z.string().min(1).optional(),
  responseId: z.string().min(1).optional(),
  model: z.string().min(1),
  durationMs: z.number().int().nonnegative(),
  retryCount: z.number().int().nonnegative(),
  usage: aiUsageSchema,
});

export type OperationMetadata = z.infer<typeof operationMetadataSchema>;

export const retrievalRequestSchema = z.object({
  boundary: sourceBoundarySchema,
  query: z.string().trim().min(1).max(8_000),
  tuning: retrievalTuningSchema.default(DEFAULT_RETRIEVAL_TUNING),
});

export type RetrievalRequest = z.input<typeof retrievalRequestSchema>;

export const inspectableFileSearchResultSchema = z.object({
  openaiFileId: z.string().min(3),
  documentId: opaqueIdSchema,
  filename: z.string().min(1).max(1_000),
  score: z.number().min(0).max(1),
  text: z.string().min(1).max(16_000),
  attributes: hostedAttributesSchema,
});

export type InspectableFileSearchResult = z.infer<typeof inspectableFileSearchResultSchema>;

export const retrievalTraceSchema = z.object({
  responseId: z.string().min(1).optional(),
  vectorStoreId: z.string().min(3),
  vectorStoreIds: z.array(z.string().min(3)).min(1).optional(),
  query: z.string().min(1),
  selectedDocumentIds: z.array(opaqueIdSchema).min(1),
  filters: z.custom<OpenAIFilter>(),
  results: z.array(inspectableFileSearchResultSchema),
  operation: operationMetadataSchema,
});

export type RetrievalTrace = z.infer<typeof retrievalTraceSchema>;

export const evidenceKindSchema = z.enum(["direct_statement", "faithful_paraphrase", "inference"]);

export const groundedClaimSchema = z.object({
  kind: evidenceKindSchema,
  text: z.string().min(1).max(4_000),
  citationIds: z.array(opaqueIdSchema).min(1).max(20),
});

export const groundedAnswerSchema = z.object({
  evidenceStatus: z.enum(["sufficient", "insufficient"]),
  answerMarkdown: z.string().min(1).max(100_000),
  claims: z.array(groundedClaimSchema).max(100),
  limitations: z.array(z.string().min(1).max(2_000)).max(30),
});

export type GroundedAnswer = z.infer<typeof groundedAnswerSchema>;

export const groundedAnswerRequestSchema = z
  .object({
    boundary: sourceBoundarySchema,
    question: z.string().trim().min(1).max(8_000),
    evidence: z.array(citationSchema).max(40),
    tuning: retrievalTuningSchema.default(DEFAULT_RETRIEVAL_TUNING),
    maxOutputTokens: z.number().int().min(128).max(32_000).default(4_096),
    applicationInstructions: z.string().min(100).max(16_000).optional(),
  })
  .superRefine((request, context) => {
    const selected = new Set(request.boundary.selectedDocumentIds);
    const authorizedFiles = new Map(
      request.boundary.authorizedFiles.map((file) => [file.documentId, file]),
    );
    for (const [index, citation] of request.evidence.entries()) {
      if (citation.document.tenantId !== request.boundary.tenantId) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "document", "tenantId"],
          message: "Evidence belongs to a different tenant.",
        });
      }
      const authorizedFile = authorizedFiles.get(citation.document.documentId);
      if (
        citation.document.corpusRootId !==
        (authorizedFile?.corpusRootId ?? request.boundary.corpusRootId)
      ) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "document", "corpusRootId"],
          message: "Evidence belongs to a different corpus root.",
        });
      }
      if (!selected.has(citation.document.documentId)) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "document", "documentId"],
          message: "Evidence is outside the exact selected document set.",
        });
      }
      if (authorizedFile?.dropboxRevision !== citation.document.dropboxRevision) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "document", "dropboxRevision"],
          message: "Evidence does not match the active authorized document revision.",
        });
      }
    }
  });

export type GroundedAnswerRequest = z.input<typeof groundedAnswerRequestSchema>;

export interface AiOperation<T> {
  value: T;
  operation: OperationMetadata;
}

export interface GroundedAnswerResult {
  answer: GroundedAnswer;
  citations: Citation[];
  retrieval: RetrievalTrace;
  operation: OperationMetadata;
}

export const synthesisSectionSchema = z.object({
  id: opaqueIdSchema,
  title: z.string().min(1).max(500),
  purpose: z.string().min(1).max(2_000),
  sourceDocumentIds: z.array(opaqueIdSchema).min(1).max(100),
  evidenceCitationIds: z.array(opaqueIdSchema).min(1).max(100),
  basis: z.enum(["explicit", "inferred", "mixed"]),
});

export const synthesisPlanSchema = z.object({
  recipe: synthesisRecipeSchema,
  title: z.string().min(1).max(500),
  objective: z.string().min(1).max(4_000),
  sections: z.array(synthesisSectionSchema).min(1).max(40),
  unresolvedQuestions: z.array(z.string().min(1).max(2_000)).max(50),
  guardrails: z.array(z.string().min(1).max(2_000)).min(1).max(30),
});

export type SynthesisPlan = z.infer<typeof synthesisPlanSchema>;

export const frozenSynthesisSourceSchema = documentIdentitySchema.extend({
  modifiedAt: z.iso.datetime().optional(),
});

export type FrozenSynthesisSource = z.infer<typeof frozenSynthesisSourceSchema>;

export const synthesisInputSchema = z
  .object({
    runId: opaqueIdSchema,
    tenantId: opaqueIdSchema,
    workspaceId: opaqueIdSchema,
    corpusRootId: opaqueIdSchema,
    corpusRootIds: z.array(opaqueIdSchema).min(1).max(100).optional(),
    recipe: synthesisRecipeSchema,
    artifactKind: artifactKindSchema.optional(),
    artifactTitle: z.string().trim().min(1).max(500).optional(),
    coverageMode: coverageModeSchema.default("focused"),
    goal: z.string().trim().min(1).max(8_000),
    outline: z.array(z.string().trim().min(1).max(500)).max(40).default([]),
    sources: z.array(frozenSynthesisSourceSchema).min(1).max(100),
    evidence: z.array(citationSchema).min(1).max(100),
    regexScope: z.string().min(1).max(200),
    regexCategories: z.array(z.string().min(1).max(200)).max(14),
    readingProtocol: z
      .object({
        id: z.string().min(1).max(200),
        version: z.string().min(1).max(100),
        promptVersion: z.string().min(1).max(200),
        sha256: z.string().regex(/^[a-f0-9]{64}$/u),
        instructions: z.string().min(100).max(16_000),
      })
      .optional(),
    readingPlanSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    evidencePacketSha256: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    evidenceContentFingerprint: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
    allowedConceptIds: z.array(z.string().min(1).max(300)).max(500).default([]),
    allowedSenseIds: z.array(z.string().min(1).max(300)).max(500).default([]),
    allowedRelationIds: z.array(z.string().min(1).max(300)).max(100).default([]),
    allowedHyperedgeIds: z.array(z.string().min(1).max(300)).max(100).default([]),
    allowedRecursionIds: z.array(z.string().min(1).max(300)).max(100).default([]),
  })
  .superRefine((input, context) => {
    const configuredRootIds = input.corpusRootIds;
    const allowedRootIds = new Set(
      configuredRootIds ?? input.sources.map((source) => source.corpusRootId),
    );
    if (!allowedRootIds.has(input.corpusRootId)) {
      context.addIssue({
        code: "custom",
        path: ["corpusRootIds"],
        message: "The primary corpus root must be present in the frozen authorized root set.",
      });
    }
    if (
      configuredRootIds !== undefined &&
      new Set(configuredRootIds).size !== configuredRootIds.length
    ) {
      context.addIssue({
        code: "custom",
        path: ["corpusRootIds"],
        message: "Frozen authorized corpus root IDs must be unique.",
      });
    }
    const sources = new Map<string, FrozenSynthesisSource>();
    for (const [index, source] of input.sources.entries()) {
      if (source.tenantId !== input.tenantId) {
        context.addIssue({
          code: "custom",
          path: ["sources", index, "tenantId"],
          message: "Frozen synthesis source belongs to a different tenant.",
        });
      }
      if (!allowedRootIds.has(source.corpusRootId)) {
        context.addIssue({
          code: "custom",
          path: ["sources", index, "corpusRootId"],
          message: "Frozen synthesis source belongs to an unauthorized corpus root.",
        });
      }
      if (sources.has(source.documentId)) {
        context.addIssue({
          code: "custom",
          path: ["sources", index, "documentId"],
          message: "A synthesis can freeze only one exact revision of each document.",
        });
      }
      sources.set(source.documentId, source);
    }

    const citationIds = new Set<string>();
    const passageIds = new Set<string>();
    for (const [index, citation] of input.evidence.entries()) {
      const source = sources.get(citation.document.documentId);
      if (citationIds.has(citation.id)) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "id"],
          message: "Synthesis citation IDs must be unique.",
        });
      }
      if (passageIds.has(citation.passageId)) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "passageId"],
          message: "A retrieved passage cannot be supplied more than once.",
        });
      }
      citationIds.add(citation.id);
      passageIds.add(citation.passageId);
      if (!source) {
        context.addIssue({
          code: "custom",
          path: ["evidence", index, "document", "documentId"],
          message: "Synthesis evidence is outside the frozen source set.",
        });
        continue;
      }
      const identityFields = [
        "tenantId",
        "corpusRootId",
        "dropboxFileId",
        "dropboxRevision",
        "displayPath",
        "sourceChecksum",
        "normalizedChecksum",
        "extension",
      ] as const;
      for (const field of identityFields) {
        if (citation.document[field] !== source[field]) {
          context.addIssue({
            code: "custom",
            path: ["evidence", index, "document", field],
            message: `Synthesis evidence does not match the frozen source ${field}.`,
          });
        }
      }
    }
  });

export type SynthesisInput = z.input<typeof synthesisInputSchema>;

const diagramNodeSchema = z.object({
  id: opaqueIdSchema,
  label: z.string().min(1).max(300),
  kind: z.enum(["source_concept", "source_sense", "application_synthesis"]),
  conceptOrSenseId: z.string().min(1).max(300).nullable(),
  citationIds: z.array(opaqueIdSchema).max(20),
  focality: z.enum(["query_local", "ordinary"]).default("ordinary"),
});

const diagramEdgeSchema = z.object({
  id: opaqueIdSchema,
  sourceNodeId: opaqueIdSchema,
  targetNodeId: opaqueIdSchema,
  label: z.string().min(1).max(300),
  relationId: z.string().min(1).max(300).nullable(),
  citationIds: z.array(opaqueIdSchema).max(20),
  polarity: z.enum(["positive", "negative", "noncollapse", "evidence_only"]),
  causal: z.boolean().default(false),
});

export const synthesisDraftSchema = z.object({
  title: z.string().min(1).max(500),
  bodyMarkdown: z.string().min(1).max(1_000_000),
  limitations: z.array(z.string().min(1).max(2_000)).min(1).max(50),
  citedCitationIds: z.array(opaqueIdSchema).min(1).max(100),
  publicOutline: z.array(z.string().min(1).max(500)).max(40).default([]),
  conceptIdsUsed: z.array(z.string().min(1).max(300)).max(500).default([]),
  senseIdsUsed: z.array(z.string().min(1).max(300)).max(500).default([]),
  relationIdsUsed: z.array(z.string().min(1).max(300)).max(100).default([]),
  hyperedgeIdsUsed: z.array(z.string().min(1).max(300)).max(100).default([]),
  recursionIdsUsed: z.array(z.string().min(1).max(300)).max(100).default([]),
  sourcePostureQualifications: z.array(z.string().min(1).max(500)).max(100).default([]),
  coverageAuditFlags: z.array(z.string().min(1).max(200)).max(100).default([]),
  completionStatus: z.enum(["complete", "partial", "insufficient_evidence"]).default("complete"),
  validationIssueCodes: z.array(validationIssueCodeSchema).max(50).default([]),
  diagram: z
    .object({
      nodes: z.array(diagramNodeSchema).min(1).max(100),
      edges: z.array(diagramEdgeSchema).max(200),
      hyperedgeIds: z.array(z.string().min(1).max(300)).max(100),
      recursionIds: z.array(z.string().min(1).max(300)).max(100),
    })
    .nullable(),
});

export type SynthesisDraft = z.infer<typeof synthesisDraftSchema>;

export interface SynthesisDraftRequest {
  input: SynthesisInput;
  plan: SynthesisPlan;
  maxOutputTokens?: number;
}

export const retrievalManifestPassageSchema = z.object({
  citationId: opaqueIdSchema,
  passageId: opaqueIdSchema,
  documentId: opaqueIdSchema,
  dropboxFileId: z.string().min(1),
  dropboxRevision: z.string().min(1),
  displayPath: z.string().startsWith("/"),
  locator: citationSchema.shape.locator,
  passageHash: z.string().regex(/^[a-f0-9]{64}$/u),
  retrievalSignals: z.array(retrievalSignalSchema),
  relationContributions: z.array(relationContributionSchema).default([]),
  independentEvidenceWeight: z.number().positive().max(1).default(1),
  openaiFileId: z.string().optional(),
  vectorStoreId: z.string().optional(),
});

const provenanceOutputSchema = z.object({
  path: z.string().startsWith("/"),
  dropboxRevision: z.string().min(1),
  artifactSha256: z.string().regex(/^[a-f0-9]{64}$/u),
});

const provenanceModelSchema = z.object({
  id: z.string().min(1),
  adapterVersion: z.literal(OPENAI_ADAPTER_VERSION),
  requestId: z.string().optional(),
  usage: aiUsageSchema,
  configuration: z
    .record(z.string(), z.unknown())
    .refine((configuration) => Object.keys(configuration).length > 0, {
      message: "Model configuration must not be empty.",
    }),
});

const provenanceRetrievalConfigurationSchema = z
  .record(z.string(), z.unknown())
  .refine((configuration) => Object.keys(configuration).length > 0, {
    message: "Retrieval configuration must not be empty.",
  });

const provenanceSynthesisSchema = z.object({
  recipe: synthesisRecipeSchema,
  promptVersion: z.string().min(1),
  plan: synthesisPlanSchema,
  planSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  settings: z.record(z.string(), z.unknown()),
  settingsSha256: z.string().regex(/^[a-f0-9]{64}$/u),
});

const provenanceCommonShape = {
  runId: opaqueIdSchema,
  tenantRef: opaqueIdSchema,
  workspaceRef: opaqueIdSchema,
  corpusRootRef: opaqueIdSchema,
  output: provenanceOutputSchema,
  model: provenanceModelSchema,
  sources: z.array(frozenSynthesisSourceSchema).min(1),
  synthesis: provenanceSynthesisSchema,
  applicationVersion: z.string().min(1),
  createdAt: z.iso.datetime(),
  approvedAt: z.iso.datetime(),
  writtenAt: z.iso.datetime(),
} as const;

/** Historical reader only. New manifests are always emitted as v2. */
export const legacyProvenanceManifestV1Schema = z.object({
  schemaVersion: z.literal("agng-provenance-v1"),
  ...provenanceCommonShape,
  retrieval: z.object({
    vectorStoreId: z.string().min(3),
    configuration: provenanceRetrievalConfigurationSchema,
    passages: z.array(retrievalManifestPassageSchema),
  }),
  regex: z.object({
    databaseSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    scopes: z.array(z.string().min(1)).min(1),
    categories: z.array(z.string().min(1)).max(14),
  }),
});

export const sourcePostureFilterSchema = z.enum([
  "formal_technical",
  "synthetic_framework",
  "poetic_philosophical",
  "clinical_ethical",
  "phenomenological_report",
  "methodological_proposal",
  "hypothetical_or_subjunctive",
  "metaphorical_or_analogical",
  "cultural_or_linguistic",
  "external_claim_by_source",
  "negated_or_disclaimed",
  "quoted_or_attributed",
  "indeterminate",
]);

export const modalityFilterSchema = z.enum([
  "affirmative",
  "negative",
  "interrogative",
  "conditional_or_subjunctive",
  "quoted_or_attributed",
  "mixed",
  "indeterminate",
]);

export type SourcePostureFilter = z.infer<typeof sourcePostureFilterSchema>;
export type ModalityFilter = z.infer<typeof modalityFilterSchema>;

export const provenanceCalibrationSchema = z.object({
  overlay: z.object({
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
    version: z.string().min(1).max(200),
  }),
  contextualAnnotation: z.object({
    version: z.string().min(1).max(200),
    methods: z.array(z.string().min(1).max(100)).min(1).max(10),
  }),
  selectedFilters: z.object({
    sourcePostures: z.array(sourcePostureFilterSchema).max(13),
    modalities: z.array(modalityFilterSchema).max(7),
  }),
  queryExpansionProfile: z.string().min(1).max(200),
});

export const provenanceOntologyComponentSchema = z.object({
  kind: z.enum(["base", "calibration", "seed_terminology", "critical_correction"]),
  id: z.string().min(1).max(200),
  version: z.string().min(1).max(200),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
});

export const provenanceOntologySchema = z
  .object({
    runtimeSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    components: z.array(provenanceOntologyComponentSchema).min(2).max(10),
  })
  .superRefine((ontology, context) => {
    const identities = ontology.components.map(
      (component) => `${component.kind}:${component.id}:${component.version}:${component.sha256}`,
    );
    if (new Set(identities).size !== identities.length) {
      context.addIssue({
        code: "custom",
        path: ["components"],
        message: "Ontology components must appear exactly once in provenance.",
      });
    }
  });

export const provenancePhase7Schema = z.object({
  artifact: z.object({
    kind: artifactKindSchema,
    title: z.string().min(1).max(500),
    coverageMode: coverageModeSchema,
  }),
  readingProtocol: z.object({
    id: z.string().min(1).max(200),
    version: z.string().min(1).max(200),
    sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  corpus17BindingSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  readingPlanSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  evidencePacketSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  evidenceContentFingerprint: z.string().regex(/^[a-f0-9]{64}$/u),
  methodTrace: z.object({
    conceptIds: z.array(z.string().min(1).max(300)).max(500),
    senseIds: z.array(z.string().min(1).max(300)).max(500),
    relationIds: z.array(z.string().min(1).max(300)).max(100),
    hyperedgeIds: z.array(z.string().min(1).max(300)).max(100),
    recursionIds: z.array(z.string().min(1).max(300)).max(100),
    coverage: z.array(z.unknown()).max(100),
    validationIssueCodes: z.array(validationIssueCodeSchema).max(50),
    repairCount: z.number().int().min(0).max(1),
  }),
  approval: z.object({
    runId: opaqueIdSchema,
    approvedByUserRef: opaqueIdSchema,
    approvedAt: z.iso.datetime(),
  }),
});

export const provenanceManifestV2Schema = z.object({
  schemaVersion: z.literal("agng-provenance-v2"),
  ...provenanceCommonShape,
  retrieval: z.object({
    vectorStoreId: z.string().min(3),
    vectorStoreIds: z.array(z.string().min(3)).min(1).max(100),
    configuration: provenanceRetrievalConfigurationSchema,
    passages: z.array(retrievalManifestPassageSchema),
  }),
  regex: z.object({
    baseDatabaseSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    scopes: z.array(z.string().min(1)).min(1),
    categories: z.array(z.string().min(1)).max(14),
  }),
  calibration: provenanceCalibrationSchema,
  /** Optional only for historical v2 manifests emitted before composite terminology layers. */
  ontology: provenanceOntologySchema.optional(),
  /** Present for Corpus Artifact runs governed by the Phase 7 reading protocol. */
  phase7: provenancePhase7Schema.optional(),
});

export const provenanceManifestSchema = z.discriminatedUnion("schemaVersion", [
  legacyProvenanceManifestV1Schema,
  provenanceManifestV2Schema,
]);

export type ProvenanceManifest = z.infer<typeof provenanceManifestSchema>;
export type ProvenanceManifestV2 = z.infer<typeof provenanceManifestV2Schema>;

export interface ProvenanceInput {
  runId: string;
  tenantRef: string;
  workspaceRef: string;
  corpusRootRef: string;
  outputPath: string;
  outputDropboxRevision: string;
  artifactMarkdown: string;
  model: string;
  requestId?: string;
  usage: AiUsage;
  vectorStoreId: string;
  vectorStoreIds?: string[];
  retrievalConfiguration: Record<string, unknown>;
  passages: z.input<typeof retrievalManifestPassageSchema>[];
  regexDatabaseSha256: string;
  calibrationOverlaySha256: string;
  calibrationOverlayVersion: string;
  ontologyRuntimeSha256: string;
  ontologyComponents: z.input<typeof provenanceOntologyComponentSchema>[];
  contextualAnnotationVersion: string;
  contextualAnnotationMethods: string[];
  selectedSourcePostureFilters: SourcePostureFilter[];
  selectedModalityFilters: ModalityFilter[];
  queryExpansionProfile: string;
  regexScopes: string[];
  regexCategories: string[];
  sources: FrozenSynthesisSource[];
  recipe: SynthesisRecipe;
  plan: SynthesisPlan;
  synthesisSettings: Record<string, unknown> & {
    model: Record<string, unknown>;
    retrieval: Record<string, unknown>;
  };
  promptVersion: string;
  applicationVersion: string;
  createdAt: string;
  approvedAt: string;
  writtenAt: string;
  phase7?: z.input<typeof provenancePhase7Schema>;
}

export interface UploadNormalizedDocumentInput {
  vectorStoreId: string;
  filename: string;
  content: string | Uint8Array;
  idempotencyKey?: string;
  attributes: HostedAttributes & {
    tenant_id: string;
    corpus_root_id: string;
    document_id: string;
    dropbox_revision: string;
    document_revision_key: string;
    extension: string;
    ingestion_version: string;
  };
}

export interface HostedDocumentReference {
  openaiFileId: string;
  vectorStoreFileId: string;
  vectorStoreId: string;
  status: "completed";
}

export interface CreateVectorStoreInput {
  name: string;
  expiresAfterDays?: number;
  idempotencyKey?: string;
}

export interface VectorStoreReference {
  id: string;
  name: string;
}

export interface AiAdapter {
  createVectorStore(
    input: CreateVectorStoreInput,
    signal?: AbortSignal,
  ): Promise<VectorStoreReference>;
  uploadNormalizedDocument(
    input: UploadNormalizedDocumentInput,
    signal?: AbortSignal,
  ): Promise<HostedDocumentReference>;
  getVectorStoreStatus(vectorStoreId: string, signal?: AbortSignal): Promise<"ready" | "missing">;
  deleteHostedDocument(
    vectorStoreId: string,
    openaiFileId: string,
    signal?: AbortSignal,
  ): Promise<void>;
  deleteVectorStore(vectorStoreId: string, signal?: AbortSignal): Promise<void>;
  retrieve(request: RetrievalRequest, signal?: AbortSignal): Promise<RetrievalTrace>;
  answer(request: GroundedAnswerRequest, signal?: AbortSignal): Promise<GroundedAnswerResult>;
  planSynthesis(input: SynthesisInput, signal?: AbortSignal): Promise<AiOperation<SynthesisPlan>>;
  draftSynthesis(
    request: SynthesisDraftRequest,
    signal?: AbortSignal,
  ): Promise<AiOperation<SynthesisDraft>>;
  cancelResponse(responseId: string, signal?: AbortSignal): Promise<void>;
}

export function activeDocumentRevisionKey(document: DocumentIdentity): string {
  return `${document.documentId}:${document.dropboxRevision}`;
}

export function recipeDisplayName(recipe: SynthesisRecipe): string {
  return recipe
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}
