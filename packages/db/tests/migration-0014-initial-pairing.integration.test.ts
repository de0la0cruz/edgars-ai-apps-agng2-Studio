import { randomUUID } from "node:crypto";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MIGRATION_TAG = "0014_initial_pairing_state_machine";
const MIGRATION_TIMESTAMP = 1_784_437_200_000;
const migrationSourcePath = fileURLToPath(
  new URL(`../migrations/${MIGRATION_TAG}.sql`, import.meta.url),
);
const databaseUrl = loopbackDatabaseUrl(process.env.DATABASE_URL);
const describeWithLoopbackDatabase = databaseUrl ? describe : describe.skip;

type SqlClient = ReturnType<typeof postgres>;

type PairingState = {
  ceremonyKind: "pair" | "rotate" | "re_pair";
  status: string;
  challenge: boolean;
  proof: boolean;
  receipt: boolean;
  receiptSha: boolean;
  confirmedDeviceRowVersion: number | null;
  cloudActivated: boolean;
  localStaged: boolean;
  consumed: boolean;
};

describe("migration 0014 source contract", () => {
  it("replaces only the three contradictory state checks and preserves kind separation", async () => {
    const source = await readFile(migrationSourcePath, "utf8");

    expect(source.match(/DROP CONSTRAINT/gu)).toHaveLength(3);
    expect(source.match(/ADD CONSTRAINT/gu)).toHaveLength(3);
    expect(source).toContain('"ceremony_kind" = \'pair\' AND "proof_sha256" IS NULL');
    expect(source).toContain(
      '"ceremony_kind" = \'pair\' AND "confirmed_device_row_version" IS NULL',
    );
    expect(source).toContain("('paired','local_staged','consumed')");
    expect(source).toContain("('cloud_activated','local_staged','consumed')");
    expect(source).not.toMatch(/\b(?:UPDATE|DELETE|INSERT)\b/iu);
    expect(source).not.toContain("IF EXISTS");
  });
});

