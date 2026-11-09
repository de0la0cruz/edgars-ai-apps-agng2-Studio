# Sector 12.5 v1.4.0 mandatory contract

This package is a fail-closed paced-provider source successor copied forward
from v1.3.0. The predecessor remains immutable at
`../agng-sector12-5-air-aen-publication-ring-v1.3.0` and its 43-entry
`MANIFEST.sha256` file must continue to hash to
`4d3421dab970be42d4c69a9e1cbdea334dc9b8069e82e61cdb56c55940eb355a`.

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
6. Each gateway is paced independently at 8 request starts per second maximum
   and one in-flight request. Only HTTP 429, 502, and 504 receive bounded
   three-attempt transient treatment. Exhaustion is typed and fails closed
   without turning the provider into a permanent hard fault.
7. Provider `ReportEvidence` is locally disabled. This package performs no
   evidence broadcast, transaction ingress, signing, permit minting, validator
   restart, or destructive trusted-store reset.
8. A caller boolean, fixture hash, HTTP equality, static commit check, or
   validator peer count cannot establish `completeLightClient=true`.
9. The live-header adapter resolves only its package-pinned executable, policy,
   sources, and v1.3 predecessor. It uses no shell or PATH lookup and mints only
   a process-local capability after nonce/digest and three-domain checks.
10. The checked-in policies are disabled and unbound. Source tests may exercise
   deterministic fixtures; those fixtures are not live proof.
11. Complete header verification is distinct from product inclusion.
   Header/AppHash proof does not imply Gate 4, n8, GREEN, LIVE, activation, or
   product inclusion.
12. Run `npm test`, then generate and verify the package manifest. Verification
    may report only
    `SECTOR12_5_V1_4_PACED_LIGHT_PROVIDER_SUCCESSOR_CANDIDATE_NOT_BOUND`.
