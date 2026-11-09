# Research basis and post-live multisig decision

Research rechecked: 2026-08-11. Primary project/vendor and standards sources control.

## Chain-native encrypted software keyrings

Cosmos SDK documents persistent `file` and `pass` backends as the recommended headless choices. `file` stores an encrypted keyring in the application's configuration directory; `pass` uses GPG-encrypted files and `gpg-agent`. The same documentation says `test` is unencrypted and production-inappropriate and `memory` is ephemeral and production-inappropriate.

Source: https://docs.cosmos.network/sdk/latest/node/keyring

Decision: the fast path uses the actual AGNG binary/library's admitted encrypted software backend. It must probe the compiled binary rather than assume that a backend appearing in generic documentation is wired into AGNG. Password examples using environment variables in documentation are not adopted as the production secret-delivery design.

## Address and public-key binding

Cosmos SDK documentation explains that account addresses are derived from public keys and then Bech32 encoded, while consensus addresses use a different key/address path. It also notes that an address and a public key are distinct and that the public key may not be visible on-chain before the first signature.

Sources:

- https://docs.cosmos.network/sdk/latest/guides/reference/bech32
- https://docs.cosmos.network/sdk/latest/learn/concepts/accounts

Decision: every challenge row binds an exact compressed public key, but AGNG's own registered `eth_secp256k1` codec must prove the public-key/address mapping. A generic secp256k1 derivation is not substituted for the application codec.

## Transaction replay binding

Cosmos SDK's transaction model signs deterministic `SignDoc` bytes containing body, auth info (including signer sequence), chain ID, and account number. These fields are central to cross-chain and sequence replay protection.

Source: https://docs.cosmos.network/sdk/latest/learn/concepts/encoding

Decision: any production signing intent binds exact sign bytes, chain ID, account number, sequence, fee, expiry, policy digest, and idempotency key. Challenge signatures use a separate domain and are explicitly non-transaction bytes.

## True Cosmos multisig

The official multisig guide describes a multisig account as a public key composed from multiple member public keys with a threshold; transactions require the threshold of ordered member signatures before broadcast.

Source: https://docs.cosmos.network/sdk/v0.47/user/run-node/multisig-guide

Cosmos SDK ADR-028 records distinct address derivation for simple and multisig public keys, including legacy amino multisig addresses. A threshold/public-key composition therefore does not preserve an existing single-key address.

Source: https://docs.cosmos.network/sdk/v0.53/build/architecture/adr-028-public-key-addresses

Decision: policy approvals surrounding a single chain key are not multisig. True multisig requires a chain-recognized threshold public key and produces a new account identity. AGNG must prove actual `eth_secp256k1` multisig compatibility, registered codecs, sign mode, ante verification, and non-broadcast threshold fixture before migration.

## Post-live migration distinction

Genesis bindings describe initial state. After a chain is live, changing a Step-1/Step-3/Step-4 record does not mutate already-committed balances. A true multisig successor must additionally use admitted on-chain transactions/state migration or a successor-chain cutover, with authoritative balance/stake/supply readbacks and rollback.

This conclusion follows from the account/address and transaction-state model above; it is an architectural inference, not a quotation from a single source.

## Software key-management risk

NIST SP 800-57 Part 1 Rev. 5 provides general key-management guidance covering key protection, access control, identity authentication, inventory, backup, recovery, compromise, metadata, and lifecycle management.

Source: https://csrc.nist.gov/pubs/sp/800/57/pt1/r5/final

Decision: the package requires encrypted storage, access isolation, inventories, public challenge proof, recovery testing, compromise/drift states, revocation/freeze, and evidence. These controls reduce risk but do not create hardware isolation or independent physical fault domains.

