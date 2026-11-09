# Surfaces — supported vs undocumented mutation

The local audit shows inboxes already exist in three senses. COSMOS-IL is a **projection-and-orchestration layer** over them. It is not a fourth bus and not an authority plane.

## 1. Agentastic terminal inbox projections

Supported **read** (via `dev` CLI, JSON):

- `dev --json instances`
- `dev --json --instance <id> agents`
- `dev --json --instance <id> capabilities`

Supported **write** (documented on this host):

- `dev --instance <id> send <terminal_id> <message>` — only to `terminal_id` from `.agentastic/.state/route-live-LATEST.json`, gated by `.agentastic/routing/inject-allowlist.v3-m-triad.json`
- `.agentastic/routing/inject-to-agentastic-roots.sh` (roots only; Mini aliases `M-A0`→A0 etc. are not a fourth root)
- Owner Phase-1 actuation: `dev notify --worktree <owner_path> --title <performative> --subtitle <src_msg_id> --body <instruction half only>` when the live CLI exposes `notify`. If `notify` is absent, fall back to allowlisted `dev send`. Do not invent a third injector.

Screen stuff is a best-effort notice to `agng-*` sessions only. It is not custody.

**Undocumented mutation:**

- Writing `.agentastic__inbox__*.md` / pane-spool markdown
- `screen -X stuff` to legacy `claude-*` / plain `codex`/`claude`/`grok` sessions
- Treating `dev send` trails or notification streams as the durable work record
- Injecting to CUR0 as a root (`allowedAsRootTarget: false`)

Agentastic settings already say: no Agentastic session is a writing pen; no Agentastic transcript replaces a canonical capsule.

## 2. Sector 9 / S15A durable spools + Redis pointers

Package (dir still says 9; named collision; not S09 COSMOS):  
`WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.13-mini-host-binding-successor/`

Supported:

- `agng-sector9 consume --root --task` (load incoming; does **not** establish AEN authority)
- `agng-sector9 consume-result --root --task --sha256`
- `agng-sector9 dispatch` / `put-capsule` / `get-capsule` / `result`
- Agentastic directives `SECTOR9_TASK` / `SECTOR9_RESULT` via the package adapter (`dev send` of a fixed directive string)
- Redis used **only** as pointers by that package

**Undocumented mutation:** writing `spool/incoming|outgoing|results/**` or Redis keys outside `agng-sector9`.

## 3. Sector 11 cross-host inbox/outbox

Package: `WORKFLOWS/agng-sector11-dual-host-mirror-fabric-v1.0.0/`

Supported:

- `pending ENDPOINT` — list
- `consume --endpoint --message --sha256` — inspect payload only
- `complete --endpoint --message --sha256 --disposition` — owner handling
- `create` → `storeOutgoing`; `receive` → `acceptEnvelope`
- `SECTOR11_PENDING` directive via `dev send` (`inspect only with agng-sector11 consume …`)

**Undocumented mutation:** writing `inbox/<endpoint>/pending|handled` or `outbox/` except through `agng-sector11`.

## 4. Historical drained copies (observe only)

`.agng/inbox/<lane>/` and `.context/*/drained/` are historical. First-contact HISTORY may read them. They are not a live bus. Do not drain or rewrite them.

## Delivery planes

- **Host-local (this Mini):** `dev-notify` / allowlisted `dev send` / `agng-sector9`.
- **Mini↔Air:** existing `agng-sector11` (`create` / `receive` / `pending` / `consume` / `complete`). COSMOS-IL does not open SSH.
- Inventing `cosmos-il-ssh` or a COSMOS bus → `ERR_FOURTH_BUS`.
- Notify-to-Air, or S11 used as the intra-Mini plane → `ERR_DELIVERY_PLANE`.
- An S11 receipt does not establish AEN authority or semantic success.

## Classification API

`classifyOperation({ surface, verb, actor, owner, path })` returns `SUPPORTED_READ` | `SUPPORTED_WRITE` | `UNDOCUMENTED_MUTATION` | `ERR_FOREIGN_INBOX`.
