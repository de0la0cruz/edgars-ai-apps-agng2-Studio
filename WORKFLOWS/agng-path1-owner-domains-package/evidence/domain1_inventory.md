# Domain 1 inventory — incomplete, no-effect readback

Issued: 2026-08-12T20:53:15Z (UTC)

## Public facts independently read from current W8 evidence

- Candidate chain identifier: `agng-aen-value-1`.
- Current accepted public genesis digest:
  `c12702531a3858ee9ed946e9ac4cd8e41bbdaa9df34f2419a3a5c85e027bef6a`.
- Current validator count: `1`.
- Sole public validator consensus address:
  `4F34B8C0A370658795AAB8273BA9A257F69697B4`.
- Public-key type: `tendermint/PubKeyEd25519`.
- Observed topology: `SINGLE_VALIDATOR_SINGLE_HOST` on the Owner's desktop;
  it shares an administration boundary with the local policy-quorum principals.

Sources:

- `.agng/fork-a/c0/w8/C0_W8_VALIDATOR_INDEPENDENCE_READ_ONLY_PREFLIGHT.v1.json`
  (SHA-256 `1de8a0fa03d54d9984dbe9a8071c95ee4fc8a9145ac06abca2097229bfabc7c3`)
- `.agng/fork-a/g0/w8/G0_W8_VALIDATOR_TOPOLOGY_AND_INDEPENDENT_ADMINISTRATION_NO_EFFECT_INVENTORY.v1.json`
  (SHA-256 `614f196219bd1540f024ce7eb46c17717af43ec7af6ecac36a471032e05f7564`)

## Required Domain 1 fields

| Required field | Status | Reason |
|---|---|---|
| Accountable operator / host organization | Not Owner-confirmed | Current evidence identifies a local host, not a named qualifying operator record. |
| Independent admin / failure boundary | Not satisfied | Current evidence explicitly identifies a single host and shared administration boundary. |
| Unique consensus sign-state writer | Public identity observed; control evidence not supplied | No private material was opened or inspected. |
| Owner-verifiable confirmation contact | Not supplied | No distinct confirmation contact is in current evidence. |

This is an inventory only. It is **not** a claim that Domain 1 meets Path 1 or
W8 independence criteria, and it authorizes no key, chain, provider, or contact
action.
