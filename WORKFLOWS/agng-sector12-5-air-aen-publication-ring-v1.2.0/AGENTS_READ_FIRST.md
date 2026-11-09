# Sector 12.5 v1.2.0 mandatory contract

This package is a fail-closed source successor copied forward from v1.1.0.
The predecessor remains immutable at
`../agng-sector12-5-air-aen-publication-ring-v1.1.0` and its 19-entry
`MANIFEST.sha256` file must continue to hash to
`342304cced4e271bec27bb666e7337a1898886567f23590cc029a91117d851bf`.

1. Native `ProductTransaction` canonical JSON and its privacy boundary remain
   unchanged.
2. The complete-light-client implementation is CometBFT v1.0.1 using
   `SequentialVerification()`; skipping verification is not admitted here.
3. The light-client trusting period is exactly 86,400 seconds. The predecessor's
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
8. The checked-in policy is disabled and unbound. Source tests may exercise the
   verifier against deterministic synthetic validators; those fixtures are not
   live proof.
9. Complete header verification is distinct from W4 product inclusion.
   Header/AppHash proof does not imply Gate 4, n8, GREEN, LIVE, activation, or
   product inclusion.
10. Run `npm test`, then generate and verify the package manifest. Verification
    may report only
    `SECTOR12_5_V1_2_COMPLETE_LIGHT_CLIENT_SOURCE_SUCCESSOR_CANDIDATE_NOT_BOUND`.
