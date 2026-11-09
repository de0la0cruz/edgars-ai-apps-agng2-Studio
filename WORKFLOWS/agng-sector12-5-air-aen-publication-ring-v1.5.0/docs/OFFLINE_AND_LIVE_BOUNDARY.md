# Offline and live evidence boundary

## What this build establishes

- the v1.4.0 predecessor remains byte-intact;
- a source-complete CometBFT v1.0.1 sequential verifier exists;
- the light-client trusting period is exactly 86,400 seconds and expires at the
  boundary;
- the interface requires one primary and exactly two distinct HTTPS witnesses;
- malformed topology, unsafe URLs, wrong chain/genesis, bad signatures,
  missing intermediate headers, expiry, witness failure, and disagreement fail
  closed;
- evidence broadcast and destructive reset are denied locally;
- each gateway is independently paced at 8 requests/second and one in flight,
  with bounded typed handling only for HTTP 429/502/504;
- verified blocks persist across process runs because the database handle closes
  without `Cleanup()` or `Prune(0)`;
- cold sequential walks that cannot fit the bounded process budget are rejected
  before provider construction with a typed preflight result;
- a package-bound, no-shell adapter can authenticate child results and mint an
  ephemeral capability in isolated fixtures;
- deterministic synthetic fixtures can produce
  `completeLightClient=true` only after real verifier execution over those
  fixture signatures.

## What this build does not establish

- an Owner-accepted live checkpoint or bound live policy exists;
- any public endpoint was contacted or any live header was verified;
- W2's independent witness posture is satisfied or waived;
- product inclusion, proofOps, or a complete live CommitmentState is proven;
- a signer, one-shot permit, transaction, block inclusion, or state mutation
  occurred;
- Gate 4, n8, GREEN, LIVE, or activation passed.

The checked-in policies remain disabled, so package verification reports
`completeLightClient=false` and `liveProductInclusionProven=false`. Binding and
live execution remain separately gated.
