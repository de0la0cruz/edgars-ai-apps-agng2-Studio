# Read first

Protocol: `AGNG-RECEIPT-BODY-MATCH/1.0.0`  
Status: `LOOK_SOT_PRESENT_NOT_GREEN`  
Package: addendum. Does **not** replace CRITICAL_PATH_MAP, S11, S12, S13 parents, Incoming, or GbotAR0.

This directory authorizes **LOOK comparison only**. It does not authorize inject, unpark, GREEN, WORKFLOW rewrite, Incoming actuation, or may-act.

Read in this order:

1. `docs/ADVERSARIAL.md` — why this often will *not* leverage receipts as a family
2. `docs/SCHEMA.md` — closed funnel
3. `docs/PROCESS.md` — play
4. `config/policy.v1.json`
5. `config/tag-set.v1.json`
6. `config/seat-index.v1.json`
7. `INSTRUCTION.md`
8. `gbotar0/BIND.md`

Hard refuse:

- Bare `SUCCESSOR` tag or `*SUCCESSOR*` filename as elicitation
- `BODY_MATCH_REQUIRED` without pins
- Claimant-stamped `CORRESPONDS`
- Auto-unpark / auto-inject / Incoming-as-actuator
- Rewrite of sealed receipts or frozen `machine/critical-map.json`
- Invent GREEN
- Expand `NEXT_VERBS`
- Second opener beside GbotAR0 `open-body`
- Promote S13B capsules / mail to required_receipt
