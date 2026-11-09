# Sector 12.5 v1.1.0 mandatory contract

This package is an offline-only WRITE_FORWARD successor to v1.0.0. The
predecessor remains immutable history at
`../agng-sector12-5-air-aen-publication-ring-v1.0.0`.

1. The chain wire transaction is the source-locked canonical JSON
   `ProductTransaction`, not Cosmos SDK `TxBody`, `SignDoc`, or `TxRaw`.
2. The exact admitted message has four fields only: schema version, release ID,
   candidate SHA-256, and provenance SHA-256. Corpus bodies, prompts, identity
   data, credentials, and arbitrary commands cannot be encoded.
3. Encoding, offline simulation, value readback, and cryptographic inclusion
   proof are distinct evidence classes. No boolean, fixture hash, HTTP equality,
   or successful offline transition is a live proof.
4. The portable package has no signer, key reader, RPC client, transaction
   submission, broadcast, process-control, or permit-minting capability.
5. SIGN and BROADCAST remain separate one-shot authority classes. A later
   runtime adapter must verify exact source-locked authority envelopes and
   consume a separately admitted permit. This package cannot create either
   effect.
6. The read topology has exactly three domains: `local`, `air`, and
   `linode-chicago`. Each public gateway is HTTPS, read-only, and has
   `broadcastAllowed=false`.
7. The light-client contract uses one primary and exactly two distinct
   witnesses, a 1,209,600-second trust period, and a checkpoint refreshed at
   least every 86,400 seconds. Expiry, overdue refresh, disagreement, or fewer
   witnesses fails closed.
8. Domain IDs describe topology only. Mini and Air share Owner/operator and
   local geography; three labels do not prove independent administration,
   geographic diversity, or Byzantine tolerance.
9. The installed application currently returns commitment values but no
   cryptographic inclusion proof. `proofOps=null` is not proof. The exact
   required runtime delta is recorded in `config/runtime-delta.required.json`.
10. Do not infer Gate 4 PASS, GREEN, LIVE, n8 binding, signing, broadcast,
    transaction ingress, validator restart, or permit consumption from package
    verification.

Run `npm test` and `npm run verify`. Both are offline and effect-free.
