import { z } from "zod";

export const CORPUS_JOB_BACKOFF_TYPE = "agng_bounded_exponential_jitter" as const;
export const CORPUS_JOB_BACKOFF = {
  type: CORPUS_JOB_BACKOFF_TYPE,
  delay: 1_000,
} as const;

const tenantJobSchema = z.object({
  tenantId: opaqueId(),
  requestedByUserId: opaqueId(),
  idempotencyKey: z.string().min(16).max(300),
});

export const syncJobSchema = tenantJobSchema.extend({
  kind: z.literal("sync_corpus"),
  corpusRootId: opaqueId(),
  dropboxConnectionId: opaqueId(),
  mode: z.enum(["initial", "incremental", "reconcile"]),
});

export const ingestJobSchema = tenantJobSchema.extend({
  kind: z.literal("ingest_revision"),
  corpusRootId: opaqueId(),
  documentId: opaqueId(),
  dropboxFileId: z.string().min(1),
  dropboxRevision: z.string().min(1),
  path: z.string().startsWith("/"),
});

export const synthesisJobSchema = tenantJobSchema.extend({
  kind: z.literal("synthesize"),
  synthesisRunId: opaqueId(),
  corpusRootId: opaqueId(),
  sourceRevisions: z
    .array(
      z.object({
        documentId: opaqueId(),
        dropboxRevision: z.string().min(1),
        sourceChecksum: z.string().regex(/^[a-f0-9]{64}$/u),
      }),
    )
    .min(1)
    .max(100),
});

export const cleanupJobSchema = tenantJobSchema
  .extend({
    kind: z.literal("cleanup_hosted_data"),
    documentVersionId: opaqueId().optional(),
    connectionId: opaqueId().optional(),
    vectorStoreId: z.string().optional(),
    hostedFileId: z.string().optional(),
  })
  .superRefine((job, context) => {
    const hostedFileTarget = job.hostedFileId !== undefined || job.vectorStoreId !== undefined;
    if (job.hostedFileId !== undefined && job.vectorStoreId === undefined) {
      context.addIssue({
        code: "custom",
        path: ["vectorStoreId"],
        message: "Hosted-file cleanup requires its vector store identifier.",
      });
    }
    const targetCount =
      Number(job.documentVersionId !== undefined) +
      Number(job.connectionId !== undefined) +
      Number(hostedFileTarget);
    if (targetCount !== 1) {
      context.addIssue({
        code: "custom",
        path: [],
        message: "Cleanup must identify exactly one tenant-owned cleanup target.",
      });
    }
  });

/**
 * Bounded pointer to an already-persisted cloud claim. Private request text and source bodies never
 * enter Redis; the worker must re-read and verify the immutable local mapping before processing.
 */
export const cloudMemberJobSchema = z
  .object({
    kind: z.literal("process_cloud_member_job"),
    ownerTenantId: opaqueId(),
    tenantId: opaqueId(),
    cloudJobMappingId: opaqueId(),
    cloudJobId: opaqueId(),
    localRunId: opaqueId(),
    idempotencyKey: z.string().min(16).max(300),
    claimEnvelopeSha256: z.string().regex(/^[a-f0-9]{64}$/u),
    requestKind: z.enum(["source_bounded_question", "artifact_generation"]),
    frozenProfile: z
      .object({
        profileId: opaqueId(),
        profileVersion: z.number().int().positive(),
        profileChecksum: z.string().regex(/^[a-f0-9]{64}$/u),
        releaseId: opaqueId().optional(),
        releaseVersion: z.number().int().positive().optional(),
        releaseChecksum: z
          .string()
          .regex(/^[a-f0-9]{64}$/u)
          .optional(),
      })
      .strict(),
  })
  .strict()
  .refine((job) => job.ownerTenantId !== job.tenantId, {
    path: ["tenantId"],
    message: "Cloud member work cannot execute in the owner tenant",
  });

export const corpusJobSchema = z.discriminatedUnion("kind", [
  syncJobSchema,
  ingestJobSchema,
  synthesisJobSchema,
  cleanupJobSchema,
  cloudMemberJobSchema,
]);

export type CorpusJob = z.infer<typeof corpusJobSchema>;
export type SyncJob = z.infer<typeof syncJobSchema>;
export type IngestJob = z.infer<typeof ingestJobSchema>;
export type SynthesisJob = z.infer<typeof synthesisJobSchema>;
export type CleanupJob = z.infer<typeof cleanupJobSchema>;
export type CloudMemberJob = z.infer<typeof cloudMemberJobSchema>;

export const QUEUE_NAMES = {
  corpus: "agng-corpus-jobs-v1",
} as const;

function opaqueId() {
  return z.string().min(3).max(160);
}
