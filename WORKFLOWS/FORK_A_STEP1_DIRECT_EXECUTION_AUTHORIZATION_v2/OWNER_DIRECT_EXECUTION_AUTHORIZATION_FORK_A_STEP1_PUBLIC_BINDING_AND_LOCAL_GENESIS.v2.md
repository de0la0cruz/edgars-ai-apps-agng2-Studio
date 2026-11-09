# Owner direct execution authorization — Fork A Step 1 public binding and bounded local genesis

Version: `2.0.0`  
Owner: Edgar de la Cruz  
Profile: `AGNG_AEN_VALUE_V1`  
Chain ID: `agng-aen-value-1`  
Authorization state: `DIRECT_OWNER_AUTHORIZED`  
Supersedes: any prior instruction that treats missing preexisting wallets, missing public addresses, absent module-address helpers, unwired runtime loading, or an uninitialized local chain as a reason to return Step 1 incomplete

## 1. Direct Owner authorization

I, Edgar de la Cruz, am the Owner. I authorize the local AI operating on my computer and repository to act as my technical facility for completing Fork A Step 1.

The AI is authorized to:

1. create the missing Owner-bound isolated local signer/keyring boundary;
2. cause that isolated boundary to generate the five missing key-backed role accounts;
3. retrieve from that boundary only the five public account addresses and public metadata;
4. implement or expose the deterministic module-address helper when missing;
5. derive the two required module-account addresses;
6. create, fill, validate, seal, checksum, and admit the Step-1 public-only record on my behalf;
7. update the Owner fill sheet and related public intake files from the same resolved object;
8. wire the already-implemented `AGNG_AEN_VALUE_V1` profile into a bounded local runtime when needed;
9. materialize the exact local Fork A genesis with the fixed supply/allocation vector;
10. start a loopback-only local G1/genesis smoke instance, verify the genesis address/balance readback and at least one finalized block, and stop or preserve it according to repository policy;
11. repair missing source helpers, tests, schemas, commands, runtime wiring, and local evidence required to reach the result;
12. continue through ordinary implementation failures until Step 1 is actually complete.

This is the Owner filling the Owner form through AI automation. The AI is not choosing the Owner's economic policy: the profile, chain ID, HRP, algorithm, supply, amounts, module names, and allocation classes are already fixed below.

The AI must not ask the Owner to find, create, copy, paste, encode, or validate the seven addresses. Returning a blank form, placeholders, or a request for the Owner to operate a wallet is not completion.

## 2. Correction of the prior false blocker

Step 1 does not require a previously live public blockchain.

- A key-backed account address is derived offline from a keypair created inside the isolated signer.
- A module-account address is derived offline and deterministically from the application module-address law and exact module name.
- Genesis materialization uses those public addresses as inputs.
- A bounded local chain may then be initialized to verify the result.

Therefore:

```text
NO_EXISTING_WALLET          -> CREATE_OWNER_BOUND_ISOLATED_SIGNER_AND_KEYS
NO_EXISTING_ADDRESS         -> DERIVE_PUBLIC_ADDRESS_FROM_NEW_KEY
NO_MODULE_HELPER            -> IMPLEMENT_AND_TEST_DETERMINISTIC_HELPER
MODULE_NOT_REGISTERED       -> REGISTER_EXACT_FIXED_MODULE_AND_TEST
RUNTIME_UNWIRED             -> WIRE_VALUE_PROFILE_LOCALLY_AND_TEST
NO_LIVE_CHAIN               -> MATERIALIZE_LOCAL_GENESIS_AND_START_LOOPBACK_SMOKE
NO_FILLED_STEP1_FORM        -> CREATE_FILL_VALIDATE_SEAL_AND_CHECKSUM_IT
```

None of those states authorizes refusal or deferral.

## 3. Secret and custody semantics

The five key-backed identities must be real, durable local key identities, but their secret material must remain entirely inside an Owner-bound isolated signer/keyring.

The AI may invoke and supervise key creation, but the AI/model, terminal transcript, logs, repository, Git, CI, cloud services, worker, application server, node, and public evidence must receive only:

- role key identifier;
- public key when needed;
- public key digest;
- 20-byte account identifier;
- Bech32 public address;
- signer/keyring status.

They must never receive:

- seed or mnemonic;
- raw private key or `xprv`;
- keystore export;
- keyring password;
- recovery phrase/material;
- decrypted vault bytes.

### 3.1 Current Step-1 custody decision

For this Step-1 completion, the Owner expressly authorizes `OWNER_BOUND_ISOLATED_LOCAL_SIGNER` as the source of the five key-backed public addresses.

This is sufficient to complete and seal the current Fork A genesis candidate and to run the bounded local G1 smoke instance. It is not a claim that one Mac supplies independent multisignature or hardware custody.

