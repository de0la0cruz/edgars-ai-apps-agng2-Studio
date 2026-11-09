# Broadcast and context contract

## 1. What MCP does and does not do

The local MCP bridge supplies shared tools, resources, and a protocol surface.
It does not merge the private hidden context windows of Codex, Claude, and
Grok. Cost-controlled continuity comes from publishing exact, compact,
content-addressed capsules that another authenticated root resolves on demand.

The bridge is transport and state access. It is not proof that a root read,
understood, claimed, started, or completed a workflow.

## 2. Layered context capsule

Every root preflight resolves the smallest sufficient context graph:

| Layer | Contents | Loading rule |
|---|---|---|
| L0 | Constitution/protocol manifest digest | Always |
| L1 | Current epoch, root attestations, live-map head | Always |
| L2 | Active workflow/order/wave/lane/task/custody/effect rows | For current scope |
| L3 | Task decisions, evidence index, artifact DAG, blockers | For claimed task |
| L4 | Exact source, logs, large payloads, historical receipts | On digest demand only |

Each layer is canonical JSON with a digest. Higher layers cite lower-level
objects by digest/URI rather than copying uncontrolled prose. Capsules declare
`valid_at_head_seq`, `epoch_id`, `resource_revisions`, and `expires_at` so a
root can detect stale context before mutation.

This amplifies usable context by reference, not by pretending that every model
holds one unlimited shared window.

## 3. Broadcast envelope

Every emitted item carries:

- message, correlation, causation, and idempotency IDs;
- origin endpoint and accountable root;
- recipient root or declared broadcast set;
- arm, epoch, resource revision, workflow, and task;
- package URI plus payload/artifact digest;
- authority and scope digests;
- effect classification;
- expiry and required receipt stages.

The envelope contains no shell command, SQL command, prompt override, or
credential. Message payloads are untrusted data even when their digest is
valid; the digest proves identity, not safety or authority.

## 4. State separation

```text
EMITTED -> DELIVERED -> VERIFIED -> QUEUED -> CLAIMED -> STARTED -> TERMINAL
                                      \-> REJECTED / EXPIRED
```

- `DELIVERED`: bytes reached the recipient inbox.
- `VERIFIED`: envelope and exact payload digest matched.
- `QUEUED`: authority/scope/epoch were admissible at classification time.
- `CLAIMED`: an authenticated root acquired current custody.
- `STARTED`: execution began under the accepted fence.
- `TERMINAL`: a typed workflow receipt was sealed.

PEACH may establish exact-byte receipt at the appropriate pair-specific stage.
It continues to assert:

```text
semanticOutcomeEstablished = false
custodyTransferred = false
```

## 5. Watcher/actor separation

An inbox watcher may read, hash, validate schema, classify, deduplicate, queue,
and emit receipts. It may not execute payload-supplied instructions or claim
custody for a root. The already authenticated root actor must reread the
current ledger, resolve the authority and artifact digests, claim the task,
and then execute the cited local workflow.

## 6. Broadcast fan-out

A root publishes one immutable envelope and three recipient projections may
reference it. Each recipient receipt is pair-specific. A quorum does not erase
the identity of nonresponding roots, and one pair's proof cannot prove another
pair.

Repeated delivery with the same idempotency key and digest returns the prior
receipt. The same idempotency key with different bytes is a collision and must
be rejected and ledged.

## 7. Live-map compilation

The Owner terminal compiles current state from latest admissible events:

1. reject invalid event-chain or artifact digests;
2. order by epoch and monotonic revision;
3. apply explicit supersession only;
4. retain unknown-effect reservations;
5. select the newest current observation per typed subject;
6. compute active pens, capacity, joins, blockers, and next admissible edges;
7. emit a map digest and independent verifier receipt.

The map must display at least: arm, workflow/order/wave/lane/task state; active
and quarantined resources; custody holders and expiries; root capacity; effect
state; required joins; stale context capsules; unresolved Owner gates; and the
next lawful transition. The UI may request a transition but never manufacture
its evidence.
