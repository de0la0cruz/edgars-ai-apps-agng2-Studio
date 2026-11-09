# Multi-agent orchestration

## Fixed roles

| Stage | Accountable endpoint | Permitted helpers |
|---|---|---|
| Request admission and synthesis plan | MINI/C0 | exact C-domain counterparts |
| Registry and Exchange analyses | assigned children/Air mirrors | capsule-scoped only |
| ASTsp and SSE analyses | assigned children/Air mirrors | capsule-scoped only |
| RASe Spark capsule analysis | assigned child/Air mirror | capsule-scoped only |
| Remainder computation/challenge | MINI/A0 | Spark job plus A-domain helpers |
| Weave and one revision | MINI/C0 | C-domain helpers |
| Critique and exact-digest audit | MINI/A0 | A-domain helpers |
| Durable registration | MINI/G0 | G-domain transport helpers |

No child ID is invented. The live Sector 11 role map supplies available
endpoints. If fewer than five admitted workers are available, tasks queue;
they do not bypass the evidence barrier.

## Task capsule

Each task binds the run ID, lens, exact endpoint, graph snapshot digest,
subgraph digest, evidence IDs, permitted tools, output schema, deadline, and
return route. A result from the wrong endpoint, graph, subgraph, run, or task
does not close the barrier.

## Agent isolation

Agents never receive database passwords, Ollama administrative control,
LanceDB paths, Delta write paths, or AEN signing material. They receive only
bounded evidence projections and return typed results.

## Resumption

LangGraph pauses at the five-result evidence barrier. Returned capsules resume
the same thread ID. Completed component receipts are content-addressed and are
not rerun unless their input or component digest changed. A changed digest
opens a new run.

## Failure

- One failed evidence task is retried at most once on the same exact task
  digest or returned to C0 for reassignment.
- A missing constitutional component stops the run.
- An invalid Pydantic/LinkML object never reaches a store.
- A0 audit failure produces a rejected candidate receipt, not registration.
- G0 lease/fence failure leaves staged derived state unadmitted.
