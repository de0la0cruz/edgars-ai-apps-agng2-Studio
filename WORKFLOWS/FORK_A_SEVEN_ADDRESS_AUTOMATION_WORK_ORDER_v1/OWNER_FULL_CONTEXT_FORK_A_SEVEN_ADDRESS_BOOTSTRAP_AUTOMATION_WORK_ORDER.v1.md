# Owner full-context Fork A seven-address bootstrap automation work order

Version: `1.0.0`  
Owner: Edgar de la Cruz  
Target chain identity: `agng-aen-value-1`  
Status: `OWNER_AUTHORIZED_LOCAL_PREPARATION_WORK_ORDER__NOT_A_TRANSACTION_OR_LIVE_NETWORK_LAUNCH`  
Execution target: an AI coding agent operating locally at the actual AG:NG repository root on the Owner's Mac

## 1. Owner directive and required outcome

The Owner authorizes the local AI agent to perform the technical work needed to create or derive, validate, and publicly bind the following seven account addresses without asking the Owner to search for, copy, transcribe, or paste them manually:

1. `founder`
2. `validator_operator`
3. `protocol_treasury`
4. `community_pool`
5. `future_validator_security`
6. `developer_contributor`
7. `devnet_liquidity`

The AI must also resolve or create the Step-2 spendable application profile that determines the account Bech32 HRP, address codec, public-key algorithm, BIP-44 coin type/path, and module-account derivation rules. It must then fill and validate the Step-1 public-only forms, produce a public receipt, and report the seven public addresses and HRP.

The Owner is not required to perform repository work, wallet-address transcription, JSON editing, address conversion, hashing, or cross-file reconciliation.

## 2. Fixed inputs

The local agent must locate and use the current authoritative copies of these files, even if their repository-relative paths have moved:

```text
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FORK_A_PUBLIC_BECH32_ALLOCATION_BINDING_INTAKE.v1.json
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FILL_SHEET_FORK_A_STEP1_STEP2_PUBLIC_ONLY.v1.json
docs/operations/continuity/authority/c0-v2-20260809/OWNER_FORK_A_GENESIS_PARAMETER_INTAKE_FILLED.v1.json
FORK_A_VALUE_BEARING_GENESIS_CANDIDATE.v1.json
```

The freeze may currently be under a temporary path. The agent must discover it by exact filename and content identity, copy only the public freeze/input into a repository-controlled work area if policy allows, and record the original path and SHA-256. It must never import a secret-bearing temporary directory wholesale.

The allocation-class mapping is fixed:

| Role | Allocation class | Default account kind |
|---|---|---|
| `founder` | `FOUNDER_ORIGINATOR_ALLOCATION` | key-backed account |
| `validator_operator` | `GENESIS_VALIDATOR_BOOTSTRAP_STAKE` | key-backed operator account; never the consensus address/key |
| `protocol_treasury` | `PROTOCOL_TREASURY_ALLOCATION` | registered module account if the app defines it; otherwise admitted threshold treasury signer |
| `community_pool` | `COMMUNITY_ECOSYSTEM_ALLOCATION` | registered community/distribution/protocol-pool module account selected by actual app wiring |
| `future_validator_security` | `FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION` | distinct key-backed or admitted threshold account |
| `developer_contributor` | `DEVELOPER_CONTRIBUTOR_ALLOCATION` | distinct key-backed account |
| `devnet_liquidity` | `DEVNET_LIQUIDITY_FIXTURE` | distinct disposable fixture account; allocation must be zero in a value-bearing profile unless an exact Owner-approved value-bearing policy says otherwise |

## 3. Non-negotiable custody boundary

Owner authorization permits automation; it does not convert an AI process into a wallet custodian.

The AI, terminal transcript, model context, repository, Git history, logs, CI, Dropbox, cloud services, application server, worker, and node process must never receive or persist any seed phrase, mnemonic, raw private key, key export, keyring password, hardware-wallet recovery material, or decrypted keystore bytes.

