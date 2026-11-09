# Method overlay candidate — AG:NG Canonical Topology v1

Status: **CANDIDATE** (not Owner-promoted CANONICAL)

Authority remains separate. This overlay points at exact local artifacts:

| Artifact | sha256(file) | bytes |
|----------|--------------|------:|
| `docs/operations/CANONICAL_TOPOLOGY.v1.md` | `4a2258be078fe59f7e33ea42cc606e20f68a81cf1be944b4bcdcc59659d46be1` | 8980 |
| `docs/operations/canonical-state.v1.json` | `52aeec17cad2246045e2deb5aeddd41e5a0af031502ea36136a45d842937a187` | 1583 |
| `scripts/verify-canonical-topology.mjs` | `5ffff0066c98762172e2ccf0b9d1bb1499e978589f9629977d468ecbdb613f6f` | 2683 |

Local non-external verify: `pnpm topology:verify` (also gated in `pnpm test:all`).

Does **not** grant Path-1 start, Cosmos sign/broadcast, Netlify, Supabase production mutation, registry rewrite, Series 3, or custody expansion. Triad GREEN ≠ ledger integrity ≠ runtime authority.
