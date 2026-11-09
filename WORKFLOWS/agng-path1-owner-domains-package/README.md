# AGNG Path 1 — Owner-Controlled Independent Domains Package
**Executable workflow for an autonomous desktop agent**

This package is given to a desktop AI agent (C0 / G0 / A0 style) that has computer-use access under Owner authorization. Its sole purpose is to help the Owner stand up **three additional independent domains** that the Owner controls, produce the required evidence, and correctly fill the confirmation roster so the W8 / validator-independence gate can pass.

## Critical constraints (do not violate)
- Domains must have **real separation**: different admin credentials, different cloud accounts (or clearly isolated environments), different signing keys, different confirmation contacts.
- Same-operator multi-region with shared credentials does **not** count.
- The agent must produce evidence that can be inspected. No invented organizations or fake contacts.
- Final confirmation still requires Owner hard-pen / signature on the completed roster.

## Goal
Produce a completed `OWNER_CONFIRMED_VALIDATOR_ROSTER` with four domains (the existing one + three new Owner-controlled ones) that satisfies the four required fields for each domain.

## Package contents
```
agng-path1-owner-domains-package/
├── README.md
├── prompts/
│   └── EXECUTIVE_PROMPT.md          ← paste this into the desktop agent
├── process/
│   └── EXECUTION_STEPS.md           ← step-by-step what the agent must do
├── criteria/
│   └── MINIMUM_SEPARATION.md        ← what counts as independent under Path 1
├── templates/
│   ├── DOMAIN_SPEC.md
│   └── ROSTER_FILL.md
├── scripts/                         ← optional helper scripts the agent may use
│   └── generate_signing_identity.sh
└── evidence/                        ← agent writes all proof here
```

## How the Owner uses this
1. Download / place this folder on the desktop machine the agent can access.
2. Paste `prompts/EXECUTIVE_PROMPT.md` into the autonomous agent.
3. Authorize the agent for computer use, cloud account creation (if needed), and key generation.
4. The agent executes the steps in `process/EXECUTION_STEPS.md`.
5. When finished, the agent presents the filled roster + evidence directory for Owner hard-pen confirmation.
6. Owner signs. The roster is then given to the other agents (C0/G0/A0) to advance W8.

This is the fastest legitimate path when the Owner can control the infrastructure.
