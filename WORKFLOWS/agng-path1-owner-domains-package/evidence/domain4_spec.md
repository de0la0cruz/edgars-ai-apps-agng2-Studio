# Domain 4 specification — Hetzner Cloud

Status: `OWNER_SELECTED_AWAITING_EXACT_HOST_PURCHASE_AND_HARDENING`

- Domain identifier: `DOMAIN_4_HETZNER`
- Accountable host organization: Hetzner Cloud, under the Owner's separate Hetzner account.
- Accountable operating team: Owner-controlled AGNG Hetzner validator operation. The named accountable operator is pending Owner roster attestation.
- Administration/failure-domain strategy: a separate cloud provider and account boundary from Domains 1–3; a dedicated Hetzner-only administrator credential; a distinct service identity; and a unique future consensus sign-state writer.
- Host: none yet. Owner MFA is enabled, but no Hetzner project or server has been created.
- Confirmation contact: pending a distinct Owner-verifiable channel.
- Signing strategy: no key exists yet. Generate only with the accepted successor AGNG binary/genesis and its exact chain-native offline procedure.
- Prohibited: a generic or shared administrator key, public RPC, chain start, signing, or broadcast.

The proposed low-cost baseline is a current Hetzner US CX23-class 2-vCPU/4-GB Ubuntu 24.04 server in a separate location. Its exact displayed plan, price, IPv4 charge, terms, and final purchase remain subject to action-time Owner confirmation.

This specification was derived from the Owner's direct Local + Vultr + Linode + Hetzner selection. It is not an Owner hard-pen roster acceptance.
