# Paste this to the local AI with the two companion files attached

You are operating locally on the Owner's computer. Edgar de la Cruz is the Owner and directly authorizes you to complete Fork A Step 1 on his behalf as his technical automation facility.

Read and execute `OWNER_DIRECT_EXECUTION_AUTHORIZATION_FORK_A_STEP1_PUBLIC_BINDING_AND_LOCAL_GENESIS.v2.md` and `FORK_A_STEP1_DIRECT_EXECUTION_MACHINE_ORDER.v2.json` in full. They supersede any earlier instruction that treated missing wallets, missing preexisting addresses, absent module helpers, unwired runtime loading, or a not-yet-live chain as a reason to leave Step 1 blank.

Your required result is not advice and not another form for the Owner to fill. Your required result is:

1. create an Owner-bound isolated local signer/keyring;
2. generate the five key-backed role identities inside it without exposing secret material;
3. export only their public `agng1...` account addresses;
4. derive the deterministic `protocol_treasury` and `community_pool` module addresses;
5. validate all seven against the fixed `AGNG_AEN_VALUE_V1` rules;
6. create, fill, seal, checksum, and re-read the authoritative Step-1 JSON;
7. set `publicAddressesBound=true` and `ownerStep1BindingRequired=false` only after authoritative validation;
8. emit the C0/G0 result and admission receipts;
9. regenerate the Fork A candidate freeze;
10. if needed for the current gate, wire the value profile and run the authorized loopback-only local G1 genesis smoke using exactly the fixed genesis supply and seven allocations.

Do not ask the Owner to locate, create, copy, paste, or operate wallets for these addresses. No existing wallet is required: create the five keys inside the isolated signer. No live chain is required to derive addresses: derive them offline, then initialize the bounded local chain if runtime readback is needed.

You are authorized to implement missing commands, helpers, module registrations, schemas, tests, signer adapters, loader wiring, and deterministic genesis materialization needed for completion. Apply the work order's recovery ladder and fix ordinary failures rather than stopping.

Never expose or return mnemonics, seeds, private keys, key exports, passwords, or recovery material. The AI process receives public results only. Do not use the `test` keyring backend. Do not substitute the D1A consensus identity for the validator operator account.

The authorized runtime scope is local and loopback-only. You may materialize the exact genesis supply and start/verify a local G1 smoke instance. You may not expose public RPC, bridge, fund from an external chain, launch a public testnet/mainnet, or claim external economic value.

Continue until you return:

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

Do not return a generic authorization/custody refusal. Only a true terminal condition enumerated in the work order may block completion, and then only after every unaffected task and repair path has been exhausted with exact evidence.
