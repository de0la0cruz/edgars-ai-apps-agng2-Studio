# CUR0 dual-end repair workflow v4

## Wave 0 — Package gate and durable run

Verify the self-contained package. Initialize one CUR0-owned durable run, journal, evidence manifest, audit tip, and exact target/store identities. Package verification creates no live state.

## Wave 1 — Single comprehensive RCA

Read CUR0, A0, C0, and G0 once under the evidence protocol. Distinguish PEACH, candidate, external-executor, party-subject, readback, and verifier evidence. Seal a three-pair RCA and select exactly one repair mode.

## Wave 2 — Authoritative-leaf reconciliation

Resolve the program-epoch/atomic-counter and STATUS/completion inconsistencies through one CAS-bound leaf. Preserve exact subject identities only when their lineage is provable. Otherwise freeze the old triple and create one successor epoch. Emit a current leaf containing epoch, generation, transaction, fence, revision/high-water, previous event, pair subjects, gate/terminal, counters, and completion-object/file digest semantics.

## Wave 3 — Freeze shared contracts and intents

Admit `ROOT_PAIR_ENDPOINT_READBACK.v2` identically at all roots. Create one party materialization intent per pair. G0's intent declares two noninterchangeable roles: party endpoint and bounded external executor. Send exact intent bytes through PEACH. PEACH has zero semantic/custody effects.

## Wave 4 — Counterparty party-store materialization

A0, C0, and G0 may run in parallel after Wave 3. Each authenticates its direct Owner/CUR0 suborder and atomically commits one handshake subject plus one custody-allocation subject in its own party store. The committed subjects equal CUR0's selected current pair state. Returned results are typed and exact-byte accepted by CUR0.

`NOT_COMMITTED` preserves preimages and reports a cause. `UNKNOWN` reserves old/proposed keys and quarantines. CUR0 repairs known causes in scope and resumes.

## Wave 5 — Same-schema dual endpoint readbacks

CUR0 and each counterparty independently read their own authoritative store into the identical v2 schema. Their `pairState` canonical bytes and SHA-256 must match. An audit inventory, external receipt, or summary cannot occupy an endpoint slot.

## Wave 6 — Open-verdict canonical verification

CUR0 sends a request that binds both endpoint file digests, both pair-state digests, epoch, fence, and requested verdict domain. There is no `requiredVerdict` field.

```text
CUR0–A0 -> C0 verifies
CUR0–C0 -> A0 verifies
CUR0–G0 -> A0 verifies
```

The verifier obtains both files independently. Pass is `VERIFIED_CURRENT_MATCH`; every other evidence-backed result is adverse/non-green.

## Wave 7 — Bounded repair and certification join

On first adverse result, CUR0 repairs the exact cause and repeats Waves 4–6 only for that pair. Maximum verifier request count per pair is two. A second adverse result seals `QUARANTINED_OR_BLOCKED_WITH_EXACT_EVIDENCE` and stops the green join.

When all three attestations pass, CUR0 commits the dual-end certification join. Existing global current-pair cardinalities remain `3/3/1`; this join does not mint three additional relationships. The program leaf records three dual-end-certified pairs and no unknown state.

## Wave 8 — Completion and modulation readiness

CUR0 seals the completion bundle, latest-tip pointer, and deterministic evidence manifest. It validates child-inheritance and task-modulation schemas with effect count zero. Root custody is already allocated; later modulation may bind an exact task subset with root counter deltas zero but cannot repair or redefine a root allocation.

