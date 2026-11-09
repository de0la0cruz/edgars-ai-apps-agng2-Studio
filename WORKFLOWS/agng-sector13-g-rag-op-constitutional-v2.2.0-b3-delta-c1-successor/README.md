# Sector 13 B3 Delta write boundary — C1 successor slice

Status: `IMPLEMENTED_AND_TESTED_SUCCESSOR_SLICE_NOT_ACTIVE`.

This slice closes the C1-owned Delta portion of B3 without modifying the
sealed v2.2.0 package or selected runtime. It supplies drop-in successor
versions of `agng_grag_op.custody` and `agng_grag_op.ledger` plus negative and
idempotency tests.

The gate accepts a lease only when it explicitly contains:

- `writer: "MINI/G0"`, the exact `run_id`, current AEN epoch and fence;
- `mayBeConsumedNow: true`, `consumed: false`, and no revocation;
- a matching `writeScopes` entry for `DELTA_LAKE`, `APPEND`, the run, and the
  requested table;
- an exact file digest and a non-expired time window; and
- a fresh currentness observation for legal root G0 from a valid ledger.

The caller must also supply an acquired effect lock under the same
run/epoch/fence. The write carries canonical `userMetadata`, allowing retries
to find the exact commit rather than accepting whichever Delta version happens
to be latest.

The currently cited G0 lease
`.agng/state/G0/s13b/M_G0_S13B_TEMPORARY_WRITER_LEASE.20260913T190020Z.v1.json`
is intentionally rejected for Delta writes: it says `mayBeConsumedNow:false`,
does not carry `writeScopes`, and expressly excludes durable product-write
consumption. A G0-issued successor lease is required before any durable Delta
append.

This slice does not run Delta, consume a lease, select a runtime, or claim
GREEN/LIVE.

