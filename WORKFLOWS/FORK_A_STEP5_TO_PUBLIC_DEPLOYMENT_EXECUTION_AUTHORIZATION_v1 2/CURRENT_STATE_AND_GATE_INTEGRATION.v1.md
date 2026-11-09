# Current state and gate integration — 2026-08-11

This record incorporates the Owner's latest read-only briefing. The executing AI must reverify each cited local artifact and digest; it must not treat this prose as a substitute for local bytes.

## Admitted current facts

### Step 1

Current state: complete at approximately 11:57 local time.

- chain `agng-aen-value-1`;
- HRP `agng`;
- `eth_secp256k1`, BIP44 coin type `60`;
- seven real, unique, valid 20-byte Bech32 addresses;
- module derivations match the application;
- genesis parser pass;
- allocation sum exactly `1000000000000000000000000` base units; and
- zero private material in the public binding record.

Required executor action: find and hash the exact completed Step-1 record. Do not rerun address generation unless a production-custody supersession becomes necessary.

### Step 2

Current state: source profile implemented at approximately 10:26 local time.

- four files under `aen/node/app` and `aen/manifests`;
- `gofmt` pass;
- value-profile tests pass;
- full `./app` package pass;
- manifest inventory `15` pass;
- strict public-only Bech32 and closed seven-class allocation set;
- domain-separated genesis hashing; and
- D1A parser deliberately rejects this profile.

The Step-2 result predates Step 1 and says `step1_owner_hrp_and_seven_public_addresses_bound: false`. That statement is historically accurate for the Step-2 issuance time but stale as a current-status predicate.

Required executor action: never edit the sealed Step-2 result. Create a successor reconciliation receipt that binds:

```text
original Step-2 result digest
completed Step-1 binding digest and completion time
historical predicate value = false at Step-2 issuance
current effective predicate value = true after Step-1 completion
Step-2 source semantics unchanged
```

Step 3 must consume the original Step-2 source receipt plus this exact successor status receipt.

## Gates still red

```text
value_profile_runtime_loader_admitted_and_wired = false
new_value_genesis_frozen_and_owner_accepted = false
fenced_runtime_cutover_order_admitted = false
install/start/sign/broadcast/cutover = false
runtime_effect_count = 0
GATE_C = false
GATE_R = false
```

This deployment authorization does not relabel them. It authorizes the exact work and receipts required to make them green in causal order.

## Full-suite red

`processprobe.TestDarwinRealMachOProcessExecutableMatchesRetainedVnodeAndBytes` reproducibly fails with `AEN D1A process not found`.

Although outside the four Step-2 source files, it remains part of the required Step-3 full-suite truth condition. Required action: implement a deterministic retained-process fixture or controlled D1A harness and prove the real assertion. A blanket skip, exclusion, or “unrelated” waiver cannot support Step-3 or deployment green.

## Custody and validator limitation

Current key-backed allocation keys are in `OWNER_BOUND_ISOLATED_LOCAL_SIGNER` under Application Support.

```text
independent_multisig_or_hardware_claim = false
BFT_FAULT_TOLERANCE = 0
PUBLIC_MULTIUSER_MUTATION_GREEN = false
REAL_VALUE_PRODUCTION_GREEN = false
```

This is acceptable for Step 1 and local G1. It is not sufficient for the public canary or public multiuser value mutation.

The deployment path therefore has two distinct milestones:

1. `PUBLIC_READ_ONLY_PILOT_GREEN` — public Netlify/Supabase application may show authenticated application data and authoritative chain status while value-intent submission and broadcast remain disabled.
2. `FORK_A_PUBLIC_DEPLOYMENT_GREEN` — requires production custody and the exact admitted validator-independence/fault-tolerance gate before enabling public mutation and executing the canary.

If production custody requires new public account addresses, it must supersede Step 1 before the production genesis is frozen; the AI must rerun the Step-1 validation, Step-3 freeze, and Step-4 exact acceptance. It may not import or copy local hot-key material into a purported hardware/multisig claim.

For a Byzantine-fault-tolerant validator set, the AI must follow the admitted local §B9 law. It must not count multiple processes or VMs on one host/credential boundary as independent validators. If the local law requires tolerance of one Byzantine validator, a conventional `3f+1` topology requires four independently controlled validators. External operators, hosts, keys, or paid resources are true external dependencies and must be admitted rather than fabricated.

## Host and capability gates

V3 remains `READY_DRAFT_NOT_ACTIVE_AWAITING_HERMETIC_HOST` and requires sustained load below `4.0`; the reported load was `50.03 / 29.40 / 21.41`. Deployment must not start resource-intensive build/node/provider phases while that host gate is red. The AI may diagnose and reduce only in-scope load, wait, and remeasure; it may not kill unrelated Owner work.

Netlify capability containment is partial:

- project-local `netlify` and `ntl` are quarantine stubs exiting `126`;
- global `/opt/homebrew/bin/netlify` and `ntl` remain live links to Netlify CLI `27.1.0`;
- string-deny rules currently prevent invocation;
- managed deny source, network egress denial, and credential count were not independently proven; and
- Branch A is not green.

Deployment must create an exact, time-bounded `NETLIFY_DEPLOY_CAPABILITY_ACTIVATION` bound to this Owner authorization, deployment ID, CLI hash/version, target site, permitted commands, network destinations, credentials store, and expiry. It must use the admitted capability path—not bypass the deny with a renamed binary or raw API call—and re-quarantine the capability after deployment. The global live CLI must not be used merely because it exists.

Event A remains unconsumed and Event B available. Neither may be consumed speculatively. The executing AI must identify the exact gate/event semantics from G0's admitted records and consume only the event selected by the resulting deployment capability transaction.

## Source lineage

Step-2 work was bound to head OID prefix `eef8a3c`, with chain files under `aen/` disjoint from `apps/cloud-web`. The executing AI must resolve and hash the full OID, verify the current tree, and preserve the no-collision relationship. A prefix or this prose is not an executable source fence.

## Consequence for the critical path

The fastest truthful order is now:

```text
Step-1/Step-2 successor status reconciliation
  -> hermetic host + processprobe green
  -> Step-3 runtime implementation and local executable freeze
  -> production-custody and validator-independence decision/implementation
  -> if identities changed: Step-1 supersession + Step-3 re-freeze
  -> exact Step-4 acceptance
  -> read-only public pilot
  -> custody/validator gate green
  -> mutation capability activation
  -> exact canary
  -> full public deployment green
```
