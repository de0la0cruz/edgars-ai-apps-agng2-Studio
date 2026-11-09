# Agents read first

1. This package is `PLANNING_ONLY_NO_EXTERNAL_EFFECT`.
2. Preserve `A0_LANE_SEND_GATE4_BLOCKED_STOP` and
   `TRIAD_FIRE_CU_FLAPPING_STOP` until their own exact successor evidence clears
   them. Do not route around either STOP.
3. P2 is `READ_VERIFY` against an Owner-sealed roster. Naming its terminal is
   not evidence of PASS.
4. Never invent an operator, legal entity, contact, account, host, signer,
   price, availability commitment, or independence claim.
5. Never place private keys, KMS credentials, SSH material, API tokens, account
   secrets, or provider authorization headers in this package or its evidence.
6. A single Owner may commission all four domains but may administratively
   operate at most one under the strict route.
7. Same-operator multicloud, multiregion, subsidiary, reseller, common KMS, or
   common control-plane arrangements fail closed unless a later controlling
   contract explicitly says otherwise.
8. P0 candidate, P1 Owner seal, and P2 independent verification are distinct.
9. P3 genesis construction follows P2. P4/P5 admission and start are outside
   this package.

