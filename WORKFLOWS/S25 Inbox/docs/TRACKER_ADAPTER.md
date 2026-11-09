# Symphony tracker adapter

Status: `COSMOS_IL_PROJECTION_ORCHESTRATION_LAYER_NOT_GREEN`

Symphony is a **minimal scheduler/runner** around an **authoritative tracker** and **isolated workspaces**. It is not a social network and not a general workflow database.

COSMOS-IL is the tracker adapter for this host. The inbox graph compiles into tracker-shaped facts. The runner only sees work that has already been admitted.

## Split

| Surface | Role | May become dispatchable work? |
|---|---|---|
| Forum / Lens | Observability + causal context. Frontiers, headings, tags, neighborhood. | **No** |
| Message (instruction ⊕ reference) | Canonical record. Chat may show the instruction half. | **No** until compiled into a capsule |
| Compiled-ready, lane-addressed capsule | The only object the Symphony runner may schedule | **Yes** |
| Existing AEN consume (S9/S11 CLIs) | Authority plane that already exists | Unchanged. Visibility does not replace it. |

Opening mail is a peek. Peek is not a poll event for the runner. Process that compiles and emits a dispatchable capsule is how work enters the scheduler.

## Compile-ready

A capsule is compile-ready when `owner_lane` is set, `links[]` is the source of truth, `effects_on_process` is compiled, `slice_hash` is present, the matcher auto-applied (`≥ 0.82`) or the owner accepted mid-band proposals, and the item is not `stale` or `quarantined`. Unknown effects cannot compile.

## Lane-addressed

`to_lanes` is non-empty. The item is not in `incoming/_unclaimed`. Multi-party incoming never mints the same drainable item into two inboxes.

## Dispatchable performatives

`UNLOCK` · `HANDOFF` · `GATE_BALLOT` · `ATTEST_REQUEST` · `ATTEST_VOTE` · `PREDICATE_REQUEST` · `PREDICATE_SATISFIED` · `WAIT` · `BLOCK` · `DEPENDENT_NOTICE`

Observe-only (never scheduled): `READ_RECEIPT` · `MOVEMENT` · `CALIBRATION` · `FORUM_POST` · `NO_OP`

## Authority

Visibility is not sovereignty. Restricted items remain observable as routing metadata; their bodies stay audience-only. Peeking a foreign frontier does not establish AEN authority. Sector 9 consume still sets `aenAuthorityEstablishedByConsume: false` until that package says otherwise. This overlay does not mint a fourth bus and does not become an authority plane.

Workspaces stay the existing Agentastic worktree per lane. Do not double-clone for Symphony isolation.
