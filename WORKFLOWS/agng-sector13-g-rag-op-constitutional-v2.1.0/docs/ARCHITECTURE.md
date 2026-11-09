# Replacement architecture

## Design premise

The current corpus is small enough that throughput is not the limiting factor.
The limiting factor is keeping eight frameworks, five RASe feeds, two hosts,
and multiple agents from creating competing state and authority planes.
Sector 13 therefore makes every named component mandatory while reducing all
agent-facing operations to one facade and one custody path.

## Plane topology

```mermaid
flowchart TD
  LG["LangGraph<br/>execution plane"] --> TG["LinkML + Pydantic<br/>type gate"]
  TG --> LI["LlamaIndex<br/>abstraction plane"]
  LI --> DB["Neo4j<br/>admitted graph state"]
  TG --> CP["Compute plane<br/>Ollama · MLX · Spark"]
  CP --> ST["Derived state<br/>Delta · LanceDB"]
```

The diagram is conceptual, not a write-permission graph. All durable writes
pass through the G0 gateway after validation.

## Runtime sequence

```mermaid
stateDiagram-v2
  [*] --> Admit
  Admit --> StageDelta
  StageDelta --> HydrateGraph
  HydrateGraph --> BuildVectors
  BuildVectors --> SparkCatalysis
  SparkCatalysis --> AdmitGraph
  AdmitGraph --> RetrieveASRR
  RetrieveASRR --> FanOutFive
  FanOutFive --> EvidenceBarrier
  EvidenceBarrier --> Remainder
  Remainder --> Weave
  Weave --> Critique
  Critique --> ReviseOnce
  ReviseOnce --> Audit
  Audit --> Register
  Register --> [*]
```

LangGraph checkpoints after each transition. A resumed run uses the same run
ID, exact request digest, graph snapshot digest, and component lock. Any drift
opens a new run rather than mutating the old one.

## Component-to-component contracts

1. RASe exports immutable manifests and typed records.
2. LinkML defines the domain schema. Pydantic enforces strict runtime objects
   and forbids extra fields or coercive schema drift.
3. Delta records input manifests, derived tables, events, and receipts as
   append-only versions. It does not replace the canonical source folder.
4. LlamaIndex translates already-validated graph nodes and relations. Its LLM
   path extraction is disabled.
5. Ollama generates model-bound embeddings and structured candidate proposals
   through loopback only.
6. MLX normalizes vectors and performs dense local kernels in Apple unified
   memory. It has no write or authority role.
7. LanceDB holds raw model-bound vectors and nearest-neighbor results. It may
   be destroyed and rebuilt from admitted inputs.
8. Apache Spark reads typed Delta/Neo4j projections, computes global metrics
   and uncovered frontier records, then returns typed derived records.
9. G0 validates those records and admits exact digests to Neo4j and Delta.
10. Neo4j exposes bounded, cited property-graph retrieval to the orchestrator.

## Mini and Air

The constitutional runtime is singleton on the Mini. Creating an Air Neo4j,
Delta, or LanceDB replica would create a second state authority and is
forbidden. Air agents receive content-addressed capsules over the existing
bridge, perform bounded work in isolated worktrees, and return results to
their exact Mini counterparts. Sector 12.5 governs any separately ordered
public-chain publication.

## Load discipline

- Neo4j may remain available while Sector 13 is live.
- Ollama remains loopback-only and model residency follows the existing local
  memory budget.
- Spark starts only for a catalysis batch and stops after its receipt.
- LanceDB is embedded; it adds no daemon.
- LlamaIndex and LangGraph are libraries inside the isolated Python runtime.
- The default Spark budget is two local cores, 2 GiB driver memory, and eight
  shuffle partitions. Changes require a measured receipt.
