# Independent Validator Domain Criteria (Research-Backed)

This document defines what “independent” means for the four-domain validator roster required by the AGNG W8 / E7 gate.

## Classical BFT baseline
For classical Byzantine Fault Tolerant consensus (Tendermint / CometBFT style, QBFT, IBFT 2.0, etc.):

- n ≥ 3f + 1
- With exactly **four** validators the system tolerates **f = 1** Byzantine or unresponsive validator **only if the faults are independent**.

If two or more validators share an admin domain, cloud account, geographic correlation, or signing infrastructure, a single failure or compromise can exceed the fault bound. Therefore independence is not optional; it is a safety requirement.

## Four mandatory fields for each domain

### 1. Accountable operator or host organization
- Named, identifiable legal entity or established professional operator.
- Public presence (website, legal registration, or equivalent).
- Not anonymous, not a transient alias, not a subsidiary or pure reseller of another domain already in the set.

### 2. Independent admin / failure domain
- Distinct administrative control from the other three domains.
- Distinct infrastructure failure boundary:
  - Different cloud accounts **or** different bare-metal providers preferred.
  - Different geographic regions or legal jurisdictions preferred.
  - Separate operational teams and monitoring preferred.
- **Same-operator multi-region does not qualify** as independent. Research (Distributed Validator Technology literature, institutional due-diligence guides) distinguishes same-operator geographic redundancy from true multi-operator independence.

### 3. Unique consensus sign-state writer
- Each domain controls its own signing key material or remote-signer / HSM identity.
- No shared signing service or common key-management plane that could produce correlated signatures.
- Double-sign / slashing protection is local to the domain or independently verifiable.
- Threshold / DVT schemes are acceptable only when the participating operators themselves satisfy the independence criteria above.

### 4. Public confirmation contact
- Verifiable public channel (official website contact form, documented operations email, verified social handle, or equivalent).
- Allows the Owner or a third party to confirm the operator’s existence, identity, and willingness to participate in the set.

## Supporting research principles
- Fault independence requires configuration diversity so that one underlying fault does not compromise more than f replicas (see Yu, “Fault Independence in Blockchain”, arXiv 2306.05690 and related BFT literature).
- Institutional validator due-diligence (P2P.org, Liquify, Messari DVT reports, SOC 2 / ISO guidance) emphasizes:
  - Hardware or dedicated-instance ownership
  - Key separation (HSM or remote signer not co-located with the validator process)
  - Geographic and jurisdictional diversity
  - External attestations and public accountability
- Software-only custody of the chain itself does **not** waive the independent-validator requirement. The validators must still be independent of one another.

## Forbidden practices
- Inventing or synthesizing domain names, organizations, contacts, or key commitments.
- Treating one operator’s multi-region or multi-cloud deployment as multiple independent domains.
- Elevating any candidate into the confirmed roster without explicit Owner hard-pen confirmation of all four fields.
- Claiming the W8 gate is satisfied while any of the four domains is incomplete or Owner-unconfirmed.

These criteria are deliberately strict. They match both classical BFT safety assumptions and contemporary institutional practice for production validator sets.
