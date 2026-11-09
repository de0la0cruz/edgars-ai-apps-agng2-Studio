# The REGEX-ASTsp-SSE protocol

## Tier 1 — REGEX / Regular Exchange

Tier 1 answers: “Which controlled lexical identities occur here?” It uses the
source registry’s preserved expressions and resolves each match to the
independent exchange entry, original surface, canonical surface, exact offsets,
source revision, scope, and provenance.

It does not interpret the passage’s posture or truth. Ambiguous single words
retain the current ontology’s anchor and ranking controls.

## Tier 2 — ASTsp / structural parsing

Tier 2 answers: “Where is this evidence in the document or program structure?”

The portable parser covers the corpus-oriented grammar: frontmatter, headings,
paragraphs, blockquotes, lists, fences, typed statements, source positions, and
explicit bracket relations. It identifies itself as non-conformant with the
entire CommonMark grammar, so no agent may silently advertise it as a full
Markdown parser.

For production Markdown with extensions, use a pinned `remark-parse`/mdast
adapter and store the parser/package versions. For source code, use Tree-sitter
to produce its concrete syntax tree and normalize selected nodes into the
Sector 12 structural IR. Use reviewed Tree-sitter queries or ast-grep rules for
search/refactor operations. Regex is not a fallback parser for code.

Safe code rewriting is a separate effect: emit a patch, run language tests, and
pass current custody. A structural match does not authorize a rewrite.

## Tier 3 — SSE / semantic search and embeddings

Tier 3 answers: “Which chunks are near this query under one frozen embedding
model?” It stores normalized vectors with exact chunk text digest, model name,
installed model digest, dimensions, and profile.

The default host candidate is a small local multilingual embedding model via
Ollama on loopback. `embeddinggemma` is a reasonable M4 starting point because
Google describes it as a 300M on-device model trained across 100+ spoken
languages; it is not canonically “best.” Qwen3-Embedding-0.6B and BGE-M3 are
evaluation candidates when longer context, multilingual, sparse, or reranking
requirements justify their additional cost.

Index and query must use the same model. Inputs use `truncate:false`; an
oversized chunk is an indexing failure to fix, not silently shortened evidence.

## Fusion

Raw regex hit counts, FTS5 BM25 values, structural ranks, and cosine similarity
do not share a calibrated numeric scale. Sector 12 therefore ranks within each
tier and applies Reciprocal Rank Fusion:

```text
RRF(document) = Σ 1 / (k + rank_tier(document))
```

The default `k=60` is configuration, not metaphysics. Every result exposes its
per-tier ranks and source citation. Exact source selection and active revision
filters occur before fusion.
