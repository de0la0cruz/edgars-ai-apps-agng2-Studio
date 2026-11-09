# G0 operator quick commands

```bash
uv tool install graphifyy
hash -r
graphify --help

# consumers only — not a Grok platform target
graphify install --project --platform agents
graphify claude install --project
graphify codex install --project

graphify .
graphify hook install
graphify query "…"
```

Codex `~/.codex/config.toml`:

```toml
[features]
multi_agent = true
```

| Agent | Invoke |
|-------|--------|
| Claude | `/graphify .` |
| Codex | `$graphify .` |
| Grok | shell `graphify` as operator only |
