# AGNG Economic Network (AEN)

This directory is the isolated implementation root for the sovereign AEN workstream. The committed
A1 policy pin remains immutable and non-executable. The `A2_SOURCE_CHECKPOINT` adds a separately
versioned, evidence-blocked profile plus a transaction-disabled CometBFT `v1.0.1` node core and
native Darwin/arm64 release contract. The frozen D1A working-tree candidate is prelaunch,
non-activated, and non-authoritative: source exists for a three-executable reproducible release,
positive-only scanner closure, point-of-use A2 materialization, consumed-once activation claims,
inherited-channel supervision, fresh-root provisioning, high-resolution process identity, and
runtime-anchor monitoring. Focused source gates are green, but the complete candidate gate, clean
release commit, two authoritative builds, production scanners, runtime preparation, node start,
and live audit have not occurred. Its checked command accepts no argv and requires the source
supervisor's private inherited capsule/lifetime protocol; no closed release-evidence instance,
runtime root, validator key, listener, or finalized block exists. Selecting
`AGNG_AEN_PROFILE=local_devnet` therefore still fails before a process, socket, key read, database,
or route can be initialized.

Verify the checked manifests from the repository root:

```bash
pnpm aen:verify
pnpm --filter @agng/aen-config test
```

The only planned executable profile is a one-validator, loopback-only local network labeled exactly:

```text
DEVNET / NO EXTERNAL VALUE INTENDED
AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET
Single-operator development network — not decentralized
```

It is not a public testnet, mainnet, BFT network, decentralized network, real-value asset system,
bridge, custody service, sale, airdrop, public RPC, or cloud feature. UOL and OCL remain separate
private nonfinancial networks; no chain ID, key, state, queue, database, contract, receipt, RPC,
governance authority, backup, or call path may be shared with AEN.

## A2 and D1A activation contract

The A2 bootstrap candidate must bind the exact manifest bundle, committed source, clean release
tree, actual dependency/package closure, reproducible native node binary, resolved instance
genesis, loopback configuration, and prelaunch evidence. The first D1A composition may be a
separately versioned CometBFT-only, `CGO_ENABLED=0` bootstrap only if it proves
that Cosmos SDK, Cosmos EVM, geth, IBC, wallets, precompiles, and user-transaction clients are absent.
Its native-AGNG self-bond datum is only a genesis-bound identity commitment; it does not create a bank
balance, x/staking validator, delegation, bonded shares, spendable supply, or token-weighted voting
power. Post-run attestation must bind actual finalized empty/system blocks, literal route behavior,
loopback socket inventory, restart, backup/restore, signer fencing, and secret-scan evidence. Until
that evidence exists, the checked runtime profile remains disabled.

Runtime keys and state will live in an absolute owner-only local directory outside this repository
and outside every synchronized folder. They must never enter Git, iCloud, Dropbox, Netlify,
Supabase, the Phase 6B bridge, an AI prompt, or application logs.

Given an already canonical absolute runtime root `<R>`, D1A fixes its physical mutable paths to the
absolute locations `<R>/data`, `<R>/config/addrbook.json`, and `<R>/data/cs.wal/wal`. The bound
runtime files are exactly `<R>/config/genesis.json`, `<R>/config/node_key.json`,
`<R>/config/priv_validator_key.json`, and `<R>/data/priv_validator_state.json`; application state is
`<R>/data/aen-d1a-app-state.json`. `<R>` is notation only—the activation capsule must carry the real
canonical absolute path, with no symlink resolution, before any start.

Startup rechecks the retained runtime-root, `config`, and `data` directory identities plus the
genesis, node-key, and validator-key bytes. While the node runs, the same immutable-anchor check is
polled every 100 ms and any drift stops the node. The signing-state body is deliberately excluded
from that immutable set because the durable signer replaces it atomically. This is detection and
shutdown within one macOS effective-owner domain, not privilege separation: inherited descriptors
and their Unix peer must have the node's effective uid, so another process running as that same
owner remains inside the trusted operator boundary.

Scanner preparation and scanner execution are separate operations. Preparation assembles and
seals an owner-only, read-only capsule containing exact subject, tool, database, license, and
invocation inputs; it runs no scanner. Execution must reverify that capsule and all bindings before
invoking the four pinned tools. Raw Syft, OSV, govulncheck, and Gitleaks bytes remain in owner-private
execution state. Only path-neutral receipts, raw byte identities, and rederived positive SBOM,
license, security, and closed-scanner projections may enter committed evidence. These paths are
implemented in source but have not been run for the current release candidate.
