# Gap analysis

## Correct premise

The AEN chain is a public four-node Cosmos/CometBFT network. A machine does not
need the Mini's local worktree or private key merely to submit already-signed
transaction bytes to a public RPC. Cosmos SDK explicitly separates generation,
signing, encoding, and broadcast. Therefore Sector 11's absolute statement
that Air can never broadcast is unnecessarily restrictive.

## Incorrect inference to avoid

The public chain does not turn two local Git worktrees into one shared
worktree. Consensus replicates application state and transaction history among
nodes. It does not provide POSIX file semantics, resolve source conflicts, or
make Air's local files canonical. Source integration remains on Mini; the
blockchain ring is for AEN publication events and commitments.

## Gaps closed by this addendum

| Existing gap | Sector 12.5 correction |
|---|---|
| Air result had to be reauthored and broadcast by Mini | Air authors the chain proposal and later broadcasts exact Mini-signed `TxRaw` |
| “Publish” ambiguously mixed authorship, approval, signing, broadcast, and commitment | Eight explicit states and five typed record classes separate them |
| A second interactive broadcast gate added latency after exact signing approval | Root approval pre-authorizes one exact post-sign broadcast permit |
| Nine lanes could collide on one ordered account sequence | Mini signer partitions and WIP=1 sequence leases; parallelism across partitions |
| A hash or `CheckTx` receipt could be mistaken for finality | Light-client/header, successful tx result, app-state readback, and AppHash closure |
| Public chain could leak local/private corpus | Only commitments or explicitly public AEN event bytes are admitted |
| A public RPC compromise could forge readback | Pinned chain/genesis, four-node roster, primary+witness light-client verification |
| Generic `authz` could silently give Air standing execution power | No Air signer key and no generic authz/feegrant in the baseline |

## Deliberate non-changes

- no fifth blockchain node;
- no second ledger or genesis;
- no shared writable worktree or copied SQLite/WAL;
- no new broker, Redis exposure, Agentastic socket exposure, or model keepalive;
- no Air root identity;
- no blanket transaction permission;
- no private key transfer over SSH/PEACH;
- no modification of the pure regular-expression registry.

## Residual facts that installation must discover

This portable package cannot safely guess:

- the live chain ID, genesis digest, `aend` path/digest, SDK/CometBFT versions;
- the four real RPC URLs, validator operators, voting power, and failure domains;
- the six real child IDs and current Sector 11 topology digest;
- the exact AEN publication `Msg` type URLs and field constraints;
- the exact poststate query/proof path;
- signer addresses, account numbers, sequences, fee denom/caps, and gas limits;
- whether AEN actually enabled Cosmos SDK unordered transactions;
- the current trusted light-client height/hash and trust period.

The installer binds those from live evidence. A placeholder cannot be promoted
to `LIVE_CHAIN_BOUND`.
