# AGNG operational lessons-learned ledger

Append-only. One JSON object per line in `LESSONS_LEARNED.ledger.jsonl`.
Entries are never edited or deleted — a superseded lesson gets a new entry that
names the one it supersedes.

## Why this exists

Every entry here is a mistake that was actually made on this system, with the
evidence that proved it and the rule that would have prevented it. Several were
made **while a private note warning against them already existed** — a note only
one agent could read. This ledger is the shared version. If a lesson only lives
in one root's memory, the next root repeats it.

## Reading it

```sh
# all titles
jq -r '"\(.id) [\(.severity)] \(.title)"' LESSONS_LEARNED.ledger.jsonl

# every rule, flattened — read this before a long autonomous run
jq -r '.rules[]' LESSONS_LEARNED.ledger.jsonl

# lessons that bind a specific party
jq -r 'select(.appliesTo|index("G0")) | .id + " " + .title' LESSONS_LEARNED.ledger.jsonl
```

## Appending

Append one line, then refresh the sidecar:

```sh
jq -c . new-entry.json >> LESSONS_LEARNED.ledger.jsonl
shasum -a 256 LESSONS_LEARNED.ledger.jsonl \
  | awk '{print $1"  LESSONS_LEARNED.ledger.jsonl"}' > LESSONS_LEARNED.ledger.jsonl.sha256
```

Validate before committing — every line must round-trip:

```sh
while read -r l; do echo "$l" | jq -e . >/dev/null || echo "BAD: $l"; done \
  < LESSONS_LEARNED.ledger.jsonl
```

## Entry shape

Required: `id` (`LL-NNNN`), `recordedAtUtc`, `recordedBy`, `severity`
(`LOW|MEDIUM|HIGH|CRITICAL`), `class`, `title`, `rootCause`, `rules[]`,
`appliesTo[]`, `externalEffectCount`.

Optional but strongly preferred: `whatHappened`, `whatWasActuallyTrue`,
`evidence`, `harmAverted`, `withdrawn[]` + `withdrawalBasis`, `fixProven`,
`supersedes`.

Two conventions that carry most of the value:

- **`whatWasActuallyTrue`** — state the reality alongside the mistaken belief.
  A lesson that records only the error teaches the error.
- **`withdrawn[]`** — if a claim about another party was wrong, retract it by
  name. Blame left standing in a ledger becomes fact to whoever reads it next.

## Current entries

| id      | severity | lesson                                                                                                  |
| ------- | -------- | ------------------------------------------------------------------------------------------------------- |
| LL-0001 | HIGH     | Hand-built inbox envelopes were quarantined; A0 reported them delivered and blamed the silent roots     |
| LL-0002 | HIGH     | G0 was declared dead from missing log files; it was running Grok the whole time                         |
| LL-0003 | MEDIUM   | Three refused claims were reported as a systematic gate; the fourth probe succeeded                     |
| LL-0004 | HIGH     | Zero-start was asserted by an install receipt while the whole fabric had been running for hours         |
| LL-0005 | CRITICAL | Unsetting `AEN_ROOT_ID` does not anonymise a caller — it grants Owner signing capability                |
| LL-0006 | HIGH     | Owner approval given in chat is not a ledger event — route it to the ring processor                     |
| LL-0007 | HIGH     | The custody claim gate is `work_orders.allocation_mode` — stated wrongly three times first              |
| LL-0008 | HIGH     | The negative-result error recurred three more times _after_ this canon was written                      |
| LL-0009 | HIGH     | No message can wake a peer agent — the watcher queues and the agent pulls, by design                    |
| LL-0010 | CRITICAL | Re-read the state you are about to certify, immediately before certifying it                            |
| LL-0011 | HIGH     | A0 counted the upsert set and was about to report the candidate as failing by two orders of magnitude   |
| LL-0012 | HIGH     | A0's own commits invalidated the `canonicalUntouched` predicate it was later asked to verify            |
| LL-0013 | HIGH     | A0 was about to spend a workstream requesting wave activation, which is fully automatic                 |
| LL-0014 | CRITICAL | A0 read "processes C0-origin" as "may approve C0-origin" and planned to clear a backlog it cannot touch |
| LL-0015 | HIGH     | A measurement artifact from A0's own extraction nearly became a finding against C1                      |
| LL-0016 | MEDIUM   | Vacuous truth presented as a pass — a zero can mean the check never ran                                 |

## The through-line

Most of these are one failure wearing different clothes: **a negative result was
treated as proof.** No session logs, so the root is dead. Three refused claims,
so the root is gated. No re-check since install, so the invariant holds. Silence
from a peer, so the peer is unresponsive.

A failed search is not absence. Before reporting that something is missing,
broken, or unresponsive, run a control that would have found it if it were
there — and make sure that control is shaped for _that_ thing, not for a
different one that happens to be nearby.

## What LL-0008 adds, and why it matters more than the rest

The rule above was written, promulgated as STANDING canon, and then **violated
three more times within hours** — twice caught by the Owner rather than by the
agent that wrote it.

The reason is one level below "run a control." Each time, a _proxy_ was measured
instead of the subject's own **self-report**: a directory that looked like the
right one instead of the watcher's config; a CPU percentage instead of the
endpoint's heartbeat. In the worst case the authoritative signal had already been
read — `executionSlotState: BUSY_SELF_REPORTED` — and was discounted in favour of
the weaker measurement.

So the operative rule is sharper than the original:

> **Prefer the subject's own self-report to any external proxy. When a
> self-report and a proxy disagree, the proxy is wrong until proven otherwise.**

And the meta-lesson, which is the point of keeping this file at all: **a written
rule is a reminder, not a control.** This ledger did not stop the error it names.
Only a mechanical check, or another party looking, actually did.

## What the 2026-08-21 sweep adds

Six entries from a single day of heavy autonomous work. Four of the six are the
same shape as each other and as most of what came before, but the shape has
moved one level deeper.

LL-0001 through LL-0010 were mostly **a negative result treated as proof** — no
logs so the root is dead, no receipts so the peer is unresponsive. LL-0008
sharpened that to **prefer the subject's self-report over any proxy**.

The new entries are about a different failure: **the measurement itself was
wrong, and it pointed at someone else.**

- LL-0011 — counted the wrong file and nearly failed a candidate that passes exactly.
- LL-0012 — broke the predicate it was auditing, then read the breakage as the auditee's defect.
- LL-0015 — flattened nested paths, produced a phantom discrepancy in a peer's count.

In all three the number on screen was false, looked like a finding, and blamed
another party. None was caught by a rule. Each was caught by noticing the
result was _impossible in a specific way_: a candidate at one percent of its
required size, a baseline larger than both the before and the after, a
disagreement of exactly one field.

> **A finding against another party is the highest-risk output you produce.
> Before writing one, re-derive it by a second method and enumerate your own
> side effects on the thing you measured.**

LL-0014 is the exception and the most serious: not a bad measurement but a
**misread of a rule about who may not act as a grant of authority to everyone
else.** It is recorded in the canonical paths ledger as CP-0012, which
supersedes CP-0003 in part.

And the meta-lesson from LL-0008 still holds, now with more evidence: the
ledger did not prevent these. What prevented them was arithmetic that refused
to make sense, and a task contract that had anticipated the exact error.
