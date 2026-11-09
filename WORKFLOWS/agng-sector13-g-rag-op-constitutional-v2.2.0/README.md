# AGNG Sector 13 — G-RAG-OP Constitutional Core

Protocol: `AGNG-SECTOR13-G-RAG-OP-CONSTITUTIONAL/2.0.0`

Status: `PACKAGE_VERIFIED_PLAYABLE_B2_SUCCESSOR_CANDIDATE_NOT_ACTIVE`

This is the complete replacement for the unaccepted Sector 13 v1 candidate.
It places every requested technology inside the constitutional runtime rather
than behind an optional adapter. Version 1 must not be activated.

Version 2.2.0 is a write-forward integration candidate copied from the verified
2.1.0 tree. It preserves B1 and closes the executable B2 projection contract:
exact source/revision pins, lossless Unicode-code-point to UTF-8-byte locator
normalization, five-class admission without synthesis, and source-explicit
cross-record edges backed by exact span digests. The gateway no longer calls
the positional `project_wave` shadow path. B2 remains an effect-free generated
projection; it does not activate this package, consume G0 custody, invoke a
model, or write Neo4j/Delta/LanceDB.

## Constitutional selections

| Constitutional title | Required implementation | Bounded responsibility |
|---|---|---|
| Truth Engine | Neo4j 5.26 LTS Community | Admitted typed graph state |
| Abstraction Layer | LlamaIndex PropertyGraphIndex | Typed translation and retrieval |
| Execution Plane | LangGraph StateGraph | Durable orchestration and barriers |
| Catalysis Engine | Apache Spark 3.5.7 | Discrete global metrics and remainder |
| Schema & Type Guard | LinkML plus strict Pydantic v2 | Schema authority and fail-closed validation |
| Inference Engine | loopback Ollama plus Apple MLX | Local embeddings, generation, dense kernels |
| Storage Ledger | Delta Lake 3.3.x | Append-only temporal processing history |
| Vector Cache | embedded LanceDB | Rebuildable model-bound vector search |

The alternatives are resolved, not left as adapters:

- Delta Lake is the constitutional storage ledger; Apache Iceberg is not part
  of this protocol version.
- LanceDB is the constitutional vector cache; Qdrant is not part of this
  protocol version.
- Both LinkML and Pydantic are required.
- Both Ollama and MLX are required.

## Entire replacement topology

```mermaid
flowchart TD
  R["Green RASe wave set<br/>1A · 1B · ASTsp · SSE · Spark capsule"] --> G["LinkML + Pydantic<br/>constitutional type gate"]
  G --> D["Delta Lake<br/>temporal ledger"]
  G --> L["LlamaIndex<br/>abstraction"]
  L --> N["Neo4j<br/>admitted graph state"]
  G --> I["Ollama + MLX<br/>local inference"]
  I --> V["LanceDB<br/>vector cache"]
  D --> S["Apache Spark<br/>bounded catalysis"]
  N --> S
  V --> S
  S --> W["G0 admission gateway"]
  W --> N
  W --> D
```

LangGraph is the execution plane over the entire flow. It opens five evidence
tasks, closes an exact barrier, computes the remainder, coordinates C0 weave,
A0 critique, one C0 revision, A0 audit, and G0 registration.

## Truth does not mean canon

“Neo4j Constitutional Truth Engine” has one precise meaning: Neo4j is the
authoritative home of graph records that passed the constitutional schema,
provenance, evidence-class, custody, and digest gates. It does not mean that
semantic similarity, recurrence, Spark output, LLM inference, or graph
admission proves a claim true. It never promotes source or canon.

## Five RASe inputs, four synthesis lenses

| RASe input | Evidence class | Synthesis lens |
|---|---|---|
| Tier 1A Regular Expression Registry | `REGISTRY_LEXICAL` | Anchor |
| Tier 1B Regular Exchange | `EXCHANGE_OCCURRENCE` | Anchor |
| Tier 2 ASTsp | `ASTSP_STRUCTURAL` | Structure |
| Tier 3 SSE | `SSE_RESONANCE_HYPOTHESIS` | Resonance |
| Tier 4 RASe Spark capsule | `RASE_SPARK_PROPOSAL` | Remainder/catalyst input |
| Apache Spark runtime output | `APACHE_SPARK_DERIVATION` | Remainder computation |

The RASe Spark capsule and Apache Spark are deliberately distinct. One is a
noncanonical input feed; the other is a mandatory compute runtime.

## One control surface

Agents use `gragctl` and signed/digest-bound task capsules. They do not call
Neo4j, Delta, LanceDB, LlamaIndex, Spark, Ollama, or MLX write APIs directly.
`MINI/G0` remains the only durable writer. Air lanes may perform assigned
analysis and return capsules, but do not host a second truth store.

## Output and authority

Every run remains beneath:

```text
06-synthetic-fan-in/generations/sector-13-g-rag-op/<wave-set-id>/<run-id>/
```

Every candidate remains:

```text
PROPOSED_NOT_CANONICAL_NOT_APPROVED
```

Source files, the Regular Expression Registry, Regular Exchange, completed
waves, previous candidates, and canon are immutable to Sector 13.

## Verify this candidate

```sh
python3 -m unittest discover -s tests -v
python3 scripts/verify_package.py
```

These checks verify the package and reference contracts. They do not claim the
eight constitutional components are installed or live on the physical Mini.
Live activation requires every gate in `machine/component-gates.json` and
the exact green token documented there.
