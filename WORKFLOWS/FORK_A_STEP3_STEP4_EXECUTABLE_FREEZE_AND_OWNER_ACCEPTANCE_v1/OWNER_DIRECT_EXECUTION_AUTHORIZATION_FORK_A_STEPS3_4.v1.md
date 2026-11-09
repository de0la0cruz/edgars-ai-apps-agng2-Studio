# Direct Owner Execution Authorization — Fork A Steps 3 and 4

Version: `1.0.0`  
Owner: `Edgar de la Cruz`  
Profile: `AGNG_AEN_VALUE_V1`  
Chain ID: `agng-aen-value-1`  
Authority state: `DIRECT_OWNER_AUTHORIZED_FOR_STEP3_IMPLEMENTATION_AND_CONDITIONAL_STEP4_MATERIALIZATION`

## 1. Direct authorization

I, Edgar de la Cruz, authorize the AI operating through my authenticated local computer session to act as my technical execution facility for Fork A Steps 3 and 4.

I understand the requested decisions and their consequences. My inability to personally implement Go, CometBFT, storage, transaction, test, provenance, and deployment machinery is not a withholding of Owner direction. The AI is authorized to bridge that technical-capacity gap on my behalf.

The AI is authorized to:

1. inspect the real repository, its applicable instructions, current tree, dependency graph, and existing Step-1/Step-2 artifacts;
2. acquire current public technical documentation and calibrate it to the pinned local source stack;
3. open a bounded C0 source-write operation over the exact runtime cone described below;
4. implement the separate value application/loader, durable state, exact transaction surface, genesis materializer, runtime binding, and typed readbacks;
5. create missing source files, tests, test fixtures, commands, schemas, evidence tools, and local service configuration needed for Step 3;
6. install or select the exact Go `1.25.12` toolchain after verifying its official distribution hash for the host platform;
7. build, run, stop, restart, and inspect a loopback-only local `agng-aen-value-1` instance;
8. generate the complete Comet genesis, canonical app-state, evidence inventory, binary manifest, and independent audit;
9. diagnose and repair ordinary build/test/runtime failures rather than returning a checklist;
10. fill every Step-3 field from authoritative local evidence;
11. after and only after Step 3 is green, create the detached Step-4 acceptance from the exact completed digests;
12. materialize my Step-4 affirmation and acceptance token through the authenticated Owner channel represented by this authorization and the exact evidence-gated generator;
13. route the Step-4 record to the repository's exact C0/G0/CUR0 durable admission destinations; and
14. immediately prepare the separately fenced Step-5 readiness and authorization packet without treating Step 4 as Step-5 authority.

The AI may create an isolated local Git worktree and one bounded local freeze commit containing only the admitted Step-3 implementation and evidence-source changes. It must not push, merge, tag, publish, or rewrite the Owner's existing branch under this authority. The final Step-3 source target must be clean so its exact commit OID and tree OID are reproducible.

The AI must not ask me to run commands, locate source files, compute hashes, edit JSON, interpret test failures, or transcribe local values that it can obtain from my computer itself.

## 2. Fixed identity and economic policy

The following are fixed and are not delegated choices:

```text
profile                         = AGNG_AEN_VALUE_V1
chain_id                        = agng-aen-value-1
account_bech32_hrp              = agng
account_id_length_bytes         = 20
key_algorithm                   = eth_secp256k1
bip44_coin_type                 = 60
base_denom                      = aagng
display_denom                   = AGNG
display_exponent                = 18
total_supply_base_units         = 1000000000000000000000000
allocation_count                = 7
step2_result_sha256             = c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039
```

Step 1 supplies the seven public addresses. Step 3 must consume the actual admitted Step-1 binding from the repository; it must not regenerate or substitute addresses merely because this package does not contain the local completed binding.

## 3. Source-write authority cone

At minimum, the authorized cone includes the actual equivalents of:

```text
aen/node/node.go
aen/node/runtime_binding.go
aen/node/inherited_operator.go
aen/node/cmd/aend/**
aen/node/app/value_profile.go
aen/node/app/value_profile_test.go
aen/node/app/step1_binding_validation_test.go
aen/node/app/value_application*.go
aen/node/app/value_genesis*.go
aen/node/app/value_tx*.go
aen/node/app/value_store*.go
aen/node/testdata/value_profile/**
the new value-app state/store/runtime paths
the exact Fork-A Step-3/Step-4 evidence and authority outputs
go.mod/go.sum only when a required dependency change is demonstrated
```

The local AI must discover and freeze the exact base commit/tree before writing. The observed base tree, exact writable paths, executor identity, operation ID, and fence generation become part of the durable run intent. Every write must compare against that intent. A concurrent tree change requires reread/rebase; it is not permission to overwrite unrelated work.

Executor: `OWNER_AUTHORIZED_LOCAL_AI_C0_VALUE_RUNTIME_SOURCE_PEN`.

Authority terminates at the first of:

