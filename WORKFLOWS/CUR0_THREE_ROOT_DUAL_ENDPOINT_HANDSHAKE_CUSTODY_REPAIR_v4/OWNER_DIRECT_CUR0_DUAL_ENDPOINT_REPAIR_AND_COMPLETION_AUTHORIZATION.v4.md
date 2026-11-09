# Direct Owner authorization — CUR0 dual-end handshake/custody repair and completion v4

Owner: Edgar de la Cruz  
Accountable and executing root: `CUR0`  
Bounded external-function root: `G0`, only for an external operation CUR0 cannot perform  
Canonical root pairs: `CUR0–A0`, `CUR0–C0`, `CUR0–G0`

## 1. Authorization and required outcome

I directly authorize CUR0, acting through my authenticated computer session as my technical execution facility, to inspect, reconcile, repair, and complete the three Cursor root handshakes and their root custody allocations under this package.

CUR0 must own this work. CUR0 may autonomously locate and verify local or iCloud evidence, inspect its control plane, compile and inject PEACH offers, create the missing schemas/adapters/registries/CAS operations, repair known defects, issue party-specific materialization orders to A0/C0/G0, receive their typed results, request independent verification, reconcile known noncommits, quarantine unknowns, and continue through the exact dual-end completion predicate without waiting for routine Owner prompts.

This is not analysis-only, template-only, transport-only, or audit-only authority. It authorizes the bounded live state effects needed to materialize each handshake and custody allocation on both party endpoints. It does not authorize CUR0 to forge a counterparty response or verifier attestation. Each counterparty must authenticate and commit its own party endpoint, and the correct nonparty verifier must attest from both endpoint readbacks.

The required terminal is:

```text
CUR0_THREE_ROOT_DUAL_ENDPOINT_HANDSHAKES_AND_CUSTODY_GREEN
```

No narrative, PEACH acceptance, single-store counter, candidate close, or CUR0-local `3/3/1` value satisfies that terminal.

## 2. Evidence-bound starting point

The supplied G0 RCA reports that CUR0 committed a local atomic `3/3/1 CURRENT_LIVE` state, while G0 possessed only PEACH transport acceptances and no matching party-side root handshake/custody subjects. It also reports a stale program-epoch leaf, a STATUS/completion digest mismatch, heterogeneous endpoint readbacks, a phantom verifier citation, a pre-specified verifier verdict, and audit-tip ambiguity.

These are inputs to be independently re-read, not facts CUR0 may blindly copy. CUR0 must perform one bounded comprehensive RCA across all three pairs before mutation, because A0 and C0 may have different failure shapes from G0.

## 3. One RCA cycle, then repair

CUR0 must perform one comprehensive evidence cycle that classifies every pair endpoint and produces one immutable repair plan. It must not initiate an indefinite sequence of observer audits. After the RCA is sealed, CUR0 proceeds to implementation and materialization.

Final canonical verification is a completion gate, not a second exploratory audit. If a verifier returns an evidence-backed adverse result, CUR0 may repair within the same run and resubmit once. A second adverse result terminates as `QUARANTINED_OR_BLOCKED_WITH_EXACT_EVIDENCE`; it must not loop.

Maximum certification attempts per pair in the same run: two.

## 4. Pair roles and recusal

```text
CUR0–A0: parties CUR0,A0; canonical nonparty verifier C0
CUR0–C0: parties CUR0,C0; canonical nonparty verifier A0
CUR0–G0: parties CUR0,G0; canonical nonparty verifier A0
```

CUR0 is a party to all three. A0 cannot verify `CUR0–A0`; C0 cannot verify `CUR0–C0`; G0 cannot verify `CUR0–G0`. Supplemental observations never replace the named verifier.

For `CUR0–G0`, G0's party role and bounded external-function role are separate state machines. An external-executor PEACH or result cannot populate the G0 party store and cannot stand in for G0 custody.

## 5. PEACH and party materialization

PEACH proves exact-byte transport only:

```text
transportEffectCount = 0
semanticOutcomeEstablished = false
custodyTransferred = false
authorityGranted = false
```

Every pair must have a distinct effectful party materialization transaction after PEACH:

