# AEN D1A node core

This module is the repository-native, CometBFT-only core for the D1A bootstrap composition. It is
not a transactional chain and it does not launch itself.

The module's direct chain-framework dependencies are CometBFT `v1.0.1` and its split API module
`v1.0.0`; its only other direct module is `golang.org/x/sys` `v0.46.0` for same-UID Unix peer
credentials. The reviewed selected graph also fixes `golang.org/x/crypto` at `v0.53.0`,
`golang.org/x/net` at `v0.55.0`, and `google.golang.org/grpc` at `v1.79.3`. It deliberately does not
import Cosmos SDK, Cosmos EVM, geth, IBC, libp2p, QUIC, Pion, a wallet, a precompile, or a
transaction client. It is compatible with `CGO_ENABLED=0`.

The ABCI++ application:

- implements all 14 methods in the CometBFT `v1.0.1` `abci.Application` interface;
- strictly decodes a closed D1A genesis application state and binds its
  `NATIVE_AGNG_SELF_BOND_IDENTITY_COMMITMENT_ONLY` to exactly one power-1 Ed25519 consensus
  validator while asserting that no bank balance, staking validator, delegation, token-weighted
  power, or spendable supply exists;
- stages only an empty block's height and deterministic application hash in memory;
- persists that state only during `Commit`, using a same-directory write, file sync, atomic rename,
  and directory sync;
- returns the durable height and hash from `Info` after restart;
- returns a non-zero code from `CheckTx`, proposes no transactions, rejects any
  transaction-bearing proposal, and fails closed if transactions nevertheless reach
  `FinalizeBlock`;
- provides no custom transaction, signing, wallet, or precompile API; and
- disables state-sync snapshots and application queries.

The internal loopback-config constructor creates the narrow CometBFT configuration: RPC `127.0.0.1:27657`, P2P
`127.0.0.1:27656`,
no peers or peer exchange, no external signer socket, no public or privileged gRPC service, no
metrics listener, a null transaction indexer, frozen `v0` block sync, conservative storage/pruning,
empty-block production, and the CometBFT `nop` mempool. Built-in CometBFT transaction RPC route
names remain present; the application boundary rejects their transaction payloads. The runtime uses
Pebble and is a new identity: no earlier GoLevelDB runtime directory may be reused silently.

The private runtime binder is the only runtime-input bridge. It opens the operator's four exact,
pre-existing private files without following links; verifies their expected SHA-256 digests,
ownership, modes, link counts, stable identities, paths, and closed JSON inventories; and binds the
genesis validator, validator keypair, node key, and signing state into a sealed one-use value. A
standard indented CometBFT `GenesisDoc.SaveAs` file is accepted after strict semantic validation;
the application state is normalized to canonical JSON before its identity hash is calculated.
This module never generates, resets, or falls back for a key or authority file.

The private in-process runner accepts only that sealed binding and the operator's live signing lease. It
rechecks the bound files immediately before construction, builds the exact application and frozen
loopback configuration internally, and fixes the genesis provider, node key, validator, database
provider, application-state path, metrics provider, and no-op logger. Callers cannot inject an
alternate application or CometBFT dependency. The file validator persists its last-sign state at
the bound path, while the operator lease must hold authority atomically through every consensus
public-key read and protocol-bound vote/proposal signature; vote extensions and arbitrary-byte
signing are rejected, and revocation closes the node. The runtime root and signing-state path
therefore remain private operator-owned mutable state and must stay inside the operator's positive
activation fence for the node's full lifetime.

`RunFromInheritedOperator` is the sole exported start path. The checked-in `cmd/aend` rejects argv
and consumes only the fixed descriptor-3 duplex control channel, descriptor-4 lifetime channel,
and descriptor-6 duplex stopped-evidence/acknowledgment channel.
The capsule must carry the same domain-separated, framed SHA-256 fingerprint of the exact 32-byte
Ed25519 consensus public key used by the TypeScript lease registry and the Go genesis commitment;
the runtime binder rederives it from the bound validator key before start. The channel performs a
per-operation begin/end exchange around public-key access and each signature, and supervisor loss
cancels the node. Compatible TypeScript supervisor, provisioner, and Darwin process-probe source now
exists, but it remains a frozen uncommitted candidate without complete validation, authoritative
release evidence, runtime receipts, or activation authority. This real entrypoint therefore remains
unusable rather than self-authorizing or falling back to pathname/argument authority.

The Darwin probe uses `PROC_PIDTBSDINFO` for same-UID sibling process identity and a bounded
`PROC_PIDPATHINFO`/no-follow vnode inspection for the executable. Its executable receipt is canonical,
path-free, digest-bound, and nonauthorizing. The operator accepts identical receipts both before and
after nonce consumption, sends the inherited capsule while the owner-private launch paths remain
available, and treats the first authenticated `BEGIN` as proof that the exact child parsed the
capsule and initialized its runtime. It then removes both exact launch paths before signer authority
or a `GRANTED` response can exist. This proves two exact identity gates plus one protocol readiness
gate, not continuous identity or same-UID adversary exclusion.

This module alone is not an A2 attestation and must not enable `AGNG_AEN_PROFILE=local_devnet`.
