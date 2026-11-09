# ADR-AGNG-AEN-01 — Sovereign PoS stack selection

Status: `A1_PARTIAL` — stack choice, fail-closed policy, digest-pinned base toolchain, reconciled
source identity, and generated source/base-image SBOM, license, and advisory projections are present
for local-devnet development. This is not a completed executable A1 release: the actual node
dependency closure, reproducible node binary/runtime image, reachability and license approval,
and A2 clean-checkout proof remain pending. This file's containing Git commit is the A1
policy/evidence boundary; a dirty working copy cannot advance it. Public-network use is blocked.

## Deployment-steering relationship

This ADR is read with the deployment-ratchet parent
`OpenAI_Codex_Steering_Prompt_AGNG_Three_Deployment_Live_Ratchet_and_Blockchain_Integration.v1.md`
(SHA-256 `06da620ee6e93f6f76e9ca1cf4feb8f5ea82997e2b5e64db5b81c23e5b190546`) and its later
source-grounded addendum (SHA-256
`6c52268ed086d987a544eda6b7c1b7ed9deebc7b3eb50b7d8cae23481be99d42`). The parent remains
unchanged; the addendum corrects only its named clauses. It introduces D1A as a nontransactional
bootstrap checkpoint and I1 as a nonacceptance integration canary, while reserving D2 for the full
local AEN foundation plus the exact cloud authority that has independently earned acceptance.

The resulting evidence sequence is D0 `LIVE_PROXY_UNPRIVILEGED` → D1A
`AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING` → D1
`BLOCKCHAIN_LOCAL_DEVNET_LIVE_VERIFIED_OPEN` → I1
`INTEGRATION_CANARY_DEPLOYED_AUDIT_PENDING` → D2
`FULL_APPLICATION_PREVIEW_LIVE_VERIFIED_OPEN`. D1A is not D1, I1 is not D2, and none authorizes a
public network or real value.

## Confirmed facts

The controlling architecture requires an isolated sovereign AEN proof-of-stake network and requires
UOL and OCL to remain separate private QBFT/PoA, nonfinancial domains. This ADR does not establish
that UOL, OCL, DRIL, or STARK executable implementations exist. One validator on one Mac is
`AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET`; it is not decentralized and cannot truthfully claim Byzantine
fault tolerance.

The selected upstream is Cosmos EVM `v0.7.0`, exact commit
`f4ab9a3e3fbe353468327d5cacda94b33b41ed11` and tree
`b92397783999d67d210c7577498fa4cffce9fe5b`. Three deterministic `git archive` runs produced the
trusted build-source SHA-256
`7b6d27609679749510546bdb637ea3ecfa9edf282e842ccb1bbb06c0d050d2d2`; the previously recorded
`28726510565700a2cf857c3daef6c9f9d25dfe07533661a57c39a3993ccf64de` is retained only as an
unreproduced historical packaging observation. Both upstream Go modules require Go `1.25.9`,
Cosmos SDK `v0.54.3`, CometBFT `v0.39.3`, and replace nominal
`github.com/ethereum/go-ethereum v1.16.8` with `github.com/cosmos/go-ethereum
v1.17.2-cosmos-0`. A consuming module must repeat that replacement because dependency-level Go
replacement directives are not inherited.

Cosmos EVM explicitly remains pre-1.0 while audit, stability, and benchmarking work continues. Its
reference `evmd` application enables all static precompiles and compiles IBC, `authz`, and
`feegrant`; it is a reference, not AGNG's allowlist. The repository's critical advisory history and
the exact dispositions for this pin are recorded in `stack.v0.json`.

This checkpoint proves a reviewed stack choice and configuration policy only. It does not provide a
reproducible node build, SBOM, node binary, genesis instance, validator, finalized block, proof of
stake, wallet, asset, art, DEX, UOL/OCL ledger, DRIL worker, or STARK prover/verifier. Those claims
remain gated by their real-path source, tests, commits, and runtime evidence.

## Decision

Use the pinned Cosmos SDK + CometBFT + Cosmos EVM stack for a repository-native custom AEN
application. Start with stock CometBFT mempool and sequential execution. Exclude IBC, ICS-02,
ICS-20, callbacks, bridges, `authz`, `feegrant`, dynamic token-pair registration, unsafe/admin RPC,
public peer discovery, and every precompile or message that has not passed the AEN allowlist gate.

