# AGNG Sector 12.5 v1.1.0

Protocol: `AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.1.0`

This successor corrects two false assumptions in v1.0.0 without changing the
live runtime:

- the live Path-1 application accepts canonical JSON `ProductTransaction`
  bytes, not Cosmos SDK protobuf transaction envelopes;
- the current topology has exactly three domains, each exposed later through a
  public read-only HTTPS gateway, not four public transaction RPC endpoints.

The package implements only the truthful offline slice:

- exact construction, canonical encoding, parsing, and digesting of the native
  `ProductTransaction`;
- pure simulation of the source-locked commitment transition without commit;
- construction and validation of the exact commitment readback expectation;
- exact canonical full-state hashing and comparison to a caller-supplied
  cryptographically verified next-header AppHash;
- fail-closed validation of three-domain same-height gateway observations;
- an explicit refusal to promote readback equality or caller assertions into a
  cryptographic inclusion proof.

The package does not connect to a node, sign, broadcast, submit a transaction,
read a private key, mint a permit, restart a validator, or mutate state. Public
read gateways are not transaction ingress.

`npm run verify` checks the package manifest and proves the v1.0.0 predecessor
still matches its original manifest. Its success means only
`SECTOR12_5_V1_1_PACKAGE_VERIFIED_OFFLINE_CANDIDATE_NOT_BOUND`.
