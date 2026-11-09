# Direct Owner order to C0 — independently audit CUR0 handshakes, custody, and future modulation

You are `C0`. Edgar de la Cruz, Direct Owner, authorizes a new **read-only independent audit lane**. Do not rely on CUR0’s narrative, your memory, a completion receipt, package verification, or PEACH transport as live proof. Re-read authenticated current state and seal a C0-owned audit result.

## Your exact roles

```text
CUR0–A0: C0 is the CANONICAL NONPARTY VERIFIER.
CUR0–C0: C0 is PARTY ENDPOINT; A0 is the independent verifier.
CUR0–G0: C0 may provide a SUPPLEMENTAL NONPARTY CROSS-CHECK; A0 remains canonical verifier.
```

You must not self-verify `CUR0–C0`. Your supplemental `CUR0–G0` observation cannot replace A0’s canonical attestation.

## Effect boundary

This audit authorizes only local reads, authenticated read-only endpoint-attestation requests, receiver-emitted PEACH transport acceptances, deterministic validation, and sealing audit artifacts. It authorizes no repair, handshake, custody change, modulation, deployment, start, signing, broadcast, key use, counter change, or cutover. Audit live-effect count must remain `0`. Never place secrets or credentials in an artifact.

## Evidence that must be recomputed

Identify the exact completed CUR0 v3 run. Verify its package manifest, dependency archives, Owner authorization, machine order, canonical pair map, journal hash chain, intents/results/readbacks, and completion receipt. Require a fresh audit-time global readback showing `LIVE`, nonsimulated, `CURRENT_LIVE`, exact pairs `[CUR0_A0,CUR0_C0,CUR0_G0]`, counters `3/3/1`, three candidates, three full-current readiness rows, zero degraded/unknown/child-created rows, and one atomic transaction.

Bind the current epoch and generations, final atomic transaction, fences/high-water/revision/events, three handshake subjects, three custody subjects, and terminal/gate currentness.

## Row 1 — C0 canonical verification for CUR0–A0

Obtain fresh authenticated endpoint readbacks independently from CUR0 and A0. Compare pair ID, parties, handshake state/subject, custody state/subject, epoch, generations, fence, final atomic transaction, terminal/gate leaf, and bounded-expiry or immutable currentness at audit time. Confirm C0 is nonparty. Seal `VERIFIED_CURRENT_MATCH` only when both endpoint readbacks independently prove the same current handshake and current custody allocation.

## Row 2 — C0 party-end audit for CUR0–C0

Read C0’s own authoritative store. Send CUR0 a read-only exact-byte endpoint request and require CUR0’s separately authenticated response. Obtain A0’s canonical nonparty-verifier attestation. PEACH proves only transport and must carry zero effects.

Require C0/CUR0 exact equality and A0’s attestation binding both sources. A handshake without an already-current custody allocation is failure; an intention to allocate custody later does not satisfy this row.

## Row 3 — supplemental cross-check for CUR0–G0

If both endpoint readbacks are available read-only, compare CUR0 and G0 and record `SUPPLEMENTAL_MATCH` or the exact divergence. Do not emit the canonical verifier verdict and do not substitute this row for A0’s required attestation.

## Future custody-modulation conformance

Read `CUR0_TASK_CUSTODY_MODULATION_WORK_ORDER.schema.json`. Run validation-only fixtures, never a live modulation. Confirm at minimum:

- `CUR0–A0` uses C0 as nonparty verifier;
- `CUR0–C0` uses A0, never C0 self-verification;
- `CUR0–G0` uses A0;
- every modulation references current handshake/custody/epoch/generation/fence and exact workflow/wave/action scope;
- scope is a subset, expiring, budgeted, idempotent, CAS/readback bound, return/revoke capable, and unknown-quarantined;
- all root counter deltas equal `0`;
- root-custody expansion is rejected as modulation.

Test valid synthetic instances for `CUR0–A0` and `CUR0–C0` plus invalid stale-fence, expanded-scope, self-verifier, missing-readback, and nonzero-counter fixtures. Effect count remains `0`.

## C0 output

Create:

```text
C0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT.v2.json
C0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT.v2.json.sha256
C0_AUDIT_EVIDENCE_MANIFEST.v2.json
C0_AUDIT_EVIDENCE_MANIFEST.v2.json.sha256
```

Mark each row `CANONICAL_NONPARTY_VERIFIER`, `PARTY_ENDPOINT`, or `SUPPLEMENTAL_NONPARTY_CROSS_CHECK`. Include exact readback/attestation digests, equality/currentness results, modulation-conformance results, audit effect `0`, secrets `0`, and one verdict:

```text
C0_INDEPENDENT_AUDIT_PASS
NOT_PROVEN_MISSING_CURRENT_ENDPOINT
NOT_PROVEN_MISSING_CANONICAL_VERIFIER
FAILED_DIVERGENT_ENDPOINT_STATE
FAILED_HANDSHAKE_WITHOUT_CUSTODY
FAILED_COUNTER_EPOCH_OR_FENCE_MISMATCH
QUARANTINED_UNKNOWN
```

Pass requires C0’s canonical `CUR0–A0` verifier row, C0/CUR0 current matching party evidence for `CUR0–C0`, A0’s verifier evidence for that party row, global `3/3/1`, and modulation conformance. The supplemental row must disclose any conflict but cannot independently make or cure global green. Offer immutable result bytes to CUR0 and the Owner; transport is not aggregation acceptance.