describeWithLoopbackDatabase("migration 0014 initial-pairing state matrix", () => {
  let migrationFolder = "";

  beforeAll(async () => {
    migrationFolder = await mkdtemp(join(tmpdir(), "agng-migration-0014-"));
    await mkdir(join(migrationFolder, "meta"), { recursive: true });
    await copyFile(migrationSourcePath, join(migrationFolder, `${MIGRATION_TAG}.sql`));
    await writeFile(
      join(migrationFolder, "meta", "_journal.json"),
      `${JSON.stringify(
        {
          version: "7",
          dialect: "postgresql",
          entries: [
            {
              idx: 13,
              version: "7",
              when: MIGRATION_TIMESTAMP,
              tag: MIGRATION_TAG,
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

  it("admits the initial pair receipt that the historical challenge check rejected", async () => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await prepareFixture(client);
      const paired = state({ ceremonyKind: "pair", status: "paired", receipt: true });

      expect(await acceptsState(client, paired)).toBe(false);
      await migrate(drizzle(client), { migrationsFolder: migrationFolder });
      expect(await acceptsState(client, paired)).toBe(true);
    });
  });

  it("accepts each intended pair and rotate/re-pair transition", async () => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await prepareFixture(client);
      await migrate(drizzle(client), { migrationsFolder: migrationFolder });

      const accepted = [
        state({ ceremonyKind: "pair", status: "pending" }),
        state({ ceremonyKind: "pair", status: "challenge_verified" }),
        state({ ceremonyKind: "pair", status: "paired", receipt: true }),
        state({
          ceremonyKind: "pair",
          status: "local_staged",
          receipt: true,
          localStaged: true,
        }),
        state({
          ceremonyKind: "pair",
          status: "consumed",
          receipt: true,
          localStaged: true,
        }),
        state({ ceremonyKind: "rotate", status: "pending" }),
        state({ ceremonyKind: "rotate", status: "challenge_verified", challenge: true }),
        state({
          ceremonyKind: "re_pair",
          status: "challenge_verified",
          challenge: true,
          proof: true,
        }),
        state({ ceremonyKind: "rotate", status: "expired", challenge: true }),
        state({ ceremonyKind: "re_pair", status: "cancelled", challenge: true }),
        state({ ceremonyKind: "rotate", status: "failed", challenge: true, proof: true }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
        }),
        state({
          ceremonyKind: "re_pair",
          status: "local_staged",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 3,
          localStaged: true,
        }),
        state({
          ceremonyKind: "rotate",
          status: "consumed",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 4,
          localStaged: true,
          consumed: true,
        }),
      ];

      for (const candidate of accepted) {
        expect(await acceptsState(client, candidate), JSON.stringify(candidate)).toBe(true);
      }
    });
  });

  it("rejects cross-kind, missing-evidence, and out-of-order states", async () => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await prepareFixture(client);
      await migrate(drizzle(client), { migrationsFolder: migrationFolder });

      const rejected = [
        state({ ceremonyKind: "pair", status: "paired", receipt: true, proof: true }),
        state({
          ceremonyKind: "pair",
          status: "paired",
          receipt: true,
          consumed: false,
        }),
        state({ ceremonyKind: "pair", status: "paired" }),
        state({
          ceremonyKind: "pair",
          status: "paired",
          receipt: true,
          cloudActivated: false,
        }),
        state({
          ceremonyKind: "pair",
          status: "paired",
          receipt: true,
          confirmedDeviceRowVersion: 0,
        }),
        state({ ceremonyKind: "pair", status: "cloud_activated", receipt: true }),
        state({ ceremonyKind: "pair", status: "local_staged", receipt: true }),
        state({
          ceremonyKind: "pair",
          status: "consumed",
          receipt: true,
          localStaged: false,
        }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
        }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
          cloudActivated: false,
        }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          proof: true,
          receipt: true,
          receiptSha: false,
          confirmedDeviceRowVersion: 2,
        }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          proof: true,
          receipt: true,
        }),
        state({
          ceremonyKind: "rotate",
          status: "paired",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
        }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
          consumed: true,
        }),
        state({
          ceremonyKind: "rotate",
          status: "local_staged",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
          localStaged: false,
        }),
        state({
          ceremonyKind: "rotate",
          status: "consumed",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 2,
          consumed: true,
          localStaged: false,
        }),
        state({
          ceremonyKind: "rotate",
          status: "cloud_activated",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: -1,
        }),
        state({
          ceremonyKind: "pair",
          status: "pending",
          receipt: true,
        }),
        state({
          ceremonyKind: "rotate",
          status: "pending",
          challenge: true,
          proof: true,
          receipt: true,
          confirmedDeviceRowVersion: 1,
        }),
      ];

      for (const candidate of rejected) {
        expect(await acceptsState(client, candidate), JSON.stringify(candidate)).toBe(false);
      }
    });
  });
});

function state(
  input: Partial<PairingState> & Pick<PairingState, "ceremonyKind" | "status">,
): PairingState {
  const receipt = input.receipt ?? false;
  const isPair = input.ceremonyKind === "pair";
  return {
    ceremonyKind: input.ceremonyKind,
    status: input.status,
    challenge: input.challenge ?? false,
    proof: input.proof ?? false,
    receipt,
    receiptSha: input.receiptSha ?? receipt,
    confirmedDeviceRowVersion: input.confirmedDeviceRowVersion ?? null,
    cloudActivated: input.cloudActivated ?? receipt,
    localStaged: input.localStaged ?? false,
    consumed: input.consumed ?? (isPair && receipt),
  };
}

async function prepareFixture(client: SqlClient): Promise<void> {
  await client.unsafe('CREATE SCHEMA "drizzle"');
  await client.unsafe(`
    CREATE TABLE "drizzle"."__drizzle_migrations" (
      "id" serial PRIMARY KEY,
      "hash" text NOT NULL,
      "created_at" bigint
    )
  `);
  await client.unsafe(`
    CREATE TABLE "cloud_pairing_ceremonies" (
      "ceremony_kind" text NOT NULL,
      "status" text NOT NULL,
      "challenge_id" uuid,
      "challenge_sha256" text,
      "challenge_expires_at" timestamptz,
      "proof_sha256" text,
      "confirmation_receipt" jsonb,
      "confirmation_receipt_sha256" text,
      "confirmed_device_row_version" integer,
      "cloud_activated_at" timestamptz,
      "local_staged_at" timestamptz,
      "consumed_at" timestamptz,
      CONSTRAINT "cloud_pairing_ceremonies_challenge_ck"
      CHECK ((("challenge_id" IS NULL) = ("challenge_sha256" IS NULL))
        AND (("challenge_id" IS NULL) = ("challenge_expires_at" IS NULL))
        AND ("challenge_sha256" IS NULL OR "challenge_sha256" ~ '^[a-f0-9]{64}$')
        AND ("proof_sha256" IS NULL OR "proof_sha256" ~ '^[a-f0-9]{64}$')
        AND ("ceremony_kind" <> 'pair' OR "proof_sha256" IS NULL)
        AND ("confirmation_receipt" IS NULL OR "proof_sha256" IS NOT NULL)
        AND ("ceremony_kind" = 'pair'
          OR "status" IN ('pending','expired','cancelled','failed')
          OR "challenge_id" IS NOT NULL)),
      CONSTRAINT "cloud_pairing_ceremonies_confirmed_row_ck"
      CHECK (("confirmation_receipt" IS NULL) = ("confirmed_device_row_version" IS NULL)),
      CONSTRAINT "cloud_pairing_ceremonies_consumption_ck"
      CHECK ((("status" IN ('paired','consumed')) = ("consumed_at" IS NOT NULL))
        AND (("confirmation_receipt" IS NULL) = ("confirmation_receipt_sha256" IS NULL))
        AND (("confirmation_receipt" IS NULL) = ("confirmed_device_row_version" IS NULL))
        AND ("status" IN ('cloud_activated','local_staged','consumed')
          OR "ceremony_kind" = 'pair'
          OR ("confirmation_receipt" IS NULL
            AND "cloud_activated_at" IS NULL
            AND "local_staged_at" IS NULL)))
    )
  `);
}

async function acceptsState(client: SqlClient, candidate: PairingState): Promise<boolean> {
  const uuid = randomUUID();
  const sha256 = "a".repeat(64);
  const timestamp = "2026-07-19T00:00:00.000Z";
  try {
    await client.begin(async (transaction) => {
      await transaction`
        INSERT INTO "cloud_pairing_ceremonies" (
          "ceremony_kind", "status", "challenge_id", "challenge_sha256",
          "challenge_expires_at", "proof_sha256", "confirmation_receipt",
          "confirmation_receipt_sha256", "confirmed_device_row_version",
          "cloud_activated_at", "local_staged_at", "consumed_at"
        ) VALUES (
          ${candidate.ceremonyKind}, ${candidate.status},
          ${candidate.challenge ? uuid : null}, ${candidate.challenge ? sha256 : null},
          ${candidate.challenge ? timestamp : null}, ${candidate.proof ? sha256 : null},
          ${candidate.receipt ? JSON.stringify({ status: "paired" }) : null}::jsonb,
          ${candidate.receiptSha ? sha256 : null}, ${candidate.confirmedDeviceRowVersion},
          ${candidate.cloudActivated ? timestamp : null},
          ${candidate.localStaged ? timestamp : null}, ${candidate.consumed ? timestamp : null}
        )
      `;
      throw new RollbackStateProbe();
    });
  } catch (error) {
    if (error instanceof RollbackStateProbe) return true;
    if (isCheckViolation(error)) return false;
    throw error;
  }
  return false;
}

async function withDisposableDatabase(
  baseUrl: string,
  operation: (client: SqlClient) => Promise<void>,
): Promise<void> {
  const databaseName = `agng_migration_0014_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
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

class RollbackStateProbe extends Error {}
