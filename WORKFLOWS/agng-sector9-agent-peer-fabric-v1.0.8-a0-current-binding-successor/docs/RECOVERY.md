# Recovery and rollback

V1.0.7 treats a missing, noncanonical, multiply linked, symlinked, changed, or
digest-mismatched installed peer registry as typed reconciliation-required
state. It must not be reconstructed from card digests, peer ports, process
state, or filesystem proximity. The installed rollback regression runner is
fixed to exactly three cases and must be loaded from the receipt-bound sealed
package path; a source-candidate run is not installed B3 evidence.

## Install interrupted

The runtime is assembled in a private sibling stage and becomes current only
through one directory rename containing `install-receipt.v1.json`. A crash
before that rename can leave a non-current `.sector9.installing.*` directory;
it grants no authority and is not loaded. A crash after the rename but before
all inactive LaunchAgent files are published is recoverable by replaying the
same still-current install operation: the installer reverifies the manifest,
binary digests, receipt, and every existing plist, then creates only a missing
byte-identical plist. It never overwrites a differing file.

Do not delete an abandoned stage automatically. Inventory it under an exact
recovery task and preserve its digest before removal. If the final runtime
exists without a valid receipt, stop at
`INSTALL_RUNTIME_WITHOUT_VALID_RECEIPT_REQUIRES_RECOVERY` and issue a successor
work order.

## Redis unavailable

Stop automatic delivery. Do not acknowledge pending task pointers. Start a
successor Redis process only from the exact generated config, then run
`recover-spool`. The command re-enqueues verified incoming envelopes whose task
state is not delivered/terminal. AEN state is unchanged.

## Peer service unavailable

The sender retains its outgoing envelope and returns `PEER_UNAVAILABLE`. It may
retry the same message ID/idempotency key; it must not create a new task ID.

## Agentastic binding stale

If `dev instances`, `dev agents`, the worktree, or a terminal ID differs, stop
with `AGENTASTIC_BINDING_STALE`. The Owner or accountable root updates the host
configuration in a successor package/receipt. Never fall back to a historical
terminal or provider label.

## AEN authority stale

Do not execute. Leave the transport task in `input-required` with
`AEN_AUTHORITY_STALE`, call `aen_status`, and use the established recovery
workflow. Lease expiry or silence does not prove permission or non-effect.

## Crash after spool, before Redis

The immutable incoming envelope remains. `recover-spool` appends the same
envelope digest. Dedup state prevents a second Agentastic delivery.

## Crash after `dev send`, before Redis acknowledgement

The durable delivery claim binds task ID, envelope digest, terminal ID, and
Agentastic response digest. Recovery sees the claim and does not resend. The
root must reconcile the terminal/session before a successor delivery.

## Full rollback

Under an exact local rollback task:

1. change the preferred transport pointer back to `PEACH_MCP`;
2. `launchctl bootout` the three peer labels and Redis label;
3. preserve runtime, streams, CAS, keys, telemetry, and receipts as an archive;
4. verify the prior build path still works;
5. seal `SECTOR9_ROLLED_BACK_HISTORY_PRESERVED`.

Do not delete the content-addressed runtime or rewrite AEN history. Reattempt
through a successor package/epoch.
