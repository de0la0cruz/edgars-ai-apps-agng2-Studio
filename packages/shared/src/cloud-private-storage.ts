import { link, mkdir, open, readFile, readdir, unlink } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";

import { sha256 } from "./citations.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256_PATTERN = /^[a-f0-9]{64}$/u;
const INGRESS_LOCATOR_PATTERN =
  /^local-cloud-private:v1\/ingress\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([a-f0-9]{64})\.bin$/u;
const ARTIFACT_LOCATOR_PATTERN =
  /^local-cloud-private:v1\/artifacts\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/(result|provenance)-([a-f0-9]{64})\.(md|json)$/u;
const RECOVERY_MARKER_VERSION = "agng-canonical-artifact-cleanup-v1" as const;
const RECOVERY_LOCATOR_PATTERN =
  /^local-cloud-private-recovery:v1\/recovery\/([0-9a-f-]{36})\/([0-9a-f-]{36})\/([a-f0-9]{64})\.json$/u;
const PENDING_SUFFIX = ".pending" as const;

export interface CanonicalArtifactWriteOutcome {
  locator: string;
  created: boolean;
}

/**
 * Opaque, owner-only filesystem storage for cloud-member ingress and canonical local results.
 * It deliberately shares NORMALIZED_STORAGE_DIR's backup/deletion boundary and never embeds a
 * member filename, cloud object key, prompt, or capability in a path.
 */
export class CloudPrivateStorage {
  readonly #root: string;

  constructor(root = process.env.NORMALIZED_STORAGE_DIR ?? resolve("data", "normalized")) {
    this.#root = resolve(root, "cloud-member-private");
  }

  async writeIngress(input: {
    memberTenantId: string;
    uploadId: string;
    expectedSha256: string;
    bytes: Uint8Array;
  }): Promise<string> {
    assertUuid(input.memberTenantId, "member tenant ID");
    assertUuid(input.uploadId, "upload ID");
    assertSha256(input.expectedSha256, "ingress checksum");
    if (sha256(input.bytes) !== input.expectedSha256) {
      throw new CloudPrivateStorageError("ingress_checksum_mismatch");
    }
    const relative = ingressRelativePath(input);
    await this.#writeVerified(relative, input.bytes, input.expectedSha256);
    return `local-cloud-private:v1/${relative.split(sep).join("/")}`;
  }

  /**
   * Recovers the deterministic crash-safe ingress locator without downloading the object again.
   * The exact byte count and digest are re-read from protected local storage before a locator is
   * returned, so an orphaned/partial file can never be rebound to a local database record.
   */
  async recoverVerifiedIngress(input: {
    memberTenantId: string;
    uploadId: string;
    expectedSha256: string;
    expectedBytes: number;
  }): Promise<string | undefined> {
    assertUuid(input.memberTenantId, "member tenant ID");
    assertUuid(input.uploadId, "upload ID");
    assertSha256(input.expectedSha256, "ingress checksum");
    if (!Number.isSafeInteger(input.expectedBytes) || input.expectedBytes < 1) {
      throw new TypeError("ingress byte count must be a positive safe integer.");
    }
    const relative = ingressRelativePath(input);
    await this.#recoverPendingTarget(resolve(this.#root, relative), input.expectedSha256);
    const locator = `local-cloud-private:v1/${relative.split(sep).join("/")}`;
    return (await this.hasVerifiedIngress({ ...input, locator })) ? locator : undefined;
  }

