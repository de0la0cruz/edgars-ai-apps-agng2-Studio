# Operations and recovery

## Normal operation

1. Air lane emits one digest-bound proposal through its exact Sector 11 pair.
2. Exact Mini counterpart verifies and returns a receipt.
3. Domain root takes the next sequence lease for the assigned signer partition,
   simulates, and approves exact `SignDoc` facts.
4. Mini signer validates, signs, and materializes the exact one-shot release.
5. Release returns through the same pair; Air broadcasts once.
6. Air reports `CheckTx` or `UNKNOWN`; Mini proof watcher closes commitment.
7. A0 audits exceptions and periodic samples; every record is WRITE_FORWARD.

## Backpressure

- `READY` proposals may queue without model turns.
- One ordered signer partition has one in-flight transaction.
- Independent partitions and all read-only proof work may run concurrently.
- The watcher remains alive; models are woken only for verified work requiring
  semantic attention.
- If a lane goes idle, its counterpart records status. Work is not silently
  rerouted to another role.

## Failure branches

### Proposal rejected before signing

Record `REJECTED` with the exact failed predicate. Release the unused sequence
reservation only according to the lease manager's factual state. The Air may
submit a successor proposal with a new ID; never rewrite the original.

### CheckTx rejected

This is a known noncommit if no other RPC could have received the bytes before
the recorded attempt and the exact attempt response is authenticated. Close the
attempt as `KNOWN_NONCOMMIT`; refresh state/sequence and create a successor.

### Response lost or timeout

Record `UNKNOWN` immediately and quarantine chain ID + signer partition +
sequence/nonce + event ID. Query transaction by exact hash through the verified
read path and query expected application state. Do not broadcast again while
unknown.

### Transaction included with nonzero execution code

Record the committed failure result. The sequence may be consumed even though
the application message failed. It is not `AEN_COSMOS_EVENT_FINAL`; root cause
and a new proposal are required.

### RPC disagreement

Stop using the suspect endpoint, preserve all responses, and let the light
client compare primary/witness headers. Conflicting verified evidence becomes a
security incident, not a majority-by-HTTP vote.

### Light-client trust expired

Suspend finality closure and refresh the trusted height/hash through the Owner-
admitted trust procedure. Already-broadcast transactions are reconciled; they
are not resent.

### SSH unavailable

Sector 11 spools remain durable. Air does not substitute a public file-sharing
service or place signed releases in cloud storage. When the link recovers, TTL
and current task/fence are rechecked before use.

## Rollback

Protocol activation can be suspended by a WRITE_FORWARD activation successor.
This prevents new proposals/releases but cannot erase already-committed public
blocks. Revoke pending broadcast permits, quarantine in-flight sequence
partitions, reconcile every attempted hash, and preserve all historical
receipts. Do not delete chain history or rewrite predecessor packages.
