import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import {
  isProviderAuthorizationDeletionSafe,
  type PseudonymousProviderAuthorizationDeletionState,
} from "../src/pseudonymous-local-deletion.js";

const base = {
  status: "requested",
  providerAuthorizationId: null,
  providerStartReceiptSha256: null,
  abortReceiptSha256: null,
  releaseReceiptSha256: null,
  uncertaintyReceiptSha256: null,
} satisfies PseudonymousProviderAuthorizationDeletionState;

describe("pseudonymous local deletion provider fence", () => {
  it("blocks every callable or locally unresolved provider state", () => {
    for (const status of ["start_requested", "start_authorized", "started", "settlement_pending"]) {
      expect(isProviderAuthorizationDeletionSafe({ ...base, status }), status).toBe(false);
    }
    expect(isProviderAuthorizationDeletionSafe({ ...base, status: "authorized" })).toBe(false);
    expect(isProviderAuthorizationDeletionSafe({ ...base, status: "abort_requested" })).toBe(false);
    expect(isProviderAuthorizationDeletionSafe({ ...base, status: "release_requested" })).toBe(
      false,
    );
    expect(isProviderAuthorizationDeletionSafe({ ...base, status: "uncertain" })).toBe(false);
    expect(
      isProviderAuthorizationDeletionSafe({
        ...base,
        providerAuthorizationId: "123e4567-e89b-42d3-a456-426614174001",
      }),
    ).toBe(false);
  });

  it("accepts only terminal state or an exact cloud acknowledgement", () => {
    for (const status of [
      "denied",
      "expired",
      "released",
      "aborted",
      "settled",
      "resolved_uncertain",
    ]) {
      expect(isProviderAuthorizationDeletionSafe({ ...base, status }), status).toBe(true);
    }
    expect(
      isProviderAuthorizationDeletionSafe({
        ...base,
        status: "abort_requested",
        abortReceiptSha256: "a".repeat(64),
      }),
    ).toBe(true);
    for (const status of ["authorized", "release_requested"]) {
      expect(
        isProviderAuthorizationDeletionSafe({
          ...base,
          status,
          releaseReceiptSha256: "b".repeat(64),
        }),
        status,
      ).toBe(true);
    }
    expect(
      isProviderAuthorizationDeletionSafe({
        ...base,
        status: "uncertain",
        uncertaintyReceiptSha256: "c".repeat(64),
      }),
    ).toBe(true);
  });

  it("rechecks the same predicate under row locks in prepare, inventory, and finalize", async () => {
    const source = await readFile(
      resolve(import.meta.dirname, "../src/pseudonymous-local-deletion.ts"),
      "utf8",
    );
    expect(source.match(/await lockAndAssertProviderDeletionSafe[(]/gu)).toHaveLength(3);
    const lock = source.slice(
      source.indexOf("async function lockAndAssertProviderDeletionSafe"),
      source.indexOf("async function lockMember"),
    );
    expect(lock).toContain('.for("update")');
    expect(lock).toContain("local_deletion_provider_execution_unreconciled");
    const inventory = source.slice(
      source.indexOf("async inventory(input)"),
      source.indexOf("async finalize(input)"),
    );
    expect(inventory).toContain("return db.transaction");
    expect(inventory.indexOf("lockAndAssertProviderDeletionSafe")).toBeLessThan(
      inventory.indexOf("return loadInventory"),
    );
  });

  it("fails a concurrent cycle when a worker advances after an initially safe preflight", () => {
    const snapshots: PseudonymousProviderAuthorizationDeletionState[] = [
      base,
      {
        ...base,
        status: "start_authorized",
        providerAuthorizationId: "123e4567-e89b-42d3-a456-426614174002",
      },
      { ...base, status: "aborted", abortReceiptSha256: "d".repeat(64) },
    ];
    expect(snapshots.map(isProviderAuthorizationDeletionSafe)).toEqual([true, false, true]);
  });

  it("inventories and finalizes only exact owner-export rows under the member deletion lock", async () => {
    const source = await readFile(
      resolve(import.meta.dirname, "../src/pseudonymous-local-deletion.ts"),
      "utf8",
    );
    const inventory = source.slice(
      source.indexOf("async function loadInventory"),
      source.indexOf("async function deleteCloudJobGraph"),
    );
    expect(inventory).toContain("reader.query.cloudOwnerMemberExports.findMany");
    expect(inventory).toContain("ownerExportIds: sorted(ownerExportRows.map");
    expect(inventory).toContain("local_deletion_owner_export_scope_mismatch");
    const finalize = source.slice(
      source.indexOf("async finalize(input)"),
      source.indexOf("async abort(input)"),
    );
    expect(finalize).toContain(".delete(cloudOwnerMemberExports)");
    expect(finalize).toContain("currentInventory.ownerExportIds");
    expect(finalize).toContain("local_deletion_owner_export_delete_mismatch");
  });
});
