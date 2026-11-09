# AGNG C0-Lead Owner Mobile Authorization Bridge v1

**Text-only workflow package for Owner audit.**  
Purpose: two-way, effectful-but-gated authorization notifications between:

- **Desktop / Agentastic** (source of need — terminals in this worktree pause for Owner input), and  
- **iPhone** (Owner approval / deny / modify / route), returning over **Tailscale SSH** into a **C0-owned** session-scoped state store.

Transport out: **Pushover → APNs**.  
Transport back: **iOS Shortcuts → Tailscale SSH → desktop state files**.  
Lead CLI: **C0**. Peer retention: **A0 + G0** remain live; Owner can route through C0 replies.

## Why this exists in *this* project

Under current triad law (`.agentastic/role-map.v5-triad.json` + `WORKFLOWS/aen-triad-mcp-workflow`):

- High-impact and external surfaces (AEN Cosmos, Supabase, Netlify, sign, broadcast, deploy) stay **parked** until triad + E1–E7 + Owner one-shot.
- Owner is often away from the desktop while C0/A0/G0 Agentastic panes still need an exact Owner predicate.
- A single global `auth_status.txt` would cross-talk across panes. This package uses **request-id + lead-root session files** under the worktree.

## Non-goals

- Not a fourth root.
- Not a replacement for `aen-triad` MCP Owner TUI approvals.
- Not an automatic sign/broadcast/deploy executor.
- Not Cursor-owned.
- Not Docker-required (this project’s Agentastic CLIs run natively on macOS; Docker notes are optional only).

## Local binding (fill / confirm — not secrets)

| Binding | Candidate / template | Status |
|---|---|---|
| Worktree root | `/Users/edgardelacruz/Desktop/Codex/2026-07-13/openai-codex-execution-prompt-ag-ng-2` | Observed |
| macOS user | `edgardelacruz` | Observed |
| Host | `Edgars-Air` | Observed |
| Tailscale IPv4 (candidate) | `100.85.12.105` | **Owner must confirm** before Shortcuts SSH host |
| Agentastic role map | `.agentastic/role-map.v5-triad.json` | Prefer over stale `role-map-LATEST` → v4 |
| C0 inbox | `.agng/inbox/c0/` | Existing |
| Bridge state root | `.agng/state/c0/owner-mobile-bridge/` | Create-once at install wave |
| Shortcut name | `AGNG_C0_OwnerAction` | Exact; case-sensitive |
| Pushover app | `AGNG-C0-Owner-Gate` (suggested) | Owner creates; tokens stay out of git |

## Package tree (all text)

```text
agng-c0-owner-mobile-auth-bridge-v1/
├── AGENTS_READ_FIRST.md
├── README.md
├── PACKAGE_INVENTORY.md
├── OWNER_AUTHORIZATION.draft.md
├── docs/
│   ├── CONSTITUTION.md
│   ├── ARCHITECTURE.md
│   ├── THREAT_MODEL.md
│   ├── ROUTING_GRAMMAR.md
│   ├── IOS_SHORTCUT_BLUEPRINT.md
│   ├── DESKTOP_LISTENER_SPEC.md
│   └── INTEGRATION_WITH_AEN_TRIAD.md
├── execution/
│   ├── WAVES.md
│   └── MACHINE_ORDER.md
├── schemas/
│   ├── OWNER_MOBILE_REQUEST.schema.md
│   ├── OWNER_MOBILE_RESPONSE.schema.md
│   └── STATE_FILE.schema.md
├── templates/
│   ├── REQUEST.example.md
│   ├── RESPONSE.example.md
│   └── PUSHOVER_PAYLOAD.example.md
├── prompts/
│   └── C0_LEAD_NOTIFIER_PROMPT.md
├── checklists/
│   └── OWNER_AUDIT_CHECKLIST.md
└── examples/
    └── SCENARIO_AEN_PUBLISH_VIA_G0.md
```

## Success terminal (package-level)

```text
C0_OWNER_MOBILE_BRIDGE_SPEC_AUDITED_READY_TO_INSTALL
```

This terminal means **the text workflow is coherent and Owner-audited**.  
It does **not** mean live Pushover/Tailscale/Shortcuts are configured or that any E-gate is green.

Live install success (later, after Owner secrets) is a separate terminal:

```text
C0_OWNER_MOBILE_BRIDGE_LIVE_SMOKE_GREEN
```

## Relationship to prior reference notes

The Owner-supplied Pushover + Tailscale + Shortcuts reference is adopted as **transport inspiration** and then **hardened** for AGNG:

| Reference idea | AGNG hardening |
|---|---|
| Single `~/agentastic_auth_status.txt` | Per-request files under `.agng/state/c0/owner-mobile-bridge/requests/<requestId>/` |
| Generic triad pause | C0 is sole notifier lead; A0/G0 receive routed work |
| Binary + text edit | Plus **route directives** and **effect-class tags** |
| SSH echo overwrite | Append-only receipt + atomic replace of `response.v1.txt`; never store secrets in response |
| Poll loop | Timeout + expire; fail-closed; no infinite silent wait on production gates |
