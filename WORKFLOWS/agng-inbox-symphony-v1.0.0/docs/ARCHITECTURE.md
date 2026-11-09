# Architecture

## Constitutional placement

Inbox Symphony occupies a narrow coordination office between visible inbox
context and already-authorized work transport.

```mermaid
flowchart TD
  A["Agentastic inbox + incoming"] --> B["Inbox Symphony causal projection"]
  C["Critical map + worktree receipts"] --> B
  B --> D["Compiled-ready capsule intents"]
  D --> E["Existing Sector 9 / Sector 11 transport"]
  E --> F["Exact lane inbox"]
  F --> G["Artifact + receipt + remainder"]
  G --> B
```

Authority does not flow through this graph. AEN and the current resource writer
registries remain authoritative; the application projects their exact receipts.

## Five planes

| Plane | Current component | Inbox Symphony rule |
|---|---|---|
| Authority | AEN, Owner gates, root approvals, resource-scoped writers | Read and cite; never mint |
| Durable work | Sector 9/11 capsules, artifacts, receipts | Preserve exact digest and lineage |
| Fast attention | Agentastic `dev send` / `dev notify`, Sector 9 Redis wake | Fixed digest directive only |
| Coordination | Critical map, ready-set compiler, Symphony adapter | Compute bounded dispatch eligibility |
| Forum | Loopback UI and per-lane views | Read projection; no HTTP mutation |

## Inbox ownership

Visibility and action are independent rights.

```mermaid
stateDiagram-v2
  [*] --> Visible
  Visible --> Observed: any authorized lane
  Observed --> Visible: observer cursor only
  Visible --> Claimed: exact action owner
  Claimed --> ResultReturned: exact action owner
  ResultReturned --> AwaitingAttestation
  AwaitingAttestation --> [*]: external admitted terminal
```

A foreign lane cannot claim, acknowledge, clear, complete, or reassign the
item. A stale claim is not automatically taken by another lane. Reassignment
requires the separately admitted succession/takeover contract.

## Causal graph

Every message binds:

- origin, audience, and exact action owner;
- critical-map digest and node ID;
- worktree identity and revision;
- source revision and expected terminal;
- typed relations and their status;
- required attesters and return lanes;
- capsule digests and sizes;
- trace, causation, parents, hop count, and idempotency key.

Only `EXPLICIT_ADMITTED` and `DERIVED_VALIDATED` edges may influence
coordination. `PROPOSED_NON_EFFECTFUL` edges remain visible hypotheses.
`REJECTED` and `UNRELATED` preserve negative information. The application never
turns graph presence into truth.

## Compiled readiness

For node `n` and target lane `l`:

\[
Ready(n,l)=D\land S\land C\land K\land P\land\neg Q\land\neg F
\]

where dependencies are finalized, source/revision is current, custody and lane
capacity exist, required permit is current, the resource is not quarantined,
and identical work is not already finalized.

Ready work becomes a `READY_WORK` capsule intent. Safe local evidence work may
be delivered automatically under a one-shot permit. Effectful work is held for
its existing AEN gate.

## Bounded amplification

The desired effect is causal amplification, not uncontrolled exponential
fan-out. One state transition may create multiple distinct intents, but the app
enforces:

- exact idempotency key per cause/target/node/kind/capsule;
- maximum 18 intents per causal transition;
- maximum eight hops;
- one active claim per lane;
- inherited maximum 30 automatic wakes per lane/hour;
- dependency-cycle rejection;
- result return to parent and `MINI/A0` in the same logical action;
- `UNKNOWN` quarantine after ambiguous provider effect.

## Two-host ordering

Mini and Air do not share one writable journal or SQLite WAL. Each host owns its
local append-only journal. Sector 11 transfers signed immutable capsules between
hosts. Causation IDs, parent message IDs, origin sequence, and digests establish
a partial order. The UI must not invent a total cross-host order when clocks or
deliveries disagree.

## Symphony adaptation

OpenAI Symphony's issue tracker becomes the Inbox Symphony projection:

| Symphony concept | AG:NG binding |
|---|---|
| Issue ID | capsule-intent ID |
| Issue state | ready, in progress, blocked, terminal projection |
| `blocked_by` | admitted critical-map dependencies or gate |
| `dispatchable` | exact target lane + compiled readiness + effect policy |
| Workspace | exact current Git worktree for the work node |
| Tracker refresh | projection replay plus current AEN/critical-map readback |
| Worker proof | artifact, receipt, remainder, and terminal |

One Symphony instance should not roam across all 18 lanes. Each lane sees only
its own dispatchable projection while the shared forum remains observable.
