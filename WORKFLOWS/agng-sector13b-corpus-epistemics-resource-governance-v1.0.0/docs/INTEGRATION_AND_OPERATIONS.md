# Integration and Operations

## 1. Resolve the parent state

The steering agent must discover, not infer:

- canonical project root;
- exact Sector 13 v2 and Sector 13 A package/adoption digests;
- Sector 14.2 invariant-register digest;
- current source snapshot and generation root binding;
- current AEN epoch/fence/writer lease;
- whether Sector 13 is pending activation, live, blocked, superseded or unknown;
- current component/model/runtime identities; and
- active role/authority map.

Do not use file timestamps or an agent's assertion as sufficient proof. Use the
existing receipts/status interfaces. If authoritative sources disagree, stop
with `BLOCKED_S13B_PARENT_STATE_AMBIGUOUS`.

## 2. Mode A — PRELIVE_STEERING_BIND

Use this mode only when Sector 13 has a verified activation candidate but no
live activation receipt.

1. Verify the candidate is not already being mutated by another installer.
2. Stage Sector 13 B separately and verify its manifest/tests.
3. Create a binding record containing exact parent and addendum digests.
4. Extend the pending activation plan prospectively with the seven module gates.
5. Generate strict models/config from the staged schemas; do not edit source or
   closed candidate artifacts.
6. Collect the host baseline and run bounded canaries.
7. Freeze evaluation probes and run structural negative tests plus a shadow
   corpus slice.
8. A0 audits the combined candidate independently.
9. G0 registers the combined prospective binding under current custody.
10. Return `SECTOR13B_PRELIVE_STEERING_BOUND_NOT_YET_LIVE`.

The final live activation remains the parent Sector 13 activation ceremony. This
mode never declares the system live by itself.

## 3. Mode B — POSTLIVE_WRITE_FORWARD_SUCCESSOR

Use this mode only when a valid live Sector 13 receipt exists.

1. Preserve live files, stores, configuration and run ancestry.
2. Stage Sector 13 B as a new successor profile; do not patch the live run in
   place.
3. Shadow-read admitted state and write only new Sector 13 A RLDLOMLAN candidate
   artifacts.
4. Bind witness/concept/argument/context records without promoting them.
5. Run host canaries and the frozen evaluation suite.
6. Execute one bounded, noncanonical canary run through the seven gates.
7. Compare it with the active baseline and disclose regressions/tradeoffs.
8. C0 verifies orchestration/recovery, A0 independently audits, and G0 registers
   the exact successor at a new run boundary.
9. Preserve the old profile as `SUPERSEDED_VISIBLE`; do not rewrite history.
10. Return `LIVE_SECTOR13B_CORPUS_EPISTEMICS_RESOURCE_GOVERNANCE` only after the
    live adoption receipt exists and reads back exactly.

## 4. Per-run meta-control sequence

```mermaid
flowchart TD
  A["Freeze parent and source bindings"] --> B["Compile witness and query context"]
  B --> C["Validate concept and argument candidates"]
  C --> D["Compile logical plus resource ready set"]
  D --> E["Run isolated RASe evidence and tier-preserving fan-in"]
  E --> F["Evaluate citations, rank, counterevidence and yield"]
  F --> G["A0 audit and G0 scoped registration"]
  G --> H["Lifecycle manifest and run closure"]
```

At every edge, a typed receipt must exist under the active RLDLOMLAN run. Failed,
partial and resumed outputs follow Sector 13 A routing. A later node cannot use a
future effect as its own gate.

## 5. Standard operating procedures

### Before a run

- verify package and active-profile digests;
- freeze exact source/witness/model profiles;
- ensure probes do not contain generated descendants from the run;
- compile the logical and resource ready sets;
- verify output/source disjointness and disk reserve;
- acquire only the exact workload/resource leases needed.

### During a run

- checkpoint every LangGraph node as inherited;
- materialize every meaningful handoff under RLDLOMLAN;
- preserve per-lens evidence and claim lineage;
- stop admission on pressure or drift;
- return insufficiency instead of padding; and
- quarantine unknown external/durable effects.

### After a run

- run evaluation and negative tests;
- create the derivative reachability/lifecycle manifest;
- release model, Spark and workload leases;
- prove source/canon/registry immutability;
- perform A0 audit and G0 registration only if admitted;
- close with exact counts, failures, profiles and digests.

## 6. Safe degradation

Resource constraints must reduce breadth before integrity:

1. reduce batch size;
2. serialize phases;
3. reduce optional context branches while recording omissions;
4. run a smaller admitted model/profile;
5. queue low-priority generations;
6. return typed insufficiency.

Never degrade by silently truncating source, dropping counterevidence, flattening
evidence classes, reusing a different model digest, skipping receipts, bypassing
G0 or mutating canon.

## 7. Rollback and recovery

Before live adoption, failure deletes only staged rebuildable files if the
existing cleanup policy permits it; the prior system remains unchanged. After
adoption, any correction creates a successor. Unknown effects remain quarantined
until reconciled. Delta/LanceDB/Neo4j recovery follows their existing Sector 13
procedures; Sector 13 B adds no second backup authority.

## 8. Acceptance terminals

- Prelive bind only:
  `SECTOR13B_PRELIVE_STEERING_BOUND_NOT_YET_LIVE`
- Post-live successful adoption:
  `LIVE_SECTOR13B_CORPUS_EPISTEMICS_RESOURCE_GOVERNANCE`
- Any failure:
  `BLOCKED_S13B_<EXACT_REASON>`

The terminal must be backed by an activation/binding receipt. Text printed by an
agent without that receipt is not status.
