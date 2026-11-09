import { describe, expect, it } from "vitest";

import { cleanupJobSchema } from "../src/jobs.js";

const baseJob = {
  kind: "cleanup_hosted_data" as const,
  tenantId: "tenant_001",
  requestedByUserId: "user_001",
  idempotencyKey: "cleanup-idempotency-0001",
};

describe("cleanup job boundaries", () => {
  it("accepts a tenant-owned Dropbox connection as one durable cleanup target", () => {
    expect(cleanupJobSchema.parse({ ...baseJob, connectionId: "connection_001" })).toMatchObject({
      connectionId: "connection_001",
    });
  });

  it("requires exactly one complete cleanup target", () => {
    expect(cleanupJobSchema.safeParse(baseJob).success).toBe(false);
    expect(
      cleanupJobSchema.safeParse({
        ...baseJob,
        connectionId: "connection_001",
        documentVersionId: "version_001",
      }).success,
    ).toBe(false);
    expect(cleanupJobSchema.safeParse({ ...baseJob, hostedFileId: "file_001" }).success).toBe(
      false,
    );
    expect(
      cleanupJobSchema.safeParse({
        ...baseJob,
        hostedFileId: "file_001",
        vectorStoreId: "vs_001",
      }).success,
    ).toBe(true);
  });
});
