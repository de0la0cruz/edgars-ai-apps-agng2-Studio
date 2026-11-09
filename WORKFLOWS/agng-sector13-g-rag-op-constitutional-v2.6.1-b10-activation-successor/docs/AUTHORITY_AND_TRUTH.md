# Authority and truth semantics

The stack has several durable stores, but it has only one authority per kind
of fact.

| Fact class | Authority | Explicit non-authorities |
|---|---|---|
| Source/canon content | Existing Owner admission process | Neo4j, Delta, LanceDB, agents |
| Lexical registry | Existing Regular Expression Registry | Regular Exchange, graph, LLM |
| Schema | Root-approved LinkML digest | Agent output, Neo4j inferred shape |
| Admitted graph state | Neo4j through MINI/G0 | Air, agents, LlamaIndex, Spark |
| Temporal processing history | Delta through MINI/G0 | LangGraph checkpoint |
| Execution progress | LangGraph checkpoint | Delta/Neo4j truth |
| Raw vector retrieval | LanceDB cache | Canon, explicit relation |
| Public commitment/approval | Existing AEN Cosmos custody | Local graph admission |

## Evidence classes never collapse

- Lexical occurrence is evidence of occurrence, not truth.
- AST position is evidence of structure, not entailment.
- Semantic similarity is a model-bound hypothesis, not identity,
  contradiction, causality, endorsement, or implication.
- Spark-derived coverage and remainder records are calculations over a frozen
  input, not proof of absence.
- LLM output is synthetic inference.
- A graph edge is authoritative only as an admitted record of its typed
  evidence class.

An `EXPLICIT_RELATION` edge requires an exact source locator and
`SOURCE_EXPLICIT`. Neither Ollama, MLX, LanceDB, Spark, nor LlamaIndex may
create it from inference.

## Write custody

`MINI/G0` is the sole durable Sector 13 writer. C0 coordinates and composes;
A0 owns independent remainder challenge, critique, and audit; roots retain
approval. Children and Air counterparts return capsules only.

The G0 gateway requires a current writer lease bound to the live AEN epoch and
fence. Framework credentials are never distributed to the analysis agents.

## Public chain

Sector 13 completion is local and does not wait for chain finality. A separate
Sector 12.5 order may publish approved public metadata or digests. Private
corpus text, embeddings, vector coordinates, graph payloads, and candidate
prose never enter the public transaction.