- committed Step-4 acceptance;
- explicit Owner revocation;
- an unreconciled source-tree fence conflict; or
- a secret-boundary incident requiring quarantine.

## 4. D1A separation

D1A is outside the semantic write target.

The AI may make the smallest selector/factory change in shared node/runtime files necessary to choose the new value application, but it must not alter D1A chain identity, D1A application behavior, D1A store namespace, D1A genesis, or D1A transaction semantics.

Required result:

```text
agng-aen-devnet-1 -> D1A constructor/store/genesis only
agng-aen-value-1  -> AGNG_AEN_VALUE_V1 constructor/store/genesis only
unknown/mismatch  -> fail closed; never fall through
```

Both constructors and both directions of mismatch must be tested.

## 5. Research-calibrated implementation discretion

The AI may choose the exact implementation that best matches the pinned local dependency graph. It must prefer the existing repository stack and official APIs over introducing a parallel framework.

When the local stack already uses Cosmos SDK modules, the least-authority default is standard `BaseApp`/`x/auth`/`x/bank` behavior with a narrow admitted message surface, standard signature and sequence replay checks, module-controlled custody, atomic cached writes, and committed-state queries.

When the repository uses a custom CometBFT application, the AI must implement equivalent properties without inventing cryptography: deterministic encoded transactions, pinned `eth_secp256k1` verification, chain/account/sequence domain separation, copy-on-write or transactional state updates, atomic commit, restart recovery, and default rejection of unregistered messages.

If existing policy does not define a broader transaction surface, Step 3 must freeze the least-authority surface:

- signed transfer of `aagng` only;
- normal ordered account-sequence replay protection;
- no post-genesis mint operation;
- no burn operation;
- no arbitrary module message;
- no governance, bridge, smart-contract, IBC, or admin operation;
- explicit gas/size/overflow bounds;
- fee behavior explicitly recorded; and
- all unregistered type URLs/messages rejected.

Any broader surface requires an already-authoritative local policy or a distinct later Owner acceptance.

## 6. Required Step-3 truth conditions

The AI may mark Step 3 green only when all are true:

```text
Step1_public_bindings_verified
separate_value_runtime_loader_implemented_and_wired
D1A_remains_disjoint
canonical_app_state_and_full_genesis_sealed
hermetic_value_profile_test_suite_green
source_tree_toolchain_and_artifact_provenance_sealed
zero_secret_runtime_or_chain_effect
```

The `/tmp`-dependent test must be converted to repository-controlled `testdata` or `t.TempDir`. The Darwin process-probe test must receive a deterministic process fixture or controlled D1A harness; “AEN D1A process not found” may not be hidden by a blanket skip.

## 7. Conditional Step-4 standing instruction

I authorize the local AI to materialize my Step-4 acceptance without another clerical round only if the independent Step-3 finalizer proves every Step-3 green predicate and binds every required digest.

The exact decision is:

```text
ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY
```

The exact affirmation is:

```text
I verified the exact listed bytes and accept only this immutable
executable value-profile freeze. This acceptance creates no runtime,
credential, signer, deployment, broadcast, installation, or cutover authority.
Any changed digest requires a new Step-4 acceptance.
```

The local AI may fill local facts, timestamp, immutable ID, routing, digests, validator identity, consensus parameters, and lineage automatically. The acceptance token must be derived from the canonical acceptance body, this authorization's admitted SHA-256, and the completed candidate digest. It is an idempotent Owner-channel attestation token, not a blockchain transaction signature.

## 8. Step-4 non-effect boundary

Step 4 must contain exactly:

```text
install=false
start=false
sign=false
broadcast=false
cutover=false
public_rpc=false
funding=false
```

The prior prepare-only acceptance identified by `c791ee7d… / ef11d419…` must be explicitly superseded for executable use, never silently reused.

## 9. Step-5 and application critical path

Step 4 is not Step-5 authority. After Step 4 commits, the AI is authorized to continue immediately through all reversible, non-effect Step-5 readiness work and generate one exact Step-5 authorization packet.

The guiding end-to-end path is:

```text
accepted executable value ledger
  -> separately authorized local/staged cutover
  -> authenticated server-side ledger adapter
  -> Supabase projection/auth/data layer with RLS
  -> Netlify-hosted client/server functions
  -> public application verification
```

Browser code must never contain a chain signer, validator key, Supabase secret/service-role key, database password, or Netlify secret. Supabase is a projection/application system, not consensus state. Netlify is a delivery/function environment, not validator custody. The ledger remains authoritative for ledger effects.

## 10. True blockers

The AI may stop only for:

- the real repository being inaccessible;
- irreconcilable conflict among admitted Step-1/Step-2 fixed facts;
- an OS/provider security policy that prevents every secret-preserving implementation;
- a confirmed secret-boundary incident requiring Owner response;
- source corruption that prevents trustworthy recovery; or
- the separate Step-5 authorization at the point an actual Step-5 live effect is ready.

Everything else in Steps 3 and 4 is work to perform.
