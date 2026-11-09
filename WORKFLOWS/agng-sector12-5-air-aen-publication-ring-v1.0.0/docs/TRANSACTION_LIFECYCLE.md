# Transaction lifecycle

## Normative states

```text
AIR_DRAFTED
  -> MINI_COUNTERPART_VERIFIED
  -> MINI_ROOT_APPROVED
  -> MINI_SIGNED_RELEASED
  -> AIR_BROADCAST_ATTEMPTED
  -> CHECKTX_ACCEPTED
  -> BLOCK_EXECUTED_CODE_0
  -> APPLICATION_STATE_PROVED
  -> AEN_COSMOS_EVENT_FINAL
```

Typed side states are `REJECTED`, `EXPIRED`, `STALE_SEQUENCE`, `UNKNOWN`,
`QUARANTINED`, and `KNOWN_NONCOMMIT`.

## 1. Air authors

The Air lane creates `SECTOR12_5_AIR_PUBLICATION_PROPOSAL` with current AEN task
epoch/fence, exact event and idempotency IDs, allowed message type URLs,
`TxBody` artifact/digest, payload digest/size/public-data class, and expected
poststate query/value digests. No signature, approval, sequence, fee payer key,
or broadcast permission exists yet.

## 2. Exact Mini counterpart verifies

The same logical Mini endpoint verifies task scope, payload provenance,
message fields, current base state, simulation, and expected poststate. A child
counterpart returns its receipt to its A/C/G root. If a Mini root verifies its
own Air-root counterpart, another Mini root provides independent effect
verification.

## 3. Mini domain root approves

The accountable root obtains a fresh signer/account read, reserves the ordered
sequence, fixes `AuthInfo`, gas, fee, timeout, and memo, and approves the exact
`SignDoc` digest under the standing policy. This approval authorizes one exact
signature and directs the signer adapter to create one exact post-sign Air
broadcast permit. It does not authorize arbitrary future messages.

## 4. Mini signs and releases

The Mini-only signer verifies the approval, signs the exact `SignDoc`, validates
the signatures, encodes protobuf `TxRaw`, computes its SHA-256/transaction hash,
and produces `SECTOR12_5_SIGNED_TX_RELEASE`. The release travels through the
exact Mini counterpart to the originating Air lane. Signed transaction bytes
are immutable and safe to relay publicly; private keys never leave Mini.

## 5. Air broadcasts once

The Air validates the release and sends the exact `TxRaw` bytes to one allowed
RPC using `BROADCAST_MODE_SYNC`. The RPC returns `CheckTx`; this is mempool
admission only. The attempt consumes the permit regardless of whether the
response arrives.

## 6. Commitment and readback

Air may watch the transaction hash and return preliminary observations. Mini
performs the authoritative close:

1. verify a committed header through the configured CometBFT light client;
2. query the transaction by hash and confirm height/index/result code 0;
3. query the application state named by the proposal and compare exact value;
4. bind the proof to the verified header/AppHash correspondence;
5. append the final receipt under WRITE_FORWARD.

No additional confirmation count is required after a valid CometBFT commit
under the light-client trust assumptions; extra RPC observations improve
availability and attack detection, not consensus finality.

## Ordered sequence rule

For ordinary ordered accounts, a transaction signed with sequence `n` can
become stale if another transaction consumes `n` first. Each signer partition
therefore has WIP=1 from sequence reservation until final commit, proven
noncommit, or explicit reconciliation. Parallel throughput comes from separate
Mini-custodied signer partitions, not guessed future sequence numbers.

## Optional unordered mode

Only a chain-side source and runtime proof may select
`UNORDERED_PROVED_ENABLED`. In that mode, sequence is zero/unset and every
transaction uses a unique, bounded timeout timestamp as the nonce. A client
flag alone is insufficient; the AEN application must have enabled the SDK
feature and its extra gas behavior must be measured.
