# Air-to-chain publication ring

## One event

```mermaid
sequenceDiagram
  participant AL as AIR/domain lane
  participant MC as Exact MINI counterpart
  participant MR as MINI domain root
  participant MS as MINI signer adapter
  participant RPC as Admitted public RPC
  participant V as Four-node CometBFT network
  participant LC as MINI light client/readback

  AL->>MC: AIR_PUBLICATION_PROPOSAL
  MC->>MC: scope/type/payload/simulation verification
  MC->>MR: counterpart verification receipt
  MR->>MR: sequence lease + exact SignDoc approval
  MR->>MS: digest-bound approval
  MS->>MS: sign + validate + encode TxRaw
  MS->>MC: SIGNED_TX_RELEASE + one-shot permit
  MC->>AL: exact-counterpart Sector 11 capsule
  AL->>RPC: exact TxRaw, BROADCAST_MODE_SYNC
  RPC-->>AL: CheckTx receipt only
  RPC->>V: mempool gossip / proposal / consensus
  V-->>LC: committed header, tx result, app state proof
  LC->>MR: AEN_COSMOS_EVENT_FINAL evidence
  MR->>MR: WRITE_FORWARD closure
```

## Required artifact chain

```text
proposal.json
  sha256 -> counterpart-verification.json
  sha256 -> mini-root-approval.json
  sha256 -> signed-tx-release.json
  sha256 -> air-broadcast-attempt.json
  sha256 -> chain-finality-receipt.json
```

Every successor cites its predecessor digest. Sector 11 envelopes wrap these
objects but do not replace their authority or evidence semantics.

## Routing algorithm

```text
origin AIR/<domain><n>
counterpart = MINI/<domain><n>
approver = MINI/<domain>0
```

Examples:

- `AIR/A3 -> MINI/A3 -> MINI/A0`
- `AIR/C0 -> MINI/C0 -> MINI/C0`, with a distinct Mini root verifier
- `AIR/G4 -> MINI/G4 -> MINI/G0`

## Queue algorithm

1. Queue by signer partition, then proposal creation time, then proposal ID.
2. Reject expired/stale task/fence before acquiring a sequence lease.
3. Acquire one sequence from current verified account state.
4. Hold WIP=1 until final commit, known noncommit, or reconciliation terminal.
5. Process other partitions concurrently.
6. Never pre-sign a speculative later sequence.

## Root approval algorithm

The root verifies:

- exact route and current task/custody;
- predecessor digests and live chain binding;
- only allowed message type URLs and fields;
- public-data class and payload cap;
- simulation and expected poststate;
- current signer address/account/sequence lease;
- gas, fee, memo, timeout, and `SignDoc` digest;
- counterpart verification and, for a root-origin proposal, a distinct Mini
  root verification.

One root approval directs the signer adapter to sign and automatically issue a
single exact-byte Air broadcast permit. No second model or Owner prompt occurs.

## Finality algorithm

1. Consume `CheckTx` as an intermediate outcome.
2. Query transaction by exact hash until committed, expired, or reconciliation
   timeout.
3. Verify the relevant signed header with primary+witness light-client state.
4. Require transaction result code 0 at a committed height.
5. Query the exact application key/path and compare the expected digest.
6. Verify proof/header/AppHash correspondence, including the next committed
   header when required by the AEN adapter.
7. Append final receipt and release the signer partition.

## UNKNOWN algorithm

If dispatch may have occurred and the outcome is not proved:

```text
ATTEMPTING -> UNKNOWN -> QUARANTINED
  -> read-only tx/state reconciliation
  -> COMMITTED (continue finality)
  -> KNOWN_NONCOMMIT (new successor proposal/permit)
  -> UNKNOWN (remain quarantined)
```

TTL expiry, process restart, link recovery, or another root becoming idle does
not erase quarantine.
