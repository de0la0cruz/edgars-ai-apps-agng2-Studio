# P2 CHAIN_W8 validator-domain independence — PASS blueprint

## 1. Objective

Produce an honest, independently verifiable P2 result with terminal exactly:

```text
CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN
```

The governing critical map orders the chain lane as:

```text
P0 FOUR_VALIDATOR_ROSTER_CANDIDATE_COMPLETE
 -> P1 OWNER_VALIDATOR_ROSTER_SEALED
 -> P2 CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN
 -> P3 EXACT_SUCCESSOR_GENESIS_CANDIDATE_SEALED
 -> P4 COSMOS_CHAIN_ADMISSION_GREEN
 -> P5 CHAIN_START_ATTEMPT_RECORDED
 -> P6 COSMOS_FACTICITY_GREEN
```

This package ends at P2. P3 is described only as the next dependency. No chain
start or product GREEN/LIVE is authorized.

## 2. Controlling interpretation

The current P2 criteria require four domains, each with:

1. a named accountable legal entity or established professional operator;
2. an independent administrative and infrastructure failure boundary;
3. a unique consensus sign-state writer under that operator's custody; and
4. a verifiable public confirmation contact.

They expressly reject same-operator multicloud and multiregion as independent.
Therefore the default PASS architecture is:

| Domain | Operator | Owner's administrative access |
| --- | --- | --- |
| D1 | Owner's named operation | Allowed only for D1 |
| D2 | Independent operator A | None |
| D3 | Independent operator B | None |
| D4 | Independent operator C | None |

Four external operators are also valid and stronger. One Owner operating all
four is not the default PASS route even if the hosts, accounts, regions, and
keys differ.

### Contract-conflict rule

The older `agng-path1-owner-domains-package` permits common beneficial ownership
with separated accounts and an Owner risk acceptance. That package conflicts
with the stricter current criterion that same-operator deployments do not
qualify. Preserve it as historical input. Do not use it to mint P2 GREEN unless
a later exact contract-reconciliation artifact:

- names both conflicting packages and their digests;
- identifies which rule controls P2;
- is accepted by the Owner and designated verifier; and
- preserves a distinct terminal if independence is weakened.

The shortest uncontested path is D1 Owner plus three unrelated operators.

## 3. Existing technical boundary

The current D1A application requires exactly one genesis validator and emits no
validator updates. The currently preserved successor source is hard-coded for
three validators. Neither can be relabeled as the four-domain P2 network.

P2 itself verifies the roster, not a running chain. After P2 passes, P3 must
build a separately audited four-validator successor genesis. A quarantined
historical four-validator source may be consulted as reference but may not be
executed or promoted without a new admitted source successor and audit.

CometBFT can consume validator updates when an application emits them, but that
general capability does not override this application's implementation.

## 4. Phase plan

### Phase 0 — Preserve STOPs and freeze the contract

Inputs:

- current P2 criteria;
- current critical map;
- current P2 typed miss and decision packet;
- `A0 lane-send` HOLD due to Gate4;
- `triad-fire` HOLD due to `CU_FLAPPING`.

Actions:

1. Record both STOPs as transport/control-plane holds, not P2 evidence.
2. Freeze this blueprint digest.
3. Do not send A0 work or fire the triad from this package.

Exit: `P2_BLUEPRINT_FROZEN_NO_EXTERNAL_EFFECT`.

### Phase 1 — Owner authorizes RFI only

The Owner issues the exact scoped word from
`templates/OWNER_DECISION_WORDS.md`. It permits contact with candidate operators
for information only. It does not permit purchase, click-through terms, account
creation, credentials, deployment, or key generation.

RFI candidates may include Chorus One, Blockdaemon, Figment, and P2P.org, but
their public marketing pages establish only candidacy. They do not prove that
any provider supports this custom private CometBFT application.

Exit: `OWNER_AUTHORIZED_P2_OPERATOR_RFI_ONLY`.

### Phase 2 — Collect and reject incomplete responses

Send the same RFI to at least four candidates. Require a complete response to
every field in `templates/OPERATOR_EVIDENCE_PACKET.md`.

Immediate rejection conditions:

- the operator will not run a custom pinned binary;
- the Owner or another validator operator would retain root/admin access;
- a signer, KMS, CI/CD account, monitoring plane, or on-call team is shared;
- the operator is a subsidiary, reseller, or subcontractor of another selected
  operator without a proven independent control boundary;
- private consensus material would leave the operator's domain;
- no public confirmation channel exists;
- price, availability, jurisdiction, or incident responsibility is unknown.

Exit: at least three acceptable external candidates for D2–D4, plus a complete
D1 Owner packet; otherwise `P0_OPERATOR_EVIDENCE_INCOMPLETE`.

### Phase 3 — Owner selects the four-domain roster

The Owner compares the packets and records:

