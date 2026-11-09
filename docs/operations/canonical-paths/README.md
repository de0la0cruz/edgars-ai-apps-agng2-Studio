# AGNG canonical paths ledger

Append-only. One JSON object per line in `CANONICAL_PATHS.ledger.jsonl`.

## Why this exists

The lessons-learned ledger records **what went wrong**. This one records
**the path that worked**, so the next root does not rediscover it.

Every entry here is a route that has been executed successfully on this
system, with the evidence that proved it and the failure modes that were
actually hit on the way. We already had a canonical path for approvals
(the reciprocal routing ring). These are the others.

A path is CANONICAL only when it has been **run end to end and observed to
succeed** — not when it looks right in source.

## Reading it

```sh
cd docs/operations/canonical-paths

# all titles by domain
jq -r '"\(.id) [\(.domain)] \(.title)"' CANONICAL_PATHS.ledger.jsonl

# the exact invocation for one domain
jq -r 'select(.domain=="MESSAGING") | .provenPath' CANONICAL_PATHS.ledger.jsonl

# every proven failure mode — read before a long autonomous run
jq -r '.failureModesProven[]?' CANONICAL_PATHS.ledger.jsonl

# how to verify you are on the path
jq -r '"\(.id): \(.verify)"' CANONICAL_PATHS.ledger.jsonl
```

## Current entries

| id      | domain        | canonical path                                                                         |
| ------- | ------------- | -------------------------------------------------------------------------------------- |
| CP-0001 | MESSAGING     | Emit with the **version-matched** emitter, never by hand                               |
| CP-0002 | MESSAGING     | Delivery is the `.ready` **triple**, not the `.json` alone                             |
| CP-0003 | AUTHORIZATION | Authorization routes on the reciprocal ring; no root approves its own origin           |
| CP-0004 | CUSTODY       | The claim gate is four independent checks                                              |
| CP-0005 | CUSTODY       | Tokens release **only** on task success; expired tokens still block                    |
| CP-0006 | RECEIPTS      | Quorum counts **DISTINCT roots** at `VERIFIED_ACCEPTED`                                |
| CP-0007 | SCHEDULING    | Waves activate **automatically** — never mint a wave-activation request                |
| CP-0008 | ATTESTATION   | Two-call attest on the endpoint **of record**, TTL 3600s                               |
| CP-0009 | CEREMONY      | Read state at seal time; never verify your own snapshot                                |
| CP-0010 | OBSERVABILITY | Read the subject's **self-report**, never a proxy                                      |
| CP-0011 | CUSTODY       | After RCA, route the allocation to the custody-having party for **parallel** execution |

## The three that cost the most to learn

**CP-0007 — a DRAFT wave is a queue position, not a permission problem.**
`refreshReadyTasks` drives the lowest-ordinal open wave `DRAFT → READY → ACTIVE`
with no approval gate at all. An entire "request wave activation" workstream was
about to be spent on a request that does not exist.

**CP-0005 — an expired custody token is not self-healing.**
The conflict check filters on `state IN ('OFFERED','ACCEPTED','STALE')` and never
compares `expires_at`. A token 14 hours dead blocks exactly as hard as a live one,
and the only honest release is completing the holding task.

**CP-0011 — route to whoever holds the release condition.**
That is frequently _not_ the party named on the token. A0 held the blocking token
but C0 held the one act that would free it.

## Appending

```sh
jq -c . new-entry.json >> CANONICAL_PATHS.ledger.jsonl
shasum -a 256 CANONICAL_PATHS.ledger.jsonl \
  | awk '{print $1"  CANONICAL_PATHS.ledger.jsonl"}' > CANONICAL_PATHS.ledger.jsonl.sha256
```

Required: `id` (`CP-NNNN`), `recordedAtUtc`, `recordedBy`, `status`, `domain`,
`title`, `provenPath`, `provenBy`.
Strongly preferred: `failureModesProven[]`, `verify`.

`provenBy` must name the **run** that proved it — a sequence number, a message id,
or a command whose output was observed. "It reads correctly in source" is not proof;
CP-0001's version-mismatch failure looked correct in source and still threw.
