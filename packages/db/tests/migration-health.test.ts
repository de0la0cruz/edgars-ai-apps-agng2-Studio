import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

import {
  EXPECTED_MIGRATION_COUNT,
  EXPECTED_MIGRATION_LEDGER,
  EXPECTED_MIGRATION_TAG,
  EXPECTED_MIGRATION_TIMESTAMP,
  isMigrationLedgerCurrent,
} from "../src/migration-health.js";

describe("migration readiness identity", () => {
  it("tracks the latest checked-in migration and rejects stale database state", () => {
    expect(EXPECTED_MIGRATION_COUNT).toBe(15);
    expect(EXPECTED_MIGRATION_TAG).toBe("0015_pairing_local_cleanup_marker");
    expect(EXPECTED_MIGRATION_TIMESTAMP).toBe(1_784_523_600_000);
    const committedLedger = EXPECTED_MIGRATION_LEDGER.map((entry) => ({
      hash: entry.authorizedHashes.at(-1)!,
      createdAt: entry.timestamp,
    }));
    const historicalOwnerHash = EXPECTED_MIGRATION_LEDGER.find(
      (entry) => entry.tag === "0006_corpus17_critical_correction",
    )?.authorizedHashes[0];
    if (!historicalOwnerHash) throw new Error("Historical owner migration identity is missing.");
    const historicalOwnerLedger = committedLedger.map((entry, index) =>
      EXPECTED_MIGRATION_LEDGER[index]?.tag === "0006_corpus17_critical_correction"
        ? { ...entry, hash: historicalOwnerHash }
        : entry,
    );

    expect(isMigrationLedgerCurrent(committedLedger)).toBe(true);
    expect(isMigrationLedgerCurrent(historicalOwnerLedger)).toBe(true);
    expect(isMigrationLedgerCurrent(committedLedger.slice(1))).toBe(false);
    expect(
      isMigrationLedgerCurrent(
        committedLedger.map((entry, index) =>
          index === 4 ? { ...entry, hash: "f".repeat(64) } : entry,
        ),
      ),
    ).toBe(false);
    expect(
      isMigrationLedgerCurrent(
        committedLedger.map((entry, index) =>
          index === 4 ? { ...entry, createdAt: entry.createdAt + 1 } : entry,
        ),
      ),
    ).toBe(false);
    expect(isMigrationLedgerCurrent([...committedLedger, committedLedger[0]!])).toBe(false);
  });

  it("binds every authorized clean-install ledger hash to the checked-in SQL bytes", async () => {
    for (const expected of EXPECTED_MIGRATION_LEDGER) {
      const source = await readFile(new URL(`../migrations/${expected.tag}.sql`, import.meta.url));
      const sourceHash = createHash("sha256").update(source).digest("hex");
      expect(expected.authorizedHashes).toContain(sourceHash);
    }
  });

  it("serializes the read-before-write Drizzle runner with a session advisory lock", async () => {
    const source = await readFile(new URL("../src/migrate.ts", import.meta.url), "utf8");
    const lockIndex = source.indexOf("pg_advisory_lock");
    const migrateIndex = source.indexOf("await migrate(");
    const unlockIndex = source.indexOf("pg_advisory_unlock");

    expect(lockIndex).toBeGreaterThan(-1);
    expect(migrateIndex).toBeGreaterThan(lockIndex);
    expect(unlockIndex).toBeGreaterThan(migrateIndex);
    expect(source.match(/agng-local-migrations-v1/gu)).toHaveLength(2);
  });
});
