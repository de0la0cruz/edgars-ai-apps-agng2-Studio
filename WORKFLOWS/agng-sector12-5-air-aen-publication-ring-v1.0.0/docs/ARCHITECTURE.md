# Architecture

```mermaid
flowchart LR
  subgraph AIR[MacBook Air — nine publication authors]
    AL["AIR/A0,C0,G0 + six children"]
    BR["Exact-byte broadcaster\nno private key"]
    AL -->|proposal + TxBody digest| BRIDGE
    RELEASE -->|signed TxRaw + one-shot permit| BR
  end

  subgraph BRIDGE[Existing Sector 11 SSH/PEACH bridge]
    CAPS["Signed Brotli capsule\nexact counterpart only"]
  end

  subgraph MINI[Mac Mini — canonical custody]
    CP["Exact MINI counterpart\nverifies proposal"]
    ROOT["Domain root A0/C0/G0\napproves exact SignDoc"]
    SIGNER["Pinned aend/signer adapter\nkeys remain on Mini"]
    SEQ["Signer-partition\nsequence lease"]
    VERIFY["Light client + app query\nWRITE_FORWARD closure"]
    CP --> ROOT --> SEQ --> SIGNER --> RELEASE["Immutable signed release"]
  end

  subgraph AEN[Public four-node AEN Cosmos/CometBFT chain]
    RPC1[RPC/validator 1]
    RPC2[RPC/validator 2]
    RPC3[RPC/validator 3]
    RPC4[RPC/validator 4]
    CONS[(BFT committed AEN state)]
    RPC1 --> CONS
    RPC2 --> CONS
    RPC3 --> CONS
    RPC4 --> CONS
  end

  BRIDGE --> CP
  BR -->|BROADCAST_MODE_SYNC| RPC1
  RPC1 -->|gossip| RPC2
  RPC1 -->|gossip| RPC3
  RPC1 -->|gossip| RPC4
  CONS -->|verified header, tx result, state proof| VERIFY
```

## Planes

1. **Authorship plane:** Air prepares the candidate event, expected poststate,
   and transaction-body artifact.
2. **Transport plane:** existing Sector 11 signed capsules and exact-counterpart
   spools carry proposals and releases.
3. **Approval plane:** Mini counterpart verification plus accountable domain
   root approval.
4. **Signing plane:** pinned, source-verified Mini adapter and Mini-only keyring.
5. **Broadcast plane:** Air submits immutable signed bytes to one allowed public
   RPC with synchronous `CheckTx` response.
6. **Consensus plane:** four-node CometBFT network orders, executes, and commits.
7. **Proof plane:** Mini light client, transaction result, application query,
   and next-header AppHash correspondence.

## Where concurrency exists

Air proposal construction, public read queries, independent analysis, and
different signer partitions may run concurrently. Ordered transactions sharing
one signer partition serialize at sequence allocation through final
commit/noncommit reconciliation. Three domain partitions provide three safe
write streams; per-lane Mini-custodied partitions may later provide nine if the
live chain/account policy admits them.

Cosmos SDK v0.53 can support unordered transactions, but the feature is
application opt-in. Sector 12.5 never infers enablement from the client version.
Default operation is ordered sequence leasing.