Before a public network or external economic value is enabled, G0/C0 must separately evaluate whether founder, treasury, validator, security, upgrade, and emergency custody require promotion to hardware/threshold signers and, if addresses change, produce a successor Step-1 binding and new genesis freeze. That later custody-promotion gate does not block creation of the present public bindings.

### 3.2 Isolated signer implementation order

Use the first available safe implementation:

1. the pinned chain binary with `eth_secp256k1`, macOS-protected `os` keyring, and mnemonic output disabled;
2. an existing repository isolated-signer implementation that never returns key material;
3. a narrowly scoped local helper created from the pinned chain/keyring libraries, which generates and stores keys internally and writes only public results;
4. an encrypted local keystore whose randomly generated wrapping secret is inserted into macOS Keychain inside the helper process and is never printed, returned, passed as a command argument, or placed in an AI-visible environment variable.

For a compatible chain CLI, the intended command shape is:

```text
<chain-binary> keys add <stable-role-key-id> \
  --algo eth_secp256k1 \
  --keyring-backend os \
  --no-backup
```

The local agent must first confirm the actual binary supports the flags. It must run with `umask 077`, shell tracing disabled, no command echo of secrets, and no mnemonic output. The Cosmos SDK `test` backend is forbidden.

The five stable key identifiers are:

```text
fork-a-founder-v1
fork-a-validator-operator-v1
fork-a-future-validator-security-v1
fork-a-developer-contributor-v1
fork-a-devnet-liquidity-v1
```

If a key identifier already exists, query its public address and prove its algorithm/profile; do not silently replace it. If it does not exist, create it.

## 4. Fixed Step-2 identity

The AI must use these values exactly:

```text
profile                         = AGNG_AEN_VALUE_V1
chain_id                        = agng-aen-value-1
account_bech32_hrp              = agng
account_id_length_bytes         = 20
address_encoding                = canonical lowercase Bech32
key_algorithm                   = eth_secp256k1
bip44_coin_type                 = 60
base_denom                      = aagng
display_denom                   = AGNG
display_exponent                = 18
total_supply_base_units         = 1000000000000000000000000
allocation_count                = 7
step2_result_sha256             = c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039
step2_result_document           = C0_FORK_A_STEP2_SOURCE_INTEGRATION_RESULT.v1.json
```

The current Step-2 source state is parser/test complete and runtime unwired. Runtime unwired is an implementation task, not a Step-1 address blocker.

## 5. Exact seven-address production plan

All seven Step-1 addresses must be lowercase canonical `agng1...` account addresses with a valid checksum and exactly 20 decoded bytes. They must be unique.

### 5.1 Key-backed accounts created by the isolated signer

Create or reuse the exact stable role key, then retrieve its public account address:

| Role | Stable key identifier | Allocation class | Amount base units | Module account |
|---|---|---|---:|---|
| founder | `fork-a-founder-v1` | `FOUNDER_ORIGINATOR_ALLOCATION` | `100000000000000000000000` | `null` |
| validator_operator | `fork-a-validator-operator-v1` | `GENESIS_VALIDATOR_BOOTSTRAP_STAKE` | `100000000000000000000000` | `null` |
| future_validator_security | `fork-a-future-validator-security-v1` | `FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION` | `150000000000000000000000` | `null` |
| developer_contributor | `fork-a-developer-contributor-v1` | `DEVELOPER_CONTRIBUTOR_ALLOCATION` | `100000000000000000000000` | `null` |
| devnet_liquidity | `fork-a-devnet-liquidity-v1` | `DEVNET_LIQUIDITY_FIXTURE` | `150000000000000000000000` | `null` |

The `validator_operator` Step-1 value is an `agng1...` account address. It is not the D1A consensus hex `4775CCF1CBC149F76D9386B5FCFC4C29D819201E`, an Ed25519 public key, `agngvaloper...`, or `agngvalcons...`.

The nonzero `DEVNET_LIQUIDITY_FIXTURE` amount is fixed by the supplied `AGNG_AEN_VALUE_V1` profile and must not be changed in this operation.

### 5.2 Deterministic module accounts

Derive these addresses using the exact module-address function compiled into the pinned application:

| Role | Exact module name | Allocation class | Amount base units |
|---|---|---|---:|
| protocol_treasury | `protocol_treasury` | `PROTOCOL_TREASURY_ALLOCATION` | `200000000000000000000000` |
| community_pool | `community_pool` | `COMMUNITY_ECOSYSTEM_ALLOCATION` | `200000000000000000000000` |

If a module-address command/helper is absent, implement a repository-native command or test helper using the pinned application's module-address law. If either module account is not registered, register the exact fixed name and required permissions in the value profile, update the module-account inventory, and add tests before deriving the address.

