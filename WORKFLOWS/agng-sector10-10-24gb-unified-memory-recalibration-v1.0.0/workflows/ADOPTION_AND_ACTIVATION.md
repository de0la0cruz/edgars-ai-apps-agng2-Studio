# Adoption and Activation

## States

1. `PACKAGE_VERIFIED_RECALIBRATION_CANDIDATE_NOT_EXECUTED`
2. `HOST_24GIB_FACT_VERIFIED`
3. `ALL_21_SECTOR_LOCATORS_BOUND`
4. `ALL_REFERENCES_CLASSIFIED_ZERO_UNKNOWN`
5. `SUCCESSOR_PATCHSET_VERIFIED_NOT_ADOPTED`
6. `MEASURED_24GIB_PROFILE_VERIFIED_NOT_ADOPTED`
7. `CRITICAL_PATH_COMPILED_NOT_EXECUTED`
8. `ROOT_APPROVED_OWNER_RATIFIED`
9. `LIVE_S10_10_M4_24GB_ALL_21_SECTORS_RECALIBRATED_GREEN`

No state may be skipped by interpreting a later artifact as evidence for an earlier gate.

Durable S10.10 evidence belongs under the resolved canonical workflow/evidence root at `sector-10.10-24gb-memory/<run-id>/`, separated into host proof, scope, scan/classification, overrides, canaries, resource profile, critical path, authority, adoption, and receipts. It never belongs in `GENERATIONS` or the corpus.

## Successor adoption

- Work in the adopted isolated worktree/patch mechanism.
- Hash every predecessor before editing a successor copy.
- Apply only reviewed, classified corrections.
- Regenerate each affected package manifest and run its original tests plus S10.10 negative tests.
- Have a role other than the producer verify the patch.
- Route exact digests through the current root and Owner ceremony.
- Update active pointers atomically where the existing system defines them.
- Preserve a rollback pointer to the last live profile.

## Runtime commissioning

- Re-enter or restart an agent session only when that runner loads changed instructions at session start.
- Do not restart all roots simultaneously.
- Commission control-only state first; then stores; then one heavy phase at a time.
- Reserve the Sector 14 hourly window and durable writer headroom.
- Run a full attestation interval, one RASe isolated query from each evidence lane, one RLDLOMLAN synthetic path, and a no-value AEN canary where already authorized.
- Verify receipts, source immutability, graph/vector/Delta lineage, and chain readback.
- Recompile the ready set and critical path from the commissioned measurements.

## Failure and rollback

If a successor fails, deactivate only that successor, restore the last admitted pointer, preserve failed receipts, and classify the result. Never overwrite the failed attempt or backfill success. An unknown external effect remains quarantined until reconciled.
