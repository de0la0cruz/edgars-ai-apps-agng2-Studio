# Source-verified vendor facts

Verified 2026-08-13. Re-run `aenmesh audit` and consult current primary documentation before changing a live host.

## MCP protocol

The MCP lifecycle requires initialization first, with protocol-version and capability negotiation, followed by the client’s initialized notification. This package uses the official JavaScript SDK rather than the line-oriented pseudo-MCP proxy shown in older reference material.

- [MCP lifecycle specification](https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle)
- [Official TypeScript SDK](https://github.com/modelcontextprotocol/typescript-sdk)

## Codex

Current local Codex clients support stdio and Streamable HTTP MCP servers. Codex stores MCP config in `config.toml`—normally `~/.codex/config.toml`—and the desktop app, CLI, and IDE extension share the configuration for the same Codex host. Current CLI management is `codex mcp add/list/login`; the TUI exposes `/mcp`. Server `instructions` are consumed during initialization.

- [OpenAI Codex MCP documentation](https://developers.openai.com/codex/mcp)

This invalidates the supplied reference’s `.codexrc`, `codex.config.json`, and `~/.codex/mcp.json` assumptions for current Codex.

## Claude Code

Current Claude Code supports local stdio, remote HTTP, deprecated SSE, and WebSocket MCP transports. Local stdio syntax uses `claude mcp add … -- <command>`. User scope is private and cross-project; project scope writes `.mcp.json` and requires workspace trust/approval. `claude mcp list` reports connected, authentication-needed, failure, or pending-approval state.

- [Claude Code MCP documentation](https://code.claude.com/docs/en/mcp)

The package uses the provider CLI instead of writing guessed JSON into `.claude/settings.json`.

## Grok Build

Current first-party Grok Build is a terminal coding agent with MCP support. `grok mcp add/list/remove/doctor` manages servers; user config is `~/.grok/config.toml`, project config is `.grok/config.toml`, and `grok inspect` shows discovered MCP sources. Current documentation confirms compatibility loading from Claude/Cursor/project MCP files, but Grok’s own config has higher priority. That compatibility is discovery convenience, not a cross-provider permission or custody mechanism.

- [Grok Build overview](https://docs.x.ai/build/overview)
- [Grok Build MCP server documentation](https://docs.x.ai/build/features/mcp-servers)
- [First-party Grok Build source](https://github.com/xai-org/grok-build)
- [xAI Grok Build announcement](https://x.ai/news/grok-build-cli)

## Agentastic

Agentastic is the terminal host, not the context ledger. Its internal `dev` CLI is injected into Agentastic terminals, with local socket/terminal context. Current interfaces include `dev session split output`, `dev session run`, `dev notify`, worktree controls, and agent task submission. This package uses only pane creation/run and notifications; it does not send paid provider prompts automatically.

- [Agentastic internal dev CLI](https://www.agentastic.dev/docs/reference/dev-internal)
- [Agentastic provider support](https://www.agentastic.dev/docs/features/providers)
- [Agentastic installation](https://www.agentastic.dev/docs/installation)

## Supabase

Current Supabase MCP is a remote OAuth-capable server at `https://mcp.supabase.com/mcp`, with a local CLI endpoint at `http://localhost:54321/mcp`. Official security guidance says not to connect it to production data; project scoping, read-only mode, feature filtering, development branches, and manual approvals reduce risk. A 2026 breaking change makes explicit Data API grants increasingly important; RLS and role grants are separate controls.

- [Supabase MCP server guide](https://supabase.com/docs/guides/ai-tools/mcp)
- [Supabase remote MCP announcement](https://supabase.com/changelog/39434-supabase-remote-mcp-server)
- [Data API exposure breaking change](https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically)

No Supabase server is installed or authorized by this package.

## Netlify

Netlify’s CLI distinguishes draft/manual deploy behavior from a production deploy using `netlify deploy --prod`. Current Netlify supports a remote MCP setup, secrets controls, and an enforce-Git-deployment setting that can block direct production publication through CLI/MCP/API. A later Netlify work package should prefer a preview context, secrets controls, enforced Git production workflows, and rollback evidence.

- [Netlify agent/MCP setup](https://docs.netlify.com/build/build-with-ai/agent-setup-guides/agent-setup-overview/)
- [Netlify CLI and production deploy distinction](https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/)
- [Netlify Git deployment enforcement](https://docs.netlify.com/build/git-workflows/overview/)
- [Netlify Secrets Controller](https://docs.netlify.com/build/environment-variables/secrets-controller/)

No Netlify server, site, token, or deploy is created by this package.
