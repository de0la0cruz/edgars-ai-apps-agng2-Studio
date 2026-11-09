# Adoption runbook

This runbook converts the addendum from immutable candidate bytes into a
current successor protocol. It is intentionally multi-stage so no prompt can
pre-authorize facts that do not yet exist.

## Phase 0 — Preserve the current fact

1. Record current `aen_status`, epoch, ledger head, schema migrations, package
   version, and root attestations.
2. Verify the v1.0 event hash chain.
3. Back up the SQLite database and record backup digest/location.
4. Hash this addendum and verify `MANIFEST.sha256`.
5. Set external surfaces to parked. No provider mutation is part of adoption.

Terminal: `BASELINE_CAPTURED`, independently read back by two roots.

## Phase 1 — Triad audit in parallel

Issue one audit work order with an active wave containing disjoint tasks:

- installed MCP/source/schema audit;
- Arm A source and runtime topology audit;
- Supabase key/RLS/grant/control-surface audit;
- Netlify build/function/deploy-target audit;
- local ledger and future Cosmos interface audit;
- Arm B host/filesystem/process surface audit;
- terminal reachability and recovery audit.

Assign by current capacity and custody, never by permanent brand role. Each
task produces an immutable evidence package. Cross-root verification is
pair-specific.

Terminal: `AUDIT_EVIDENCE_CLOSED`, not `ACTIVE`.

## Phase 2 — Reconciliation proposal

Compile discovered facts against `docs/DELTA_MATRIX.md`. For each variance,
classify:

- already satisfied;
- additive migration/integration required;
- safe route amendment required;
- blocked by factual prerequisite;
- human-only/Owner choice;
- external effect parked.

Generate exact source patches, database dry-run results, configuration
templates with secret placeholders, test evidence, recovery plan, and a
candidate adoption digest.

Terminal: `ADOPTION_CANDIDATE_SEALED`.

## Phase 3 — Fresh Owner seal-start

Present the Owner with:

- baseline and backup digest;
- exact candidate digest;
- changes and preserved behavior;
- migrations and reversibility;
- new permissions and capacity policies;
- unresolved facts;
- proof that no production/Cosmos effect is included.

The Owner approves or rejects the exact bytes. Silence is not approval.

## Phase 4 — Dry-run and independent verification

1. Restore the backup into an isolated database.
2. Apply `migration/002_executable_truth.sql` there.
3. Run old v1.0 tests plus this package's tests and verifier.
4. Exercise capacity, stale revision, child-scope, unknown-effect,
   idempotency-collision, restart, and recovery cases.
5. Have a root that did not implement the change verify the results.

Terminal: `DRY_RUN_GREEN` only if all required predicates are current.

## Phase 5 — Local successor activation

During an Owner-approved maintenance seam:

1. ensure no active mutation pens or unresolved attempts;
2. pause admission;
3. verify the canonical backup again;
4. apply migration and code changes in one bounded ceremony;
5. create a successor protocol epoch;
6. re-attest C0/A0/G0 concrete endpoints;
7. recompile the live map;
8. restart and independently read back ledger/schema/capacity/arm state;
9. resume local admission.

If the effect of migration is unknown, stop and reconcile the database. Do not
repeat the migration blindly.

Terminal: `LOCAL_ADDENDUM_ACTIVE`. This is still not provider or chain GREEN.

## Phase 6 — Arm activation and external effects

Activate each arm independently. Arm A requires its own data/security/runtime
terminal. Arm B requires its own local capability/recovery terminal. Arm C+
requires a fresh fork ceremony.

Netlify production, Supabase control changes, and AEN Cosmos activation each
require a separate exact claim, fresh one-shot Owner permit, provider-specific
preflight, attempt, readback, and terminal receipt. Do not batch their authority
into the protocol-adoption approval.

## Rollback and successor rule

Before an external effect, a failed local adoption may restore the verified
database backup and previous code, then create a receipt describing the failed
successor attempt. If derived state changed, rebuild it cleanly and do not
inherit earlier test evidence.

After an external effect, restoration is not rewind. Use a separately
authorized repair/successor operation and preserve the original effect history.
