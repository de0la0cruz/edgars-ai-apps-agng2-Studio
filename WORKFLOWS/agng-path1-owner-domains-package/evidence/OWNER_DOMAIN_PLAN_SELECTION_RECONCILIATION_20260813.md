# Owner domain-plan selection reconciliation — 2026-08-13

Status: `PROVIDER_TOPOLOGY_SELECTED_HOST_READINESS_IN_PROGRESS_NOT_FINAL_ROSTER_ACCEPTANCE`

The earlier `OWNER_DOMAIN_PLAN_SELECTION_REQUIRED.md` is immutable historical evidence. This create-once successor reconciles the Owner's subsequent direct selections in the execution record.

## Owner-selected topology

| Domain | Selected failure domain | State |
| --- | --- | --- |
| Domain 1 | Owner local host | Existing one-validator integration domain; roster attributes pending |
| Domain 2 | Vultr Atlanta | Host hardened; domain-only admin key and contact pending |
| Domain 3 | Akamai Linode Chicago | Host hardened; contact pending |
| Domain 4 | Hetzner Cloud | MFA enabled; project/server and all host readiness pending |

The intended administration boundaries are four separate host/provider accounts and service identities. The residual common-beneficial-owner correlation risk is not waived and must be expressly accepted in the final Owner roster.

## Still required before four-domain confirmation

1. Exact Hetzner project/server plan, location, displayed recurring price, and Owner action-time confirmation for any purchase/terms.
2. A dedicated newly generated Vultr-only administrator credential, tested before removing generic bootstrap access.
3. Four distinct Owner-verifiable confirmation contacts, one per domain.
4. An accepted successor binary/genesis and its chain-native validator identity procedure. The current one-validator genesis cannot be reused for a four-validator set.
5. Evidence that each new domain's consensus sign-state writer is unique, followed by the prescribed successor lineage and direct Owner acceptance.
6. Owner hard-pen signature over the completed roster and independent A0/G0 verification.

No claim is made that any unfilled field is satisfied. No secret material, chain effect, provider deployment effect, signing, broadcast, or validator process is included.
