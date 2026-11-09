# EXECUTION_STEPS.md — Path 1 Agent Workflow

Execute these steps in order. Write every artifact into the `evidence/` directory.  
Ask the Owner for missing credentials or decisions when required. Do not invent.

---

## Step 0 — Inventory existing Domain 1
1. Locate any already-existing validator domain / operator that will serve as Domain 1.
2. Record in `evidence/domain1_inventory.md`:
   - Operator / organization name
   - Admin / failure domain description
   - Signing identity location or commitment
   - Confirmation contact
3. If Domain 1 does not yet meet the four fields, note the gaps. Do not proceed to create Domains 2–4 until Domain 1 is at least documented.

---

## Step 1 — Define the three new domains (Owner-controlled)
Create three distinct domain identities. Recommended naming pattern (Owner may override):

- Domain 2: `agng-val-alpha` (or Owner-chosen name)
- Domain 3: `agng-val-beta`
- Domain 4: `agng-val-gamma`

For each domain record in `evidence/domainN_spec.md`:
- Intended accountable operator / organization name (may be a new legal entity, a DBA, or a clearly separated team under the Owner)
- Intended admin domain strategy (see Step 2)
- Intended signing strategy (see Step 3)
- Intended confirmation contact (see Step 4)

Obtain Owner approval of the three names and strategies before creating resources.

---

## Step 2 — Establish independent admin / failure domains
For each of the three new domains you must create a **genuinely separate admin boundary**.

Acceptable patterns (choose one or mix, with Owner approval):
- Separate cloud accounts (recommended): new AWS account, new GCP project/billing account, new Azure subscription, or equivalent. No shared root / owner credentials with Domain 1 or each other.
- Separate bare-metal or dedicated hosts with independent management credentials.
- Strongly isolated environments (different VPCs + different IAM roles + different SSH keypairs + different monitoring accounts) **only if** the Owner accepts that this is the maximum separation currently available and documents the residual correlation risk.

Actions the agent must perform (under authorization):
1. Create or identify the separate cloud account / project / host for each domain.
2. Create unique admin credentials (IAM users/roles, SSH keys, API keys) that are **not** shared with any other domain.
3. Record the account IDs, regions, and credential locations in `evidence/domainN_admin.md`.
4. Prove isolation: show that a credential from Domain 2 cannot administer Domain 3 or Domain 1.

Do **not** reuse the same cloud account with different regions or the same root credentials.

---

## Step 3 — Create unique consensus signing identities
For each of the three new domains generate **distinct** signing material.

Recommended approach:
1. Generate a fresh keypair (or HSM-backed key if available) for each domain.
2. Store the private material under the corresponding domain’s admin domain only.
3. Record the public key / address / validator identity in `evidence/domainN_signing.md`.
4. Never copy private keys between domains.

If the consensus software requires a specific key format, follow that format.  
If remote signers or HSMs are available, prefer them.  
Write a short note describing how double-sign protection will be maintained for each key.

---

## Step 4 — Establish Owner-verifiable confirmation contacts
Each domain needs a contact that the Owner (and later the other agents) can verify.

Acceptable options under Path 1:
- Distinct email addresses controlled by the Owner (e.g. val-alpha@owner-domain, val-beta@owner-domain, …)
- Distinct public keys / Matrix / Signal / other channels that the Owner controls and can prove ownership of
- Distinct GitHub / website contact pages if the Owner is standing up separate operator identities

Record each contact and the proof of Owner control in `evidence/domainN_contact.md`.

---

## Step 5 — Produce the filled roster
Once Domains 2–4 have evidence for all four fields:

1. Copy `templates/ROSTER_FILL.md` to `evidence/OWNER_CONFIRMED_VALIDATOR_ROSTER_DRAFT.md`.
2. Fill every field for Domains 1–4 using only the evidence you created.
3. Leave the Owner attestation and signature lines blank.
4. Present the entire `evidence/` directory + the draft roster to the Owner.

---

## Step 6 — Owner hard-pen confirmation
Stop and wait.  
The Owner must review the evidence, complete the attestation lines, and supply hard-pen / signature evidence.  
Only after the Owner returns a signed roster may this package be considered complete and handed to the other agents (C0/G0/A0) to advance the W8 gate.

---

## Step 7 — Handover package
Create `evidence/HANDOVER.md` containing:
- List of all evidence files
- Summary of the four domains
- Location of the signed roster
- Explicit statement that the agent did not invent any external organizations and that all domains are Owner-controlled with the separation documented above

This completes Path 1.
