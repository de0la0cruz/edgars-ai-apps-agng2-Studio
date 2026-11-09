import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const HISTORICAL_OWNER_HASH = "2f7132fa6d4ce9fa9d4d5afc4ecb8c2377ea2f9a8fd0a6947e704db5fecd2694";
const COMMITTED_SOURCE_HASH = "77298d4b8c3b9dd5f4806cb4d55767a83e830bfa28dea18cea798638df07574e";
const CORPUS17_MIGRATION_TIMESTAMP = 1_784_142_000_000;
const PRIOR_MIGRATION_TIMESTAMP = 1_784_250_000_000;
const RECONCILIATION_TIMESTAMP = 1_784_419_200_000;
const RECONCILIATION_TAG = "0013_reconcile_corpus17_migration_provenance";
const migrationSourcePath = fileURLToPath(
  new URL(`../migrations/${RECONCILIATION_TAG}.sql`, import.meta.url),
);

type SqlClient = ReturnType<typeof postgres>;
type ConstraintProfile = "legacy-narrow" | "committed-wide";

const databaseUrl = loopbackDatabaseUrl(process.env.DATABASE_URL);
const describeWithLoopbackDatabase = databaseUrl ? describe : describe.skip;

describe("migration 0013 source contract", () => {
  it("attests only the two authorized histories and never rewrites historical data", async () => {
    const source = await readFile(migrationSourcePath, "utf8");

    expect(source).toContain(HISTORICAL_OWNER_HASH);
    expect(source).toContain(COMMITTED_SOURCE_HASH);
    expect(source).toContain(String(CORPUS17_MIGRATION_TIMESTAMP));
    expect(source).not.toMatch(/\b(?:UPDATE|DELETE|INSERT)\b/iu);
    expect(source).not.toContain("IF EXISTS");
    expect(source).toContain("'conditional/subjunctive'");
    expect(source).toContain("'conditional_or_subjunctive'");
    expect(source).toContain("'quoted/attributed'");
    expect(source).toContain("'quoted_or_attributed'");
  });
});

