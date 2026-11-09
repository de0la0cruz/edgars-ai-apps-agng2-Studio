# v1.1.0 architecture

The portable package has four deliberately separate planes:

1. **Encoding:** construct the closed native `ProductTransaction` object and
   reproduce Go `encoding/json` struct order exactly, with no trailing newline.
2. **Offline simulation:** validate the transaction, apply the commitment to an
   in-memory clone of a supplied state, and derive the expected next state hash.
   The input state is not modified and no node is contacted.
3. **Readback:** derive the exact `/agng/product/v1/<releaseId>` path and compare
   returned commitment bytes to the expected canonical commitment.
4. **Cryptographic proof:** either verify a source-defined inclusion proof, or
   hash a complete captured `CommitmentState` at height H with the exact
   source-locked `StateHash` algorithm and compare it to next-header H+1's
   AppHash. The package implements only that offline comparison. It never
   accepts a `cryptographicallyVerified: true` boolean as proof; acquiring and
   executing a real header verifier remains an unavailable runtime predicate
   named in `config/runtime-delta.required.json`.

The three public HTTPS gateways are read surfaces only. One is selected as the
primary and the other two are distinct witnesses. Their same-height agreement
is an availability and consistency observation, not light-client verification.
Transaction ingress is a separate, nonpublic, disabled binding.

The package mirrors the current source-locked Path-1 types:

```text
ProductTransaction {
  schemaVersion, typeUrl, chainId,
  fee { denom, amountBaseUnits },
  message { schemaVersion, releaseId, candidateSha256, provenanceSha256 }
}
```

The source-locked authority layer remains external. It binds an inert unsigned
intent to the exact transaction digest and requires distinct one-shot SIGN and
BROADCAST permits. This package neither mints nor consumes those permits.
