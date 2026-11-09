# Offline and live evidence boundary

## What an offline success establishes

- the native transaction object has only the source-locked fields;
- the UTF-8 bytes are exact canonical JSON accepted by the source parser;
- the fee is a canonical positive `aagng` integer and the byte cap is respected;
- a pure state transition produces a deterministic expected commitment and
  next state hash;
- the expected readback path and value digest are deterministic;
- a complete `CommitmentState` can be reduced with the exact source-locked
  canonical `StateHash` algorithm and compared to a next-header H+1 AppHash
  observation; this comparison does not authenticate the header;
- topology and freshness contracts fail closed under malformed, stale,
  incomplete, or disagreeing observations.

## What it does not establish

- a signer approved or signed;
- a one-shot permit exists or was consumed;
- a transaction entered CheckTx, a mempool, or a block;
- any live application state changed;
- an HTTP response is authentic;
- a live header has been cryptographically verified or a complete live state
  witness has been captured;
- the three domain labels represent independent operators, regions, or fault
  domains;
- Gate 4, n7, n8, GREEN, or LIVE passed.

## Remaining live predicates

1. Three provider-returned public HTTPS read endpoints must be bound and prove
   their transaction methods are unreachable.
2. A fresh trusted checkpoint must be established and verified by a real
   light-client implementation against one primary and two witnesses.
3. The client must cryptographically verify the next header and obtain either
   a complete `CommitmentState` matching its AppHash or a source-defined
   commitment inclusion proof. HTTP equality and receipt booleans are not a
   substitute.
4. A separate nonpublic transaction ingress and exact source-locked adapter
   must be bound under later Owner authority.
5. Any live test requires distinct SIGN and BROADCAST permits, one-shot effect
   accounting, poststate proof, and later Owner acceptance.