describeWithLoopbackDatabase("migration 0013 live reconciliation", () => {
  let migrationFolder = "";

  beforeAll(async () => {
    migrationFolder = await mkdtemp(join(tmpdir(), "agng-migration-0013-"));
    await mkdir(join(migrationFolder, "meta"), { recursive: true });
    await copyFile(migrationSourcePath, join(migrationFolder, `${RECONCILIATION_TAG}.sql`));
    await writeFile(
      join(migrationFolder, "meta", "_journal.json"),
      `${JSON.stringify(
        {
          version: "7",
          dialect: "postgresql",
          entries: [
            {
              idx: 12,
              version: "7",
              when: RECONCILIATION_TIMESTAMP,
              tag: RECONCILIATION_TAG,
              breakpoints: true,
            },
          ],
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
  });

  afterAll(async () => {
    if (migrationFolder) await rm(migrationFolder, { recursive: true, force: true });
  });

  it.each([
    {
      label: "historical owner ledger history",
      hash: HISTORICAL_OWNER_HASH,
      constraintProfile: "committed-wide" as const,
    },
    {
      label: "committed clean-install history",
      hash: COMMITTED_SOURCE_HASH,
      constraintProfile: "committed-wide" as const,
    },
    {
      label: "authorized hash with a conservative legacy-narrow preconstraint",
      hash: HISTORICAL_OWNER_HASH,
      constraintProfile: "legacy-narrow" as const,
    },
  ])("converges the $label without replacing its 0006 ledger row", async (scenario) => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await prepareFixture(client, {
        corpus17Hashes: [scenario.hash],
        constraintProfile: scenario.constraintProfile,
      });

      await migrate(drizzle(client), { migrationsFolder: migrationFolder });
      await assertSuccessfulReconciliation(client, scenario.hash);

      await migrate(drizzle(client), { migrationsFolder: migrationFolder });
      await assertSuccessfulReconciliation(client, scenario.hash);
    });
  });

  it.each([
    { label: "an unknown hash", hashes: ["f".repeat(64)] },
    { label: "a missing 0006 row", hashes: [] },
    {
      label: "duplicate 0006 rows",
      hashes: [HISTORICAL_OWNER_HASH, COMMITTED_SOURCE_HASH],
    },
  ])("fails closed and rolls back for $label", async (scenario) => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await prepareFixture(client, {
        corpus17Hashes: scenario.hashes,
        constraintProfile: "legacy-narrow",
      });

      await expect(migrate(drizzle(client), { migrationsFolder: migrationFolder })).rejects.toThrow(
        /Corpus-17 migration provenance is missing, duplicated, or unauthorized/u,
      );

      const reconciliationRows = await client`
        SELECT "hash"
        FROM "drizzle"."__drizzle_migrations"
        WHERE "created_at" = ${RECONCILIATION_TIMESTAMP}
      `;
      expect(reconciliationRows).toHaveLength(0);
      expect(await acceptsPolarity(client, "conditional/subjunctive")).toBe(false);
      expect(await acceptsPolarity(client, "conditional_or_subjunctive")).toBe(true);
    });
  });

  it("rolls back the dropped constraint when wide-constraint validation fails", async () => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await prepareFixture(client, {
        corpus17Hashes: [HISTORICAL_OWNER_HASH],
        constraintProfile: "committed-wide",
      });
      await client.unsafe(`
        ALTER TABLE "passage_context_annotations"
          DROP CONSTRAINT "passage_context_annotations_polarity_ck"
      `);
      await client.unsafe(`
        ALTER TABLE "passage_context_annotations"
          ADD CONSTRAINT "passage_context_annotations_polarity_ck"
          CHECK ("polarity" IN ('affirmative', 'unexpected_legacy_value'))
      `);
      await client`
        INSERT INTO "passage_context_annotations" ("polarity")
        VALUES ('unexpected_legacy_value')
      `;

      await expect(
        migrate(drizzle(client), { migrationsFolder: migrationFolder }),
      ).rejects.toMatchObject({ cause: { code: "23514" } });

      const reconciliationRows = await client`
        SELECT "hash"
        FROM "drizzle"."__drizzle_migrations"
        WHERE "created_at" = ${RECONCILIATION_TIMESTAMP}
      `;
      expect(reconciliationRows).toHaveLength(0);
      const restoredConstraint = await client`
        SELECT pg_get_constraintdef("oid") AS "definition"
        FROM "pg_constraint"
        WHERE "conname" = 'passage_context_annotations_polarity_ck'
          AND "conrelid" = 'passage_context_annotations'::regclass
      `;
      expect(restoredConstraint).toHaveLength(1);
      expect(String(restoredConstraint[0]?.definition)).toContain("unexpected_legacy_value");
      expect(await acceptsPolarity(client, "unexpected_legacy_value")).toBe(true);
      expect(await acceptsPolarity(client, "negative")).toBe(false);
    });
  });
});

async function prepareFixture(
  client: SqlClient,
  input: { corpus17Hashes: readonly string[]; constraintProfile: ConstraintProfile },
): Promise<void> {
  await client.unsafe('CREATE SCHEMA "drizzle"');
  await client.unsafe(`
    CREATE TABLE "drizzle"."__drizzle_migrations" (
      "id" serial PRIMARY KEY,
      "hash" text NOT NULL,
      "created_at" bigint
    )
  `);
  await client.unsafe(`
    CREATE TABLE "passage_context_annotations" (
      "polarity" text NOT NULL
    )
  `);
  await client.unsafe(
    input.constraintProfile === "legacy-narrow"
      ? `
        ALTER TABLE "passage_context_annotations"
          ADD CONSTRAINT "passage_context_annotations_polarity_ck"
          CHECK ("polarity" IN ('affirmative', 'negative', 'interrogative', 'conditional_or_subjunctive', 'quoted_or_attributed', 'mixed', 'indeterminate'))
      `
      : `
        ALTER TABLE "passage_context_annotations"
          ADD CONSTRAINT "passage_context_annotations_polarity_ck"
          CHECK ("polarity" IN ('affirmative', 'negative', 'interrogative', 'conditional/subjunctive', 'quoted/attributed', 'conditional_or_subjunctive', 'quoted_or_attributed', 'mixed', 'indeterminate'))
      `,
  );

  for (const hash of input.corpus17Hashes) {
    await client`
      INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at")
      VALUES (${hash}, ${CORPUS17_MIGRATION_TIMESTAMP})
    `;
  }
  await client`
    INSERT INTO "drizzle"."__drizzle_migrations" ("hash", "created_at")
    VALUES (${"0".repeat(64)}, ${PRIOR_MIGRATION_TIMESTAMP})
  `;
}

async function assertSuccessfulReconciliation(
  client: SqlClient,
  expectedHistoricalHash: string,
): Promise<void> {
  const historicalRows = await client`
    SELECT "hash"
    FROM "drizzle"."__drizzle_migrations"
    WHERE "created_at" = ${CORPUS17_MIGRATION_TIMESTAMP}
  `;
  expect(historicalRows).toHaveLength(1);
  expect(String(historicalRows[0]?.hash)).toBe(expectedHistoricalHash);

  const reconciliationRows = await client`
    SELECT "hash"
    FROM "drizzle"."__drizzle_migrations"
    WHERE "created_at" = ${RECONCILIATION_TIMESTAMP}
  `;
  expect(reconciliationRows).toHaveLength(1);
  expect(String(reconciliationRows[0]?.hash)).toBe(
    createHash("sha256")
      .update(await readFile(migrationSourcePath))
      .digest("hex"),
  );

  expect(await acceptsPolarity(client, "conditional/subjunctive")).toBe(true);
  expect(await acceptsPolarity(client, "conditional_or_subjunctive")).toBe(true);
  expect(await acceptsPolarity(client, "quoted/attributed")).toBe(true);
  expect(await acceptsPolarity(client, "quoted_or_attributed")).toBe(true);
}

async function acceptsPolarity(client: SqlClient, polarity: string): Promise<boolean> {
  try {
    await client.begin(async (transaction) => {
      await transaction`
        INSERT INTO "passage_context_annotations" ("polarity")
        VALUES (${polarity})
      `;
      throw new RollbackPolarityProbe();
    });
  } catch (error) {
    if (error instanceof RollbackPolarityProbe) return true;
    if (isCheckViolation(error)) return false;
    throw error;
  }
  return false;
}

async function withDisposableDatabase(
  baseUrl: string,
  operation: (client: SqlClient) => Promise<void>,
): Promise<void> {
  const databaseName = `agng_migration_0013_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
  const adminUrl = new URL(baseUrl);
  adminUrl.pathname = "/postgres";
  const testUrl = new URL(baseUrl);
  testUrl.pathname = `/${databaseName}`;
  const admin = postgres(adminUrl.toString(), { max: 1, prepare: false, onnotice: () => {} });

  await admin.unsafe(`CREATE DATABASE "${databaseName}"`);
  const client = postgres(testUrl.toString(), { max: 1, prepare: false, onnotice: () => {} });
  try {
    await operation(client);
  } finally {
    await client.end({ timeout: 5 });
    await admin.unsafe(`DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`);
    await admin.end({ timeout: 5 });
  }
}

function loopbackDatabaseUrl(value: string | undefined): string | undefined {
  if (!value) return undefined;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return undefined;
  }
  if (!["postgres:", "postgresql:"].includes(parsed.protocol)) return undefined;
  if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)) return undefined;
  return parsed.toString();
}

function isCheckViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23514"
  );
}

class RollbackPolarityProbe extends Error {}
