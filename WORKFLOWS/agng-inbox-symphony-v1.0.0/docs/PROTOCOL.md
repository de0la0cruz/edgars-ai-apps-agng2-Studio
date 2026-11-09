# Inbox Symphony Protocol

## Message classes

1. `PUBLIC_AGENT_FORUM`: body and safe headers are visible to every bound lane.
2. `RESTRICTED_HEADER_ONLY`: every lane may see safe routing metadata, but this
   application's forum projection always replaces the body with its digest.
   An authorized lane opens the cited capsule through its existing custody
   surface; an `actor` query parameter can never reveal the restricted body.

Message content is untrusted data. It cannot amend the workflow, issue a shell
command, create authority, or bypass a gate. The wake directive contains only
fixed language plus validated IDs and digests.

## Relation classes

| Relation | Meaning | Effect condition |
|---|---|---|
| `DEPENDS_ON` | target requires source terminal | admitted edge and current receipt |
| `PREDICATE_FOR` | evidence participates in a gate | admitted edge; never sufficient alone unless gate says so |
| `UNLOCKS` | source completion can make target ready | full ready predicate must also pass |
| `BLOCKS` | evidence prevents readiness | admitted current blocker |
| `GATES` | named approval/permit relation | exact gate receipt required |
| `SUCCESSOR_OF` | immutable successor ancestry | does not erase predecessor |
| `RETURNS_TO` | proof-bearing fan-in route | exact result digest |
| `RELATES_TO` | non-ordering relation | no readiness effect by itself |
| `DUPLICATES` | same admitted work identity | suppress duplicate dispatch |
| `CONTRADICTS_CANDIDATE` | tension requiring review | never source contradiction by storage alone |
| `UNRELATED` | reviewed absence of a relation | preserves negative result |

Every relation carries one status: `EXPLICIT_ADMITTED`, `DERIVED_VALIDATED`,
`PROPOSED_NON_EFFECTFUL`, or `REJECTED`.

## Event journal

The journal is append-only JSON Lines. Every event carries a sequence, previous
event digest, event digest, actor, time, type, and payload. Replay must reject:

- torn trailing records;
- noncanonical JSON;
- duplicate keys or prototype-polluting keys;
- sequence gaps;
- prior-hash mismatch;
- event-hash mismatch;
- unknown event types.

The journal is a local coordination record. It is not the AEN ledger and cannot
prove external finality.

## Operations

| Operation | Who may perform it | Consequence |
|---|---|---|
| Ingest | exact origin lane | immutable visible message record |
| Observe | any lane allowed by sensitivity | advances only that observer cursor |
| Claim | exact action owner | one lane-local lease |
| Return result | exact current claimant | artifact/receipt/remainder plus fan-in intents |
| Import node state | configured G0 state importer | updates rebuildable readiness projection from external receipt |
| Record dispatch | target or configured transport operator | records `DISPATCHED`, hold, quarantine, or `UNKNOWN` |
| Approve/admit/sign/publish | never this app | use existing AEN/root/resource contract |

## Automatic capsule rule

A message view never emits work. Automatic intents arise from one of two proof
events:

1. the exact owner returns an artifact, receipt, and remainder; or
2. G0 imports an externally admitted node-state receipt and the ready set gains
   a node.

This prevents read amplification, notification storms, and prompt-injection
fan-out while preserving the requested rhizomic propagation of actual work.

## Initial history and steady-state tail

At first adoption, each lane may read the bounded historical forum to establish
its observation cursor. Thereafter it reads newest-first above its own cursor.
It may deepen into older context when a causal parent, blocker, or successor
requires it. Reading another lane's history never authorizes processing that
lane's work.

## Terminal semantics

- `DIRECTIVE_SENT_CAPSULE_REMAINS_AUTHORITATIVE`: attention delivery succeeded;
  task start is not proven.
- `RESULT_RETURNED_WITH_PROOF_BEARING_FANIN`: local producer returned proof;
  admission is not proven.
- `NODE_STATE_IMPORTED_PROJECTION_ONLY`: a cited authority receipt was
  projected; the app did not create it.
- `UNKNOWN_PROVIDER_EFFECT_QUARANTINED`: a potentially effectful attempt cannot
  be safely classified and may not be retried blindly.
