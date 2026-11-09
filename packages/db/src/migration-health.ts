import migrationJournal from "../migrations/meta/_journal.json" with { type: "json" };

const orderedEntries = [...migrationJournal.entries].sort((left, right) => left.idx - right.idx);
const latestEntry = orderedEntries.at(-1);

const authorizedHashesByTag: Readonly<Record<string, readonly string[]>> = {
  "0001_agng_corpus_architect": [
    "c115fd2f0507a07a8f4d95126a8df77f07fdfcb4ea2bbb693e36ec319fe498eb",
  ],
  "0002_multi_root_source_sets": [
    "71d4f7c992dcd79179330a18e33e7ba41505db6b919788c146f4754d63eb8a36",
  ],
  "0003_cleanup_runs": ["61b5f20d8f16d1118f4bad7f509c0aeaf009a8fe441e798beae6970f9d919685"],
  "0004_field_modulation_calibration": [
    "9b3958818c45ddf3eae44cf307bc4e8826415e08e809899afeb3b1c30e988893",
  ],
  "0005_seed_corpus_terminology": [
    "caa3c11032ed9ff33e74bdacbaf7a7bd3a845b54a9c70df10dd4384085597e35",
  ],
  "0006_corpus17_critical_correction": [
    "2f7132fa6d4ce9fa9d4d5afc4ecb8c2377ea2f9a8fd0a6947e704db5fecd2694",
    "77298d4b8c3b9dd5f4806cb4d55767a83e830bfa28dea18cea798638df07574e",
  ],
  "0007_phase7_agentic_artifact_studio": [
    "a494315d2df0ccf9125a9b5fe02ae7f881a04232e72294c55b02437c5346ef73",
  ],
  "0008_corpus18_source_boundary_extension": [
    "cc2b4527c81415c614fe4f1ca865026b26fc4199f4827d6c32464776badf61a0",
  ],
  "0009_phase6b_hybrid_control_plane": [
    "b6a388cd2cd591a4fdba4c6f6018b571cbaab59032e8d184a98b3e25a6ef02d7",
  ],
  "0010_local_cloud_bridge_runtime": [
    "0c65c46d58819ae58f5e5cab2d7b426f737dd9ad25d6fc4121446c3e1af5acdf",
  ],
  "0011_strict_cloud_control_mirrors": [
    "fdd94f965b4e1740c490a63ce6ae6b2d67c770bdc7eca91f650c4ae1a7930513",
  ],
  "0012_provider_uncertainty_reconciliation": [
    "fc18c835b99ab3c0ea78a106060e023d612bf3203618d7dfe7f605aa4b099d74",
  ],
  "0013_reconcile_corpus17_migration_provenance": [
    "b5133271ab8f995a53310fd55701aaee423796da1e0b40efed68f9f1bc8969fa",
  ],
  "0014_initial_pairing_state_machine": [
    "c7e67a1901142dced1515db8d814eec5e21a399a57ec55706ca1fef5ceb3a594",
  ],
  "0015_pairing_local_cleanup_marker": [
    "a4e8635e4f54cf5ed17df67462d39bc7f80b99a39164aea539c586fe64560c7f",
  ],
};

if (!latestEntry || !Number.isSafeInteger(latestEntry.when) || latestEntry.when <= 0) {
  throw new Error("The Drizzle migration journal has no valid release marker.");
}

/** Build-time migration identity used by readiness checks. */
export const EXPECTED_MIGRATION_COUNT = orderedEntries.length;
export const EXPECTED_MIGRATION_TIMESTAMP = latestEntry.when;
export const EXPECTED_MIGRATION_TAG = latestEntry.tag;

export const EXPECTED_MIGRATION_LEDGER = orderedEntries.map((entry) => {
  const authorizedHashes = authorizedHashesByTag[entry.tag];
  if (
    !authorizedHashes ||
    authorizedHashes.length === 0 ||
    authorizedHashes.some((hash) => !/^[a-f0-9]{64}$/u.test(hash))
  ) {
    throw new Error(`Migration ${entry.tag} has no valid authorized ledger hash.`);
  }
  return {
    tag: entry.tag,
    timestamp: entry.when,
    authorizedHashes,
  } as const;
});

if (Object.keys(authorizedHashesByTag).length !== EXPECTED_MIGRATION_LEDGER.length) {
  throw new Error("The migration hash registry differs from the Drizzle journal.");
}

export function isMigrationLedgerCurrent(
  input: readonly { hash: string; createdAt: number }[],
): boolean {
  if (input.length !== EXPECTED_MIGRATION_LEDGER.length) return false;
  const ordered = [...input].sort(
    (left, right) => left.createdAt - right.createdAt || left.hash.localeCompare(right.hash),
  );
  return EXPECTED_MIGRATION_LEDGER.every((expected, index) => {
    const actual = ordered[index];
    return (
      actual !== undefined &&
      Number.isSafeInteger(actual.createdAt) &&
      actual.createdAt === expected.timestamp &&
      expected.authorizedHashes.includes(actual.hash)
    );
  });
}
