# Evidence discovery and single comprehensive RCA protocol

## 1. Scope

CUR0 performs one bounded evidence pass over all three pairs. It may parallelize disjoint reads, but it emits one `COMPREHENSIVE_THREE_PAIR_RCA_RESULT.v4.json` and one immutable repair-plan digest before any repair mutation.

## 2. Evidence roots

Search the authenticated target/run directories, package delivery directories, root-owned stores, and available iCloud roots. On macOS, the usual iCloud root is under `~/Library/Mobile Documents/com~apple~CloudDocs`, but CUR0 must discover the actual accessible root rather than hard-code it.

Search by exact document class, filename, run ID, pair ID, and known digest prefix. Useful leads include:

```text
CUR0_THREE_ROOT_HANDSHAKE_COMPLETION_RECEIPT
ROOT_HANDSHAKE_CUSTODY_ATOMIC_READBACK
G0_CUR0_ROOT_HANDSHAKE_CUSTODY_AUDIT
A0 canonical verifier attestation
3b7aad42  (reported CUR0–G0 handshake subject prefix)
d7545693  (reported CUR0–G0 custody subject prefix)
161ee266  (reported actual A0 adverse attestation prefix)
5e50555f  (reported G0 search-record prefix; quarantine as attestation)
```

Prefixes are discovery aids only. The RCA must bind the full SHA-256 of exact located bytes. Hash matches without the subject preimage prove only a reference.

If an issuing root's artifact is absent, send a read-only exact-byte request to that root. The returned PEACH acceptance proves transport only; verify the returned artifact independently.

## 3. Required independent reads

For CUR0:

- active program-epoch kv/row;
- atomic activation row and counters;
- STATUS bytes and referenced completion bytes;
- completion object digest and file digest, explicitly distinguished;
- final transaction, generation, fence, revision/high-water, previous event;
- pair handshake and custody subjects;
- gate/terminal currentness;
- journal tip and supersession chain.

For A0, C0, and G0:

- party-store inventory for their own pair with CUR0;
- actual subject preimages and durable row keys, not filename/digest mentions;
- any PEACH transport acceptance, external-executor receipt, candidate row, party materialization result, endpoint readback, and verifier attestation;
- current epoch/generation/fence/revision lineage.

For `CUR0–G0`, classify G0's `PARTY_ENDPOINT` state separately from `BOUNDED_EXTERNAL_EXECUTOR` state.

## 4. Pair classification

Each counterparty endpoint receives exactly one observed class:

```text
CURRENT_MATCHING_PARTY_SUBJECTS
CURRENT_DIVERGENT_PARTY_SUBJECTS
PEACH_ONLY_NO_PARTY_SUBJECTS
CANDIDATE_ONLY_NOT_LIVE
SUBJECT_REFERENCES_WITHOUT_PREIMAGES
STALE_OR_EXPIRED_PARTY_SUBJECTS
ABSENT_PARTY_STORE
UNKNOWN_QUARANTINED
```

Record separate booleans for handshake present/current and custody present/current. A handshake without custody is `FAILED_HANDSHAKE_WITHOUT_CUSTODY`, never partially green.

## 5. Control-plane classification

Classify CUR0 as one of:

```text
COHERENT_CURRENT_PRESERVE_IDENTITIES
METADATA_DIVERGENT_IDENTITIES_PROVABLE_RECONCILE
SUBJECT_LINEAGE_UNPROVABLE_REQUIRE_SUCCESSOR_EPOCH
UNKNOWN_QUARANTINED
```

The preservation branch requires all subject preimages, exact journal lineage, current gate/terminal, and a provable mapping from the atomic transaction to the subjects. A local counter row alone is insufficient.

## 6. Evidence hygiene

For every verifier row, record separately:

```text
canonicalVerifierAttestationSha256: actual attestation or null
verifierSearchEvidenceSha256: local search artifact or null
```

Record `auditId`, `supersedesPriorAuditId`, and the authoritative tip path/digest. Detect intermediate audits and never consume a non-tip artifact as current merely because it was sealed first.

## 7. RCA terminal

The RCA output contains:

- one evidence manifest;
- one control-plane classification;
- three pair endpoint classifications;
- root-specific causal findings for A0, C0, and G0;
- one selected repair mode: `PRESERVE_IDENTITIES_RECONCILE_METADATA` or `CREATE_TRIPLE_SUCCESSOR_EPOCH`;
- an ordered action list matching the machine order;
- no live state mutation and `rcaEffectCount=0`.

Once sealed, proceed to repair. Do not rerun broad discovery unless a specific expected artifact changes during the same bounded execution run; record that as a successor evidence event, not a new RCA program.

