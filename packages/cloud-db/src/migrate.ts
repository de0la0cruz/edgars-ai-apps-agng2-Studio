import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import postgres from "postgres";

import {
  assertCloudSqlEnvironmentIsolation,
  cloudEnvironmentNames,
  materializeCloudSql,
  parseCloudDeploymentEnvironment,
} from "./environment.js";

import {
  CLOUD_MIGRATION_DIRECTORY,
  loadCloudMigrationManifest,
  verifyCloudMigrationManifest,
} from "./migrations.js";
import {
  parseSupabaseAdminDatabaseUrl,
  parseSupabaseProjectOrigin,
} from "./connection-contract.js";

const migrationUrl = process.env.CLOUD_DATABASE_URL_MIGRATIONS;
const supabaseProjectUrl = process.env.CLOUD_SUPABASE_PROJECT_URL;
const deploymentEnvironment = parseCloudDeploymentEnvironment(
  process.env.CLOUD_DEPLOYMENT_ENVIRONMENT,
);
const environmentNames = cloudEnvironmentNames(deploymentEnvironment);

if (!migrationUrl) {
  throw new Error(
    "CLOUD_DATABASE_URL_MIGRATIONS is required; the local DATABASE_URL and " +
      "CLOUD_DATABASE_URL_RUNTIME are intentionally unsupported by this runner.",
  );
}
if (!supabaseProjectUrl) throw new Error("CLOUD_SUPABASE_PROJECT_URL is required");

const { projectRef } = parseSupabaseProjectOrigin(supabaseProjectUrl);
parseSupabaseAdminDatabaseUrl({ url: migrationUrl, expectedProjectRef: projectRef });

const sql = postgres(migrationUrl, {
  max: 1,
  ssl: { rejectUnauthorized: true },
  prepare: false,
  idle_timeout: 5,
  connect_timeout: 10,
  onnotice: () => undefined,
});

const digest = (source: string): string => createHash("sha256").update(source).digest("hex");

async function run(): Promise<void> {
  const manifestIssues = await verifyCloudMigrationManifest();
  if (manifestIssues.length > 0) {
    throw new Error(`cloud migration manifest invalid: ${manifestIssues.join("; ")}`);
  }

  const manifest = await loadCloudMigrationManifest();
  const appliedMessages = await sql.begin(async (transaction) => {
    await transaction.unsafe(
      "select pg_catalog.pg_advisory_xact_lock(" +
        `pg_catalog.hashtextextended('${environmentNames.advisoryLock}', 0))`,
    );

    const [ledger] = await transaction.unsafe<{ relation: string | null }[]>(
      `select pg_catalog.to_regclass('${environmentNames.privateSchema}.schema_migrations')::text as relation`,
    );
    let applied = new Map<number, string>();
    if (ledger?.relation === `${environmentNames.privateSchema}.schema_migrations`) {
      await transaction.unsafe(`set local role ${environmentNames.schemaOwnerRole}`);
      const rows = await transaction.unsafe<{ version: number; sha256: string }[]>(
        `select migration.version, migration.sha256 from ${environmentNames.privateSchema}.schema_migrations as migration order by migration.version`,
      );
      await transaction.unsafe("reset role");
      applied = new Map(rows.map((row) => [row.version, row.sha256]));
    }

    for (const [version, sha256] of applied) {
      const entry = manifest.entries.find((candidate) => candidate.version === version);
      if (!entry) {
        throw new Error(`database contains unknown cloud migration version ${version}`);
      }
      if (entry.sha256 !== sha256) {
        throw new Error(`database checksum differs for cloud migration ${version}`);
      }
    }

    const messages: string[] = [];
    for (const entry of manifest.entries) {
      if (applied.has(entry.version)) continue;

      const migrationPath = resolve(CLOUD_MIGRATION_DIRECTORY, entry.filename);
      const source = await readFile(migrationPath, "utf8");
      if (digest(source) !== entry.sha256) {
        throw new Error(`migration changed after manifest verification: ${entry.filename}`);
      }

      // The migration and its ledger row commit atomically under a transaction-scoped lock.
      // This runner is controlled release tooling and is never invoked at application startup.
      const materializedSource = materializeCloudSql(source, deploymentEnvironment);
      assertCloudSqlEnvironmentIsolation(materializedSource, deploymentEnvironment);
      await transaction.unsafe(materializedSource);
      await transaction.unsafe(`set local role ${environmentNames.schemaOwnerRole}`);
      await transaction.unsafe(
        `insert into ${environmentNames.privateSchema}.schema_migrations (version, filename, sha256) values ($1, $2, $3)`,
        [entry.version, entry.filename, entry.sha256],
      );
      await transaction.unsafe("reset role");
      applied.set(entry.version, entry.sha256);
      messages.push(`applied cloud migration ${entry.version}: ${entry.filename}`);
    }
    return messages;
  });

  for (const message of appliedMessages) process.stdout.write(`${message}\n`);
}

try {
  await run();
} finally {
  await sql.end({ timeout: 5 });
}