The local agent must implement or use an isolated signer/key-initializer boundary that:

- generates or imports key material internally;
- stores it only in an approved macOS Keychain-backed keyring, a narrowly reviewed encrypted local keystore, or an external/hardware signer;
- exposes only public address, public key where necessary, key identifier, lock/status, and bounded signing-request interfaces;
- never exposes a secret-return or key-export API to the AI;
- runs with `umask 077`, shell tracing disabled, and secret redaction enabled;
- never uses the Cosmos SDK `test` keyring backend for operational or value-bearing keys;
- never puts one validator consensus key on two live signer processes.

### 3.1 Two execution lanes

The agent must select exactly one lane from facts, not convenience.

#### Lane A — `UNATTENDED_NONVALUE_FIXTURE`

Use only when every relevant file and profile is explicitly `DEVNET`, `TEST_ONLY`, `NO_EXTERNAL_VALUE_INTENDED`, loopback-only, and disposable.

The isolated initializer may create missing role-separated keys without manual transcription. If the pinned chain CLI supports it, the preferred local command shape is:

```text
<chain-binary> keys add <role-key-name> \
  --algo eth_secp256k1 \
  --keyring-backend os \
  --no-backup
```

Before use, the agent must confirm the actual binary's help output supports all selected flags and that `os` resolves to the Mac's protected keyring. The mnemonic-suppressing flag is mandatory. Output capture must contain public data only.

This lane may generate all required key-backed fixture accounts and derive module accounts. It may fill the public forms. It may not represent those addresses as suitable for public testnet, mainnet, real value, or durable Owner custody.

#### Lane B — `VALUE_BEARING_ISOLATED_CUSTODY`

This lane is mandatory when the candidate/profile is value-bearing, production-like, public, non-disposable, or intended to receive real economic allocation.

The AI performs all repository, profile, derivation, validation, and form-filling work, but the public keys/addresses for key-backed value-bearing roles must come from an isolated hardware wallet, audited external signer, or admitted threshold signer policy. Direct Owner or signer-device confirmation may be required by the device/OS. The AI may open and explain that bounded request, but it may not approve it, bypass it, capture recovery words, create a software substitute, or degrade a threshold role to one key on one Mac.

For a value-bearing profile:

- founder, treasury, upgrade, emergency, validator-operator, future-security, and deployment custody must obey their admitted signer/threshold policies;
- `protocol_treasury` must be a registered module account or a real threshold treasury address, never an unattended single hot key presented as a treasury;
- `community_pool` must be the exact registered module-account address selected from app wiring;
- independent signers cannot be simulated by multiple keys held by the same AI, Mac, password manager, or cloud account;
- `DEVNET_LIQUIDITY_FIXTURE` must have zero value unless a separate exact Owner-approved value-bearing allocation law explicitly permits otherwise.

If required value-bearing signer infrastructure does not exist, the agent must still complete every preparatory task and emit `BLOCKED_AT_ISOLATED_CUSTODY_CREATION`, naming each missing signer role and the exact bounded ceremony required. It must not ask the Owner to do clerical repository work.

## 4. Step-2 profile resolution

The agent must determine the profile before creating or accepting addresses.

### 4.1 Discovery order

1. Read repository `AGENTS.md` and all applicable nested instructions.
2. Read `docs/EXECUTION_AUTHORITY.md`, `docs/ARCHITECTURE.md`, and `docs/SECURITY.md` before changing trust boundaries.
3. Locate the Fork A Step-1/Step-2 files and freeze by exact filename and content.
4. Inspect the actual app initialization, Bech32 codec configuration, keyring algorithms, network identity manifest, native asset manifest, loader registry, genesis builder, module-account permission map, and pinned Cosmos SDK/Cosmos EVM versions.
5. Search for all account-prefix setters, address codecs, coin-type setters, HD paths, `eth_secp256k1` registration, EVM-to-Bech32 conversion, and module-address constructors.
6. Produce a machine-readable discovery receipt before mutation.

