# Post-deployment software-custody assurance waves v3

## Governing rules

G0 owns the program and hash-chained journal. C0 implements keyring/broker/recovery machinery. A0 independently replays public evidence using a distinct execution ID. CUR0 integrates signer freeze/currentness into the application/control plane. Green waves advance automatically.

PEACH or file delivery has zero semantic effect. `NOT_COMMITTED` preserves the last green state. `UNKNOWN` freezes the affected signer and any new signing intent until authoritative reconciliation. Hardware-wallet absence is never a blocker.

## Wave 0 — Dormant trigger admission

Verify this package and install a dormant trigger. Locate the actual v2 archive/manifest and exact focused custody/public deployment receipts. Independently verify the v2 full finalizer result, live public application, chain ID, height continuity, app hash, genesis, binary, Step-1/3/4 lineage, Supabase projection, bridge, canary, rollback, and zero-secret result.

Green only when the actual predecessor status is `FORK_A_PUBLIC_DEPLOYMENT_GREEN_SOFTWARE_ONLY_CUSTODY`. Before that, status is `DORMANT_AWAITING_EXACT_POST_DEPLOYMENT_TRIGGER`, not a failure.

## Wave 1 — Live lineage and five-role baseline

Read the five key-backed addresses from Step 1, genesis, v2 focused custody receipt, v2 deployment result, live account state, and current keyring public metadata. Require byte equality at every source. Bind the current binary, chain/app hash, height, account numbers/sequences, signer homes, service identities, key aliases, and policy digest. Confirm two module accounts and zero module private keys.

Green: `POST_DEPLOYMENT_FIVE_ROLE_BASELINE_GREEN`.

## Wave 2 — Address-preserving encrypted keyring hardening

For each role, require an admitted persistent encrypted AGNG chain-native software keyring. `file`, `pass`, or another implementation may be admitted only after the actual binary proves it. `test`, `memory`, plaintext JSON, browser storage, source-controlled keystores, logging unlock material, and public inbound signing are forbidden.

Use distinct logical aliases and signer scopes. Prefer isolated keyring homes and least-privilege service identities. Record shared host/admin boundaries honestly. Enforce `0700` homes and `0600` key/credential material or stricter, no symlinks, single writer, closed public socket, and unlock through a nonlogging private runtime channel.

Green: `POST_DEPLOYMENT_ENCRYPTED_KEYRINGS_GREEN`.

## Wave 3 — Software policy quorum and signing firewall

Install a broker that requires at least two authenticated software approvals before releasing one exact intent to one role key. The broker binds chain ID, account number, sequence, message type, source, destination, denom, amount, maximum fee, expiry, binary/policy digest, and idempotency key.

Default deny all messages not explicitly admitted. Test wrong chain/role/address/message/sequence/fee/expiry/approval/idempotency, replay, concurrent writer, rate/amount limit, and unknown outcome. A rejection changes no keyring, sequence, balance, projection, or policy state.

Record `onChainMultisig=false`, `chainSignatureThreshold=1`, and `policyQuorumMisrepresentedAsMultisig=false`.

Green: `POST_DEPLOYMENT_POLICY_QUORUM_GREEN`.

## Wave 4 — Five live software challenge signatures

For each role, create a unique domain-separated, expiring, non-transaction challenge binding role, accepted address, compressed public key, chain ID, live app hash/height, deployment-result digest, Step-1 digest, current policy digest, nonce, issue time, and expiry.

Sign through the production broker without broadcast. Verify the signature cryptographically and require the actual AGNG codec to prove the public-key/address binding. A0 independently recomputes all five challenge bytes, signatures, codec receipts, and address-source matches.

Green requires exactly five address matches and five valid signatures.

## Wave 5 — Recovery, restart, and compromise response

Create versioned encrypted recovery bundles with unlock material stored separately. Restore each role into an isolated network-disabled temporary home; prove all five addresses/public keys/aliases and sign fresh recovery challenges. Destroy temporary decrypted/restored private material. Restart production services unattended and reprove policy lock.

Test corrupt/truncated/stale bundle, failed unlock, wrong policy, wrong UID/home, two-writer collision, rollback to stale binary, and recovery without network. Seal freeze/revoke/successor procedures for suspected compromise.

Green: `POST_DEPLOYMENT_RECOVERY_RESTART_GREEN`.

## Wave 6 — Independent custody audit

C0 seals implementation evidence under one execution ID. A0, using a different audit ID and execution identity, rereads the live chain, public lineage, keyring public metadata, policy/binary hashes, five challenges, recovery/restart receipts, permissions, surface probes, and secret scans.

A0 must not consume implementation booleans without recomputation. Green requires mismatch count zero, unresolved drift zero, and no phantom independence claim where roots share a host/admin boundary.

Green: `POST_DEPLOYMENT_CUSTODY_INDEPENDENT_AUDIT_GREEN`.

## Wave 7 — Focused finalization

Run `bin/finalize-post-deployment-custody.mjs`. It cryptographically verifies all five challenges and recomputes the exact address/lineage/policy/recovery/audit predicates. Seal:

```text
FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_GREEN_FAST_PATH
```

No transaction or balance effect occurs in Waves 0–7.

## Wave 8 — Continuous assurance service

Install a fail-closed monitor with:

- startup/restart address, keyring, policy, binary, service, and public-surface checks;
- daily public metadata, permission, sequence, idempotency, and digest checks;
- scheduled non-broadcast challenge tests;
- periodic isolated restore tests;
- pre-sign currentness and post-sign/post-broadcast authoritative readback;
- immutable drift events and successor receipts.

Any required drift closes new signing. A resolved event requires a new green receipt; old green evidence is never silently edited.

Green: `CONTINUOUS_SOFTWARE_CUSTODY_ASSURANCE_ACTIVE`.

## Wave 9 — Optional true-multisig compatibility probe

Effect count zero. Use the actual AGNG binary/library to test registered member public-key types, deterministic multisig public key/address creation, account codec, sign mode, ordered partial signatures, assembly, ante verification, sequence/account-number binding, and a non-broadcast fixture. Require at least three software member keys and threshold at least two for each proposed role.

This wave may report `AVAILABLE`, `UNAVAILABLE`, or `REQUIRES_SOURCE_IMPLEMENTATION`. None changes the selected fast-path custody mode.

## Wave 10 — Optional true-multisig migration

This wave is dormant unless a separate exact Owner mode-selection record is present. It must validate with `bin/validate-true-multisig-plan.mjs` before effects.

Create five new multisig addresses, repeat Steps 1, 3, and 4, and then execute exactly one admitted post-live migration mode:

1. bounded on-chain migration transactions from each old account to its accepted new multisig account, including liquid/staked/vesting/sequence handling; or
2. successor-chain/state cutover with exact snapshot, supply conservation, rollback, and public-service redeployment.

Old addresses are not retired until new state is committed and independently read back. Module accounts remain unchanged. Unknown migration outcome freezes old and new signing paths.

Green: `FORK_A_POST_DEPLOYMENT_SOFTWARE_CUSTODY_GREEN_TRUE_MULTISIG`.

