import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";

import postgres from "postgres";
import { describe, expect, it } from "vitest";

const databaseUrl = loopbackDatabaseUrl(process.env.DATABASE_URL);
const describeWithLoopbackDatabase = databaseUrl ? describe : describe.skip;

describe("migration 0015 pairing cleanup evidence", () => {
  it("makes cleanup durable only with the matching consumed or terminal evidence", async () => {
    const source = await readFile(
      new URL("../migrations/0015_pairing_local_cleanup_marker.sql", import.meta.url),
      "utf8",
    );
    expect(source).toContain('ADD COLUMN "local_cleanup_completed_at" timestamptz');
    expect(source).toContain('ADD COLUMN "terminal_resolution_receipt" jsonb');
    expect(source).toContain('ADD COLUMN "terminal_resolution_receipt_sha256" text');
    expect(source).toContain(
      '("terminal_resolution_receipt" IS NULL)\n      = ("terminal_resolution_receipt_sha256" IS NULL)',
    );
    expect(source).toContain("\"status\" NOT IN ('cancelled', 'expired', 'failed')");
    expect(source).toContain(
      '("local_cleanup_completed_at" IS NULL)\n        = ("terminal_resolution_receipt" IS NULL)',
    );
    for (const column of [
      "confirmation_receipt",
      "confirmation_receipt_sha256",
      "cloud_activated_at",
      "local_staged_at",
      "consumed_at",
    ]) {
      expect(source).toContain(`"${column}" IS NOT NULL`);
    }
    expect(source).not.toMatch(/\b(?:UPDATE|DELETE|INSERT)\b/iu);
  });
});

describeWithLoopbackDatabase("migration 0015 cleanup evidence matrix", () => {
  it("accepts complete evidence and rejects cleanup markers with missing authority", async () => {
    await withDisposableDatabase(databaseUrl!, async (client) => {
      await client.unsafe(`
        CREATE TABLE "cloud_pairing_ceremonies" (
          "tenant_id" uuid NOT NULL,
          "ceremony_kind" text NOT NULL,
          "status" text NOT NULL,
          "confirmation_receipt" jsonb,
          "confirmation_receipt_sha256" text,
          "cloud_activated_at" timestamptz,
          "local_staged_at" timestamptz,
          "consumed_at" timestamptz
        )
      `);
      await client.unsafe(
        await readFile(
          new URL("../migrations/0015_pairing_local_cleanup_marker.sql", import.meta.url),
          "utf8",
        ),
      );

      await expect(
        insertState(client, {
          status: "consumed",
          cleanup: true,
          confirmation: true,
          cloudActivated: true,
          localStaged: true,
          consumed: true,
        }),
      ).resolves.toBe(true);
      for (const missing of [
        "confirmation",
        "cloudActivated",
        "localStaged",
        "consumed",
      ] as const) {
        await expect(
          insertState(client, {
            status: "consumed",
            cleanup: true,
            confirmation: true,
            cloudActivated: true,
            localStaged: true,
            consumed: true,
            [missing]: false,
          }),
        ).resolves.toBe(false);
      }

      await expect(
        insertState(client, {
          status: "cancelled",
          cleanup: true,
          terminal: true,
        }),
      ).resolves.toBe(true);
      await expect(
        insertState(client, {
          status: "cancelled",
          cleanup: true,
          terminal: false,
        }),
      ).resolves.toBe(false);
      await expect(
        insertState(client, {
          status: "cancelled",
          cleanup: false,
          terminal: true,
        }),
      ).resolves.toBe(false);
      await expect(
        insertState(client, {
          status: "cancelled",
          cleanup: false,
          terminal: false,
        }),
      ).resolves.toBe(true);
    });
  });
});

type SqlClient = ReturnType<typeof postgres>;

async function insertState(
  client: SqlClient,
  state: {
    status: string;
    cleanup: boolean;
    confirmation?: boolean;
    cloudActivated?: boolean;
    localStaged?: boolean;
    consumed?: boolean;
    terminal?: boolean;
  },
): Promise<boolean> {
  const digest = "a".repeat(64);
  try {
    await client`
      INSERT INTO cloud_pairing_ceremonies (
        tenant_id, ceremony_kind, status, confirmation_receipt,
        confirmation_receipt_sha256, cloud_activated_at, local_staged_at, consumed_at,
        local_cleanup_completed_at, terminal_resolution_receipt,
        terminal_resolution_receipt_sha256
      ) VALUES (
        ${randomUUID()}::uuid, 'pair', ${state.status},
        ${state.confirmation ? JSON.stringify({ resultVersion: "confirmation" }) : null}::jsonb,
        ${state.confirmation ? digest : null},
        ${state.cloudActivated ? new Date("2026-07-19T12:00:00.000Z") : null},
        ${state.localStaged ? new Date("2026-07-19T12:00:01.000Z") : null},
        ${state.consumed ? new Date("2026-07-19T12:00:02.000Z") : null},
        ${state.cleanup ? new Date("2026-07-19T12:00:03.000Z") : null},
        ${state.terminal ? JSON.stringify({ resultVersion: "terminal" }) : null}::jsonb,
        ${state.terminal ? digest : null}
      )
    `;
    return true;
  } catch (error) {
    if (isCheckViolation(error)) return false;
    throw error;
  }
}

async function withDisposableDatabase(
  baseUrl: string,
  operation: (client: SqlClient) => Promise<void>,
): Promise<void> {
  const databaseName = `agng_migration_0015_${randomUUID().replaceAll("-", "").slice(0, 16)}`;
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
  try {
    const parsed = new URL(value);
    return ["postgres:", "postgresql:"].includes(parsed.protocol) &&
      ["127.0.0.1", "localhost", "::1", "[::1]"].includes(parsed.hostname)
      ? parsed.toString()
      : undefined;
  } catch {
    return undefined;
  }
}

function isCheckViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23514"
  );
}