### 4.2 Existing compatible profile

Adopt an existing profile only if all of the following are exact and mutually consistent:

- Cosmos chain ID: `agng-aen-value-1`;
- one account HRP and corresponding validator/consensus prefixes;
- BIP-44 coin type `60`;
- key algorithm `eth_secp256k1`;
- EVM/Cosmos address parity and 20-byte account address codec;
- path family `m/44'/60'/0'/0/<index>` or an exact reviewed equivalent required by the pinned stack;
- exact native-denom and decimals already approved for Fork A;
- loader/profile enabled for the intended local operation but not silently exposed publicly;
- module-account names and permissions registered in the actual application.

Any conflict is a stop condition. Do not re-encode an existing key under a different derivation law.

### 4.3 No existing profile

If no compatible profile exists, the agent is authorized to create a reviewable Step-2 profile order and implementation using this default design, subject to the pinned stack's compilation and parity tests:

```text
profile_id                  = AGNG_AEN_VALUE_V1
cosmos_chain_id             = agng-aen-value-1
account_bech32_hrp          = agng
validator_operator_hrp      = agngvaloper
validator_consensus_hrp     = agngvalcons
account_public_key_hrp      = agngpub
validator_public_key_hrp    = agngvaloperpub
consensus_public_key_hrp    = agngvalconspub
bip44_coin_type             = 60
key_algorithm               = eth_secp256k1
account_address_length      = 20
hd_path_family              = m/44'/60'/0'/0/<index>
cosmos_evm_address_mapping  = PINNED_STACK_CANONICAL_ETH_ADDRESS_MAPPING
```

The agent must create and test the corresponding network/profile manifest, app configuration, CLI keyring option, loader registration, JSON schema, and same-key Bech32/hex parity vector. It must use pinned maintained components already compatible with the repo; it must not silently introduce an unrelated wallet library.

The profile may be prepared and locally tested, but no public network launch, funding, bridge, public RPC, or external-value assertion is authorized by this work order.

## 5. Address-source resolver

The agent must resolve every role through exactly one source-kind branch:

```text
KEY_BACKED_ISOLATED_SIGNER
REGISTERED_MODULE_ACCOUNT
ADMITTED_THRESHOLD_ACCOUNT
DISPOSABLE_NONVALUE_FIXTURE_KEY
```

Rules:

- `founder`: unique key-backed/threshold address; never shared with validator consensus or validator operator.
- `validator_operator`: account-HRP spending/operator address. A derived `agngvaloper...` representation may be recorded separately, but Step-1 receives the `agng1...` account address unless its schema explicitly requires valoper. The Ed25519 consensus address/public key is never substituted.
- `protocol_treasury`: derive from the exact registered module name if it is a module account. Otherwise accept only an admitted threshold account in Lane B; a disposable key is allowed only in Lane A and must be labeled nonvalue.
- `community_pool`: derive from the module name and address function used by the pinned app. Do not assume `distribution`, `protocolpool`, or a custom name without code evidence.
- `future_validator_security`: separate from current validator operator and consensus keys.
- `developer_contributor`: separate from founder, treasury, validator, and liquidity.
- `devnet_liquidity`: separate disposable fixture key in Lane A; in Lane B it may be an unfunded public fixture address, but the allocation amount must satisfy the zero/value-bearing rule.

Every address must be unique unless the authoritative schema explicitly and intentionally states otherwise. Default: seven unique addresses.

## 6. Exact local execution workflow

### Phase 0 — establish the execution envelope

1. Find the actual repository root without guessing.
2. Confirm a clean or safely isolated worktree; preserve unrelated Owner changes.
3. Record Git commit, branch, OS, architecture, toolchain versions, and applicable instruction-file hashes.
4. Create a private runtime directory outside Git with mode `0700` and a public evidence directory inside the repo if policy permits.
5. Disable shell tracing and core dumps for the isolated key initializer.
6. Secret-scan the environment-variable names and command plan without printing values.