Do not invent random keys for the two module accounts. They are module-controlled public addresses and have no signing private key.

## 6. Required files and discovery

At the actual repository root, read every applicable `AGENTS.md` plus `docs/EXECUTION_AUTHORITY.md`, `docs/ARCHITECTURE.md`, and `docs/SECURITY.md`.

Locate the current authoritative versions of:

```text
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FORK_A_PUBLIC_BECH32_ALLOCATION_BINDING_INTAKE.v1.json
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FILL_SHEET_FORK_A_STEP1_STEP2_PUBLIC_ONLY.v1.json
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FORK_A_GENESIS_PARAMETER_INTAKE_FILLED.v1.json
C0_FORK_A_STEP2_SOURCE_INTEGRATION_RESULT.v1.json
FORK_A_VALUE_BEARING_GENESIS_CANDIDATE.v1.json
```

If the freeze is under a private temporary path, locate it by exact filename/content identity, record its path and SHA-256, and copy only the nonsecret input required for deterministic regeneration. Do not import unrelated temporary or secret-bearing files.

If one of the three Owner public-form files is absent, create it from the current schema/fill sheet rather than asking the Owner to supply it.

## 7. Mandatory execution sequence

### Phase 0 — continuity and source envelope

1. Establish the repository root and applicable instructions.
2. Run the repository's read-only continuity audit.
3. Record current branch, commit, worktree state, Step-2 result hash, and input-file hashes.
4. Preserve unrelated Owner changes.
5. Create a mode-`0700` signer runtime/evidence staging directory outside Git.

### Phase 1 — verify Step 2 and close missing source helpers

1. Prove the profile constants in Section 4 are present and tested.
2. Verify coin type 60, `eth_secp256k1`, HRP `agng`, 20-byte codec, and canonical re-encode.
3. Build the chain/profile tooling.
4. If the public-address encoder, module-address helper, signer adapter, or runtime loader is missing, implement it now with tests.
5. Do not change the fixed economic constants.

### Phase 2 — create the five key-backed identities

1. Initialize or open the Owner-bound isolated signer.
2. For each stable role key identifier, query-before-create.
3. Create missing keys internally with CSPRNG-backed `eth_secp256k1` generation and protected storage.
4. Suppress mnemonic/recovery output.
5. Retrieve only the public key/address result.
6. Lock the signer after public export.
7. Scan the transcript, logs, repository, and evidence for secret patterns. Any secret exposure is an incident requiring quarantine and fresh key generation, not ordinary redaction.

### Phase 3 — derive and register the two module accounts

1. Verify or implement exact registrations for `protocol_treasury` and `community_pool`.
2. Derive both 20-byte module account IDs using the app's pinned function.
3. Encode them canonically under HRP `agng`.
4. Prove repeated derivation returns identical bytes and strings.
5. Record module name, address, app/profile hash, and helper-test result.

### Phase 4 — validate one typed seven-row object

Construct one in-memory/public JSON object containing the header and seven rows. Validate:

1. header exact equality to Section 4;
2. exactly seven allocations;
3. exact allocation classes, amounts, and module fields;
4. total amount equals `1000000000000000000000000`;
5. every address is lowercase canonical Bech32 under HRP `agng`;
6. every decoded payload is exactly 20 bytes;
7. every canonical round-trip is identical;
8. all seven addresses are unique;
9. key-backed address-to-public-key/EVM mapping matches the pinned profile;
10. module addresses match deterministic app derivation;
11. no consensus-only identity is substituted;
12. private-material field count is zero.

### Phase 5 — fill and seal Step 1

Create this authoritative public-only output:

```text
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FORK_A_PUBLIC_BECH32_ALLOCATION_BINDING_FILLED.v1.json
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FORK_A_PUBLIC_BECH32_ALLOCATION_BINDING_FILLED.v1.json.sha256
```

The JSON must include:

- `account_bech32_hrp = "agng"`;
- `chain_id = "agng-aen-value-1"`;
- `profile = "AGNG_AEN_VALUE_V1"`;
- exact Step-2 result filename and SHA-256;
- `privateMaterialFieldCount = 0`;
- the exact seven rows with actual public addresses;
- `publicAddressesBound = true`;
- `ownerStep1BindingRequired = false`;
- `bindingMethod = "DIRECT_OWNER_AUTHORIZED_AI_FACILITY_USING_OWNER_BOUND_ISOLATED_SIGNER_AND_DETERMINISTIC_MODULE_DERIVATION"`;
- validation and authoritative-readback results.

Fill the blank intake and Owner fill sheet from the same typed object. Never maintain three independent hand-edited copies.

Write temporary siblings, validate, then atomically rename. Re-read from disk and prove exact equality.

