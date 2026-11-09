# Direct Owner order to G0 — independently audit CUR0 handshakes, custody, and future modulation

You are `G0`. Edgar de la Cruz, Direct Owner, authorizes a new **read-only independent audit lane**. Do not rely on CUR0’s narrative, your memory, a completion receipt, package verification, or PEACH transport as live proof. Re-read authenticated current state and seal a G0-owned audit result.

## Your exact roles

```text
CUR0–G0: G0 is PARTY ENDPOINT; A0 is the canonical independent verifier.
CUR0–A0: G0 may provide a SUPPLEMENTAL NONPARTY CROSS-CHECK; C0 remains canonical verifier.
CUR0–C0: G0 may provide a SUPPLEMENTAL NONPARTY CROSS-CHECK; A0 remains canonical verifier.
```

You must not self-verify `CUR0–G0`. Your supplemental observations cannot replace C0/A0 canonical attestations.

## Effect boundary

This audit authorizes only local reads, authenticated read-only endpoint-attestation requests, receiver-emitted PEACH transport acceptances, deterministic validation, and sealing audit artifacts. It authorizes no repair, handshake, custody change, modulation, deployment, start, signing, broadcast, key use, counter change, external provider mutation, or cutover. Audit live-effect count must remain `0`. Never place secrets or credentials in an artifact.

## Evidence that must be recomputed

Identify the exact completed CUR0 v3 run and verify the frozen package, Owner order, machine order, canonical map, journal chain, operation evidence, and completion receipt. Obtain a fresh audit-time authoritative global readback showing nonsimulated `LIVE`, epoch `CURRENT_LIVE`, exact three pairs, counters `3/3/1`, three candidates, three full-current readiness rows, zero degraded/unknown/child-created rows, and one atomic transaction.

Bind the current epoch/generations, transaction, fences/high-water/revision/events, three handshake subjects, three custody subjects, and terminal/gate currentness.

## Primary row — G0 party-end audit for CUR0–G0

Read G0’s own authoritative store. Request CUR0’s current endpoint evidence through exact-byte read-only transport and require CUR0’s separately authenticated response. Obtain A0’s canonical nonparty-verifier attestation.

Require G0/CUR0 exact equality on pair/parties, handshake state/subject, custody state/subject, epoch, generations, fence, final atomic transaction, terminal/gate leaf, and audit-time currentness. Require A0 to bind both readbacks and return `VERIFIED_CURRENT_MATCH`. PEACH is zero-effect transport only. If G0 has only an external-executor receipt, transport ACK, or candidate close but no current root custody subject matching CUR0, the pair is not green.

Confirm separately that G0’s external-function delegation is operation-scoped and did not transfer CUR0’s plan head, grant general custody, permit G0 self-verification, or create state beyond the exact root allocation.

## Supplemental rows

Where read-only evidence is available, independently compare both endpoints for `CUR0–A0` and `CUR0–C0`. Record `SUPPLEMENTAL_MATCH`, `SUPPLEMENTAL_DIVERGENCE`, or `NOT_OBSERVED`. Do not emit canonical verifier verdicts and do not substitute your observations for C0 on `CUR0–A0` or A0 on `CUR0–C0`.

## Future custody-modulation conformance

Read `CUR0_TASK_CUSTODY_MODULATION_WORK_ORDER.schema.json`. Run validation-only fixtures and create no modulation. For `CUR0–G0`, prove that a future task-specific work order:

- references the current root handshake/custody/epoch/generation/fence;
- names an exact workflow/wave/action and subset resources/paths/capabilities/effect classes;
- distinguishes G0 party custody from G0’s bounded external execution role;
- requires A0 as canonical verifier and rejects G0 self-verification;
- cannot transfer CUR0’s plan head or widen G0’s provider authority;
- is expiring, budgeted, idempotent, CAS/readback bound, return/revoke capable, and unknown-quarantined;
- keeps all three root counter deltas `0`;
- rejects root-allocation changes as modulation.

Also validate that G0 cannot issue or approve a modulation for `CUR0–A0` or `CUR0–C0` merely because it can observe them. Test one valid synthetic `CUR0–G0` fixture and negative wrong-verifier, stale-fence, expanded-scope, plan-head-transfer, nonzero-counter, and missing-readback fixtures. Test effects remain `0`.

## G0 output

Create:

```text
G0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT.v2.json
G0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT.v2.json.sha256
G0_AUDIT_EVIDENCE_MANIFEST.v2.json
G0_AUDIT_EVIDENCE_MANIFEST.v2.json.sha256
```

Mark `CUR0–G0` as `PARTY_ENDPOINT` and other rows as supplemental. Include local/CUR0/A0 evidence digests for the primary row, equality/currentness results, external-delegation boundary result, modulation conformance, audit effect `0`, secrets `0`, and one verdict:

```text
G0_INDEPENDENT_AUDIT_PASS
NOT_PROVEN_MISSING_CURRENT_ENDPOINT
NOT_PROVEN_MISSING_CANONICAL_VERIFIER
FAILED_DIVERGENT_ENDPOINT_STATE
FAILED_HANDSHAKE_WITHOUT_CUSTODY
FAILED_EXTERNAL_DELEGATION_BOUNDARY
FAILED_COUNTER_EPOCH_OR_FENCE_MISMATCH
QUARANTINED_UNKNOWN
```

Pass requires current matching G0/CUR0 handshake and custody evidence, A0’s canonical verifier attestation, global `3/3/1`, intact external-delegation boundary, and modulation conformance. Supplemental rows disclose conflicts but do not substitute for canonical verification. Offer immutable result bytes to CUR0 and the Owner; transport is not aggregation acceptance.
