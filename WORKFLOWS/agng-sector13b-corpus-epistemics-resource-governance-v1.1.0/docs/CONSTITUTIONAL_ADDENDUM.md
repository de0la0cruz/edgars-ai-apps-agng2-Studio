# Constitutional Addendum

## 1. Scope

This document is normative for Sector 13 B after Owner adoption. It adds a
meta-control plane over new Sector 13 runs. It does not rewrite closed runs,
source, canon, registries, existing candidates, public-chain history or parent
package files.

The core topology remains five RASe parts and nine RLDLOMLAN component offices.
The seven modules below are mandatory controls applied across those parts, not
new evidence tiers or services.

## 2. Inherited invariants

Sector 13 B incorporates the adopted Sector 14.2 invariant register by exact
digest. In particular:

- `S != M != X != E != H != C != A != L`;
- compute mobility does not imply authority mobility;
- each durable resource has one current mutation edge;
- pull requires compiled readiness;
- no producer is its sole verifier;
- evidence lanes remain isolated before tier-preserving fan-in;
- graph storage does not create truth;
- changed inputs create successors, not overwritten history;
- `UNKNOWN` remains a positive effect state;
- safety and liveness are co-constitutional;
- terminal paths are acyclic;
- reuse prevents second sovereignty;
- scope determines the maintained object;
- assurance is vector-valued; and
- an archive receipt may constrain future reachability.

No rule in this package may weaken those invariants.

## 3. The seven control modules

### M01 — Corpus Witness and Edition Custody

Every source locator used by Sector 13 must resolve through a `CorpusWitness`
record containing the frozen source digest, relative path, revision, work
identity, language and the known edition/translation lineage. Missing metadata
is `UNKNOWN`, not guessed.

Quotations and intertextual references require separate source and quoted-work
locators where available. A translated witness is not identical to an original
language witness. Multiple editions may be comparable without being merged.

### M02 — Concept Sense and Drift

A surface term, registry identity, concept, source-local sense and external
reference concept are distinct objects. Sector 13 B may use SKOS-style schemes,
labels, notes and mapping types, but every mapping carries evidence status,
scope, provenance and a non-equivalence default.

External InPhO, SKOS, OWL or other reference material is imported only as a
frozen, digest-addressed `EXTERNAL_REFERENCE`. It cannot mutate Tier 1A/1B,
create source facts or bypass G0 admission. `owl:sameAs` and equivalent global
identity claims are forbidden by default for interpretive concept mappings.

### M03 — Argument and Discourse Candidates

Argument units require exact source spans. Argument relations have one of these
statuses:

- `SOURCE_EXPLICIT_ARGUMENT_RELATION` — the source explicitly states the
  relation and exact evidence reconstructs it;
- `EDITORIAL_ARGUMENT_ANNOTATION` — a human/editorial annotation with named
  office and provenance;
- `ARGUMENT_RELATION_CANDIDATE` — a deterministic or model-generated proposal;
- `RELATION_UNKNOWN` — available evidence does not settle the relation.

Lexical cues, heading position, adjacency, semantic similarity or graph path do
not alone upgrade a candidate. G0 checks schema, provenance, digests and policy;
G0 admission means admitted state, not philosophical truth.

### M04 — Multi-Resolution Context Planner

The planner compiles a retrieval envelope across available levels:

```text
corpus -> work -> edition/witness -> section -> argument episode
       -> paragraph/block -> source span
```

It selects the least context sufficient for the task, adds parents/siblings or
counter-context when boundaries are likely to sever an argument, and records
all omitted levels and token limits. Recursive summaries may guide navigation
but are `DERIVED_NAVIGATION_ONLY`; evidence-bearing claims must resolve to exact
source spans.

### M05 — Epistemic Evaluation and Calibration

Every profile is evaluated against a frozen, versioned probe set disjoint from
generation output. Required dimensions are:

- retrieval recall/precision and rank quality;
- exact citation reconstruction and claim coverage;
- evidence-class and relation-status confusion matrices;
- source-witness, translation and concept-sense accuracy;
- argument unit/relation accuracy on adjudicated probes;
- counterevidence and remainder capture;
- abstention/selective-risk behavior;
- duplicate rate, distinction yield and generative development; and
- non-regression against the active baseline.

Automated LLM evaluation is advisory. It cannot be the only evaluator of its
own model/profile or authorize admission. Structural absolutes—source mutation,
unresolvable citation, hidden evidence tier, inference promoted to explicit
relation—have zero tolerance.

### M06 — Host Resource Governor

Every workload run begins with a `ResourceAdmissionReceipt`. Readiness includes
dependencies, source currency, custody, permits, quarantine, duplicate-finality
and a measured host budget.

Default heavy-phase exclusivity is:

```text
OLLAMA_GENERATION xor MLX_DENSE xor SPARK_CATALYSIS xor MAINTENANCE_COMPACTION
```

This default may be narrowed only by a successor host profile whose canary
proves safe coexistence. The graph steady state and light orchestration may
coexist within their measured caps. The active profile records memory pressure,
free/active/wired/compressed memory, swap delta, process RSS, disk headroom,
temporary-space peak, CPU load, thermal state where available and phase latency.

