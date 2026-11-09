import { createHash } from "node:crypto";
import { access, link, mkdtemp, readFile, readdir, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { CloudPrivateStorage } from "../src/cloud-private-storage.js";

describe("cloud-private local storage", () => {
  it("idempotently erases canonical targets and pending crash remnants", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-canonical-delete-"));
    const storage = new CloudPrivateStorage(root);
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const cloudJobId = "123e4567-e89b-42d3-a456-426614174012";
    const result = new TextEncoder().encode("cancelled canonical result");
    const provenance = new TextEncoder().encode('{"cancelled":true}\n');
    const resultSha256 = createHash("sha256").update(result).digest("hex");
    const provenanceSha256 = createHash("sha256").update(provenance).digest("hex");
    const resultLocator = await storage.writeCanonicalArtifact({
      memberTenantId,
      cloudJobId,
      kind: "result",
      expectedSha256: resultSha256,
      bytes: result,
    });
    const provenanceLocator = await storage.writeCanonicalArtifact({
      memberTenantId,
      cloudJobId,
      kind: "provenance",
      expectedSha256: provenanceSha256,
      bytes: provenance,
    });
    const privateRoot = join(root, "cloud-member-private");
    const resultPath = join(privateRoot, resultLocator.slice("local-cloud-private:v1/".length));
    const provenancePath = join(
      privateRoot,
      provenanceLocator.slice("local-cloud-private:v1/".length),
    );
    await rename(resultPath, `${resultPath}.pending`);

    await storage.delete(resultLocator);
    await storage.delete(provenanceLocator);
    await storage.delete(resultLocator);
    await storage.delete(provenanceLocator);

    for (const path of [resultPath, provenancePath]) {
      await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(access(`${path}.pending`)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("writes opaque checksum-addressed ingress and verifies every read", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-cloud-private-"));
    const storage = new CloudPrivateStorage(root);
    const bytes = new TextEncoder().encode("member-owned source");
    const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const uploadId = "123e4567-e89b-42d3-a456-426614174011";
    const locator = await storage.writeIngress({
      memberTenantId,
      uploadId,
      expectedSha256,
      bytes,
    });
    expect(locator).not.toContain("member-owned");
    await expect(
      storage.readIngress({
        locator,
        memberTenantId,
        uploadId,
        expectedSha256,
        expectedBytes: bytes.byteLength,
      }),
    ).resolves.toEqual(bytes);
    await expect(
      storage.recoverVerifiedIngress({
        memberTenantId,
        uploadId,
        expectedSha256,
        expectedBytes: bytes.byteLength,
      }),
    ).resolves.toBe(locator);
    await expect(
      storage.recoverVerifiedIngress({
        memberTenantId,
        uploadId,
        expectedSha256,
        expectedBytes: bytes.byteLength + 1,
      }),
    ).resolves.toBeUndefined();
    expect(
      await readFile(
        join(
          root,
          "cloud-member-private",
          "ingress",
          memberTenantId,
          uploadId,
          `${expectedSha256}.bin`,
        ),
      ),
    ).toEqual(Buffer.from(bytes));
  });

  it("refuses a locator for another tenant or upload", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-cloud-private-"));
    const storage = new CloudPrivateStorage(root);
    const bytes = new TextEncoder().encode("private");
    const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
    const locator = await storage.writeIngress({
      memberTenantId: "123e4567-e89b-42d3-a456-426614174010",
      uploadId: "123e4567-e89b-42d3-a456-426614174011",
      expectedSha256,
      bytes,
    });
    await expect(
      storage.readIngress({
        locator,
        memberTenantId: "123e4567-e89b-42d3-a456-426614174099",
        uploadId: "123e4567-e89b-42d3-a456-426614174011",
        expectedSha256,
        expectedBytes: bytes.byteLength,
      }),
    ).rejects.toMatchObject({ safeCode: "ingress_locator_mismatch" });
  });

  it("recovers an exact ingress pending file left before publication", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-cloud-private-pending-"));
    const storage = new CloudPrivateStorage(root);
    const bytes = new TextEncoder().encode("crash-safe ingress");
    const expectedSha256 = createHash("sha256").update(bytes).digest("hex");
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const uploadId = "123e4567-e89b-42d3-a456-426614174011";
    await storage.writeIngress({ memberTenantId, uploadId, expectedSha256, bytes });
    const target = join(
      root,
      "cloud-member-private",
      "ingress",
      memberTenantId,
      uploadId,
      `${expectedSha256}.bin`,
    );
    await rename(target, `${target}.pending`);

    await expect(
      storage.recoverVerifiedIngress({
        memberTenantId,
        uploadId,
        expectedSha256,
        expectedBytes: bytes.byteLength,
      }),
    ).resolves.toBe(
      `local-cloud-private:v1/ingress/${memberTenantId}/${uploadId}/${expectedSha256}.bin`,
    );
    await expect(readFile(target)).resolves.toEqual(Buffer.from(bytes));
    await expect(access(`${target}.pending`)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("cleans both pre-armed canonical artifacts after a simulated database commit failure", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-canonical-recovery-"));
    const storage = new CloudPrivateStorage(root);
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const cloudJobId = "123e4567-e89b-42d3-a456-426614174012";
    const result = new TextEncoder().encode("canonical result");
    const provenance = new TextEncoder().encode('{"provenance":true}\n');
    const resultSha256 = createHash("sha256").update(result).digest("hex");
    const provenanceSha256 = createHash("sha256").update(provenance).digest("hex");

    await storage.prepareCanonicalArtifactCleanupRecovery({
      memberTenantId,
      cloudJobId,
      artifacts: [
        { kind: "result", expectedSha256: resultSha256 },
        { kind: "provenance", expectedSha256: provenanceSha256 },
      ],
    });
    const resultWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "result",
      expectedSha256: resultSha256,
      bytes: result,
    });
    const provenanceWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "provenance",
      expectedSha256: provenanceSha256,
      bytes: provenance,
    });
    expect(resultWrite.created).toBe(true);
    expect(provenanceWrite.created).toBe(true);

    await expect(
      storage.reconcileCanonicalArtifactCleanupRecovery({ memberTenantId, cloudJobId }),
    ).resolves.toBe(1);
    await expect(
      access(
        join(
          root,
          "cloud-member-private",
          "artifacts",
          memberTenantId,
          cloudJobId,
          `result-${resultSha256}.md`,
        ),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      access(
        join(
          root,
          "cloud-member-private",
          "artifacts",
          memberTenantId,
          cloudJobId,
          `provenance-${provenanceSha256}.json`,
        ),
      ),
    ).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("preserves committed locators, clears crash recovery, and makes repeat writes no-ops", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-canonical-commit-"));
    const storage = new CloudPrivateStorage(root);
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const cloudJobId = "123e4567-e89b-42d3-a456-426614174012";
    const result = new TextEncoder().encode("committed canonical result");
    const provenance = new TextEncoder().encode('{"committed":true}\n');
    const resultSha256 = createHash("sha256").update(result).digest("hex");
    const provenanceSha256 = createHash("sha256").update(provenance).digest("hex");
    await storage.prepareCanonicalArtifactCleanupRecovery({
      memberTenantId,
      cloudJobId,
      artifacts: [
        { kind: "result", expectedSha256: resultSha256 },
        { kind: "provenance", expectedSha256: provenanceSha256 },
      ],
    });
    const resultWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "result",
      expectedSha256: resultSha256,
      bytes: result,
    });
    const provenanceWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "provenance",
      expectedSha256: provenanceSha256,
      bytes: provenance,
    });

    await expect(
      storage.reconcileCanonicalArtifactCleanupRecovery({
        memberTenantId,
        cloudJobId,
        preserveLocators: [resultWrite.locator, provenanceWrite.locator],
      }),
    ).resolves.toBe(1);
    await expect(
      storage.writeCanonicalArtifactWithOutcome({
        memberTenantId,
        cloudJobId,
        kind: "result",
        expectedSha256: resultSha256,
        bytes: result,
      }),
    ).resolves.toEqual({ locator: resultWrite.locator, created: false });
    await expect(
      storage.reconcileCanonicalArtifactCleanupRecovery({ memberTenantId, cloudJobId }),
    ).resolves.toBe(0);
  });

  it("removes exact pending artifacts and recovers a pending marker after a crash before link", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-canonical-before-link-"));
    const storage = new CloudPrivateStorage(root);
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const cloudJobId = "123e4567-e89b-42d3-a456-426614174012";
    const result = new TextEncoder().encode("uncommitted result");
    const provenance = new TextEncoder().encode('{"uncommitted":true}\n');
    const resultSha256 = createHash("sha256").update(result).digest("hex");
    const provenanceSha256 = createHash("sha256").update(provenance).digest("hex");
    const markerLocator = await storage.prepareCanonicalArtifactCleanupRecovery({
      memberTenantId,
      cloudJobId,
      artifacts: [
        { kind: "result", expectedSha256: resultSha256 },
        { kind: "provenance", expectedSha256: provenanceSha256 },
      ],
    });
    const resultWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "result",
      expectedSha256: resultSha256,
      bytes: result,
    });
    const provenanceWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "provenance",
      expectedSha256: provenanceSha256,
      bytes: provenance,
    });
    const privateRoot = join(root, "cloud-member-private");
    const resultPath = join(
      privateRoot,
      resultWrite.locator.slice("local-cloud-private:v1/".length),
    );
    const provenancePath = join(
      privateRoot,
      provenanceWrite.locator.slice("local-cloud-private:v1/".length),
    );
    const markerPath = join(
      privateRoot,
      markerLocator.slice("local-cloud-private-recovery:v1/".length),
    );
    await rename(resultPath, `${resultPath}.pending`);
    await rename(provenancePath, `${provenancePath}.pending`);
    await rename(markerPath, `${markerPath}.pending`);

    await expect(
      storage.reconcileCanonicalArtifactCleanupRecovery({ memberTenantId, cloudJobId }),
    ).resolves.toBe(1);
    for (const path of [resultPath, provenancePath, markerPath]) {
      await expect(access(path)).rejects.toMatchObject({ code: "ENOENT" });
      await expect(access(`${path}.pending`)).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("keeps committed bytes and removes exact duplicate links after a crash after link", async () => {
    const root = await mkdtemp(join(tmpdir(), "agng-canonical-after-link-"));
    const storage = new CloudPrivateStorage(root);
    const memberTenantId = "123e4567-e89b-42d3-a456-426614174010";
    const cloudJobId = "123e4567-e89b-42d3-a456-426614174012";
    const result = new TextEncoder().encode("committed result after link");
    const provenance = new TextEncoder().encode('{"committed":"after-link"}\n');
    const resultSha256 = createHash("sha256").update(result).digest("hex");
    const provenanceSha256 = createHash("sha256").update(provenance).digest("hex");
    const markerLocator = await storage.prepareCanonicalArtifactCleanupRecovery({
      memberTenantId,
      cloudJobId,
      artifacts: [
        { kind: "result", expectedSha256: resultSha256 },
        { kind: "provenance", expectedSha256: provenanceSha256 },
      ],
    });
    const resultWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "result",
      expectedSha256: resultSha256,
      bytes: result,
    });
    const provenanceWrite = await storage.writeCanonicalArtifactWithOutcome({
      memberTenantId,
      cloudJobId,
      kind: "provenance",
      expectedSha256: provenanceSha256,
      bytes: provenance,
    });
    const privateRoot = join(root, "cloud-member-private");
    const resultPath = join(
      privateRoot,
      resultWrite.locator.slice("local-cloud-private:v1/".length),
    );
    const provenancePath = join(
      privateRoot,
      provenanceWrite.locator.slice("local-cloud-private:v1/".length),
    );
    const markerPath = join(
      privateRoot,
      markerLocator.slice("local-cloud-private-recovery:v1/".length),
    );
    await link(resultPath, `${resultPath}.pending`);
    await link(provenancePath, `${provenancePath}.pending`);
    await link(markerPath, `${markerPath}.pending`);

    await expect(
      storage.reconcileCanonicalArtifactCleanupRecovery({
        memberTenantId,
        cloudJobId,
        preserveLocators: [resultWrite.locator, provenanceWrite.locator],
      }),
    ).resolves.toBe(1);
    await expect(readFile(resultPath)).resolves.toEqual(Buffer.from(result));
    await expect(readFile(provenancePath)).resolves.toEqual(Buffer.from(provenance));
    for (const path of [resultPath, provenancePath, markerPath]) {
      await expect(access(`${path}.pending`)).rejects.toMatchObject({ code: "ENOENT" });
    }
    await expect(access(markerPath)).rejects.toMatchObject({ code: "ENOENT" });
    await expect(
      readdir(join(privateRoot, "recovery", memberTenantId, cloudJobId)),
    ).resolves.toEqual([]);
  });
});
