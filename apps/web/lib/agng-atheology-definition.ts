import { z } from "zod";

export const ATHEOLOGY_RUN_PATH =
  "GENERATIONS/RLDLOMLAN/agng-atheology/agng-atheology-run8-20261016T163500Z/APP_RUN.json";
export const ATHEOLOGY_RUN_DIRECTORY = ATHEOLOGY_RUN_PATH.slice(
  0,
  ATHEOLOGY_RUN_PATH.lastIndexOf("/"),
);
export const ATHEOLOGY_FORMS = [
  "parable",
  "aphorism",
  "aporia",
  "meta",
  "claim",
  "protected_void",
  "generated_void",
  "short_essay",
] as const;
export const ATHEOLOGY_REQUEST_LIMIT = 6;

const identifier = z.string().regex(/^[A-Za-z0-9_.:-]{1,180}$/u);
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
export const atheologyVisibilitySchema = z.enum(["public", "private"]);
export const atheologySourceSchema = z
  .object({
    sourceId: identifier,
    title: z.string().min(1).max(500),
    path: z.string().min(1).max(2_000).optional(),
    snapshotPath: z.string().min(1).max(2_000).optional(),
    sha256: digest,
    excerpt: z.string().min(1).max(20_000),
    startLine: z.number().int().positive(),
    endLine: z.number().int().positive(),
    visibility: atheologyVisibilitySchema,
    provenanceClass: z.string().min(1).max(200),
    locator: z.string().min(1).max(500),
    url: z.string().url().optional(),
  })
  .refine((source) => source.endLine >= source.startLine, "Source line window is invalid.")
  .refine(
    (source) => Boolean(source.path || source.snapshotPath),
    "A frozen local witness is required.",
  );

export const atheologyEntrySchema = z.object({
  entryId: identifier,
  form: z.enum(ATHEOLOGY_FORMS),
  title: z.string().min(1).max(300),
  body: z.string().min(1).max(16_000),
  sourceIds: z.array(identifier).max(12),
  evidenceClass: z.string().min(1).max(200),
  interpretiveLeap: z.string().max(4_000),
  visibility: atheologyVisibilitySchema,
});

export const atheologyRunSchema = z
  .object({
    schema: z.literal("agng-atheology-run-v1"),
    runId: identifier,
    title: z.string().min(1).max(300),
    ownerTenantId: identifier,
    provider: z.literal("claude"),
    status: z.string().min(1).max(200),
    publicationDecision: z.literal("PENDING"),
    externalReferences: z
      .array(
        z.object({
          sourceId: identifier,
          title: z.string().min(1).max(500),
          url: z.string().url(),
          locator: z.string().min(1).max(500),
          provenanceClass: z.string().min(1).max(200),
          verificationStatus: z.string().min(1).max(200),
        }),
      )
      .max(30)
      .optional(),
    sourceWitnesses: z.array(atheologySourceSchema).min(1).max(24),
    entries: z.array(atheologyEntrySchema).max(250),
  })
  .superRefine((run, context) => {
    const sources = new Map(run.sourceWitnesses.map((source) => [source.sourceId, source]));
    const externalIds = new Set((run.externalReferences ?? []).map((source) => source.sourceId));
    if (
      externalIds.size !== (run.externalReferences ?? []).length ||
      [...externalIds].some((id) => sources.has(id))
    ) {
      context.addIssue({ code: "custom", message: "Duplicate external source identity." });
    }
    if (sources.size !== run.sourceWitnesses.length)
      context.addIssue({ code: "custom", message: "Duplicate source identity." });
    if (new Set(run.entries.map((entry) => entry.entryId)).size !== run.entries.length)
      context.addIssue({ code: "custom", message: "Duplicate entry identity." });
    for (const entry of run.entries) {
      for (const sourceId of entry.sourceIds) {
        const source = sources.get(sourceId);
        if (
          (!source && !externalIds.has(sourceId)) ||
          (entry.visibility === "public" && source && source.visibility !== "public")
        ) {
          context.addIssue({
            code: "custom",
            message: "Entry source is unknown or outside its audience.",
          });
        }
      }
    }
  });

export const atheologyRequestSchema = z
  .object({
    perspective: atheologyVisibilitySchema,
    form: z.enum(["parable", "aphorism", "aporia", "short_essay"]),
    prompt: z.string().trim().min(1).max(1_200),
    sourceIds: z.array(identifier).min(1).max(3),
    requestId: z.string().uuid(),
  })
  .strict();

export const atheologyDraftSchema = z
  .object({
    title: z.string().min(1).max(200),
    body: z.string().min(1).max(8_000),
    sourceIds: z.array(identifier).min(1).max(3),
    interpretiveLeap: z.string().max(1_200),
  })
  .strict();

export type AtheologyRun = z.infer<typeof atheologyRunSchema>;
export type AtheologySource = z.infer<typeof atheologySourceSchema>;
export type AtheologyEntry = z.infer<typeof atheologyEntrySchema>;
export type AtheologyRequest = z.infer<typeof atheologyRequestSchema>;
export type AtheologyPerspective = z.infer<typeof atheologyVisibilitySchema>;
export interface AtheologyInteractiveResult {
  schema: "agng-atheology-interactive-v1";
  runId: string;
  parentRunId: string;
  generatedAt: string;
  provider: "openai" | "deterministic_mock";
  model: string;
  responseId: string;
  usage: { inputTokens: number; outputTokens: number } | null;
  publicationDecision: "PENDING";
  evidenceClass: "GENERATED";
  perspective: AtheologyPerspective;
  form: AtheologyRequest["form"];
  sourceRevisionDigests: Record<string, string>;
  draft: z.infer<typeof atheologyDraftSchema>;
}
export interface AtheologyConsoleData {
  run: AtheologyRun;
  mock: boolean;
  perspective: AtheologyPerspective;
  requestsRemaining: number;
  active: boolean;
}

export function projectAtheologyRun(
  run: AtheologyRun,
  perspective: AtheologyPerspective,
): AtheologyRun {
  return {
    ...run,
    entries: run.entries.filter((entry) => entry.visibility === perspective),
    sourceWitnesses: run.sourceWitnesses.filter(
      (source) => perspective === "private" || source.visibility === "public",
    ),
  };
}

export function validateAtheologyDraft(value: unknown, selectedSourceIds: readonly string[]) {
  const draft = atheologyDraftSchema.parse(value);
  const allowed = new Set(selectedSourceIds);
  if (
    new Set(draft.sourceIds).size !== draft.sourceIds.length ||
    draft.sourceIds.some((id) => !allowed.has(id))
  ) {
    throw new Error("The generated source references did not match the frozen selection.");
  }
  return draft;
}
