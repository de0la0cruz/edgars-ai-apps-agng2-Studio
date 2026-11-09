import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const CLOUD_MIGRATION_DIRECTORY = resolve(packageRoot, "migrations");
export const CLOUD_MIGRATION_MANIFEST_PATH = resolve(
  CLOUD_MIGRATION_DIRECTORY,
  "meta",
  "_journal.json",
);

export interface CloudMigrationManifestEntry {
  readonly version: number;
  readonly filename: string;
  readonly sha256: string;
  readonly description: string;
}

export interface CloudMigrationManifest {
  readonly track: "agng-cloud-control";
  readonly schemaVersion: 1;
  readonly entries: readonly CloudMigrationManifestEntry[];
}

const checksum = (bytes: Uint8Array): string => createHash("sha256").update(bytes).digest("hex");

export async function loadCloudMigrationManifest(): Promise<CloudMigrationManifest> {
  const raw = await readFile(CLOUD_MIGRATION_MANIFEST_PATH, "utf8");
  return JSON.parse(raw) as CloudMigrationManifest;
}

export async function verifyCloudMigrationManifest(): Promise<readonly string[]> {
  const manifest = await loadCloudMigrationManifest();
  const issues: string[] = [];

  if (manifest.track !== "agng-cloud-control") {
    issues.push(`unexpected migration track: ${String(manifest.track)}`);
  }
  if (manifest.schemaVersion !== 1) {
    issues.push(`unsupported migration journal version: ${String(manifest.schemaVersion)}`);
  }

  let priorVersion = 0;
  const filenames = new Set<string>();
  for (const entry of manifest.entries) {
    if (entry.version !== priorVersion + 1) {
      issues.push(`migration versions must be contiguous at ${entry.filename}`);
    }
    priorVersion = entry.version;

    if (filenames.has(entry.filename)) {
      issues.push(`duplicate migration filename: ${entry.filename}`);
      continue;
    }
    filenames.add(entry.filename);

    if (!/^\d{4}_[a-z0-9_]+\.sql$/.test(entry.filename)) {
      issues.push(`invalid migration filename: ${entry.filename}`);
      continue;
    }
    if (!/^[a-f0-9]{64}$/.test(entry.sha256)) {
      issues.push(`invalid migration checksum: ${entry.filename}`);
      continue;
    }

    const bytes = await readFile(resolve(CLOUD_MIGRATION_DIRECTORY, entry.filename));
    const actual = checksum(bytes);
    if (actual !== entry.sha256) {
      issues.push(`checksum mismatch: ${entry.filename}`);
    }
  }

  return issues;
}
