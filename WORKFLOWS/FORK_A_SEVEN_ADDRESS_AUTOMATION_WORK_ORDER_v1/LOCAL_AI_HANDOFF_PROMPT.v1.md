# Local AI handoff prompt

Attach or place the following three files at the actual AG:NG repository root:

1. `OWNER_FULL_CONTEXT_FORK_A_SEVEN_ADDRESS_BOOTSTRAP_AUTOMATION_WORK_ORDER.v1.md`
2. `FORK_A_SEVEN_ADDRESS_BOOTSTRAP_MACHINE_WORK_ORDER.v1.json`
3. `FORK_A_SEVEN_PUBLIC_ADDRESS_BINDING_RECEIPT.schema.json`

Then give the local AI this instruction:

> Read every applicable `AGENTS.md` plus `docs/EXECUTION_AUTHORITY.md`, `docs/ARCHITECTURE.md`, and `docs/SECURITY.md`. Execute `OWNER_FULL_CONTEXT_FORK_A_SEVEN_ADDRESS_BOOTSTRAP_AUTOMATION_WORK_ORDER.v1.md` and its machine-readable companion end-to-end against the current repository. The Owner authorizes local discovery, creation of a compatible Step-2 profile when absent, isolated public-address derivation, module-account derivation, typed filling of the Step-1/fill-aid/genesis public forms, validation, checksums, and evidence generation. Do not ask the Owner to locate, copy, paste, or edit the seven public addresses. Never expose, print, request, hash, store in Git, or return any mnemonic, seed, private key, key export, keyring password, or recovery material. Select the unattended lane only for an explicitly disposable no-value profile; use the isolated hardware/threshold lane for a value-bearing profile. Do not sign, fund, launch, bridge, expose public RPC, or claim value-bearing readiness without the required real custody. Continue autonomously until the exact seven public values and receipt hash are returned, or until the single exact `BLOCKED_AT_ISOLATED_CUSTODY_CREATION` boundary is proven after every preparatory task is complete.

The expected final public response is:

```text
account_bech32_hrp = <resolved HRP>
founder = <bech32>
validator_operator = <bech32>
protocol_treasury = <bech32>
community_pool = <bech32>
future_validator_security = <bech32>
developer_contributor = <bech32>
devnet_liquidity = <bech32>
execution_lane = <lane>
value_bearing_binding_status = <status>
binding_receipt_sha256 = <sha256>
```
