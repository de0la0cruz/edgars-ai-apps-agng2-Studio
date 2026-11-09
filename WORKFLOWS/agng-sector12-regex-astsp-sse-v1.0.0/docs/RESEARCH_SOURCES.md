# Primary-source research ledger

Research was checked on 2026-08-25. Implementation conclusions, not marketing
superlatives, control this package.

## Structural parsing

- Tree-sitter introduction: <https://tree-sitter.github.io/tree-sitter/>
  — incremental concrete syntax trees, error tolerance, official bindings.
- Tree-sitter query syntax:
  <https://tree-sitter.github.io/tree-sitter/using-parsers/queries/1-syntax.html>
  — node, field, error, missing-node, and supertype queries.
- CommonMark 0.31.2: <https://spec.commonmark.org/0.31.2/>
  — unambiguous Markdown parsing and conformance examples.
- remark/remark-parse: <https://github.com/remarkjs/remark> and
  <https://unifiedjs.com/explore/package/remark-parse/>
  — CommonMark parsing to mdast with positional nodes.
- ast-grep guide: <https://ast-grep.github.io/guide/introduction.html> and
  <https://ast-grep.github.io/guide/rule-config.html>
  — Tree-sitter-backed structural search and atomic/relational/composite rules.

## Local embeddings and Apple Silicon

- Ollama embeddings: <https://docs.ollama.com/capabilities/embeddings>
  — batch embeddings, cosine guidance, same model for index/query.
- Ollama embed API: <https://docs.ollama.com/api/embed>
  — input arrays, dimensions, and explicit truncation behavior.
- Ollama model list API: <https://docs.ollama.com/api/tags>
  — installed model digest used by the binding.
- Google EmbeddingGemma model card:
  <https://huggingface.co/google/embeddinggemma-300m>
  — 300M, on-device focus, 100+ spoken languages.
- Qwen3-Embedding technical release:
  <https://qwenlm.github.io/blog/qwen3-embedding/>
  — 0.6B/4B/8B profiles, 32K sequence length, configurable dimensions.
- BAAI BGE-M3 model card: <https://huggingface.co/BAAI/bge-m3>
  — dense, sparse, multi-vector retrieval and 8,192-token multilingual profile.
- Apple MLX: <https://github.com/ml-explore/mlx> and
  <https://github.com/ml-explore/mlx/blob/main/docs/src/usage/unified_memory.rst>
  — Apple-silicon array framework and its actual unified-memory semantics.

## Retrieval and storage

- SQLite FTS5: <https://www.sqlite.org/fts5.html>
  — BM25 behavior, rank, content modes, update consistency, integrity checks.
- Node 24 SQLite: <https://nodejs.org/download/release/latest-v24.x/docs/api/sqlite.html>
  — built-in database, prepared statements, BLOBs, defensive mode, backup.
- sqlite-vec upstream: <https://github.com/asg017/sqlite-vec>
  — portable vector extension; upstream explicitly identifies it as pre-v1.
- Cormack, Clarke, and Buettcher, “Reciprocal rank fusion outperforms…”:
  <https://research.google/pubs/reciprocal-rank-fusion-outperforms-condorcet-and-individual-rank-learning-methods/>
  — primary publication for rank fusion.

## Agent adoption

- Codex `AGENTS.md`: <https://learn.chatgpt.com/docs/agent-configuration/agents-md>
  — startup instruction chain, root-to-CWD precedence, and byte budget.
- Claude Code setup/memory: <https://docs.anthropic.com/en/docs/claude-code/getting-started>
  and <https://docs.anthropic.com/en/docs/claude-code/memory>
  — local CLI and project instruction/import model.
- xAI Grok Build: <https://x.ai/news/grok-build-cli>,
  <https://x.ai/news/introducing-goal>, and
  <https://x.ai/news/grok-build-open-source>
  — terminal agent, long-running goal mode, and evolving open harness.

## Corrections to the supplied draft

- Tree-sitter produces a concrete syntax tree; “AST” is the normalized Sector
  12 structural IR, not a claim about Tree-sitter’s raw tree.
- Heading nesting does not encode premise-to-conclusion entailment.
- Embeddings carry similarity, not subconscious content or contradiction proof.
- Coding-agent subscription tiers do not supply a local embedding engine.
- MLX unified memory does not share KV caches across independent vendor CLIs.
- `sqlite-vec` is optional rather than the unqualified production default.
- No background agent edits source notes; generation is candidate-only.