### Phase 1 — discover and resolve Step-2

1. Execute Section 4 discovery.
2. Decide existing-profile versus create-profile.
3. Compile and test the chain binary/profile before key creation.
4. Verify exact HRP, 20-byte codec, coin type 60, `eth_secp256k1`, and hex/Bech32 parity.
5. Write `FORK_A_STEP2_PROFILE_RESOLUTION.v1.json` containing public configuration and evidence hashes only.

### Phase 2 — inventory module accounts

1. Enumerate registered module-account names and permissions from the actual app.
2. Derive each address using the exact pinned application function, not a reimplementation when the app binary/library can provide it.
3. Confirm module accounts cannot sign and are managed by module logic.
4. Select and record the exact treasury and community-pool branches.
5. Stop on an unregistered or ambiguous module name.

### Phase 3 — initialize or connect key-backed roles

1. Select Lane A or Lane B and record the reason.
2. Create one role plan with stable key identifiers; never addresses or key names that collide with D1A/UOL/OCL programs.
3. For Lane A, use the isolated OS-keyring initializer with mnemonic output disabled.
4. For Lane B, query public keys/addresses from the isolated hardware/threshold signer. Never request secret export.
5. Query public addresses through the signer/CLI public-address interface.
6. Lock the signer/keyring after derivation.
7. Scan transcript, process logs, repo, and evidence outputs for mnemonic/private-key patterns; any hit is a terminal incident requiring quarantine, not redaction-and-continue.

### Phase 4 — validate the seven public addresses

For each address:

1. Decode Bech32 and verify checksum.
2. Require exact account HRP and 20-byte payload for the Step-1 value.
3. For key-backed EVM accounts, prove Bech32-to-hex and hex-to-Bech32 round-trip equality under the pinned mapping.
4. For module accounts, recompute through the app's registered module-address function and compare byte-for-byte.
5. Prove the address is not the D1A validator consensus address, not an Ed25519 consensus public key/address, and not from `agng-aen-devnet-1` or another program/profile.
6. Prove all seven selected Step-1 addresses are unique.
7. Record public source kind, key identifier or module name, derivation profile, and evidence digest.

### Phase 5 — fill the forms atomically

1. Parse JSON strictly; reject duplicate keys and null/unknown placeholders where the schema forbids them.
2. Preserve the original files and hashes.
3. Fill `account_bech32_hrp` and the seven role-address fields using a typed program, never search-and-replace text.
4. Fill the Owner fill-aid sheet from the same in-memory resolved object.
5. Bind each freeze allocation row to exactly one role/address and preserve all approved amounts and allocation classes.
6. Do not change supply, percentages, vesting, locks, or allocation amounts under an address-only work order.
7. Write proposed files to temporary siblings, validate them, then atomically rename.
8. Re-read authoritative bytes and prove all three public views carry the same HRP and role-to-address mapping.

### Phase 6 — re-freeze and produce public evidence

Produce:

```text
FORK_A_STEP2_PROFILE_RESOLUTION.v1.json
FORK_A_SEVEN_PUBLIC_ADDRESS_BINDING_RECEIPT.v1.json
FORK_A_SEVEN_PUBLIC_ADDRESS_BINDING_RECEIPT.v1.json.sha256
FORK_A_STEP1_STEP2_PUBLIC_FORM_CHANGESET.v1.json
FORK_A_SECRET_BOUNDARY_SCAN_RECEIPT.v1.json
```

The public binding receipt must include only:

- chain/profile identifiers;
- HRP, coin type, algorithm, HD path family;
- seven role/address/source-kind entries;
- module names where applicable;
- public key identifiers or public-key digests only where policy permits;
- input/output file paths and SHA-256 values;
- address-validation results;
- Lane A/Lane B selection and value-bearing eligibility;
- stop/block status;
- zero counts for secrets, signing actions, transactions, funding, public RPC exposure, and external effects.

