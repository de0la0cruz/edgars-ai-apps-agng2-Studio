# Evaluation and real-world acceptance

No embedding model or acceleration layer becomes status quo from a vendor
claim. Use an Owner-labeled, checksummed evaluation set that is not incorporated
into prompts during tuning.

## Minimum evaluation strata

- 20 exact identity/alias/inflection queries, including blocked-alias risks;
- 20 structural queries for headings, typed statements, source ranges, explicit
  relations, and immediate qualifications;
- 30 conceptual queries covering paraphrase, negation, historical senses,
  English/Spanish if present, metaphor, and distant resonance;
- 10 counterexample queries where a close embedding must not be called a
  contradiction, proof, consent, intent, or identity;
- duplicate-source cases such as C12/C13 with independent-evidence collapse;
- orphan/island discovery and remainder/counterpoint cases.

## Hard gates

| Gate | Required |
|---|---|
| Source registry checksum and all base counts | Exact pass |
| Projection reproduction | Byte-for-byte pass |
| Source/corpus writes during indexing/query | Zero |
| Parser range reconstruction on fixtures | Exact pass |
| Explicit relation false positives | Zero on negative fixtures |
| Index/query model digest and dimensions | Exact match |
| Query citations | 100% active-revision backed |
| Semantic epistemic overclaim flags | Zero |
| Candidate path overlap with corpus | Always rejected |
| Backup/restore/rebuild | Matching active identities and counts |
| Existing application tests | No regression |

## Quality and performance gates

Before the run, A0 records target Recall@10, MRR/nDCG, counterpoint coverage,
p95 query latency, indexing throughput, peak resident memory, database size,
local bytes read/written, and remote bytes. Compare:

1. current production retrieval;
2. Tier 1 + Tier 2;
3. each candidate embedding model;
4. fused three-tier retrieval;
5. any optional vector acceleration against exhaustive cosine.

Do not hard-code a favorable threshold after seeing results. The chosen profile
must materially improve the Owner-labeled task without increasing epistemic
violations or losing exact/structural evidence.

## Acceptance receipt

The real-world receipt records the machine/OS/architecture, Node/SQLite/Ollama
versions, corpus and evaluation digests, all component identities, cold/warm
measurements, quality metrics, failures, agent attestations, and whether any
live host/network/AEN action occurred. “Tests pass” is not proof of live
deployment.
