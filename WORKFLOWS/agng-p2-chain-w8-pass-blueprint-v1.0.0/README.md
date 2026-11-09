# AGNG P2 CHAIN_W8 PASS blueprint v1.0.0

This package gives one Owner a complete, evidence-bound path to the exact P2
terminal:

```text
CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN
```

It is a planning and evidence-assembly package. It authorizes no operator
contact, purchase, account creation, credential issue, key generation,
deployment, chain start, A0 lane send, `triad-fire`, or product GREEN/LIVE
claim.

## Recommended route

One Owner commissions and governs the network. The Owner operates at most one
validator domain. Three other validator domains are operated by three unrelated
professional operators under their own administrative, infrastructure,
monitoring, and signer custody.

This is the default because the controlling P2 independence criteria reject
same-operator multicloud and multiregion arrangements. The older Path-1
Owner-controlled-domain package is preserved as historical input, but its
common-owner exception may not be used to claim the current P2 terminal unless
a separate contract-reconciliation decision explicitly makes it controlling.

## Package contents

- `docs/P2_PASS_BLUEPRINT.md` — dependency-honest P0–P3 plan.
- `docs/OWNER_MANUAL.md` — every Owner action in order.
- `machine/p2-pass-blueprint.v1.json` — machine-readable gates and stop rules.
- `schemas/p2-pass-blueprint.schema.json` — closed schema.
- `templates/OPERATOR_RFI.md` — no-purchase information request.
- `templates/OPERATOR_EVIDENCE_PACKET.md` — one packet per operator.
- `templates/FOUR_OPERATOR_ROSTER.md` — P0 candidate and P1 Owner seal.
- `templates/OWNER_DECISION_WORDS.md` — exact scoped Owner decisions.
- `scripts/verify-package.mjs` — manifest and invariant verifier.

## Verify

From this directory:

```sh
node scripts/verify-package.mjs
```

Verification proves package integrity and internal ordering only. It does not
prove that an operator exists, that an RFI was sent, that a contract was
executed, that a key was generated, or that P2 passed.

