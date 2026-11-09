# Playable B3 — store/write boundary

This successor closes the package-level B3 boundary. It does not perform a
live store write, select this package at runtime, or claim a playable product.

## One fence, disjoint support, one writer

- `MINI/C1` supplies Delta-stage inputs.
- `MINI/G1` supplies Lance snapshot/model inputs.
- `MINI/G0` supplies Neo4j admission and is the only actor that may perform any
  durable Delta, Lance, Neo4j, registration, migration, or export write.
- `MINI/G4` is not admitted to this slice.

All effects in an admitted batch bind one run, playable-case digest, immutable
snapshot digest, writer lease, custody receipt, epoch, fence, and fresh G0
currentness proof. Support ownership never becomes storage custody.

## Stop before effects

The complete destination set is inspected before lease consumption. Expired,
revoked, wrong-run, wrong-scope, stale-currentness, already-consumed, or
`mayBeConsumedNow=false` evidence yields zero adapter writes and no consumption
receipt. An existing identical target is a read-only no-op. An existing target
with different bytes creates a typed conflict-quarantine record and never
overwrites the target.

## Effect and interruption semantics

The consumption receipt binds the exact write set before its first admitted
effect. Each destination uses a deterministic effect ID for reconciliation.
Delta returns the history row whose commit metadata carries that effect ID;
Lance uses a snapshot/model namespace; Neo4j rejects changed content at an
existing node, edge, or snapshot identity. This package makes no cross-store
exactly-once claim. A host resume must re-read exact custody and currentness,
then reconcile each effect ID before any retry.

Export uses an atomic hard-link finalizer. Concurrent identical finalizers
produce one creator and read-only no-ops; changed bytes at the same path fail
and are quarantined. `exists()` followed by `os.replace()` is not used.

## Live predecessor result

The currently cited G0 lease is BOUND to the playable run but says
`mayBeConsumedNow=false` and excludes durable product writes in its issuing
act. Therefore this package's live remasure is correctly
`BOUND_NOT_CONSUMABLE`: no Delta, Lance, Neo4j, or export effect is performed.
A later actual write requires a create-once G0 lease successor that explicitly
admits the exact effect set and a fresh G0 currentness proof.
