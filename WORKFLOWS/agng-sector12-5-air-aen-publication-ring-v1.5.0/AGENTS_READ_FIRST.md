# Sector 12.5 v1.5.0 mandatory contract

This package is a persistent-store and cold-gap-preflight source successor
copied forward from v1.4.0. The predecessor remains immutable at
`../agng-sector12-5-air-aen-publication-ring-v1.4.0` and its 43-entry
`MANIFEST.sha256` file must continue to hash to
`6ffd6b115b45c749d358d8412c695736b1537911ea1534491f2ae02d952c0ab1`.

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
8. The verifier must not call CometBFT `Cleanup()` or `Prune(0)`. The disk-store
   handle remains closed on process exit, while verified light blocks persist
   for later process runs.
9. Before provider construction, a cold sequential walk is measured at no less
   than two primary HTTP requests per missing height and the configured 8-rps
   pace. If its lower bound meets or exceeds the 100–60,000ms process budget,
   fail with `COLD_SEQUENTIAL_GAP_EXCEEDS_PROCESS_BUDGET`.
10. A caller boolean, fixture hash, HTTP equality, static commit check, or
   validator peer count cannot establish `completeLightClient=true`.
11. The live-header adapter resolves only its package-pinned executable, policy,
   sources, and v1.4 predecessor. It uses no shell or PATH lookup and mints only
   a process-local capability after nonce/digest and three-domain checks.
12. The checked-in policies are disabled and unbound. Source tests may exercise
   deterministic fixtures; those fixtures are not live proof.
13. Complete header verification is distinct from product inclusion.
   Header/AppHash proof does not imply Gate 4, n8, GREEN, LIVE, activation, or
   product inclusion.
14. Run `npm test`, then generate and verify the package manifest. Verification
    may report only
    `SECTOR12_5_V1_5_STORE_PERSISTENCE_COLD_GAP_PREFLIGHT_SUCCESSOR_CANDIDATE_NOT_BOUND`.