No phase starts on `CRITICAL` memory pressure, insufficient disk reserve,
unresolved prior OOM/crash, incompatible workload lock, or missing measurements.
On pressure escalation it checkpoints, stops admitting work, releases
rebuildable model/cache residency, and returns a typed non-success. It does not
kill a writer mid-transaction or claim completion.

### M07 — Derivative Lifecycle and Recursion Firewall

Every generated or derived artifact has ancestry, evidence status, retention
class and rebuildability. Classes are:

- `HOT_ACTIVE` — current run artifacts and receipts;
- `WARM_REFERENCED` — closed artifacts cited by active successors;
- `COLD_IMMUTABLE` — closed, retained history;
- `REBUILDABLE_CACHE` — vectors, summaries or projections reproducible from
  admitted inputs and exact profiles;
- `QUARANTINED_UNKNOWN` — unresolved conflicts/effects; and
- `SUPERSEDED_VISIBLE` — replaced but preserved ancestry.

Primary source, manifests, receipts, approvals, admissions and finality records
are never cache. Compaction acts only on a manifest-selected scope after
reference and recovery checks. Delta `VACUUM`, LanceDB compaction and scratch
cleanup are separate operations with separate permits.

A generated artifact may enter a later source snapshot only through the
Owner-ratified source-successor ceremony. Its derivative ancestry remains
attached. Queries about an ancestor cannot use that descendant as independent
evidence unless the query explicitly studies reception, revision or the
descendant itself.

## 4. Component bindings

| Existing component/office | Sector 13 B binding |
|---|---|
| RASe exports | Adds witness, language, argument-candidate and ancestry fields to typed exports; no source mutation |
| LinkML/Pydantic | Defines/enforces the seven record families with no coercive drift |
| Delta | Appends control events, evaluations, resource admissions and lifecycle state |
| LlamaIndex | Translates validated concept/argument/context nodes; LLM path extraction remains disabled |
| Ollama | Produces model-bound embeddings and candidate proposals through loopback only |
| MLX | Performs admitted dense kernels; no write or authority role |
| LanceDB | Caches model-bound vectors/results; remains rebuildable |
| Apache Spark | Computes typed evaluation, coverage, frontier and lifecycle aggregates within a resource-admitted phase |
| G0 | Admits exact Sector 13 durable records; cannot certify truth or become universal writer |
| Neo4j | Exposes bounded witness/concept/argument/context retrieval with evidence status |
| LangGraph | Enforces module gates, barriers, resource leases and typed terminals |
| A0/C0 | A0 audits/recuses; C0 plans and weaves; neither may silently take G0 custody |

## 5. Output routes

All paths are descendants of the resolved active Sector 13 A run root:

| Record family | Existing RLDLOMLAN descendant |
|---|---|
| Package/run binding, corpus profile, ready set | `00-control/sector-13b/` |
| Witness and ancestry exports | `01-rase-export/sector-13b-witness/` |
| Sense/argument schema validation | `02-schema-guard/sector-13b-epistemics/` |
| Append-only module events | `03-delta-ledger/sector-13b-events/` |
| Philosophical evaluation derivations | `08-apache-spark-catalysis/sector-13b-evaluation/` |
| G0 admission candidates/receipts | `09-g0-admission/sector-13b/` |
| Context plans and bounded graph retrieval | `10-neo4j-retrieval/sector-13b-context/` |
| Resource admissions/checkpoints | `11-langgraph-orchestration/sector-13b-resource/` |
| A0 audit and registration receipts | `13-audit-registration/sector-13b/` |
| Closure and lifecycle manifest | `99-run-close/sector-13b/` |

No content is dual-written to an obsolete Sector 13 path. Mutable runtime stores
remain outside `GENERATIONS`.

## 6. Authority and non-authority

- C0 compiles the run plan and context/evaluation work.
- A0 independently audits profile fitness, evidence lineage and negative tests.
- G0 alone performs the current Sector 13 durable registration mutation under
  the live epoch/fence/writer lease.
- Only the three Mini approval offices approve according to their domains.
- Air and child lanes may produce bounded evidence/candidates and must return to
  exact counterparts. They receive no approval, signing, source-write or G0
  registration authority.
- External ontology maintainers, model publishers and framework authors are
  references, not project authorities.

## 7. Activation gates

Activation requires:

1. exact parent package and invariant-register digests;
2. resolved `PRELIVE_STEERING_BIND` or `POSTLIVE_WRITE_FORWARD_SUCCESSOR` mode;
3. strict schema validation and negative tests;
4. frozen corpus, witness and model/profile identities;
5. a host-measured resource profile and successful phase canaries;
6. a frozen evaluation probe set and baseline report;
7. source/canon/registry and closed-generation before/after immutability proof;
8. A0 independent audit;
9. G0 registration under current custody; and
10. exact adoption receipt with no unresolved blocker.

Failure leaves the prior system unchanged and returns
`BLOCKED_S13B_<EXACT_REASON>`.
