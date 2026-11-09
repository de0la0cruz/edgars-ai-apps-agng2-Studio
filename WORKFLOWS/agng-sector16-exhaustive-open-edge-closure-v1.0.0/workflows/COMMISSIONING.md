# Sector 16 Commissioning Workflow

## Objective

Turn the digest-bound 104-row inventory into one audited terminal result set,
register the exact private manifest through the existing Mini authority and AEN
path, and steer current sessions to the successor state.

## Safe path

| Phase | Office | Effect | Exit gate |
|---:|---|---|---|
| 0 | M-GX | stage verified package | checksum, archive, manifest, tests pass |
| 1 | C0 | bind current host facts | source, registry, role, writer, epoch/fence resolved |
| 2 | C0 | compile 104-row DAG | exact ID coverage; overlap fan-in preserved |
| 3 | A0 | reconcile parent status | every required parent live or safely fenced |
| 4 | Owner + roots | ratify bounded decision batch | exact profile digest approved |
| 5 | C0 + scoped lanes | read/diff evidence | every evidence job has terminal receipt |
| 6 | C0 | run four canaries | expiring profiles issued for SYS-09/12/13/23 |
| 7 | G0 | write successor metadata | no predecessor mutation; one writer |
| 8 | C0 | compile row results | 104 distinct schema-valid results |
| 9 | A0 | audit and attack invariants | all negative tests pass |
| 10 | G0 | register private exact digest | salted public envelope contains no private data |
| 11 | Mini roots | approve and finalize AEN | commit code zero and state readback |
| 12 | C0 | steer live sessions | exact digest acknowledged at safe boundaries |
| 13 | A0 | assert green and retire M-GX | final receipt validates; M-GX retired |

## Ready-set rule

A task is dispatchable only when dependencies, current source, custody,
capacity, permits, quarantine state, and duplicate-finalization guard all pass.
The executor sends paths, hashes, ranges, schemas, and output IDs—not corpus
copies or conversational histories. Each result returns to its parent and
`MINI/A0` in the same action.

## Output layout

Resolve the current canonical workflow/receipt root. Under it, create a new
immutable run directory named with the actual run ID:

```text
sector16/<run-id>/
  bindings/
  evidence/
  measurements/
  successors/
  rows/
  audits/
  aen/
  sessions/
  MANIFEST.sha256
  LIVE.RECEIPT.json
```

Do not write this close-out into a RASe tier generation directory or
`GENERATIONS/RLDLOMLAN`; it is operational governance, not a generated corpus
artifact. Do not place it inside source or a registry.

## Idempotency and recovery

The idempotency key binds protocol, package digest, inventory digest, source
snapshot, role map, owner-decision digest, current epoch/fence, and run purpose.
Identical completed work resumes by validation and skip. A changed binding
creates a successor run. Conflicting same-key bytes block.

Local work leases may expire and be reclaimed. An unresolved external effect
is quarantined and reconciled; it is never reclaimed by the local-work timeout.
An interrupted run resumes from receipts, not from agent memory.

## Success and failure

Success is exactly `LIVE_SECTOR16_ALL_104_TERMINAL_GREEN`. It requires the
schema-valid live receipt and its manifested dependencies. Any other terminal
text is non-success. A blocker preserves prior authority and gives the exact
failed predicate; it never deletes partial evidence.

