# Named-tool disposition — AGNG-SIX-AGENT-SYNCHRONY/1.0.0

This overlay installs none of the tools below. Zero package downloads is the successful baseline.

## Baseline plane (reuse, do not replace)

- Agentastic providers and ACP/native transports: https://www.agentastic.dev/docs/features/providers
- Agentastic system-wide `dev` CLI: https://www.agentastic.dev/docs/reference/dev-system
- Agentastic worktrees: https://www.agentastic.dev/docs/how-to/git-worktrees
- Agentastic current release notes: https://www.agentastic.dev/whats-new
- Codex `AGENTS.md`: https://learn.chatgpt.com/docs/agent-configuration/agents-md
- Git worktrees: https://git-scm.com/docs/git-worktree
- Git bundles: https://git-scm.com/docs/git-bundle

Sectors 9 and 11 remain the tasking, capsule, spool, PEACH, and cross-host relay planes. Sector 12 remains retrieval only. Git object transport remains the source-result plane.

## Do not install

- **OpenSearch** — search/analytics infrastructure; overlaps Sector 12 and adds a heavy service. https://docs.opensearch.org/latest/install-and-configure/
- **Cleark** — no authoritative project was identifiable from the supplied spelling. Do not guess Clerk or install anything without an exact repository URL and separate review.
- **Mem0** — long-term agent memory with its own extraction, LLM, embedding, and vector-store path. Competing noncanonical memory beside Sector 12. https://github.com/mem0ai/mem0
- **Port** — internal developer portal/catalog; duplicates the local status/authority view. https://github.com/port-labs
- **NATS / Temporal / Ray / Nomad / Syncthing** — useful in other architectures; duplicative or too broad here. Revisit only after a measured gap that Sectors 9/11, Agentastic, and Git cannot close.

## Consider later only under a separately admitted successor

- **Chainguard** — hardened container images and supply-chain material. Only when an already-approved containerized runtime needs a pinned production image; not a coordination layer. https://edu.chainguard.dev/chainguard/containers/overview/
- **Meticulous** — record/replay end-to-end web-application testing. Only for an explicit browser/UI testing lane with privacy review. https://github.com/alwaysmeticulous/meticulous-sdk
- **Roboflow** — computer-vision inference/workflows. Only for an explicit image/video perception task under Sector 10 custody. https://github.com/roboflow/inference
