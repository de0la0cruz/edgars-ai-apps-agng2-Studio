# Succession, living source, and lease semantics

## Source-successor ceremony

A current source snapshot is admitted only when the following exact values are
bound in one successor record:

- predecessor source-manifest digest and admission receipt;
- candidate root identity without exposing private paths publicly;
- deterministic ordered file manifest, exclusions, symlink policy, file count,
  byte count, and manifest digest;
- per-file relative locator, byte digest, byte length, and revision identity;
- reason for succession and declared compatibility/breaking status;
- registry mirror/projection consequences and rebuild plan;
- A0 before/after immutability audit;
- C0 migration and rollback plan;
- G0 atomic successor admission under current epoch/fence;
- exact Owner and accountable-root ratification digests.

The predecessor remains historical. The successor receives a new identity.
Neither a changed count nor unchanged filenames establish continuity alone.

## Lease classes

### Reclaimable local work

`LOCAL_REBUILDABLE` and `LOCAL_CANDIDATE` leases may expire. Reclaim requires
an idempotency key, input digest equality, no admitted durable successor, and a
new lease sequence. Any late result is preserved but cannot overwrite the
winner.

### Durable local registration

`DURABLE_G0_WRITE` is a singleton, epoch/fence-bound lease. Expiry never grants
another endpoint writer authority. Recovery follows the existing G0
single-writer adapter and fence ceremony.

### External effects

`EXTERNAL_EFFECT` leases become `EXTERNAL_EFFECT_QUARANTINE` after an unknown
attempt. The reservation persists until exact readback, chain transaction
hash/finality, provider idempotency result, or accountable cancellation proves
the effect's status. Time alone cannot establish nonexecution.

## Ready-set predicate

A work node is claimable only if all are true:

```text
dependencies_closed
AND policy_admits
AND capability_matches
AND inputs_digest_bound
AND no_conflicting_active_lease
AND external_quarantine_clear
AND capacity_available
AND epoch_and_fence_current
AND return_path_bound
```

Failure of any conjunct makes the node ineligible, not merely lower priority.

