# Agents: read this first

Package: `agng-c0-owner-mobile-auth-bridge-v1`  
Class: **TEXT-ONLY AUDITABLE WORKFLOW** (no live secrets, no auto-install, no auto-deploy)

## Who you are in this package

| Identity | Role in this bridge |
|---|---|
| **C0** (Codex) | **LEAD notifier.** Opens Owner-mobile gates from the Agentastic C0 terminal; owns the desktop listener; injects PEACH/MCP owner-request envelopes; routes Owner replies to A0/G0. |
| **A0** (Claude) | Peer root. Receives routed audit / verify / Owner-facing verification tasks. Does **not** own the mobile push pipe. |
| **G0** (Grok) | Peer root. Receives routed **AEN publish / external provider / Netlify / Cosmos ops** tasks after Owner approval. Does **not** own the mobile push pipe. |
| **CUR0 / Cursor** | `BOUNDED_HARD_PEN` only. Never required for this bridge; never receives Pushover tokens or SSH credentials. |
| **Agentastic** | Terminal host / pane supervisor — not a fourth root. |
| **Owner (Edgar)** | Sole human approver on iPhone; sole issuer of E4-class effect permits. |

## Mandatory behavior

1. This package is a **candidate workflow**. Do not treat presence of these files as installed GREEN.
2. Never put Pushover tokens, SSH passwords, or private keys in the worktree, PEACH, or receipts.
3. C0 may **request** Owner authorization; C0 may **not** self-approve E4 external effects.
4. Approving “publish to AEN” on iPhone is **not** a Cosmos sign/broadcast. It authorizes C0 to route a work order to **G0** under triad/E-gate law.
5. Owner reply text may include explicit route directives (`ROUTE:G0`, `ROUTE:A0`, `ROUTE:TRIAD`). Absent a route, C0 holds and asks one clarifying question — no silent fan-out.
6. Read `docs/CONSTITUTION.md` before any implementation attempt.

## Read order

1. `AGENTS_READ_FIRST.md` (this file)
2. `README.md`
3. `docs/CONSTITUTION.md`
4. `docs/ARCHITECTURE.md`
5. `docs/THREAT_MODEL.md`
6. `execution/WAVES.md`
7. `execution/MACHINE_ORDER.md`
8. `schemas/*` and `templates/*`
9. `prompts/C0_LEAD_NOTIFIER_PROMPT.md`
10. `checklists/OWNER_AUDIT_CHECKLIST.md`