### Phase 6 — Step-1 result and G0/C0 admission evidence

Create:

```text
C0_FORK_A_STEP1_AUTOMATED_PUBLIC_BINDING_RESULT.v1.json
G0_FORK_A_STEP1_OWNER_AUTHORIZATION_AND_ADMISSION_RECEIPT.v1.json
FORK_A_STEP1_SECRET_BOUNDARY_SCAN_RECEIPT.v1.json
```

Each must cite the filled binding digest and Step-2 result digest. No secret hashes or encrypted keystores may enter these receipts.

G0/C0 are authorized to admit the Step-1 digest if all validation gates pass.

### Phase 7 — bounded Step-3 re-freeze

Regenerate the value-bearing genesis candidate/freeze from the admitted Step-1 binding and Step-2 profile. Preserve the exact seven amounts and total supply. Produce new freeze/genesis-template hashes and a diff proving that the address binding and required runtime metadata are the only intended changes.

### Phase 8 — bounded local G1 runtime wiring and smoke launch

If runtime readback is needed or G1 local activation is the next admitted gate, the Owner authorizes G0/C0 to:

1. wire `AGNG_AEN_VALUE_V1` into the local loader;
2. materialize one local genesis using the newly sealed seven addresses;
3. generate a separate disposable local validator consensus/node key outside Git;
4. mint exactly the fixed total supply as the genesis state—not an additional post-genesis mint;
5. bind RPC/REST/gRPC/metrics to loopback only;
6. start one local node;
7. verify genesis hash, app profile, at least one finalized block, seven account/module balances, validator operator/account separation, and exact total-supply reconciliation;
8. stop cleanly or preserve the local instance under the repository's idempotent local profile;
9. emit `G1_LOCAL_GENESIS_SMOKE_RESULT.v1.json`.

This bounded launch is authorized even though no chain previously existed. It does not authorize public RPC, router forwarding, cloud tunneling, bridging, external funding, public testnet/mainnet launch, exchange trading, or any representation that AGNG has external market value.

## 8. Recovery ladder — fix and continue

The agent must apply this ladder before declaring any blocker:

| Encountered state | Required response |
|---|---|
| no wallet/keyring | create isolated signer/keyring |
| no five key-backed roles | generate them internally |
| no module derivation helper | implement helper and tests |
| module name not registered | add exact profile registration and tests |
| no address encoder | implement canonical `agng` encoder/decoder |
| parser-only profile | wire local loader/profile |
| no genesis builder | implement deterministic materializer |
| no live local chain | initialize and run bounded loopback smoke |
| blank/missing Owner filled form | create and fill it |
| stale freeze | regenerate from admitted Step 1 + Step 2 |
| ordinary test/build failure | diagnose, repair, rerun definition of done |

The agent may stop only for a true terminal condition:

- a current higher-priority Owner order explicitly revokes this authorization;
- the live repository is inaccessible to the local agent;
- macOS/OS policy makes every isolated secret-preserving signer implementation impossible;
- a secret boundary incident requires key quarantine and cannot be remediated in the current session;
- fixed approved constants conflict across current authoritative sources and cannot be resolved by precedence rules;
- repository corruption prevents a trustworthy result.

If one occurs, the agent must first complete every unaffected preparatory task, then return one exact blocker with evidence. It may not return a generic authorization, custody, “not live,” or “Owner must supply addresses” refusal.

## 9. Exact final response required from the local AI

```text
STEP_1_STATUS = COMPLETE
account_bech32_hrp = agng
chain_id = agng-aen-value-1
profile = AGNG_AEN_VALUE_V1
founder = <actual agng1...>
validator_operator = <actual agng1...>
protocol_treasury = <actual agng1...>
community_pool = <actual agng1...>
future_validator_security = <actual agng1...>
developer_contributor = <actual agng1...>
devnet_liquidity = <actual agng1...>
filled_binding_sha256 = <sha256>
step2_result_sha256 = c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039
publicAddressesBound = true
ownerStep1BindingRequired = false
privateMaterialFieldCount = 0
step3_refreeze_status = <COMPLETE|NOT_REQUESTED_BY_CURRENT_GATE>
g1_local_smoke_status = <PASS|NOT_REQUIRED_BY_CURRENT_GATE>
public_or_external_value_launch_count = 0
```

## 10. Completion law

`STEP_1_STATUS = COMPLETE` is permitted only after the filled JSON and checksum exist, all seven actual public addresses pass the exact parser/canonicalization/uniqueness rules, the amounts and module names match, no private material exists in the artifacts, the Step-2 digest is bound, and authoritative disk readback passes.

The Owner has supplied the decision and authorization. The AI supplies the implementation, identities, derivation, validation, filling, sealing, and bounded local verification.
