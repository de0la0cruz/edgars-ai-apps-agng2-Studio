# Sector 13 B Meta-Control Run

## Inputs

- active Sector 13/Sector 13 A/14.2 bindings;
- source snapshot and witness manifest;
- five isolated RASe evidence profiles;
- active RLDLOMLAN run root;
- host/workload profiles;
- frozen calibration and holdout probe sets;
- AEN epoch/fence/current Sector 13 writer lease.

## DAG

1. `freeze_bindings`
2. parallel:
   - `resolve_witnesses`
   - `compile_concept_sense_candidates`
   - `compile_argument_candidates`
   - `compile_context_plan`
   - `measure_resource_readiness`
3. exact barrier with typed insufficiency support
4. `run_tier_isolated_evidence`
5. `tier_preserving_fan_in`
6. `evaluate_epistemics_and_yield`
7. `compile_lifecycle_reachability`
8. `c0_weave_with_claim_lineage`
9. `a0_independent_audit`
10. optional one bounded C0 revision under existing Sector 13 rule
11. `g0_register_exact_digests`
12. `close_run_and_release_resources`

## Gates

- A node runs only if both logical and resource readiness are true.
- Each heavy workload phase requires its own unexpired resource-admission
  receipt and exclusive lock.
- Fan-in requires isolated receipts or typed insufficiency for all five RASe
  evidence parts.
- Evaluation failure blocks registration; it does not rewrite the candidate.
- Unknown writer/external effect quarantines the identity and blocks retry.
- Run closure requires the lifecycle/reachability manifest and source
  immutability proof.
- `evaluate_epistemics_and_yield` requires the exact frozen probe digest,
  separately produced observations, an Owner-bound semantic threshold profile,
  source-span integrity, and comparable non-regression. Expected probe labels
  are not observations.
- Shadow mode requires an explicit create-once output path. The v1.0.0 fixed
  `META_CONTROL_RUN.shadow.json` path is never a lawful successor destination.

## Required terminals

Per node:

- `COMPLETED_WITH_RECEIPT`
- `INSUFFICIENT_EVIDENCE`
- `RESOURCE_QUEUED`
- `BLOCKED_POLICY`
- `QUARANTINED_UNKNOWN_EFFECT`

Per run:

- `PROPOSED_NOT_CANONICAL_NOT_APPROVED`
- `ADMITTED_SECTOR13_STATE_NOT_CANON`
- `BLOCKED_S13B_<EXACT_REASON>`

No file count or generated prose is a terminal by itself.