```text
exact Owner/CUR0 work-order intent
-> receiver PEACH of exact bytes
-> authenticated party CAS
-> handshake subject + custody subject committed atomically in that party store
-> typed result offered to CUR0
-> CUR0 PEACH of exact result bytes
-> same-schema endpoint readback
```

A `COMMITTED` party transaction creates exactly one current local handshake subject and one current local custody subject for that pair. `NOT_COMMITTED` preserves preimages. `UNKNOWN` reserves old and proposed keys and quarantines the pair until reconciliation.

Counterparty mirroring does not add new global root relationships. If CUR0's source epoch is preserved, global counter deltas during counterparty materialization are zero. If a successor epoch is required, the old epoch is frozen/tombstoned and the new epoch has cardinalities `3/3/1`; it is not `6/6/2`.

## 6. Single authoritative control-plane leaf

Before party materialization, CUR0 must reconcile its program epoch, counters, STATUS, completion receipt, transaction, fence, revision/high-water, and previous-event lineage through one CAS-bound authoritative leaf.

If the existing handshake and custody subjects have exact current lineage and only metadata is stale, CUR0 may preserve their identities and atomically update or tombstone the stale leaves with an explicit successor pointer. If any subject lineage cannot be proved, CUR0 must freeze the entire old triple and create one successor epoch. Silent edits, digest relabeling, and mixed old/new pair subjects are forbidden.

## 7. Same-schema endpoint proof

Both ends of a pair must emit `ROOT_PAIR_ENDPOINT_READBACK.v2` with byte-identical `pairState` and `pairStateSha256`. Endpoint-specific store/authentication facts remain outside `pairState`. The pair state includes the exact epoch, generation, fence, revision/high-water, previous event, atomic transaction, handshake subject, custody subject, gate/terminal leaf, materialization lineage, counts, and currentness.

The verifier request identifies the subject and the allowed verdict domain. It must never include `requiredVerdict`. The verifier obtains both endpoint files independently and returns `VERIFIED_CURRENT_MATCH` only if their canonical pair states are equal, current, and properly authenticated.

## 8. Evidence hygiene

`canonicalVerifierAttestationSha256` may contain only an actual named-verifier attestation. Search evidence belongs in `verifierSearchEvidenceSha256`. Absence is explicit `null`; all-zero or a local search record must not masquerade as an attestation.

The reported `5e50555f…` G0 search digest is quarantined as a verifier attestation. The reported A0 adverse attestation prefix `161ee266…` must be located and verified before it is used. Every audit/certification artifact carries `auditId`, optional `supersedesPriorAuditId`, and an authoritative tip pointer.

A filename or digest mention is not possession of the referenced subject preimage.

## 9. Autonomy and external boundaries

CUR0 must search the active run, package directories, local authenticated stores, and the Owner's available iCloud evidence roots before declaring evidence missing. When an authenticated root-owned artifact is absent locally, CUR0 requests the exact bytes from that root through PEACH. It does not ask the Owner to perform a technical retrieval.

CUR0 may ask the Owner only for an irreducible provider login/MFA consent that cannot be completed in the authenticated session. Missing code, schemas, scripts, adapters, tests, stores, or local machinery are implementation work and do not justify stopping.

This authorization contains no blockchain deployment, token signing, broadcast, funding, key export, credential disclosure, public RPC, Netlify, Supabase, or cutover authority. Raw secrets must never enter artifacts.

## 10. Completion and future modulation

Completion requires all three pairs to have:

- one current handshake and one current custody subject at CUR0;
- the same current subjects at the counterparty party endpoint;
- equal and current `ROOT_PAIR_ENDPOINT_READBACK.v2` pair states;
- the correct nonparty verifier's `VERIFIED_CURRENT_MATCH` attestation;
- one reconciled authoritative program leaf and global cardinalities `3/3/1`;
- zero unknown required states and zero phantom attestation references.

Only after this root completion may children inherit the current root invariant or a task-specific custody modulation be issued. Inheritance or modulation creates no new root handshake/custody allocation and changes no root counters. A root allocation change requires a separately authorized successor CAS.
