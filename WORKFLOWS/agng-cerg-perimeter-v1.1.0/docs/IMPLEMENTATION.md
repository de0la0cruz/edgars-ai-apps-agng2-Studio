# Approved implementation scope and blueprint reconciliation

The preserved proposed blueprint is docs/BLUEPRINT.approved-draft.md.
The source proposal and original draft remain byte-identical. config/offline.json binds the latest
Owner approval and original blueprint digest. config/decisions.bound.json records only the admitted
offline defaults; all external decisions remain HOLD. This is an implementation of the approved
offline slice, not completion or amendment of the entire original proposal.

## Topology

```text
request + fixture exact references
  -> bounded strict JSON / closed schema subset / authority, expiry and policy checks
  -> pure adapter transformation
  -> typed record + SYNTHETIC_FIXTURE classification
  -> deterministic result digest
  -> allowlisted metadata on stdout
```

No path connects this flow to the CERG writer, source archive, registry, model gateway or provider.
machine/authority_matrix.json remains the authority boundary; fixture output cannot confer custody.

## Phase closure

- P0: offline package root/version, deny-only budgets, no scheduler, and scoped Capp0 repair bound.
- P1a: frozen reference hashes checked again at final closure.
- P1b: scoped Capp0 preflight repaired; global catalog unresolved; core current-boot recovery not performed.
- P2: common envelope shape plus **five exact fixture operations** receive semantic validation.
  Provider wire/authentication contracts and all other draft operations are refused, not implemented.
- P3: five pure transformations, negative fixtures and replay protocol tests.
- P4: manifest, dependency lock, command face, privacy tests, inventory and operations docs.
- P5 through P9: not run. No independent canary audit, registration or activation.

The six original schemas retain their DRAFT metadata so their broader operation enums cannot be
mistaken for complete provider implementations. src/contracts.mjs narrows them to fixture operations
and a strict fixture_ref payload. This executable restriction is tested.

## Deliberate limits

1. The schema validator implements a closed, audited subset of JSON Schema 2020-12, not the whole
   standard. Unsupported keywords/formats fail closed. It does not fetch remote refs.
2. Canonical JSON uses the RFC 8785 ECMAScript/UTF-16 conventions, bounded to finite plain JSON.
   Tested vectors are not an independent standards certification.
3. ReplayLedger is an in-memory, same-process protocol model. Snapshot recovery simulates ambiguity.
   It is NOT durable idempotency, a multiprocess mutex, or an enabled effect journal.
4. No persistent receipt ledger is created by the CLI. status/receipt return NOT_RECORDED_OFFLINE.
5. There is no provider transport. Network policy tests establish denial in these offline codepaths,
   not secure redirect/DNS/rate-limit/decompression handling for a future transport.
6. The manifest freezes package bytes, not Owner authority or semantic correctness.
   A future adversarial publisher/signature trust model needs its own exact admission.
7. plans are hash-bound to requests and fixtures; all examples have explicit synthetic principals,
   no source refs, no Owner credential and no execution authority. Their long expiry is fixture-only.
8. No full-workspace pnpm test:all, live provider test or core execution is represented by this suite.

Official references used for implementation: RFC 8785 https://www.rfc-editor.org/info/rfc8785/ ;
JSON Schema validation https://json-schema.org/draft/2020-12/json-schema-validation ;
Node filesystem API https://nodejs.org/api/fs.html . Runtime proof pins actual Node 24.
