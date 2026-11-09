import { z } from "zod";

export const opaqueIdSchema = z.string().min(3).max(160);

export const locatorSchema = z
  .object({
    page: z.number().int().positive().optional(),
    heading: z.string().min(1).max(500).optional(),
    paragraph: z.number().int().positive().optional(),
    lineStart: z.number().int().positive().optional(),
    lineEnd: z.number().int().positive().optional(),
    chunk: z.number().int().nonnegative().optional(),
  })
  .refine(
    (locator) => Object.values(locator).some((value) => value !== undefined),
    "A source locator must include at least one reliable coordinate.",
  )
  .refine(
    (locator) =>
      locator.lineStart === undefined ||
      locator.lineEnd === undefined ||
      locator.lineEnd >= locator.lineStart,
    "lineEnd must be greater than or equal to lineStart.",
  );

export type SourceLocator = z.infer<typeof locatorSchema>;

export const documentIdentitySchema = z.object({
  tenantId: opaqueIdSchema,
  corpusRootId: opaqueIdSchema,
  documentId: opaqueIdSchema,
  dropboxFileId: z.string().min(1),
  dropboxRevision: z.string().min(1),
  displayPath: z.string().startsWith("/"),
  sourceChecksum: z.string().regex(/^[a-f0-9]{64}$/u),
  normalizedChecksum: z.string().regex(/^[a-f0-9]{64}$/u),
  extension: z.string().startsWith("."),
});

export type DocumentIdentity = z.infer<typeof documentIdentitySchema>;

export const citationSchema = z.object({
  id: opaqueIdSchema,
  passageId: opaqueIdSchema,
  document: documentIdentitySchema,
  locator: locatorSchema,
  excerpt: z.string().min(1).max(4_000),
  passageHash: z.string().regex(/^[a-f0-9]{64}$/u),
});

export type Citation = z.infer<typeof citationSchema>;

export const retrievalModeSchema = z.enum(["exact", "regex", "semantic"]);
export type RetrievalMode = z.infer<typeof retrievalModeSchema>;

export const retrievalSignalSchema = z.object({
  mode: retrievalModeSchema,
  rank: z.number().int().positive(),
  score: z.number().finite().optional(),
  explanation: z.string().min(1).max(500),
});

export const regexContributionSchema = z.object({
  canonicalTerm: z.string().min(1),
  surfaceForm: z.string().min(1),
  category: z.string().min(1),
  scope: z.string().min(1),
  relationship: z.enum(["canonical", "alias", "inflection"]),
  ambiguous: z.boolean(),
  anchored: z.boolean(),
  origin: z
    .enum(["corpus_database", "calibration_addendum", "seed_terminology", "critical_correction"])
    .optional(),
  overlayVersion: z.string().min(1).max(200).optional(),
  overlaySha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  componentId: z.string().min(1).max(200).optional(),
  componentVersion: z.string().min(1).max(100).optional(),
  componentSha256: z
    .string()
    .regex(/^[a-f0-9]{64}$/u)
    .optional(),
  stableConceptId: z.string().min(1).max(300).optional(),
  matchRanking: z.enum(["low", "low_without_anchor", "normal", "source_local"]).optional(),
});

export type RegexContribution = z.infer<typeof regexContributionSchema>;

export const transitionContributionSchema = z.object({
  pattern: z.string().min(1).max(200),
  observable: z.string().min(1).max(500),
  organizingConcept: z.string().min(1).max(500),
  evidenceSpan: z.string().min(1).max(2_000),
});

export type TransitionContribution = z.infer<typeof transitionContributionSchema>;

export const relationContributionSchema = z.object({
  relationId: z.string().min(1).max(240),
  source: z.string().min(1).max(500),
  predicate: z.string().min(1).max(200),
  target: z.string().min(1).max(500),
  sourceConceptId: z.string().min(1).max(300).optional(),
  targetConceptId: z.string().min(1).max(300).optional(),
  relationKind: z.enum(["typed_relation", "atomic_hyperedge"]).default("typed_relation"),
  hyperedgeId: z.string().min(1).max(300).optional(),
  endpointConceptIds: z.array(z.string().min(1).max(300)).max(64).optional(),
  componentId: z.string().min(1).max(200),
  componentVersion: z.string().min(1).max(100),
  componentSha256: z.string().regex(/^[a-f0-9]{64}$/u),
  locators: z.array(z.string().min(1).max(100)).max(32),
  guardrail: z.string().min(1).max(2_000).optional(),
});

export type RelationContribution = z.infer<typeof relationContributionSchema>;

export const retrievedPassageSchema = z
  .object({
    id: opaqueIdSchema,
    document: documentIdentitySchema,
    locator: locatorSchema,
    excerpt: z.string().min(1).max(8_000),
    excerptHash: z.string().regex(/^[a-f0-9]{64}$/u),
    normalizedCharacterStart: z.number().int().nonnegative().optional(),
    normalizedCharacterEnd: z.number().int().positive().optional(),
    openaiFileId: z.string().optional(),
    vectorStoreId: z.string().optional(),
    signals: z.array(retrievalSignalSchema).min(1),
    regexContributions: z.array(regexContributionSchema),
    transitionContributions: z.array(transitionContributionSchema).default([]),
    relationContributions: z.array(relationContributionSchema).default([]),
    fusedRank: z.number().int().positive(),
  })
  .superRefine((passage, context) => {
    if (
      passage.normalizedCharacterStart !== undefined &&
      passage.normalizedCharacterEnd !== undefined &&
      passage.normalizedCharacterEnd <= passage.normalizedCharacterStart
    ) {
      context.addIssue({
        code: "custom",
        path: ["normalizedCharacterEnd"],
        message: "The normalized passage end must follow its start.",
      });
    }
  });

export type RetrievedPassage = z.infer<typeof retrievedPassageSchema>;

export const synthesisRecipeSchema = z.enum([
  "synthetic_architecture",
  "comprehensive_synthesis",
  "glossary",
  "cross_document_comparison",
  "chronology",
  "contradiction_variant_map",
  "custom_synthesis",
]);

export type SynthesisRecipe = z.infer<typeof synthesisRecipeSchema>;

export const runStatusSchema = z.enum([
  "queued",
  "running",
  "awaiting_approval",
  "approved",
  "completed",
  "cancelled",
  "failed",
]);

export type RunStatus = z.infer<typeof runStatusSchema>;

export const exactSearchSchema = z.object({
  query: z.string().trim().max(500).default(""),
  exactName: z.string().trim().max(500).optional(),
  pathPrefix: z.string().startsWith("/").optional(),
  extension: z.string().startsWith(".").optional(),
  modifiedAfter: z.iso.datetime().optional(),
  modifiedBefore: z.iso.datetime().optional(),
  dropboxFileId: z.string().min(1).optional(),
});

export type ExactSearch = z.infer<typeof exactSearchSchema>;