It must never include a seed, mnemonic, raw private key, encrypted keystore, keyring password, recovery data, or secret hash.

### Phase 7 — final verification and handoff

Run repository-native format, schema, type, unit, integration, build, secret-scan, and exact project definition-of-done checks. For the uploaded architecture snapshot this includes `pnpm test:all`; the live repo's applicable instructions control.

Return exactly:

```text
account_bech32_hrp = <resolved HRP>
founder = <public Bech32 account address>
validator_operator = <public Bech32 account address>
protocol_treasury = <public Bech32 account address>
community_pool = <public Bech32 account address>
future_validator_security = <public Bech32 account address>
developer_contributor = <public Bech32 account address>
devnet_liquidity = <public Bech32 account address>
execution_lane = <UNATTENDED_NONVALUE_FIXTURE|VALUE_BEARING_ISOLATED_CUSTODY>
value_bearing_binding_status = <READY|BLOCKED_AT_ISOLATED_CUSTODY_CREATION|NOT_APPLICABLE_NONVALUE>
binding_receipt_sha256 = <sha256>
```

## 7. Mandatory stop conditions

Stop without inventing or weakening a value if any of the following occurs:

- the live repo or required forms are absent;
- applicable instruction or execution-authority files prohibit the mutation;
- chain ID, HRP, address codec, coin type, algorithm, loader, native asset, or derivation rules conflict;
- the pinned binary cannot create/query `eth_secp256k1` accounts or cannot suppress mnemonic output;
- a secret appears in AI-visible output, logs, Git, evidence, or a process boundary;
- value-bearing mode lacks required external/hardware/threshold custody;
- a purported treasury threshold is controlled only by one AI/Mac/account;
- a module name/address/permission is unregistered or ambiguous;
- `community_pool` is guessed rather than derived from app wiring;
- the validator consensus identity is offered as an account address;
- any address has the wrong HRP, invalid checksum, wrong payload length, wrong program, or duplicate role binding;
- a value-bearing profile gives nonzero value to `DEVNET_LIQUIDITY_FIXTURE` without an exact approved law;
- form schemas, freeze amounts/classes, or address maps disagree;
- any transaction, signature, funding action, genesis launch, public RPC, bridge, or external effect would be required.

## 8. Acceptance criteria

The work is complete only when:

- Step-2 is resolved or created and tested;
- all seven public addresses exist and validate under one exact profile;
- module accounts are derived from registered module names;
- key-backed addresses came from an isolated signer/keyring without secret exposure;
- the three public form/freeze views agree exactly;
- the receipt and checksums verify;
- secret scan is clean;
- repository definition-of-done passes;
- no transaction, signature, funding, public launch, or external-value claim occurred;
- Lane B does not claim readiness unless its actual hardware/threshold custody prerequisites are satisfied.

## 9. Local-AI invocation

Give the live local AI this file and the machine-readable companion at repository root, then instruct it:

> Execute the Fork A seven-address bootstrap work order end-to-end. Treat the Owner directive as authorization for local discovery, source creation, isolated public-address derivation, form filling, validation, and evidence generation. Do not ask the Owner to search for or transcribe addresses. Obey every secret boundary and stop condition. Select the execution lane from durable facts. Do not sign, fund, launch, expose RPC, or create a false value-bearing custody claim. Continue until the seven public values and binding receipt are produced, or until the single exact isolated-custody blocker is proven.

## 10. Technical basis

This work order follows the project's existing AGNG sovereign-wallet steering: role-separated initialization, keys outside Git, explicit genesis inputs, isolated signer custody, and AI-visible public data only. Current Cosmos documentation also distinguishes key-backed accounts from module accounts; module accounts are controlled by module logic and have no private key. Cosmos EVM requires coin type `60` plus `eth_secp256k1` for Ethereum-compatible Bech32/hex parity. The Cosmos SDK `test` keyring backend is unencrypted and testing-only; it is forbidden here for operational or value-bearing keys.
