# Host identity

COSMOS-IL is specific to **this** host's incoming and inbox. Do not infer Air. Do not infer a Mini ZIP. Do not treat Docker as the host.

| Key | Value (re-measure each session) |
|---|---|
| Role | Live Mini / AG:NG-2 |
| Hostname | `unknown3249AD9DABCF` |
| Worktree | `/Users/edgardelacruz/Desktop/openai-codex-execution-prompt-ag-ng-2` |
| Arch | `arm64` |
| `hw.memsize` | `25769803776` (24 GiB) — verify `sysctl hw.memsize`; do not infer from the S10.10 label |
| `hw.ncpu` | `12` |
| Swap fence | ≥ 8 GiB used → HOLDING. Keep 7B pin. Do not pull `qwen2.5:14b-instruct` or 32B. |

Agentastic transparency already present for agents on this host: each lane's terminal projection is visible via `dev … agents`; S15A lets roots see each other's task/result directives; S11 lists pending inbox/outbox per endpoint. The missing piece was the centralized lens, not the inboxes.
