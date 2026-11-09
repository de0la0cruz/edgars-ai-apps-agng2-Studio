# AEN integration

## Authority remains in AEN

Sector 9 is a transport and wake-up accelerator. The existing `aen-triad` MCP
service remains the only source for:

- current root attestation, epoch, and fence;
- work-package approval and task readiness;
- custody claim, acceptance, expiry, and recovery;
- Owner requests and external E-gates;
- authoritative completion and receipt state.

Sector 9 never writes the AEN SQLite database and never starts a parallel
authority ledger.

## Task binding

Every `SECTOR9_TASK_ENVELOPE` contains:

- `workflowId`, `workOrderId`, and `aenTaskId`;
- current `epochId` and `epochFence`;
- `ledgerHeadSequence` and `aenStatusSha256`;
- one or more accepted custody references with token digest, resource, mode,
  fence, revision, and expiry;
- exact scopes, dependencies, expected terminal, and receipt quorum.

The `aen` object binds the **recipient execution task**, not merely the
sender's coordination task. The sender must separately hold its own current
dispatch/write custody. An origin cannot make another root executable by
copying its own token reference into the envelope.

Those are assertions transported from the accountable root. Before mutation,
the recipient must independently call `aen_status` and confirm they remain
current. A mismatch becomes `AEN_AUTHORITY_STALE`; the task remains unacked and
is not retried as an effect.

## Division of labor

- AEN scheduler decides which tasks are READY and which root holds custody.
- Sector 9 delivers that already-admitted task to its exact root and returns a
  signed compact result to the exact origin.
- The recipient uses MCP to signal start/heartbeat/block/complete; the origin
  verifies the returned result and publishes the durable authoritative receipt.

Sector 9 does not perform root allocation by model name. A `recipientRoot` is
the already-selected accountable endpoint.

## PEACH coexistence and cutover

PEACH remains available as a durable exact-byte compatibility path. After
Sector 9 cutover:

- large context and frequent progress deltas use Sector 9;
- constitutional receipt or cross-version handoff may still be published via
  PEACH by digest;
- `semanticOutcomeEstablished=false` and `custodyTransferred=false` retain
  their existing meanings;
- a Redis/A2A acknowledgement is never promoted to a PEACH or AEN receipt.

Rollback changes the preferred transport back to PEACH/MCP. It does not alter
AEN tasks, tokens, epochs, or history.
