# Sector 12.5 v1.3.0 mandatory contract

This package is a fail-closed live-header-verifier source successor copied
forward from v1.2.0. The predecessor remains immutable at
`../agng-sector12-5-air-aen-publication-ring-v1.2.0` and its 36-entry
`MANIFEST.sha256` file must continue to hash to
`76cfe38647e439ed9c5acfbd725d6ef2a39bc82b47915289bc496fa49ffb52e8`.

1. Native `ProductTransaction` canonical JSON and its privacy boundary remain
   unchanged.
2. The complete-light-client implementation is CometBFT v1.0.1 using
   `SequentialVerification()`; skipping verification is not admitted here.
3. The light-client trusting period is exactly 86,400 seconds. The older
   1,209,600-second publication-ring checkpoint-age constant is separate and
   cannot be substituted.
4. A run requires an Owner-accepted checkpoint, one primary, and exactly two
   distinct HTTPS witnesses. The endpoints are public read-only surfaces with
   `broadcastAllowed=false`.
5. Both witnesses must return signed target headers matching the verified
   primary target. Any unavailable, malformed, lagging, wrong-chain, or
   disagreeing witness fails closed.
6. Provider `ReportEvidence` is locally disabled. This package performs no
   evidence broadcast, transaction ingress, signing, permit minting, validator
   restart, or destructive trusted-store reset.
7. A caller boolean, fixture hash, HTTP equality, static commit check, or
   validator peer count cannot establish `completeLightClient=true`.
8. The live-header adapter resolves only its package-pinned executable, policy,
   sources, and v1.2 predecessor. It uses no shell or PATH lookup and mints only
   a process-local capability after nonce/digest and three-domain checks.
9. The checked-in policies are disabled and unbound. Source tests may exercise
   deterministic fixtures; those fixtures are not live proof.
10. Complete header verification is distinct from product inclusion.
   Header/AppHash proof does not imply Gate 4, n8, GREEN, LIVE, activation, or
   product inclusion.
11. Run `npm test`, then generate and verify the package manifest. Verification
    may report only
    `SECTOR12_5_V1_3_LIVE_HEADER_VERIFIER_SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND`.
