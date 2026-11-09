# Research Summary — Independent Validator Domains

Compiled 2026-08-12 from public literature and institutional practice.

## Why four independent domains matter
Classical BFT safety (n ≥ 3f + 1) with n = 4 tolerates only f = 1. The fault model assumes that failures are independent. If two validators share an operator, cloud account, admin credentials, or signing infrastructure, a single event can exceed the fault bound. Therefore independence is a safety property, not a preference.

## Core research findings

### Fault independence
- Configuration diversity (different operators, different failure domains) is required so that one underlying fault does not compromise more than f replicas.
- Same-operator multi-region deployments improve availability but do **not** provide the administrative and signing independence required by the BFT model.

### Institutional practice
- Professional non-custodial operators (Figment, Chorus One, P2P.org, Kiln, NodeStake, Liquify, 01node, Staking Facilities, etc.) publicly advertise:
  - Distinct legal entities
  - Dedicated or isolated infrastructure
  - Separate key management (HSM / remote signer)
  - Public contact channels and operational transparency
  - Certifications (SOC 2, ISO 27001) where institutional clients demand them
- These operators are frequently used as independent members of multi-validator sets precisely because they satisfy the four fields required by this package.

### Distributed Validator Technology (DVT)
- Obol, SSV and similar systems allow multiple non-trusting operators to jointly run a single logical validator.
- DVT improves resilience of one validator identity; it does not replace the need for multiple independent validator identities when the consensus set itself must tolerate independent faults.
- When DVT is used, the participating operators must still meet the independence criteria among themselves.

### Permissioned / consortium practice
- Permissioned networks that claim BFT properties almost always require distinct legal entities, distinct admin domains, and unique signing keys for each validator seat.
- “One organization running four nodes” is routinely rejected by auditors and counterparties as insufficient.

## Implications for AGNG
- Software-only custody of the chain does not waive the requirement.
- The three additional domains must be real, Owner-confirmed entities that satisfy the four fields.
- No agent may invent them. The only path that advances W8 is Owner confirmation of real domains.

## Candidate classes (for Owner evaluation only)
Public professional operators that demonstrably run independent infrastructure on multiple networks include (non-exhaustive, 2026):

- Figment (figment.io)
- Chorus One (chorus.one)
- P2P.org (p2p.org)
- Kiln (kiln.fi)
- NodeStake, Liquify, 01node, Staking Facilities, Chainflow, Informal Systems, CryptoCrew Validators, and similar established operators.

These are **research examples of the class of entity** that can satisfy the criteria. They are not pre-selected, not pre-approved, and not part of any AGNG roster until the Owner explicitly confirms them (or other real domains) under the template in this package.

## Conclusion
Independence cannot be simulated. The production system correctly remains held until the Owner supplies a real, evidence-bound roster of four domains that meet the research-backed criteria above.
