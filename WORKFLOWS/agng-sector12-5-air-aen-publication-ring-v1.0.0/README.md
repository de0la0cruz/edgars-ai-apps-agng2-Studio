# AGNG Sector 12.5 — Air-to-AEN public publication ring

Protocol: `AGNG-SECTOR12.5-AIR-AEN-PUBLICATION-RING/1.0.0`

This package is the narrow, WRITE_FORWARD successor to the live Mini↔Air
bridge. It corrects one obsolete boundary: because AEN is a public four-node
Cosmos/CometBFT chain, every bound Air lane may author an AEN publication and,
after exact Mini approval and signing, broadcast the immutable signed
transaction bytes to an admitted public RPC endpoint.

It does **not** give Air approval or signing custody. `MINI/A0`, `MINI/C0`, and
`MINI/G0` remain the only approvers. Signing keys remain on Mini. The Air can
only broadcast an exact `TxRaw` whose SHA-256, chain ID, proposal, root
approval, signer partition, expiry, and one-shot permit have already been
sealed.

## What becomes faster

The old path was:

```text
Air computes -> Mini counterpart imports -> Mini reauthors -> Mini root approves
-> Mini signs -> Mini broadcasts -> Mini reads back
```

The successor path is:

```text
Air authors -> Mini counterpart verifies -> Mini domain root approves once
-> Mini signs and releases exact TxRaw -> originating Air lane broadcasts once
-> Mini light-client/readback closes asynchronously
```

The second interactive broadcast approval disappears for the allowlisted AEN
publication class. Signing and broadcasting remain separate recorded facts.

## What does not change

- Mini retains the canonical local worktree, local AEN database, roots, keys,
  approval, integration, and recovery custody.
- Air never receives `AEN_ROOT_ID`, a signer key, a root key, canonical file
  write access, or authority to mutate transaction bytes.
- The Sector 11 SSH/PEACH relay remains the cross-host transport; its receipt
  still proves delivery only.
- Sector 12's regular-expression and regular-exchange registries remain
  separate. Chain publications contain commitments or explicitly public AEN
  event bytes, not private corpus by default.
- Bank, staking, governance, validator, upgrade, authz, feegrant, IBC, contract
  administration, and other non-publication messages remain outside this ring.
- WRITE_FORWARD and `UNKNOWN` quarantine remain mandatory.

## Important architectural correction

A public blockchain is a shared canonical event/state surface, not a Git
worktree or shared filesystem. Sector 12.5 removes the duplicate transaction
authorship/broadcast hop; it does not make the Air a writer to the Mini's local
files. Source changes still travel through Sector 11 refs/bundles and exact
counterpart integration.

## Read and run

Read `AGENTS_READ_FIRST.md`, then follow
`prompts/OWNER_IDENTICAL_SECTOR12_5_INSTALL_PROMPT.md`. The package validator is
dependency-free and does not sign or broadcast:

```sh
npm test
npm run verify
```

`config/chain-binding.template.json` is intentionally unbound. G0 must replace
every placeholder from current live evidence; C0 verifies message/query and
binary bindings; A0 independently audits before the status may become
`LIVE_CHAIN_BOUND`.

## Package terminals

- `SECTOR12_5_PACKAGE_VERIFIED_LIVE_SUCCESSOR_NOT_BOUND`
- `SECTOR12_5_CHAIN_AND_TOPOLOGY_BOUND`
- `SECTOR12_5_SHADOW_RING_GREEN`
- `SECTOR12_5_AIR_G0_CANARY_FINAL`
- `LIVE_AIR_PUBLICATION_RING`
- typed blocking or `UNKNOWN`/`QUARANTINED` terminal with the original evidence
  preserved