- D1–D4 identities;
- exact operators and legal entities;
- host/provider account and jurisdiction;
- public P2P endpoint plan and private/loopback RPC posture;
- signer and sign-state custody;
- public confirmation contacts;
- price and availability;
- parent companies and subcontractors;
- every disclosed residual correlation.

Selection is not purchase authority. Exit:
`OWNER_SELECTED_P2_FOUR_OPERATOR_CANDIDATES_NO_PURCHASE`.

### Phase 4 — Separate purchase and onboarding decisions

For each external domain, the Owner separately reviews the displayed recurring
price, term, jurisdiction, SLA, cancellation terms, and scope. One decision may
not authorize all operators unless it enumerates all exact quotes and totals.

After purchase/onboarding authorization, each operator must:

1. create or identify its own infrastructure account;
2. retain exclusive admin credentials;
3. create its own monitoring and incident channel;
4. generate its consensus key inside its own custody boundary;
5. retain private key and sign-state material;
6. return only public key, node ID, endpoint and signed evidence;
7. sign the no-shared-control declaration.

The Owner must not request, receive, escrow, or back up D2–D4 private validator
keys or root credentials.

Exit: four complete, current, signed evidence packets.

### Phase 5 — P0 roster candidate

Populate `templates/FOUR_OPERATOR_ROSTER.md` from the evidence packets. Verify:

- exactly four domains;
- exactly four accountable operators;
- four distinct admin/control planes;
- four unique consensus public keys;
- four unique sign-state writers;
- four public confirmation contacts;
- no unresolved parent/subcontractor/control-plane overlap;
- current cost and availability evidence;
- no private material in the packet.

Exit: `FOUR_VALIDATOR_ROSTER_CANDIDATE_COMPLETE`. This is P0, not P1 or P2.

### Phase 6 — P1 Owner hard-pen seal

The Owner reads every evidence packet, resolves every warning, and signs the
exact roster digest using the P1 wording in the Owner decision template.

Any change to an operator, host account, control plane, signer, key, contact,
price decision, or evidence bytes requires a successor roster and a new P1
seal. Never patch an already sealed roster in place.

Exit: `OWNER_VALIDATOR_ROSTER_SEALED`.

### Phase 7 — P2 independent read verification

The designated verifier must rehash the roster and every cited packet before
reading them. It independently verifies all criteria and must fail closed on
any unresolved shared control.

Required checks:

- P1 seal binds the exact roster digest;
- each operator's legal/public identity resolves;
- every control plane is distinct;
- negative-access evidence shows one domain cannot administer another;
- each consensus public key and node ID is unique;
- each signer/sign-state writer is operator-local;
- private key material is absent from evidence;
- contacts independently confirm willingness and scope;
- costs and availability are current;
- all four accept the exact chain/binary onboarding contract;
- no criterion was waived by analogy to Gate4, Mini triad, host diversity, or
  peer connectivity.

Only a zero-miss result may produce
`CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN`.

### Phase 8 — Hand off to P3, without starting

After P2 PASS, request a new admitted P3 source/genesis task. P3 must produce a
four-validator successor candidate and must not start it. P4 and P5 remain
separate Owner-gated acts.

## 5. Operator research basis

- Chorus One advertises managed white-label validator infrastructure, 24/7
  operations, SLAs, and slashing protection:
  <https://chorus.one/white-label-staking>.
- Blockdaemon documents dedicated nodes with configurable network, node type,
  hosting provider, monitoring, and assisted deployment:
  <https://docs.blockdaemon.com/docs/how-to-deploy-a-node>.
- Figment advertises managed private validator infrastructure with configurable
  software, location, and custody:
  <https://www.figment.io/products/white-label-staking/>.
- P2P.org identifies itself as a non-custodial staking infrastructure provider:
  <https://p2p.org/faq/en/articles/5094277-what-is-p2p-org>.
- Cosmos documents external Tendermint KMS mechanics while warning that its
  walkthrough is not a comprehensive security guideline:
  <https://docs.cosmos.network/hub/v25/validators/kms/kms_ledger>.
- CometBFT documents validator updates generally; this does not imply that the
  current AGNG application emits them:
  <https://docs.cosmos.network/cometbft/v0.37/spec/core/state>.

These sources support candidate discovery and technical refinement only. The
operators' signed responses are the evidence.

## 6. PASS and non-PASS states

| State | Meaning |
| --- | --- |
| `RFI_SENT` | Contact occurred; no candidate acceptance |
| `OPERATOR_WILLING` | One operator is willing; no complete roster |
| `FOUR_VALIDATOR_ROSTER_CANDIDATE_COMPLETE` | P0 only |
| `OWNER_VALIDATOR_ROSTER_SEALED` | P1 only |
| `CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE_GREEN` | P2 PASS |
| `EXACT_SUCCESSOR_GENESIS_CANDIDATE_SEALED` | P3; not chain start |
| `CHAIN_START_ATTEMPT_RECORDED` | P5 attempt; not facticity |

No earlier state may be described as P2 PASS/GREEN.