  async readIngress(input: {
    locator: string;
    memberTenantId: string;
    uploadId: string;
    expectedSha256: string;
    expectedBytes: number;
  }): Promise<Uint8Array> {
    const match = INGRESS_LOCATOR_PATTERN.exec(input.locator);
    if (
      !match ||
      match[1] !== input.memberTenantId ||
      match[2] !== input.uploadId ||
      match[3] !== input.expectedSha256
    ) {
      throw new CloudPrivateStorageError("ingress_locator_mismatch");
    }
    const bytes = new Uint8Array(await readFile(this.#pathFromLocator(input.locator)));
    if (bytes.byteLength !== input.expectedBytes) {
      throw new CloudPrivateStorageError("ingress_byte_count_mismatch");
    }
    if (sha256(bytes) !== input.expectedSha256) {
      throw new CloudPrivateStorageError("ingress_checksum_mismatch");
    }
    return bytes;
  }

  async hasVerifiedIngress(input: {
    locator: string;
    memberTenantId: string;
    uploadId: string;
    expectedSha256: string;
    expectedBytes: number;
  }): Promise<boolean> {
    try {
      await this.readIngress(input);
      return true;
    } catch (error) {
      if (error instanceof CloudPrivateStorageError) return false;
      return false;
    }
  }

  async writeCanonicalArtifact(input: {
    memberTenantId: string;
    cloudJobId: string;
    kind: "result" | "provenance";
    expectedSha256: string;
    bytes: Uint8Array;
  }): Promise<string> {
    return (await this.writeCanonicalArtifactWithOutcome(input)).locator;
  }

  async writeCanonicalArtifactWithOutcome(input: {
    memberTenantId: string;
    cloudJobId: string;
    kind: "result" | "provenance";
    expectedSha256: string;
    bytes: Uint8Array;
  }): Promise<CanonicalArtifactWriteOutcome> {
    assertUuid(input.memberTenantId, "member tenant ID");
    assertUuid(input.cloudJobId, "cloud job ID");
    assertSha256(input.expectedSha256, "canonical artifact checksum");
    if (sha256(input.bytes) !== input.expectedSha256) {
      throw new CloudPrivateStorageError("canonical_artifact_checksum_mismatch");
    }
    const locator = this.canonicalArtifactLocator(input);
    const relative = locator.slice("local-cloud-private:v1/".length).split("/").join(sep);
    const created = await this.#writeVerified(relative, input.bytes, input.expectedSha256);
    return {
      locator,
      created,
    };
  }

  /** Records exact cleanup work when a newly created canonical file could not be removed. */
  async recordCanonicalArtifactCleanupRecovery(input: {
    memberTenantId: string;
    cloudJobId: string;
    locators: readonly string[];
  }): Promise<string> {
    assertUuid(input.memberTenantId, "member tenant ID");
    assertUuid(input.cloudJobId, "cloud job ID");
    const locators = [...new Set(input.locators)].sort();
    if (locators.length < 1 || locators.length > 2) {
      throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
    }
    for (const locator of locators) {
      assertArtifactLocatorBinding(locator, input.memberTenantId, input.cloudJobId);
    }
    const marker = {
      recoveryVersion: RECOVERY_MARKER_VERSION,
      memberTenantId: input.memberTenantId,
      cloudJobId: input.cloudJobId,
      locators,
    };
    const bytes = Buffer.from(`${JSON.stringify(marker)}\n`, "utf8");
    const checksum = sha256(bytes);
    const relative = join("recovery", input.memberTenantId, input.cloudJobId, `${checksum}.json`);
    await this.#writeVerified(relative, bytes, checksum);
    return `local-cloud-private-recovery:v1/${relative.split(sep).join("/")}`;
  }

  /**
   * Durably arms cleanup before either deterministic artifact write. A process may die at every
   * later instruction without leaving an untracked result or provenance file.
   */
  async prepareCanonicalArtifactCleanupRecovery(input: {
    memberTenantId: string;
    cloudJobId: string;
    artifacts: readonly {
      kind: "result" | "provenance";
      expectedSha256: string;
    }[];
  }): Promise<string> {
    if (
      input.artifacts.length !== 2 ||
      new Set(input.artifacts.map((item) => item.kind)).size !== 2
    ) {
      throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
    }
    const locators = input.artifacts.map((artifact) =>
      this.canonicalArtifactLocator({
        memberTenantId: input.memberTenantId,
        cloudJobId: input.cloudJobId,
        kind: artifact.kind,
        expectedSha256: artifact.expectedSha256,
      }),
    );
    return this.recordCanonicalArtifactCleanupRecovery({ ...input, locators });
  }

  canonicalArtifactLocator(input: {
    memberTenantId: string;
    cloudJobId: string;
    kind: "result" | "provenance";
    expectedSha256: string;
  }): string {
    assertUuid(input.memberTenantId, "member tenant ID");
    assertUuid(input.cloudJobId, "cloud job ID");
    assertSha256(input.expectedSha256, "canonical artifact checksum");
    const extension = input.kind === "result" ? "md" : "json";
    const relative = join(
      "artifacts",
      input.memberTenantId,
      input.cloudJobId,
      `${input.kind}-${input.expectedSha256}.${extension}`,
    );
    return `local-cloud-private:v1/${relative.split(sep).join("/")}`;
  }

  async clearCanonicalArtifactCleanupRecovery(locator: string): Promise<void> {
    const match = RECOVERY_LOCATOR_PATTERN.exec(locator);
    if (!match) throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
    const path = resolve(this.#root, "recovery", match[1]!, match[2]!, `${match[3]!}.json`);
    if (!path.startsWith(`${this.#root}${sep}`)) {
      throw new CloudPrivateStorageError("cloud_private_locator_escape");
    }
    await this.#removeExactTargetAndPending(path);
  }

  /** Replays protected cleanup evidence before a retried job evaluates its provider lifecycle. */
  async reconcileCanonicalArtifactCleanupRecovery(input: {
    memberTenantId: string;
    cloudJobId: string;
    preserveLocators?: readonly string[];
  }): Promise<number> {
    assertUuid(input.memberTenantId, "member tenant ID");
    assertUuid(input.cloudJobId, "cloud job ID");
    const directory = resolve(this.#root, "recovery", input.memberTenantId, input.cloudJobId);
    let entries: string[];
    try {
      entries = await readdir(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return 0;
      throw error;
    }
    for (const entry of entries.sort()) {
      const match = /^([a-f0-9]{64})\.json\.pending$/u.exec(entry);
      if (!match) continue;
      await this.#recoverPendingTarget(resolve(directory, `${match[1]!}.json`), match[1]!);
    }
    entries = await readdir(directory);
    let reconciled = 0;
    for (const entry of entries.sort()) {
      if (!/^[a-f0-9]{64}\.json$/u.test(entry)) {
        throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
      }
      const markerPath = resolve(directory, entry);
      const bytes = new Uint8Array(await readFile(markerPath));
      if (`${sha256(bytes)}.json` !== entry) {
        throw new CloudPrivateStorageError("canonical_cleanup_recovery_checksum_mismatch");
      }
      const marker = parseRecoveryMarker(bytes);
      if (
        marker.memberTenantId !== input.memberTenantId ||
        marker.cloudJobId !== input.cloudJobId
      ) {
        throw new CloudPrivateStorageError("canonical_cleanup_recovery_binding_mismatch");
      }
      const preserved = new Set(input.preserveLocators ?? []);
      for (const locator of marker.locators) {
        assertArtifactLocatorBinding(locator, input.memberTenantId, input.cloudJobId);
        const artifactPath = this.#pathFromLocator(locator);
        if (preserved.has(locator)) {
          const artifactMatch = ARTIFACT_LOCATOR_PATTERN.exec(locator);
          const recovered = await this.#recoverPendingTarget(artifactPath, artifactMatch![4]!);
          if (!recovered.present) {
            throw new CloudPrivateStorageError("canonical_artifact_committed_bytes_missing");
          }
        } else {
          await this.#removeExactTargetAndPending(artifactPath);
        }
      }
      await unlink(markerPath);
      await this.#syncDirectory(directory);
      reconciled += 1;
    }
    return reconciled;
  }

  async delete(locator: string): Promise<void> {
    await this.#removeExactTargetAndPending(this.#pathFromLocator(locator));
  }

  #pathFromLocator(locator: string): string {
    if (!INGRESS_LOCATOR_PATTERN.test(locator) && !ARTIFACT_LOCATOR_PATTERN.test(locator)) {
      throw new CloudPrivateStorageError("cloud_private_locator_invalid");
    }
    const prefix = "local-cloud-private:v1/";
    const relative = locator.slice(prefix.length).split("/").join(sep);
    const candidate = resolve(this.#root, relative);
    if (!candidate.startsWith(`${this.#root}${sep}`)) {
      throw new CloudPrivateStorageError("cloud_private_locator_escape");
    }
    return candidate;
  }

  async #writeVerified(
    relative: string,
    bytes: Uint8Array,
    expectedSha256: string,
  ): Promise<boolean> {
    const target = resolve(this.#root, relative);
    if (!target.startsWith(`${this.#root}${sep}`)) {
      throw new CloudPrivateStorageError("cloud_private_locator_escape");
    }
    const directory = dirname(target);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await this.#syncDirectoryChain(directory);
    const recovered = await this.#recoverPendingTarget(target, expectedSha256);
    if (recovered.present) return recovered.created;

    const temporary = `${target}${PENDING_SUFFIX}`;
    let handle;
    try {
      handle = await open(temporary, "wx", 0o600);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const raced = await this.#recoverPendingTarget(target, expectedSha256);
      if (raced.present) return raced.created;
      handle = await open(temporary, "wx", 0o600);
    }
    try {
      try {
        await handle.writeFile(bytes);
        await handle.sync();
      } finally {
        await handle.close();
      }
    } catch (error) {
      await this.#removeExactPath(temporary);
      await this.#syncDirectory(directory);
      throw error;
    }
    await this.#syncDirectory(directory);
    const published = await this.#recoverPendingTarget(target, expectedSha256);
    if (!published.present) {
      throw new CloudPrivateStorageError("cloud_private_pending_publish_failed");
    }
    return published.created;
  }

  async #recoverPendingTarget(
    target: string,
    expectedSha256: string,
  ): Promise<{ present: boolean; created: boolean }> {
    const directory = dirname(target);
    const targetState = await pathChecksumState(target, expectedSha256);
    if (targetState === "invalid") {
      throw new CloudPrivateStorageError("cloud_private_existing_checksum_mismatch");
    }
    const pending = `${target}${PENDING_SUFFIX}`;
    if (targetState === "valid") {
      if (await this.#removeExactPath(pending)) await this.#syncDirectory(directory);
      return { present: true, created: false };
    }
    const pendingState = await pathChecksumState(pending, expectedSha256);
    if (pendingState === "missing") return { present: false, created: false };
    if (pendingState === "invalid") {
      await this.#removeExactPath(pending);
      await this.#syncDirectory(directory);
      return { present: false, created: false };
    }
    let created = true;
    try {
      await link(pending, target);
      await this.#syncDirectory(directory);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const racedTarget = await pathChecksumState(target, expectedSha256);
      if (racedTarget !== "valid") {
        throw new CloudPrivateStorageError("cloud_private_existing_checksum_mismatch");
      }
      created = false;
    }
    if (await this.#removeExactPath(pending)) await this.#syncDirectory(directory);
    return { present: true, created };
  }

  async #removeExactTargetAndPending(target: string): Promise<void> {
    const directory = dirname(target);
    const removedTarget = await this.#removeExactPath(target);
    const removedPending = await this.#removeExactPath(`${target}${PENDING_SUFFIX}`);
    if (removedTarget || removedPending) await this.#syncDirectory(directory);
  }

  async #removeExactPath(path: string): Promise<boolean> {
    try {
      await unlink(path);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
      throw error;
    }
  }

  async #syncDirectoryChain(directory: string): Promise<void> {
    const boundary = dirname(this.#root);
    let current = directory;
    while (true) {
      if (
        current !== boundary &&
        current !== this.#root &&
        !current.startsWith(`${this.#root}${sep}`)
      ) {
        throw new CloudPrivateStorageError("cloud_private_locator_escape");
      }
      await this.#syncDirectory(current);
      if (current === boundary) return;
      const parent = dirname(current);
      if (parent === current) {
        throw new CloudPrivateStorageError("cloud_private_locator_escape");
      }
      current = parent;
    }
  }

  async #syncDirectory(directory: string): Promise<void> {
    const handle = await open(directory, "r");
    try {
      await handle.sync();
    } finally {
      await handle.close();
    }
  }
}

async function pathChecksumState(
  path: string,
  expectedSha256: string,
): Promise<"missing" | "valid" | "invalid"> {
  try {
    const bytes = new Uint8Array(await readFile(path));
    return sha256(bytes) === expectedSha256 ? "valid" : "invalid";
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "missing";
    throw error;
  }
}

function parseRecoveryMarker(bytes: Uint8Array): {
  memberTenantId: string;
  cloudJobId: string;
  locators: string[];
} {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(bytes).toString("utf8"));
  } catch {
    throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
  }
  const marker = value as Record<string, unknown>;
  if (
    marker.recoveryVersion !== RECOVERY_MARKER_VERSION ||
    typeof marker.memberTenantId !== "string" ||
    typeof marker.cloudJobId !== "string" ||
    !Array.isArray(marker.locators) ||
    marker.locators.length < 1 ||
    marker.locators.length > 2 ||
    !marker.locators.every((locator): locator is string => typeof locator === "string")
  ) {
    throw new CloudPrivateStorageError("canonical_cleanup_recovery_invalid");
  }
  return {
    memberTenantId: marker.memberTenantId,
    cloudJobId: marker.cloudJobId,
    locators: marker.locators,
  };
}

function assertArtifactLocatorBinding(
  locator: string,
  memberTenantId: string,
  cloudJobId: string,
): void {
  const match = ARTIFACT_LOCATOR_PATTERN.exec(locator);
  if (!match || match[1] !== memberTenantId || match[2] !== cloudJobId) {
    throw new CloudPrivateStorageError("canonical_cleanup_recovery_binding_mismatch");
  }
}

function ingressRelativePath(input: {
  memberTenantId: string;
  uploadId: string;
  expectedSha256: string;
}): string {
  return join("ingress", input.memberTenantId, input.uploadId, `${input.expectedSha256}.bin`);
}

export class CloudPrivateStorageError extends Error {
  constructor(readonly safeCode: string) {
    super(`Cloud-private storage operation failed (${safeCode}).`);
    this.name = "CloudPrivateStorageError";
  }
}

function assertUuid(value: string, label: string): void {
  if (!UUID_PATTERN.test(value)) throw new TypeError(`${label} must be a UUID.`);
}

function assertSha256(value: string, label: string): void {
  if (!SHA256_PATTERN.test(value)) throw new TypeError(`${label} must be SHA-256 hex.`);
}
