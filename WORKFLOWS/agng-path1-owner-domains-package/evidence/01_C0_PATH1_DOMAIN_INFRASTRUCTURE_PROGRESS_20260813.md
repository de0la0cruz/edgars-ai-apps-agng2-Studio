# Path 1 domain infrastructure progress — 2026-08-13

Status: `HELD_AWAITING_SUCCESSOR_GENESIS_BINDING_HETZNER_PROVISIONING_AND_OWNER_ROSTER_CONFIRMATION`

This is a create-once progress record. It does not assert validator admission, W8 green, a production chain start, or a completed Owner roster.

## Domain 1 — local

The current admitted genesis is `agng-aen-value-1`, SHA-256 `c12702531a3858ee9ed946e9ac4cd8e41bbdaa9df34f2419a3a5c85e027bef6a`. It contains one validator only. Domain 1 requires an Owner-confirmed accountable operator and a distinct Owner-verifiable confirmation contact before it can fill its roster row.

## Domain 2 — Vultr Atlanta

The Ubuntu 24.04 host at `66.42.90.166` has an `agng` service identity, key-only SSH policy, disabled root password login, host firewall limited to TCP 22 and TCP 26656, no public RPC, and no AGNG binary, genesis, validator key, signer, or chain process.

The remaining host-readiness item is a dedicated Vultr-only administrator key. The generic bootstrap public key must be replaced only after the new key is tested from a separate authenticated session. A distinct confirmation contact and a future accepted successor-genesis validator identity are also required.

## Domain 3 — Akamai Linode Chicago

Instance `102742618` is an Ubuntu 24.04 4 GB/2 CPU host. It has a dedicated encrypted Linode-only administrator key, an `agng` service identity, key-only SSH with root login disabled, provider and host firewalls limited to TCP 22 and TCP 26656, no public RPC, and no AGNG binary, genesis, validator key, signer, or chain process.

The remaining items are a distinct Owner-verifiable confirmation contact and a future accepted successor-genesis validator identity.

## Domain 4 — Hetzner

The Owner enabled MFA in the Hetzner account. No project or server has been created. The remaining actions are exact plan/region/price selection, action-time Owner purchase and terms confirmation, a dedicated Hetzner-only administrator credential, server hardening, a distinct confirmation contact, and the future successor-genesis validator identity.

## Binding and roster holds

Adding Domains 2–4 changes public genesis bytes. C0 therefore requested the exact accepted successor binary, genesis, and chain-native offline validator-key procedure from G0, with A0 asked to independently audit the infrastructure record. No validator keys are generated until that response is bound.

The Owner must later hard-pen attest the completed four-row roster, including the accepted residual common-beneficial-owner risk. No agent may manufacture that acceptance.

Effect accounting: chain effects `0`; provider deployment effects `0`; validator keys generated `0`; secrets included `0`.
