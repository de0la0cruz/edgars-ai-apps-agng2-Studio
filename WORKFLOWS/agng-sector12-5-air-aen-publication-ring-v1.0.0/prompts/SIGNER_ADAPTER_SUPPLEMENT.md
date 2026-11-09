# Mini signer adapter supplement

The signer adapter is a deterministic executor, not an approver.

Accept only an authenticated, unexpired Mini-root approval whose chain binding,
proposal digest, type/field policy, signer partition, account/sequence or
unordered nonce, fee/gas, timeout, and `SignDoc` digest all match current facts.
Reject every additional field, message type, signer, or byte difference.

Use only the pinned source-verified AEN binary/adapter and Mini-only production
key mechanism. Never use a testing/memory keyring, expose a mnemonic, accept a
key from Air, or log private material. After signing, validate signatures,
encode canonical protobuf `TxRaw`, compute its SHA-256/transaction hash, and
materialize one exact, expiring broadcast release addressed through the exact
Mini counterpart to the originating Air lane. Do not broadcast.
