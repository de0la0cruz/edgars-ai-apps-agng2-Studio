# Owner manual — how to take P2 to PASS

## What you are doing

You are commissioning one four-validator network. You remain the network
Owner, roster approver, and release authority. Under the strict route, you
operate no more than D1. D2, D3, and D4 are operated by three unrelated
professional organizations.

You are not delegating ownership of AGNG. You are separating validator
administration so one mistake, credential compromise, provider outage, or
signer failure cannot control multiple validators.

## Your actions at a glance

You have seven Owner actions:

1. Authorize information requests only.
2. Send the RFI to at least four candidates.
3. Select D2–D4 after complete responses.
4. Approve each price/contract separately.
5. Confirm that you do not possess D2–D4 admin or private signer credentials.
6. Review and hard-pen seal the exact four-domain roster.
7. Request the independent P2 verification.

Everything else is operator work or verifier work.

## Before you begin

- Leave A0 `lane-send` stopped while Gate4 says HOLD.
- Leave `triad-fire` stopped while the mirror says `CU_FLAPPING`.
- Do not treat either transport defect as evidence for or against P2.
- Do not buy anything from an agent-generated recommendation alone.
- Do not paste API keys, SSH keys, KMS credentials, mnemonics, private
  validator keys, or sign-state files into chat, email, Git, or evidence.

## Action 1 — authorize RFI-only contact

Read the first block in `templates/OWNER_DECISION_WORDS.md`. Sign or issue that
exact scoped decision.

It allows only questions. It does not allow:

- accepting terms;
- paying an invoice;
- creating an account;
- provisioning a host;
- generating a validator key;
- deploying software;
- starting or joining a chain.

## Action 2 — send the same RFI to candidates

Use `templates/OPERATOR_RFI.md`. Send it through each operator's official
contact channel. Record:

- exact message bytes or a PDF/export;
- date and time;
- official recipient address or form URL;
- provider ticket/reference ID;
- sent-message digest.

Start with at least four candidates because one or more may decline custom
software or exclusive signer custody. Chorus One, Blockdaemon, Figment, and
P2P.org are discovery candidates, not pre-approved operators.

## Action 3 — qualify responses

For every response, fill one copy of
`templates/OPERATOR_EVIDENCE_PACKET.md`.

Reject the response if any answer is missing or if:

- the provider would run multiple selected validators;
- another selected operator is its parent, subsidiary, reseller, or hidden
  subcontractor without a proven independent control boundary;
- you would retain root/admin access;
- the provider wants you to supply or hold its private validator key;
- one KMS, password manager, CI/CD system, jump host, on-call team, or
  monitoring account can control more than one validator;
- the RPC would be public or administrative;
- it cannot bind its operation to exact source/binary digests;
- it cannot provide a public confirmation contact;
- price or cancellation terms are not explicit.

### Your comparison table

| Question | D2 | D3 | D4 |
| --- | --- | --- | --- |
| Unrelated legal operator? | | | |
| Own infrastructure account? | | | |
| Owner has no admin access? | | | |
| Own signer/KMS? | | | |
| Own sign-state writer? | | | |
| Public P2P, private RPC? | | | |
| Public confirmation contact? | | | |
| Monitoring/on-call separate? | | | |
| Price and SLA explicit? | | | |
| Accepts pinned custom binary? | | | |
| No shared parent/subcontractor/control plane? | | | |

Do not select an operator until every cell is supported by evidence.

## Action 4 — select, then approve spending separately

First issue the selection-only decision. It creates no provider effect.

Then review one exact quote at a time. For each domain verify:

- legal counterparty;
- recurring and one-time cost;
- currency and tax;
- billing interval;
- cancellation/refund terms;
- region/jurisdiction;
- SLA and support window;
- custody and key-destruction terms;
- subcontractors;
- data/evidence retention;
- incident notification.

Use one purchase authorization per provider. If a quote changes, authorize a
successor quote; do not stretch the old approval.

## Action 5 — preserve administrative independence

For D2–D4:

- do not request or accept root/admin credentials;
- do not become an IAM super-admin;
- do not hold private consensus keys or signer recovery secrets;
- do not place all operators in one Owner-controlled CI/CD or password vault;
- do not install an Owner-controlled jump host that can administer all nodes;
- receive only public key, node ID, public endpoint, receipts, and read-only
  health evidence.

For D1, document your own admin boundary and signer custody honestly. D1 does
not become independent merely because it is local.

Ask every operator to perform and attest a negative-access check: credentials
for its validator cannot administer or sign for another selected validator.

## Action 6 — seal P1

When all four evidence packets are complete:

1. Populate `templates/FOUR_OPERATOR_ROSTER.md`.
2. Verify every cited file digest and byte count.
3. Confirm that no private material is included.
4. Resolve every disclosed corporate/control relationship.
5. Read the complete roster—not a summary.
6. Sign the exact roster digest using the P1 Owner wording.

Your signature produces `OWNER_VALIDATOR_ROSTER_SEALED`. It does not produce
P2 GREEN.

If any roster field changes, stop. Create a successor roster and sign the new
digest. Never edit a sealed roster.

## Action 7 — request P2 verification

Issue the final read-verification request from the decision-word template. The
verifier must independently rehash and inspect every packet.

Accept only one of these outcomes:

- exact terminal `CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN` with an empty
  miss list; or
- a typed miss naming the exact unresolved evidence.

Do not accept phrases such as “four hosts,” “three peers,” “all keys unique,”
“all regions distinct,” “Mini triad GREEN,” or “Gate4 risk accepted” as a
substitute for operator/control-plane independence.

## What happens after P2 PASS

P2 does not start the network. The next step is P3:

```text
BUILD_VALIDATE_DISTRIBUTE_AND_SEAL_EXACT_FOUR_VALIDATOR_SUCCESSOR_GENESIS
```

P3 needs a separately admitted four-validator source/genesis task. The current
one-validator D1A and preserved three-validator successor are not that
candidate. P4 must separately admit an exact start, and P5 records the start
attempt. Do not combine those steps.

## Owner quick card

```text
[ ] RFI-only decision issued
[ ] Same RFI sent to 4+ candidates
[ ] D1 evidence complete
[ ] D2 operator evidence complete
[ ] D3 operator evidence complete
[ ] D4 operator evidence complete
[ ] No shared operator/parent/subcontractor/control plane
[ ] Four unique public keys and sign-state writers
[ ] D2-D4 private/admin credentials never transferred to Owner
[ ] Prices and contracts separately approved
[ ] P0 exact roster candidate frozen
[ ] P1 exact roster digest read and signed by Owner
[ ] P2 verifier rehashed every cited artifact
[ ] P2 missList empty
[ ] Exact P2 terminal present
```

If any box before the last two is unchecked, P2 is not PASS.

