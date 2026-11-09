# Evidence lineage, graph status, and generative yield

## Claim-level lineage

Every evidence-bearing claim in a synthesis receives a stable claim ID and:

- rendered claim text digest;
- one or more exact evidence locators and content digests;
- original evidence classes and tier ranks;
- transformation/activity IDs and software/model/schema/profile digests;
- producer endpoint and accountable agent office;
- counterevidence and remainder references;
- relation status, confidence if applicable, and explicit uncertainty;
- G0 registration state and noncanonical/canonical authority flag.

Claim lineage follows the entity–activity–agent separation of W3C PROV as a
conceptual mapping, without making W3C PROV itself a new authority plane.

## Edge-status ontology

The graph stores typed state. It does not upgrade evidence:

| Status | May assert |
|---|---|
| `SOURCE_EXPLICIT` | the cited source bytes explicitly state the relation |
| `REGISTRY_LEXICAL` | an exact Tier 1A lexical record exists |
| `EXCHANGE_OCCURRENCE` | Tier 1B deterministically records an occurrence/projection |
| `ASTSP_STRUCTURAL` | a source-positioned structural relationship was parsed |
| `SSE_RESONANCE_HYPOTHESIS` | a model-bound semantic similarity was observed |
| `RASE_SPARK_PROPOSAL` | the RASe Spark capsule proposed a cited candidate |
| `SYNTHETIC_INFERENCE` | a synthesis process proposed a derived claim |
| `NEGATED_OR_COUNTERPOINT` | cited evidence qualifies or contests a claim |
| `RELATION_UNKNOWN` | no stronger relation is admitted |
| `REJECTED` | a candidate failed validation or review |

`OWNER_ADMITTED` is an admission state, not an evidence class. Admission does
not rewrite `SSE_RESONANCE_HYPOTHESIS` into `SOURCE_EXPLICIT`.

## Generative-yield policy

Formal completion and yield are reported separately:

- slot completion rate;
- substantive supported-artifact count;
- typed insufficiency count;
- distinct claim/distinction yield;
- evidence density and locator validity;
- within-run and historical semantic/lexical duplication;
- counterevidence/remainder coverage;
- unsupported-claim and padding rate;
- later-review retention, rejection, or promotion rate.

Thresholds are not hard-coded before a baseline. A run with all quota slots
filled can still fail yield review. A typed insufficiency is more truthful than
repetition or imported unsupported evidence.

## Negative tests

The system rejects:

- exact match implies identity, truth, causality, consent, or intention;
- AST nesting or sequence implies entailment;
- semantic proximity implies contradiction or equivalence;
- graph storage implies truth;
- Owner admission changes the historical evidence class;
- a sentence lacking reconstructable claim lineage enters final synthesis;
- quota completion is reported as generative yield without yield metrics.