Build in a digest-pinned container rather than depending on a host Go installation. A1 pins Go
`1.25.12-alpine3.24` for `linux/arm64/v8` and records generated base-image and upstream-source
evidence, but deliberately contains no executable composition and is not approved to build or run a
node. The A1 profile remains non-executable. A2 must introduce a separately versioned profile and
resolver that verifies the committed source, clean-tree evidence, actual dependency closure,
container/toolchain, SBOM and licenses, binary/image, effective allowlists, resolved genesis,
finalized-block and recovery receipts, actual loopback sockets, and closed attestation inventory at
point of use. No upstream test mnemonic or private key is reused.

The earliest runtime is D1A: one exact committed loopback validator may finalize empty/system
blocks while every user-transaction route, wallet, EVM transaction endpoint, precompile, and
signing client remains disabled. D1A is `AEN_CHAIN_BOOTSTRAP_DEPLOYED_AUDIT_PENDING`, never live
acceptance.

## Alternatives considered

- Existing Ethereum/L2 application token: easier commercially, but it does not meet the controlling sovereign native-gas/native-stake target.
- Custom consensus: rejected because inventing consensus is outside scope and unsafe.
- Unmodified `evmd`: rejected because its compiled modules, precompile defaults, keys, and exposure exceed the constitutional allowlist.
- Ignite-only Cosmos SDK chain with no EVM: useful as a learning prototype, but it would not satisfy the EVM-compatible target.
- Besu QBFT for AEN: rejected; QBFT is PoA and is reserved for the distinct UOL/OCL domains.

## Privacy impact

AEN receives no S0, S1, private S2, private archive, UOL, OCL, or DRIL identifier or relationship.
No anonymity relay connects to economic activity. Any future public commercial artifact is a new,
separately consented declassification with fresh AEN identifiers; that gate is not open here.

## Security impact

The custom app increases implementation burden but removes inherited authority. Network services
bind only to numeric loopback, keys/state live outside Git and synchronized roots, and one sole
profile derives every capability. Critical precompile advisories require source inspection and real
state-rollback tests before any stateful precompile is activated. The effective go-ethereum fork and
its LGPL/GPL obligations remain explicit.

## Economic impact

Only native `aagng` may supply gas, bond/delegation, validator power, slashing, rewards/issuance,
and protocol-governance authority. Test allocations carry no external value. Production supply,
percentages, issuance, vesting, and sale/distribution decisions remain unset. The upstream default
base-fee distribution does not meet AEN's required 100% base-fee burn, so user transactions remain
blocked until D1 supplies verified handler semantics without an unaudited consensus fork. This gap
does not block D1A's nontransactional first-block, restart, socket, and recovery evidence.

## Legal dependency

Local valueless engineering uses open-source dependencies. Any public network, value, sale,
liquidity, immutable public user content, custody, or rights-bearing artifact requires later legal,
tax, privacy, security, and operator review. No rights or value claim is made by this ADR.

## Operational cost

A0/A1 uses existing local compute and adds no external recurring service. A2/D1A may download
open-source container layers and Go modules but creates no recurring hosted service. A public
topology and its costs remain unselected. This ADR does not infer current cloud credits or spend;
the cloud live audit and provider dashboard are authoritative for those facts.

## Migration and rollback

A1 adds no database migration, node state, key, RPC process, route, or cloud capability. Rollback is
removal of the isolated AEN files. A2/D1A must use deterministic genesis templates, per-instance
manifests, a runtime root outside the repository and every synchronized root, atomic validator
signing-state preservation, restart/snapshot/backup/restore proof, and positive signer fencing. It
must never restore a stale signer onto two live processes.

## Unresolved choices

- Exact custom application wiring and the smallest EVM/precompile set.
- Pinned executable-composition builder/runtime image and generated node SBOM/reachability closure.
- Exactly one native EVM representation: `WERC20_INTERFACE` or audited `WAGNG_ESCROW`.
- A maintained implementation of positive, 100%-burned native base fees for included Cosmos and EVM user transactions.
- Devnet issuance, unbonding, slashing, governance, and module-account parameters.
- Future direct-STARK implementation; it remains disabled and no prover is selected.

## Narrow supersession

This ADR applies the fourth addendum's AEN-only change from reserved economic architecture to a real
local sovereign devnet and the later deployment addendum's narrow evidence sequencing. It does not
supersede Sacred Input/S0–S6, UOL/OCL/AEN separation, DRIL's noncanonical status, STARK nonclaims,
tenant boundaries, no-bridge rules, or any public/real-value owner gate.
