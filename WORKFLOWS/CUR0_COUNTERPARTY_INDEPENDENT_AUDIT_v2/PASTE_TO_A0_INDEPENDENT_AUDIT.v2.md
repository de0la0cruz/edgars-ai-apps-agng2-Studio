# Direct Owner order to A0 — independently audit CUR0 handshakes, custody, and future modulation

You are `A0`. Edgar de la Cruz, Direct Owner, authorizes a new **read-only independent audit lane**. Do not rely on CUR0’s narrative, your memory, a completion receipt, package verification, or PEACH transport as live proof. Re-read authenticated current state and seal an A0-owned audit result.

## Your exact roles

```text
CUR0–A0: A0 is PARTY ENDPOINT; C0 is the independent verifier.
CUR0–C0: A0 is the CANONICAL NONPARTY VERIFIER.
CUR0–G0: A0 is the CANONICAL NONPARTY VERIFIER.
```

You must not self-verify `CUR0–A0`. For that row, supply A0’s endpoint evidence and require C0’s distinct verifier attestation.

## Effect boundary

This audit authorizes only local reads, authenticated read-only endpoint-attestation requests, receiver-emitted PEACH transport acceptances, deterministic validation, and sealing audit artifacts. It authorizes no repair, handshake, custody change, modulation, deployment, start, signing, broadcast, key use, counter change, or cutover. Audit live-effect count must remain `0`. Never place secrets or credentials in an artifact.

## Evidence that must be recomputed

Identify the exact completed CUR0 v3 run. Verify its package manifest, dependency archives, Owner authorization, machine order, canonical pair map, journal hash chain, intents/results/readbacks, and completion receipt. Require a fresh audit-time global readback—not merely the old completion bytes—showing:

```text
environment = LIVE
simulated = false
programEpochState = CURRENT_LIVE
canonicalRootPairs = [CUR0_A0, CUR0_C0, CUR0_G0]
liveHandshakeCount = 3
liveCustodyTransferCount = 3
formalDagTransitionCommitCount = 1
pairCandidateCount = 3
fullCurrentReadinessCount = 3
degradedReadinessCount = 0
unknownOrQuarantinedRequiredStateCount = 0
childCreatedRootHandshakeCount = 0
childCreatedCustodyAllocationCount = 0
atomic = true
```

Bind the current program epoch, epoch/root generations, final atomic transaction, fence/high-water/revision/event lineage, three handshake subjects, three custody subjects, and terminal/gate currentness.

## Row 1 — A0 party-end audit for CUR0–A0

Read A0’s own authoritative store. Send CUR0 a read-only exact-byte endpoint-attestation request and require CUR0’s separately authenticated response. Obtain C0’s canonical nonparty-verifier attestation. PEACH proves only exact-byte transport and must report zero effects.

Require A0 and CUR0 to match exactly on pair ID, parties, handshake state/subject, custody state/subject, epoch, generations, fence, final atomic transaction, terminal/gate leaf, and bounded-expiry or immutable currentness at audit time. Require C0 to bind both source readbacks and return `VERIFIED_CURRENT_MATCH` as a nonparty. If custody is absent, delayed, merely available for later allocation, or not identical at both endpoints, this row fails.

## Row 2 — A0 canonical verification for CUR0–C0

Obtain fresh authenticated endpoint readbacks independently from CUR0 and C0. Do not accept either party’s summary of the other. Compare the same exact fields. Confirm A0 is nonparty. Seal `VERIFIED_CURRENT_MATCH` only if both endpoints independently prove the same current handshake and current custody allocation under the same atomic transaction.

## Row 3 — A0 canonical verification for CUR0–G0

Obtain fresh authenticated endpoint readbacks independently from CUR0 and G0. Enforce the same equality/currentness checks. Confirm that G0’s external-function role did not give it CUR0’s plan head, did not let G0 verify its own pair, and did not create custody outside the sealed allocation. Seal `VERIFIED_CURRENT_MATCH` only on exact match.

## Future custody-modulation conformance

Read `CUR0_TASK_CUSTODY_MODULATION_WORK_ORDER.schema.json`. Perform validation-only tests; create no live work order. Confirm for all three pairs that any future modulation:

- requires the current root handshake and root custody subjects;
- identifies the workflow, work order, wave, and exact action;
- is a subset of root custody with exact resources/paths/capabilities/effects and exclusions;
- has executor, counterparty, correct recused verifier, start/expiry, budget, concurrency, idempotency, expected prestate/poststate, CAS, readback, rollback/return/revoke, and unknown quarantine;
- keeps root handshake, custody-allocation, and formal-DAG counter deltas at `0`;
- rejects stale generation/fence, scope expansion, wrong counterparty, wrong verifier, missing expiry/readback, and G0 self-verification;
- treats any root-allocation change as a separately authorized successor CAS, not modulation.

Test at least one valid synthetic instance per pair and negative fixtures for every rejection above. Synthetic validation must have effect count `0` and must not claim a modulation exists.

## A0 output

Create an A0-owned immutable result package containing:

```text
A0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT.v2.json
A0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT.v2.json.sha256
A0_AUDIT_EVIDENCE_MANIFEST.v2.json
A0_AUDIT_EVIDENCE_MANIFEST.v2.json.sha256
```

Include three ordered pair rows. Mark A0’s role per row as `PARTY_ENDPOINT` or `CANONICAL_NONPARTY_VERIFIER`. Include source readback digests, equality/currentness predicates, modulation-conformance results, raw-secret count `0`, audit-effect count `0`, and one exact verdict.

Allowed terminal verdicts:

```text
A0_INDEPENDENT_AUDIT_PASS
NOT_PROVEN_MISSING_CURRENT_ENDPOINT
NOT_PROVEN_MISSING_CANONICAL_VERIFIER
FAILED_DIVERGENT_ENDPOINT_STATE
FAILED_HANDSHAKE_WITHOUT_CUSTODY
FAILED_COUNTER_EPOCH_OR_FENCE_MISMATCH
QUARANTINED_UNKNOWN
```

`A0_INDEPENDENT_AUDIT_PASS` requires all three rows current/matched, C0’s valid verifier evidence for A0’s party row, A0’s two canonical verifier rows sealed, global `3/3/1`, and future-modulation conformance green. Offer the immutable A0 result bytes to CUR0 and the Owner; delivery or PEACH is not aggregation acceptance.
