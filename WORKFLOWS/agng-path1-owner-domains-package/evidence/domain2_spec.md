# Domain 2 specification — Vultr Atlanta

Status: `OWNER_SELECTED_HOST_READYING_NOT_VALIDATOR_ADMITTED`

- Domain identifier: `DOMAIN_2_VULTR_ATLANTA`
- Accountable host organization: Vultr, under the Owner's separate Vultr account.
- Accountable operating team: Owner-controlled AGNG Vultr validator operation. The named accountable operator is pending Owner roster attestation.
- Administration/failure-domain strategy: a separate cloud provider and account boundary from the local Domain 1, Akamai Linode Domain 3, and Hetzner Domain 4. The host must use a dedicated Vultr-only administrator credential, a distinct service identity, and a unique future consensus sign-state writer.
- Host: Ubuntu 24.04 at `66.42.90.166` (Atlanta), hardened without any chain runtime.
- Confirmation contact: pending a distinct Owner-verifiable channel.
- Signing strategy: no key exists yet. Generate only with the accepted successor AGNG binary/genesis and its exact chain-native offline procedure.
- Prohibited: shared administrator key, shared consensus sign-state writer, public RPC, chain start, signing, or broadcast.

This specification was derived from the Owner's direct Local + Vultr + Linode + Hetzner selection. It is not an Owner hard-pen roster acceptance.
