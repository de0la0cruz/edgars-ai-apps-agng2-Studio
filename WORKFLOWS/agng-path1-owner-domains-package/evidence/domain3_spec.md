# Domain 3 specification — Akamai Linode Chicago

Status: `OWNER_SELECTED_HOST_READYING_NOT_VALIDATOR_ADMITTED`

- Domain identifier: `DOMAIN_3_LINODE_CHICAGO`
- Accountable host organization: Akamai Linode, under the Owner's separate Akamai Linode account.
- Accountable operating team: Owner-controlled AGNG Linode validator operation. The named accountable operator is pending Owner roster attestation.
- Administration/failure-domain strategy: a separate cloud provider and account boundary from Domains 1, 2, and 4; a dedicated encrypted Linode-only administrator key; a distinct `agng` service identity; and a unique future consensus sign-state writer.
- Host: instance `102742618` in Chicago, Ubuntu 24.04, hardened without any chain runtime.
- Confirmation contact: pending a distinct Owner-verifiable channel.
- Signing strategy: no key exists yet. Generate only with the accepted successor AGNG binary/genesis and its exact chain-native offline procedure.
- Prohibited: sharing the Linode administrator key or sign-state writer with another domain, public RPC, chain start, signing, or broadcast.

This specification was derived from the Owner's direct Local + Vultr + Linode + Hetzner selection. It is not an Owner hard-pen roster acceptance.
