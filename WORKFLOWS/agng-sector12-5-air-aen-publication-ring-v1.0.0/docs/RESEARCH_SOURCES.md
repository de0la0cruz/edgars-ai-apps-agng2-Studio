# Primary research sources

Verified on 2026-08-25. Installation must bind the versions actually running
on AEN rather than assuming the documentation version.

## Cosmos SDK transaction construction and lifecycle

- Generating, signing, encoding, and broadcasting transactions:
  <https://docs.cosmos.network/sdk/v0.53/user/run-node/txs>
- Transaction anatomy, `TxBody`, `AuthInfo`, `SignDoc`, and `TxRaw`:
  <https://docs.cosmos.network/sdk/v0.53/learn/advanced/transactions>
- Current protobuf/signing concepts:
  <https://docs.cosmos.network/sdk/latest/learn/concepts/encoding>
- `CheckTx`, block execution, `FinalizeBlock`, and `Commit` lifecycle:
  <https://docs.cosmos.network/sdk/v0.53/learn/beginner/tx-lifecycle>
- Ordered account sequences and replay protection:
  <https://docs.cosmos.network/sdk/latest/learn/concepts/accounts>
- Optional unordered transaction design:
  <https://docs.cosmos.network/sdk/v0.53/build/architecture/adr-070-unordered-account>
- v0.53 opt-in wiring for unordered transactions:
  <https://docs.cosmos.network/sdk/v0.53/build/migrations/upgrade-guide>

## Keys and delegation

- Cosmos SDK keyring backends and macOS Keychain `os` backend:
  <https://docs.cosmos.network/sdk/latest/node/keyring>
- Auth versus authz and transaction authentication:
  <https://docs.cosmos.network/sdk/v0.53/build/modules/auth/auth>
- `x/authz`; GenericAuthorization is unrestricted for its selected message
  type URL:
  <https://docs.cosmos.network/sdk/v0.53/build/architecture/adr-030-authz-module>
- Fee allowances:
  <https://docs.cosmos.network/sdk/v0.53/build/architecture/adr-029-fee-grant-module>

## CometBFT consensus and proof

- CometBFT consensus and +2/3 precommit/commit behavior:
  <https://docs.cometbft.com/v0.38/spec/consensus/consensus>
- CometBFT light client, trusted height/hash, primary and witnesses:
  <https://docs.cometbft.com/main/core/light-client>
- RPC surface including transaction broadcast/query:
  <https://docs.cometbft.com/v0.38/spec/rpc/>
- WebSocket subscriptions as observation, not sole proof:
  <https://docs.cometbft.com/v0.38/core/subscription>
- Cosmos Stack security/maintenance families and EOL notices:
  <https://docs.cosmos.network/sdk/v0.53/security/security-policy>

## Conclusions drawn

1. Air can broadcast signed bytes through REST, gRPC, or CometBFT RPC without a
   signing key.
2. The signature fixes the transaction content; the Air cannot alter an
   approved transaction while retaining validity.
3. `BROADCAST_MODE_SYNC` proves only `CheckTx`, not block execution or commit.
4. Ordered account sequences create a real concurrency bottleneck; signer
   partitioning is the portable solution. Unordered transactions are useful
   only if explicitly enabled by the AEN application.
5. A light client with witnesses is stronger than trusting matching JSON from
   one or two public RPC endpoints.
6. Generic authz would broaden Air authority and is unnecessary for the
   post-sign broadcast pattern.
