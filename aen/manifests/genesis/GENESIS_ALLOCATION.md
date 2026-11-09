# AEN devnet genesis allocation fixture

`AGNG_DEVNET_GENESIS_ALLOCATION_V0` is a visibly valueless test fixture for the future
`local-one` chain. It is unresolved: every recipient is a symbolic initialization role, the instance
genesis does not yet exist, and activation is blocked. The figures are not a production supply,
allocation recommendation, valuation, sale, airdrop, or owner decision.

The fixture uses 1,000,000 display AGNG (10²⁴ `aagng`) solely to make invariant tests readable.
Every class is nonoverlapping and its basis-point share is derived from its atomic amount.

| Class                     | Symbolic role                    | Fixture share | Status              | Stake/vote before release |
| ------------------------- | -------------------------------- | ------------: | ------------------- | ------------------------- |
| Founder/originator        | `role:founder`                   |           10% | locked              | no / no                   |
| Validator bootstrap       | `role:validator_operator`        |           10% | bonded              | yes / yes                 |
| Protocol treasury         | `role:protocol_treasury`         |           20% | treasury            | no / no                   |
| Community/ecosystem       | `role:community_pool`            |           20% | treasury            | no / no                   |
| Future validator/security | `role:future_validator_security` |           15% | locked              | no / no                   |
| Developer/contributor     | `role:developer_contributor`     |           10% | locked              | no / no                   |
| Devnet liquidity          | `role:devnet_liquidity`          |           15% | liquid test fixture | no / no                   |

Initialization must replace symbolic roles with role-separated public addresses and emit a new
instance-genesis manifest and SHA-256. It must never commit private keys, mnemonics, validator state,
or passwords. Production initialization remains impossible until an exact owner-approved manifest,
economic simulations, and the separate legal/security/operator gates exist.
