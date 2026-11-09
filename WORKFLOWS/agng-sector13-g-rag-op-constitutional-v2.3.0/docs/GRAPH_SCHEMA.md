# Anchor–Structure–Resonance–Remainder graph

## Nodes

| Node | Source | Permitted evidence |
|---|---|---|
| `RegistryEntry` | Tier 1A registry pointer | `REGISTRY_LEXICAL` |
| `ExchangeEntry` | Tier 1B projection/occurrence | `EXCHANGE_OCCURRENCE` |
| `SourceRevision` | frozen source manifest | `SOURCE_EXPLICIT` |
| `Chunk` | source-positioned Sector 12 chunk | `SOURCE_EXPLICIT` |
| `AstNode` | ASTsp row | `ASTSP_STRUCTURAL` |
| `SseObservation` | model-bound neighbor record | `SSE_RESONANCE_HYPOTHESIS` |
| `RaseSparkCapsule` | existing cited capsule | `RASE_SPARK_PROPOSAL` |
| `WaveArtifact` | completed generation manifest | typed source or synthetic class |
| `Claim` | explicit or generated claim | one admitted class |
| `CatalyticCandidate` | Sector 13 output | `SYNTHETIC_INFERENCE` |

Every node binds exactly one locator class: registry pointer, source revision
and byte/line range, or content-addressed artifact path.

## Relations

| Relation | Meaning | Restriction |
|---|---|---|
| `REGISTRY_PROJECTS_TO_EXCHANGE` | verified projection | parity, not conceptual identity |
| `OCCURS_IN` | exact occurrence | never truth |
| `CHUNK_OF`, `AST_PARENT_OF`, `STRUCTURES` | positioned hierarchy | never entailment |
| `EXPLICIT_RELATION` | source states relation | exact primary locator required |
| `SEMANTIC_NEIGHBOR` | model similarity | model digest and score required |
| `CITES` | artifact citation | not endorsement |
| `DERIVED_FROM`, `SYNTHESIZES` | generated derivation | noncanonical |
| `COUNTERPOINT_TO` | typed challenge | not contradiction proof |
| `REMAINDER_OF` | uncovered frontier | not proof of absence |
| `PRODUCED_IN` | wave membership | manifest fact |
| `RELATION_UNKNOWN` | proposed unclassified link | cannot be promoted automatically |

## Snapshot identity

A snapshot digest covers:

- LinkML schema digest;
- source snapshot digest;
- Sector 12 runtime identity;
- exact wave manifest digests and observed counts;
- Tier 1A, Tier 1B, ASTsp, SSE, and RASe Spark feed bindings;
- Ollama model identity and embedding dimension;
- sorted node and relation records.

Artifact counts are observations, never constants. A new wave or schema creates
a new immutable snapshot.

## Remainder

The remainder has three ordered sources:

1. explicit remainder and counterpoint relations;
2. Spark-computed coverage delta over the frozen graph;
3. a bounded, adjacent, untraversed frontier.

The result describes what this run did not cover. It does not claim the corpus
lacks a relation or that an unselected item is irrelevant.
