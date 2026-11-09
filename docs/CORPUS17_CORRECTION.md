# Corpus-17 critical terminology correction

## Identity and scope

The critical correction is an additive component of the existing AG:NG ontology runtime. It is not a corpus synchronization, a new application, a replacement ontology, or a claim that source referents exist.

- component: `agng-corpus17-critical-terminology-v1@1.0.0`
- artifact: `knowledge/regex/terminology/corpus17-critical-terminology.v1.json`
- SHA-256: `329a03ef0570656963ed15dadb2af3eaa49eea1b2c1127d1ccbd1dd7d0cef519`
- bytes: `193983`
- composition: immutable base → field-modulation → audited seed → Corpus-17 correction
- contextual annotation: `corpus17-context.v2`
- query expansion: `corpus17-critical-v1`

The loader refuses the correction if the immutable base, field-modulation overlay, seed prerequisite, correction artifact, or any supporting evidence checksum/count differs from the manifest. The earlier three artifacts remain byte-identical.

## Evidence contract

The versioned correction schema verifies 17 source identities, 9 seed and 8 later identities, 842,164 counted words, 816,409 unique-content words, 81 authoritative chunks, and the exact C12/C13 duplicate SHA-256. C12 and C13 remain separate citation identities but belong to one content-equivalence group with an independent-evidence divisor of two.

Supporting evidence is stored under `knowledge/regex/terminology/supporting/`:

- 143 C02 Rhizomic statements: 163 parsed relations, 128 atomic hyperedges, 35 directed translations, and 17 raw unparsed clauses;
- 166 explicit arrow chains and 348 extracted adjacent edges retained as evidence only, never generic causality;
- one exact C12/C13 duplicate-content record.

Raw source documents, reading chunks, and candidate pools are not committed to this repository.

## Delta-to-runtime mapping

| Delta material                     | Executable/storage boundary                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| 3 identity repairs                 | Stable correction concepts/surfaces and source-versioned senses in `terminology.ts` and ontology registry tables                       |
| 17 blocked aliases                 | Negative, non-expanding `blocked_alias` relations plus canonicalization/query-expansion guards                                         |
| 8 schema repairs                   | Exact posture migration, 86 risk-rank repairs, 41 category unions, malformed normalization repair, and component dependency validation |
| 4 role/category repairs            | Runtime lexical metadata with category union and existing role vocabulary                                                              |
| Essential/developmental terms      | Adjudicated lexical ranks plus stable source-located senses; all other records remain versioned correction records                     |
| Typed relations/non-collapse rules | Stable atomic concept endpoints, negative-edge guards, exact locators, and raw-predicate provenance                                    |
| Rhizomic structures                | Atomic hyperedges and directed analogical navigation with non-transfer guardrails/metaphor passports                                   |
| Arrow extraction                   | `ontology_relation_evidence`; evidence-only and non-expandable                                                                         |
| 7 recursion architectures          | Stable endpoint sequences with exact locators and guardrails                                                                           |
| C12/C13 overlap                    | `ontology_content_equivalence_groups` and per-retrieval-source evidence weight                                                         |
| Nine tranche-C conflicts           | Source-versioned correction records/senses and server-side developmental conflict gates                                                |
| Retrieval/synthesis                | Separate lexical, typed-relation/hyperedge, transition, semantic, and source-boundary contributions in provenance                      |

The deterministic installer currently materializes 1,291 correction-owned concepts (including non-lexical stable graph endpoints), 281 source-located senses, 271 surfaces, 207 typed/negative relations, 166 hyperedges/raw clauses, 166 evidence-only arrow chains, 345 correction records, 7 recursion architectures, and 1 content-equivalence group. Repeated installation must return the same counts.

## Controlled epistemic dimensions

New contextual annotations use the audit’s 13 source postures and exact underscore-form polarity labels. Correction senses separately retain grammatical polarity, referent status, authority rank, scale, voice provenance, review state, and five-field metaphor passports. `source_local_provisional` is authority, not posture. `synthetic_framework` is emitted for architectural synthesis only when the passage does not propose an operation, method, rule, protocol, or discipline.

Migration 0006 does not rewrite historical annotations, retrieval runs, or synthesis runs. Persisted `field-modulation-context.v1` rows remain byte-for-byte historical records; the web retrieval boundary display-normalizes their legacy labels to `corpus17-context.v2` in memory and marks `derivedFromAnnotationVersion`.

The server-side Corpus-17 method fails literal topology closed unless structure, transformation/parameterization, invariant system, and detectable before/after regime difference are all present. Salience, silence, proximity, atmosphere, coincidence, charge, resonance, or other phenomenological effects never independently establish invisible causation, mutuality, intention, consent, diagnosis, command, or action authority.

## Installation and local-only rematch

```bash
pnpm knowledge:verify
pnpm db:migrate
pnpm terminology:install
pnpm terminology:reindex
```

`terminology:reindex` reads only checksum-verified `NORMALIZED_STORAGE_DIR` bodies for revisions that are already active. It replaces derived lexical hits using the current composite identity. It does not list/read Dropbox, synchronize sources, parse new provider bytes, call OpenAI, recreate embeddings/vector stores, or upload files.

## Rollback

Disable/unpin only `agng-corpus17-critical-terminology-v1`, restore the prior base + field + seed composite identity, incrementally rebuild local lexical hits, and invalidate only caches containing the correction checksum. Correction-tagged derived rows may remain inert for historical provenance. Do not delete or rewrite the base, field, seed, source revisions, citations, vector stores, embeddings, conversations, synthesis artifacts, or unrelated data. Migration 0006 may remain as inert additive schema.
