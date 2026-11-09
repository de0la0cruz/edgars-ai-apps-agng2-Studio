# Recovery and rollback

## General rule

Rollback changes which immutable snapshot is active; it does not rewrite
history or source.

## Component recovery

| Failure | Recovery |
|---|---|
| LangGraph interruption | Resume same thread with same request/component digests |
| LanceDB corruption | Quarantine cache, rebuild from bound model and snapshot |
| Delta latest-version error | Read prior verified version, open successor run |
| Neo4j projection error | Select prior immutable graph snapshot and rehydrate |
| Spark job failure | Preserve logs, stop session, rerun same input digest once |
| Ollama model drift | Stop, restore exact model digest, rebuild embeddings/cache |
| LinkML/Pydantic mismatch | Reject all writes until regenerated parity passes |
| G0 lease/fence expiry | Leave derived state staged; reacquire through existing custody |

## Destructive operations

Delta vacuum, Neo4j store deletion, LanceDB directory deletion, model removal,
and checkpoint pruning require an explicit target, verified backup, and
separate Owner authorization. Routine rollback performs none of them.

## Source proof

Every recovery ends with before/after source and registry digests. A mismatch
is a red stop condition and cannot be waived by a successful graph or
candidate result.
