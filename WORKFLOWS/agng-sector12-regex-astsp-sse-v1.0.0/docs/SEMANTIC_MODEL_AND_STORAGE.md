# Semantic model and storage

## Binding contract

An embedding profile is usable only when all of these are frozen:

- local provider and loopback endpoint;
- exact model tag and installed model digest from Ollama `/api/tags`;
- output dimensions and L2 normalization;
- parser and chunker identities;
- maximum input size with `truncate:false`;
- evaluation-set digest and acceptance result.

A tag is human convenience; the digest is the identity. Changing any field
creates a new profile and requires new vectors. Historical receipts keep the
old profile.

## M4 choices

Start by benchmarking, not installing every model:

| Candidate | Use case to test | Tradeoff |
|---|---|---|
| EmbeddingGemma 300M | Efficient multilingual on-device default | Shorter context than larger alternatives; Gemma terms apply |
| Qwen3-Embedding 0.6B | Longer, instruction-aware multilingual/code retrieval | More memory and latency; task instructions must be stable |
| BGE-M3 | Dense+sparse+multi-vector experimentation and long multilingual input | Larger stack and more complex retrieval calibration |

The Owner’s philosophical terminology, spelling variants, English/Spanish
passages if present, negations, and long headings must be in the evaluation
set. Public leaderboards do not replace corpus-specific judgment.

Apple MLX can be a later local inference adapter. MLX’s unified memory means
CPU and GPU operations can access MLX arrays without copying them between
separate pools. It does not mean independently hosted Codex, Claude, and Grok
sessions share vendor KV caches or one process address space.

## Storage

Vectors are Float32 BLOBs attached to chunk and profile identities. The
reference search is exact cosine over active rows. FTS5 provides a separate
lexical rank. This avoids an always-on vector server and keeps the first
activation easy to backup and audit.

If scale measurements require an approximate or native vector index, install a
pinned adapter behind the same interface, rebuild from source chunks, compare
recall against exhaustive search, and preserve the reference result in the
acceptance receipt.
