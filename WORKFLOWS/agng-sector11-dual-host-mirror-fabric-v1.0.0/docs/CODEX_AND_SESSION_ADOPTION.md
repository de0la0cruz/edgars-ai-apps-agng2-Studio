# Codex and existing-session adoption

Codex project guidance is loaded when a run starts, using the applicable
`AGENTS.md` chain from project root toward the working directory. Copying a new
workflow into an already-running session is therefore not assumed to update the
session's instructions.

Sector 11 uses both paths:

1. Append the bounded text in `prompts/AGENTS_SNIPPET.md` to the canonical
   project-root `AGENTS.md` after review. Do not clobber existing instructions.
2. For the existing nine sessions on each host, send one fixed, content-addressed
   adoption directive to the exact terminal UUID. The directive contains only a
   message ID, digest, type, and the local `consume` command; the signed payload
   contains the actual contract.
3. Record Agentastic instance, terminal UUID, directive digest, and result.
4. A session that cannot restate its host-qualified identity and authority
   boundary is not adopted and remains parked.

Keep the aggregate project instruction chain within Codex's configured project
documentation limit. The default documented limit is 32 KiB; the snippet is
intentionally short and points to the canonical workflow for detail.

Official reference: <https://learn.chatgpt.com/docs/agent-configuration/agents-md>
