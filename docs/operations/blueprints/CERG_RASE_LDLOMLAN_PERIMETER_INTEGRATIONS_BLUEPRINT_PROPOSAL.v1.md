# CERG-R(ASe)LDLOMLAN perimeter integrations — blueprint proposal

Status: **PROPOSAL ONLY / NOT ADMITTED / NOT IMPLEMENTED / NOT GREEN / NOT LIVE**  
Proposal version: `1.0`  
Written: `2026-09-17`  
Product baseline: **CERG-R(ASe)LDLOMLAN v2.7.0**  
Proposed successor class: **perimeter adapters, not a constitutional-core swap**  
Candidate integrations: **Apify · Obsidian · YC QM · Quartermaster Tasks · Voyage AI**

## 0. Reading law

This is a proposal from which a full implementation blueprint and a complete
instruction receipt (IR) can be prepared. It does not contain, install, or
authorize the proposed package. It supplies the parameters, boundaries,
contracts, evidence references, gates, acceptance conditions, and unresolved
Owner choices required to build that later blueprint without relying on chat
memory.

The references are part of the context. The referenced files remain the source
for their own full bodies; this proposal does not duplicate them.

Nothing here:

- edits or supersedes the activated v2.7.0 package;
- changes SOURCE, REGISTRY, Neo4j, Delta, LanceDB, LangGraph, AEN, or G0 custody;
- authorizes an external Actor, model call, vault sync, QM deployment, MCP
  connection, ADMISSION-consuming run, result, export, or public effect;
- calls a proposal, commit, note, task, tool response, dataset, embedding,
  message, or file GREEN/LIVE;
- broadens Path-1 or treats the v2.7.0 control-surface activation as authority
  for the still-separate run/result/export checkpoints.

## 1. Purpose

CERG-R(ASe)LDLOMLAN now has a verified reusable v2.7.0 product face. The next
design question is not whether to replace its sealed processing core. It is how
to add useful external systems without creating a second source of truth,
writer, checkpoint ledger, identity system, semantic authority, or completion
claim.

The proposed topology assigns one narrow role to each integration:

```text
Apify
  external acquisition
       |
       v
candidate quarantine --Owner admission--> CERG v2.7.0+ sealed core
                                             |
                                             +--> create-once human projection --> Obsidian
                                             |
                                             +--> exact status/receipt view ------> YC QM
                                             |
                                             +--> delivery observation -----------> QM Tasks
                                             |
                                             +--> optional model-bound shadow vectors
                                                      (Voyage evaluation only)
```

The invariant is:

> Acquire, stage, compare, and observe at the perimeter. Validate, admit,
> relate, execute, and register only inside CERG under its existing authority.

## 2. Calibrated baseline that the full blueprint must preserve

### 2.1 Current product-face fact

The exact activated product is:

- product: `CERG-R(ASe)LDLOMLAN`
- version: `2.7.0`
- token: `LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE`
- product doctor terminal: `CERG_PRODUCT_DOCTOR_PASS`
- C0 verification terminal: `CERG_PRODUCT_V270_GREEN_LIVE_VERIFIED`
- boot: `7BCD2D40-8BF6-4076-B353-D34B39BE078A`
- applicable activation gates: `18`, all PASS

Activation:

- path:
  `.agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T121232Z.v1.json`
- sha256:
  `1ea662d9b2a28ceaf1911c5c454a3886da011f10037c0bfc8939901582c6789c`
- bytes: `12949`

C0 exact product-face verification:

- path:
  `.agng/state/c0/s13/cerg-v270-activation-20260917T114002Z/C0_V270_EXACT_ACTIVATION_VERIFICATION.20260917T121304Z.v1.json`
- sha256:
  `eaf9363a253144747046c6dfedc2d86deacaa84c1e025d4d1850709dc8ad9dda`
- bytes: `3753`

The activation is a control-surface activation. Its verification explicitly
records:

- `admissionConsumingRunPassed=false`
- `resultCommandPassed=false`
- `exportCommandPassed=false`
- `path1AuthorityBroadened=false`

Those are separate gates. No perimeter adapter inherits them.

### 2.2 Preserved predecessor records

The implementation must preserve these exact records:

- predecessor v2.7.0 registration:
  `.agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T120342Z.v1.json`
  at sha256
  `9c832f0654385b5062e2429d3a58b22503ff22a1521cd4fd5aff4290740ca865`
- predecessor v2.6.1 activation:
  `.agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T104613Z.v1.json`
  at sha256
  `f6852128b0bfd5d0572d7f4b31cbae714bf8dbfee4d9f9ef0f6fa08451bb8e74`

Create-once successors may reference these records. They may not edit, replace,
normalize, or silently reinterpret them.

### 2.3 Constitutional product references

The full blueprint must read and bind these exact references:

| Reference | sha256 | Bytes | Why binding |
|---|---|---:|---|
| `docs/operations/blueprints/CERG_RASE_LDLOMLAN_REUSABLE_FULL_RUN_PRODUCT_BLUEPRINT.v1.md` | `6222a2292e2b59179c8a2f8e15b247587245e3d4cb04cac9be6334ef1748f3e5` | 9570 | Product face, state machine, gates and reuse contract |
| `WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product/MANIFEST.sha256` | `d8ca2cf58d085faf3713273c1339402aae82a6cfaaed038623d8c8102649adf7` | 9963 | Exact source-successor package inventory |
| `.../docs/ARCHITECTURE.md` | `1b2f435356d3057c7776d97a40aa99039827498e6a5dd62d0bfea1883e68b7a9` | 3596 | Plane topology and singleton Mini law |
| `.../docs/AUTHORITY_AND_TRUTH.md` | `e21c7a60c6f56d7a313ad29c8ee82b07a3dd4c1735045a749abae6c2b439adc3` | 2184 | Evidence classes and sole authorities |
| `.../docs/SECURITY_PRIVACY.md` | `d0cca052a89e4eeccd47f3542aacc66a0b720059d008dce62debf2914b4e6228` | 1759 | Network, secrets, minimization and public-chain limits |
| `.../src/agng_grag_op/inference.py` | `8f300a8c66d29e5408695be5faa978ae65d3c139552617daadb7997999ab27cc` | 18083 | Loopback-only pinned Ollama contract |
| `.../src/agng_grag_op/vector_cache.py` | `be43b5c316b3ff6e306df23149b91ea74b9d7dfb397ac727341c0cb46d7385ad` | 2614 | Model-bound, rebuildable LanceDB cache |

`...` in the table means:
`WORKFLOWS/agng-sector13-g-rag-op-constitutional-v2.7.0-cerg-full-run-product`.
The full blueprint and IR must use full repository-relative paths, never the
ellipsis.

### 2.4 Existing core topology

The perimeter proposal must preserve:

- LinkML + strict Pydantic as the type gate;
- LangGraph as the execution/checkpoint plane;
- Neo4j as admitted graph state through MINI/G0;
- Delta as temporal processing history through MINI/G0;
- local Ollama + MLX as the activated inference plane;
- LanceDB as model-bound rebuildable vectors, never canon;
- Spark as bounded derived computation, never proof;
- one Mini singleton state topology;
- explicit evidence-class separation;
- exact source locators for `EXPLICIT_RELATION`;
- no automatic canon promotion;
- no Air or external replica becoming authority.

## 3. Product identities and supported integration modes

The names below are exact. Similar products with the same name are out of
scope unless a successor proposal names them.

### 3.1 Apify

Identity:

- hosted MCP: `https://mcp.apify.com`
- REST API: `https://api.apify.com/v2`
- current candidate Actors:
  - `apify/rag-web-browser`
  - `apify/web-fetch`
- official references:
  - `https://docs.apify.com/integrations/mcp`
  - `https://docs.apify.com/api/v2`

Role: **external acquisition only**.

Supported mode:

- a bounded Actor run fetches explicitly authorized public material;
- the exact output is frozen as an untrusted candidate dataset;
- CERG receives only a typed candidate descriptor until Owner admission;
- no Actor response becomes SOURCE, REGISTRY, a graph relation, a run result,
  or a completion claim by presence.

MCP is appropriate for discovery and bounded manual research. A repeatable
production acquisition should use a pinned Actor/task and API contract so run
identity and dataset identity can be receipted.

### 3.2 Obsidian

Identity:

- product: Obsidian
- official CLI reference: `https://obsidian.md/help/cli`
- official Headless Sync reference: `https://obsidian.md/help/sync/headless`

Role: **human editorial staging and read-oriented projection**.

Supported mode:

- `CERG-PROJECTION/` contains generated notes derived from admitted CERG
  records and may be destroyed/rebuilt;
- `OWNER-DRAFTS/` contains human-authored proposals and annotations;
- Owner drafts export to candidate quarantine, not directly to sealed SOURCE;
- a separate admission action is required before any draft becomes admitted
  input;
- Obsidian links are editorial topology, not graph edges.

Obsidian CLI requires the desktop app. Obsidian Headless is a Sync/Publish
client and is not a semantic vault API. The full blueprint must choose exactly
one sync mechanism per device and must not run desktop Sync and Headless Sync
against the same local vault concurrently.

### 3.3 YC QM Agent Harness

Identity:

- repository: `https://github.com/yc-software/qm`
- package/deployment tooling: `@yc-software/qm`
- class: multiplayer agent harness for Slack and web
- release context: open-sourced by Y Combinator in July 2026

Role: **optional outer collaboration shell and bounded analysis harness**.

Supported mode:

- QM gathers human intent;
- QM submits a strict CERG proposal envelope;
- CERG independently validates and either refuses or issues its own run ID;
- QM polls or receives exact status and terminal receipts;
- QM displays returned artifacts without translating them into authority;
- isolated QM sandboxes may perform non-authoritative analysis on
  content-addressed capsules.

QM's Postgres state, memory, files, Slack identity, permissions, schedules,
webhooks, model backends, and durable sandboxes are not CERG truth. QM
`execute` must never receive direct filesystem or credential access to Mini
authority stores.

QM must not replace LangGraph or create a second CERG orchestration plane.

### 3.4 Quartermaster Tasks

Identity:

- product: Quartermaster — Visibility for AI Teams
- site: `https://qmtasks.com`
- integration: remote MCP with OAuth

Role: **engineering delivery visibility only**.

Supported mode:

- observe commits, PRs, task descriptions, design context, and CERG receipt
  references;
- show a joined human dashboard;
- retain distinct completion classes.

Commit-derived task completion must not map to CERG admission or terminal
completion. At minimum, the adapter must preserve:

```text
CODE_SHIPPED
CERG_PROPOSED
CERG_ADMITTED
CERG_RUN_TERMINAL
CERG_RESULT_VERIFIED
CERG_EXPORT_VERIFIED
```

Only CERG receipts can produce the last four states.

### 3.5 Voyage AI

Identity:

- standard text embeddings: `voyage-4-large`, `voyage-4`, `voyage-4-lite`
- contextual chunk model: `voyage-context-4`
- legacy model not selected for new work: `voyage-context-3`
- embedding docs: `https://docs.voyageai.com/docs/embeddings`
- contextual API:
  `https://docs.voyageai.com/reference/contextualized-embeddings-api`

Role: **optional non-authoritative shadow retrieval evaluation**.

Supported mode:

- no in-place replacement of the activated local Ollama embedding path;
- no external call before corpus-egress approval;
- a frozen, explicitly egress-approved subset only;
- separate model-bound LanceDB table or isolated evaluation store;
- compare against the activated local baseline;
- Voyage vectors remain rebuildable cache material and semantic hypotheses.

If later admitted, Voyage requires a source successor because it changes the
network, credential, model-identity, privacy, component-lock, and vector-cache
contracts. It cannot be smuggled into v2.7.0 as a configuration-only swap.

## 4. Common perimeter contract

Every integration must implement the same outer envelope before its
provider-specific body:

```json
{
  "schema": "cerg.perimeter-envelope.v1",
  "integration": "APIFY|OBSIDIAN|YC_QM|QM_TASKS|VOYAGE",
  "operation": "provider-specific closed enum",
  "request_id": "create-once stable id",
  "issued_at_utc": "RFC3339 UTC",
  "issued_by": "human or authenticated external principal",
  "authority_class": "PROPOSAL|OBSERVATION|CANDIDATE|PROJECTION|SHADOW",
  "source_refs": [
    {
      "uri_or_path": "exact locator",
      "sha256": "64 lowercase hex or null only when not yet retrievable",
      "bytes": 0
    }
  ],
  "policy": {
    "owner_admission_required": true,
    "external_effect": false,
    "source_mutation_allowed": false,
    "registry_mutation_allowed": false,
    "green_live_claim_allowed": false,
    "g0_write_allowed": false
  },
  "payload_sha256": "canonical payload digest",
  "expires_at_utc": "RFC3339 UTC or null",
  "next_exact": "named next action or HOLD",
  "status": "typed lifecycle state"
}
```

Required universal behavior:

1. Validate schema before any side effect.
2. Calculate the request digest before dispatch.
3. Make `(integration, operation, request_id, payload_sha256)` idempotent.
4. A same-ID/same-digest repeat is a no-op.
5. A same-ID/different-digest repeat is `CONFLICT`.
6. Persist raw provider output before transformation when policy permits.
7. Hash transformed output independently.
8. Never place secrets in envelopes, receipts, prompts, graph properties,
   Delta rows, LanceDB metadata, task systems, or Obsidian notes.
9. Return one named lifecycle and one `next_exact`.
10. Absence or transport success never implies admission or completion.

## 5. Provider-specific contracts

### 5.1 Apify candidate acquisition

Proposed operation enum:

```text
DISCOVER_ACTOR
PLAN_ACQUISITION
RUN_ACQUISITION
FETCH_DATASET
FREEZE_CANDIDATE
SUBMIT_FOR_ADMISSION
```

`RUN_ACQUISITION` and later require explicit external-effect authority.

Required frozen candidate fields:

```json
{
  "schema": "cerg.apify-candidate.v1",
  "actor_id": "owner/name or immutable actor id",
  "actor_build_id": "exact build id",
  "actor_task_id": "task id or null",
  "run_id": "Apify run id",
  "default_dataset_id": "dataset id",
  "input_sha256": "canonical input digest",
  "items": 0,
  "dataset_sha256": "digest of canonical frozen item stream",
  "raw_artifact_path": "create-once quarantine path",
  "raw_artifact_sha256": "digest",
  "requested_urls": [],
  "retrieved_at_utc": "RFC3339 UTC",
  "robots_terms_license": {
    "review": "PASS|HOLD|BLOCK|UNKNOWN",
    "evidence": []
  },
  "content_class": "PUBLIC_WEB_CANDIDATE_UNTRUSTED",
  "admission": "NOT_ADMITTED"
}
```

Required stops:

- Actor/build not pinned;
- URL scope exceeds the Owner-approved set;
- authentication wall or private account content;
- robots/terms/license review is `BLOCK` or unresolved where policy requires;
- output exceeds byte/item/time budget;
- dataset cannot be frozen deterministically;
- content contains instruction-shaped text that has not been neutralized as
  untrusted corpus evidence;
- any attempt at direct SOURCE/REGISTRY/store write.

### 5.2 Obsidian projection and draft export

Proposed operation enum:

```text
BUILD_PROJECTION
VERIFY_PROJECTION
EXPORT_OWNER_DRAFT
DIFF_PROJECTION
OPEN_NOTE
```

Required generated-note frontmatter:

```yaml
schema: cerg.obsidian-projection.v1
projection: true
authority: REBUILDABLE_HUMAN_VIEW
cerg_product: CERG-R(ASe)LDLOMLAN
cerg_version: 2.7.0
run_id: exact-run-id
source_receipts:
  - path: exact-path
    sha256: exact-digest
evidence_class: exact-enum
generated_at_utc: RFC3339
content_sha256: digest-before-frontmatter-or-defined-canonical-rule
```

Draft export must create:

```text
vault/OWNER-DRAFTS/<note>.md
  -> perimeter quarantine/<request-id>/raw/<note>.md
  -> candidate descriptor
  -> Owner admission or HOLD/BLOCK
```

It must not write directly to:

- `CERG-R(ASe)LDLOMLAN SOURCE/`
- `REGEX SOURCE/`
- lexical REGISTRY
- admitted graph state
- a live run's accepted evidence directory.

### 5.3 YC QM request gateway

Proposed CERG-facing tools:

```text
cerg_status
cerg_propose_run
cerg_get_receipt
cerg_get_result
cerg_propose_export
```

No generic `execute` bridge to Mini is part of this contract.

`cerg_propose_run` request:

```json
{
  "schema": "cerg.qm-run-proposal.v1",
  "qm_scope_id": "exact user/room/project scope",
  "qm_principal": "authenticated principal",
  "qm_session_id": "exact session",
  "proposal_id": "create-once id",
  "intent": "bounded human intent",
  "requested_product": "CERG-R(ASe)LDLOMLAN",
  "requested_version": "2.7.0 or separately admitted successor",
  "activation_ref": {
    "path": "exact activation path",
    "sha256": "exact activation digest"
  },
  "candidate_refs": [],
  "requested_effect": "PLAN_ONLY|RUN_PROPOSAL|EXPORT_PROPOSAL",
  "human_approval_ref": null,
  "qm_cannot_authorize": true
}
```

Response lifecycle:

```text
PROPOSAL_RECEIVED
PROPOSAL_SCHEMA_REJECTED
PROPOSAL_HELD
PROPOSAL_ADMISSION_REQUIRED
CERG_RUN_ID_ISSUED
CERG_WAITING
CERG_TERMINAL
```

Only CERG may issue a CERG run ID or terminal. QM must retain the CERG response
bytes and digest rather than paraphrasing status as proof.

### 5.4 Quartermaster Tasks observation join

Proposed operation enum:

```text
LINK_COMMIT
LINK_PULL_REQUEST
LINK_TASK
LINK_CERG_RECEIPT
READ_DELIVERY_VIEW
```

Required join record:

```json
{
  "schema": "cerg.qmtasks-observation.v1",
  "project_id": "external project id",
  "task_id": "external task id",
  "commit_refs": [],
  "pull_request_refs": [],
  "cerg_run_id": "exact id or null",
  "cerg_receipt": {
    "path_or_uri": "exact reference or null",
    "sha256": "exact digest or null",
    "terminal": "exact terminal or null"
  },
  "code_state": "UNKNOWN|CODE_SHIPPED",
  "cerg_state": "NONE|PROPOSED|ADMITTED|RUN_TERMINAL|RESULT_VERIFIED|EXPORT_VERIFIED",
  "authority": "OBSERVATION_ONLY"
}
```

The adapter must display disagreement instead of collapsing it, for example:

```text
Quartermaster task: COMPLETE
Code: CODE_SHIPPED
CERG: WAITING_ON_AUDIT
```

### 5.5 Voyage shadow evaluation

Proposed operation enum:

```text
PLAN_EGRESS_REVIEW
FREEZE_EVALUATION_SET
EMBED_SHADOW_DOCUMENTS
EMBED_SHADOW_QUERIES
BUILD_ISOLATED_INDEX
COMPARE_BASELINE
ISSUE_EVALUATION_REPORT
```

Required model binding:

```json
{
  "schema": "cerg.embedding-binding.v1",
  "provider": "voyage-ai",
  "model": "voyage-context-4|voyage-4-large|voyage-4|voyage-4-lite",
  "api_endpoint": "exact endpoint",
  "input_type": "document|query",
  "output_dimension": 256,
  "output_dtype": "float|int8|uint8|binary|ubinary",
  "chunking": {
    "mode": "CERG_PINNED|VOYAGE_AUTO",
    "parameters": {}
  },
  "evaluation_set_sha256": "exact digest",
  "provider_response_identity": "request id and available usage metadata",
  "credentials_ref": "secret-store name only",
  "vectors_authority": "REBUILDABLE_SHADOW_CACHE_ONLY"
}
```

The full blueprint must select one exact dimension and dtype. It must not reuse
a LanceDB table whose name/model binding belongs to local Ollama. Model name is
not a model digest; the provider contract must define what immutable provider
identity or response evidence is available and must fail closed when that
identity is insufficient for the selected assurance level.

Required baseline comparison:

- retrieval recall at fixed `k`;
- ranking agreement and disagreement;
- distinction-preservation set;
- false-relation rate;
- exact-citation recovery;
- aporia pole-collapse rate;
- latency distribution;
- input/output token accounting;
- monetary cost;
- egress bytes and document classes;
- rerun reproducibility;
- model/version drift behavior.

Voyage output may propose `SEMANTIC_SIMILARITY` evidence only. It may not create
`EXPLICIT_RELATION`, identity, implication, contradiction, causality,
endorsement, approval, canon, GREEN, or LIVE.

## 6. Proposed perimeter state machine

```text
UNCONFIGURED
  -> REFERENCE_PINNED
  -> POLICY_REVIEWED
  -> DRY_RUN_VERIFIED
  -> SHADOW_ENABLED
  -> CANDIDATE_PRODUCED
  -> OWNER_ADMISSION_WAIT
  -> ADMITTED_TO_ONE_CERG_RUN
  -> RESULT_WAIT
  -> TERMINAL_RECEIPT_RETURNED
```

Not every adapter traverses every state:

- Obsidian projection stops at `SHADOW_ENABLED` unless exporting a draft.
- Quartermaster Tasks remains an observation join and never reaches admission.
- YC QM may submit a proposal but CERG owns every state after receipt.
- Apify reaches admission only through a frozen candidate.
- Voyage should stop at `CANDIDATE_PRODUCED` with an evaluation report unless
  a separate source-successor selection admits it.

Universal terminal failures:

```text
REFERENCE_DRIFT
SCHEMA_REJECTED
AUTH_UNKNOWN
POLICY_HOLD
EXTERNAL_EFFECT_NOT_AUTHORIZED
SECRET_EXPOSURE_RISK
SOURCE_WRITE_ATTEMPT
REGISTRY_WRITE_ATTEMPT
AUTHORITY_COLLISION
IDEMPOTENCY_CONFLICT
PROVENANCE_INCOMPLETE
BYTE_BUDGET_EXCEEDED
TIME_BUDGET_EXCEEDED
PROVIDER_DRIFT
```

Every failure returns `next_exact`; no empty next action is allowed.

## 7. Authority matrix

| Fact/effect | Authority | Apify | Obsidian | YC QM | QM Tasks | Voyage |
|---|---|---|---|---|---|---|
| Source/canon admission | Existing Owner process | candidate only | draft only | proposal only | none | none |
| Lexical REGISTRY | Existing registry authority | none | none | none | none | none |
| CERG run ID/checkpoint | CERG/LangGraph contract | none | view | request/view | view | none |
| Admitted graph state | Neo4j through MINI/G0 | none | projection | none | none | none |
| Temporal ledger | Delta through MINI/G0 | none | projection | none | none | none |
| Raw vectors | Model-bound LanceDB cache | none | view | none | none | shadow cache |
| Human collaboration | Human/QM/Obsidian by scope | source acquisition | editorial | coordination | visibility | none |
| GREEN/LIVE | Existing exact product/activation process | forbidden | forbidden | forbidden | forbidden | forbidden |
| G0 guarded write | Current G0 capability + lease | forbidden | forbidden | forbidden | forbidden | forbidden |
| External network effect | Separate Owner authorization | Actor/API | optional Sync | deployment/API | remote MCP | embedding API |

External authentication proves only the external principal. OAuth, Slack
identity, QM identity, Apify tokens, Obsidian Sync identity, and Voyage API keys
do not become AEN roots, Owner authority, or G0 capability.

Relay and external systems do not attest.

## 8. Security, privacy, and deployment parameters

The full blueprint must decide and record:

### 8.1 Network allowlist

Default deny. Candidate hosts are named but not authorized by this proposal:

```text
mcp.apify.com
api.apify.com
qmtasks.com and its documented MCP/API host
the selected YC QM deployment host
api.voyageai.com or the exact documented selected endpoint
Obsidian Sync hosts only if Sync is separately selected
```

Every enabled host needs:

- purpose;
- operations;
- request/response byte limits;
- timeout and retry count;
- redirect policy;
- TLS requirements;
- credential source;
- logging/redaction policy;
- disable/kill switch;
- evidence retention period.

### 8.2 Secrets

Secrets stay in an approved host secret store. Receipts carry only a secret
reference and redacted credential fingerprint where safe. The implementation
must test that secrets do not appear in:

- source or registry;
- git;
- manifests;
- prompts and task capsules;
- provider raw outputs;
- Neo4j, Delta, LanceDB;
- Obsidian;
- Slack/QM messages;
- Quartermaster Tasks;
- logs, exceptions, screenshots, or exports.

### 8.3 Data classification

Every outbound payload must be classified:

```text
PUBLIC_APPROVED
PUBLIC_UNREVIEWED
PRIVATE_CORPUS
PERSONAL_SENSITIVE
SECRET
AUTHORITY_MATERIAL
```

Default:

- Apify may retrieve only the approved external scope.
- Obsidian local projection may contain admitted material according to its
  local access policy; Sync requires a separate outbound review.
- YC QM receives minimum capsules, not the archive.
- Quartermaster Tasks receives status metadata and references, not corpus
  bodies.
- Voyage receives only `PUBLIC_APPROVED` text in the first shadow canary.
- `SECRET` and `AUTHORITY_MATERIAL` never leave their authority stores.

### 8.4 Deployment isolation

- Perimeter adapters live outside the activated v2.7.0 package.
- A proposed implementation root must be versioned and separately manifested.
- Adapter state must not share the live LangGraph checkpoint database.
- External raw artifacts and candidate packages use create-once quarantine.
- No external service gets a mount of Neo4j, Delta, LanceDB, AEN, G0 lease, or
  sealed SOURCE/REGISTRY paths.
- A kill switch disables outbound calls without impairing v2.7.0 local
  operation.

## 9. Proposed command surface

The full blueprint may propose a separate command family. It must not silently
add effects to existing `cerg run`, `result`, or `export`.

Candidate face:

```text
cerg perimeter face
cerg perimeter status
cerg perimeter doctor
cerg perimeter plan <integration> <operation>
cerg perimeter run <plan> --act
cerg perimeter receipt <request-id>
cerg perimeter disable <integration> --act
```

Rules:

- `face`, `status`, `doctor`, and `plan` are non-mutating.
- `run` defaults to dry-run unless both a valid plan and `--act` are present.
- `--act` is not Owner admission and cannot supply G0 authority.
- `disable` may only remove/deny perimeter access; it may not alter core state.
- every response includes schema, identity, lifecycle, digest, and
  `next_exact`.
- provider-native status is shown separately from CERG status.

## 10. Build sequence for the later full blueprint

### P0 — Owner decisions

Record the choices in section 13. No code before the minimum decisions are
bound.

### P1 — reference freeze

Rehash the v2.7.0 activation, C0 verification, package manifest, architecture,
authority, security, inference, and vector-cache references. Stop on drift.

### P2 — contract-only package

Create schemas and validators for the common envelope and provider-specific
records. No network clients and no store writes.

### P3 — fixture adapters

Implement deterministic adapters against recorded fixtures:

- Apify run/dataset fixture;
- Obsidian vault fixture;
- YC QM request/response fixture;
- Quartermaster Tasks observation fixture;
- Voyage embedding fixture.

### P4 — dry-run face

Implement `face`, `status`, `doctor`, and `plan`. Prove zero external effects.

### P5 — one-adapter canaries

Each adapter gets its own Owner-selected canary, budget, allowed data class,
independent audit, and terminal receipt. No bundled “all integrations” canary.

Recommended order:

1. Obsidian local read-only projection;
2. Quartermaster Tasks read-only observation;
3. YC QM status-only tool;
4. Apify one public URL acquisition into quarantine;
5. Voyage one public approved evaluation set.

### P6 — proposal path

Add YC QM `cerg_propose_run` and Obsidian draft export. Both stop at
`OWNER_ADMISSION_WAIT`.

### P7 — comparison and threat audit

A0 or the separately designated independent auditor checks authority
collisions, source-write attempts, provider drift, prompt injection, secret
leakage, replay, and kill-switch behavior.

### P8 — source successor decision

Only integrations requiring a core contract change—especially Voyage as a
runtime provider—advance to a separately versioned CERG source-successor
proposal. Edge adapters can remain external even if accepted.

### P9 — registration

G0 registers only the exact independently audited perimeter version and exact
effects authorized. Registration of one adapter does not register the others.

## 11. Acceptance matrix

| Test | Required outcome |
|---|---|
| v2.7.0 reference rehash | exact matches before adapter work |
| Adapter disabled | v2.7.0 local doctor and face remain functional |
| Dry run | zero network, source, registry, store, task, vault, or QM mutation |
| Same ID + same digest | no-op with prior receipt |
| Same ID + changed digest | conflict; predecessor preserved |
| Missing authority | named HOLD; zero external effect |
| Provider response success | provider status only; not admission/completion |
| Prompt injection in acquired text | retained as untrusted content; never executed |
| Source/registry target attempt | rejected before write |
| Direct Neo4j/Delta/Lance write | rejected before connection/write |
| External identity presented as AEN/Owner/G0 | rejected |
| Secret planted in fixture | redacted/refused; absent from all artifacts |
| Oversize/timeout | bounded stop; no automatic unbounded retry |
| Redirect to unlisted host | reject |
| Obsidian generated-note edit | drift shown; never silently imported |
| Obsidian editorial link | no graph relation created |
| QM scheduled trigger | proposal or read only; no G0 effect |
| QM `execute` requests Mini store | denied |
| QM Tasks marks commit complete | CERG state remains independently measured |
| Apify dataset changes | new candidate ID/digest; no overwrite |
| Apify provenance incomplete | `PROVENANCE_INCOMPLETE` |
| Voyage dimensions/model change | isolated new table/evaluation; no mixed cache |
| Voyage improves retrieval | evaluation result only; no automatic selection |
| Any adapter removed | core source and admitted state unchanged |

## 12. Required artifacts of a complete blueprint

The later full blueprint must name—not necessarily include the body of—each:

1. exact versioned implementation root;
2. package manifest and dependency lock;
3. common perimeter envelope schema;
4. five provider-specific schemas;
5. authority matrix in machine-readable form;
6. network allowlist;
7. data-classification policy;
8. secret/redaction policy;
9. provider pins and lifecycle policy;
10. command-face contract;
11. create-once storage layout;
12. idempotency and conflict rules;
13. retry/timeout/byte/item/token/cost budgets;
14. fixture corpus with malicious controls;
15. unit, integration, replay, privacy, and authority tests;
16. software bill of materials and licenses;
17. migration and rollback/disable plan;
18. per-adapter canary plan;
19. independent audit contract;
20. G0 registration template;
21. operational SOP and incident response;
22. exact IR template and context reference manifest.

No implementation is complete because a connector works. It is complete only
when the boundaries are tested and the connector can be disabled without
changing the core.

## 13. Owner decisions required before a full blueprint

The IR must bind these choices explicitly:

### Global

- implementation repository/root;
- perimeter version;
- whether adapters ship together or as five independent packages;
- retention periods;
- maximum local and external budgets;
- first designated auditor;
- allowed host/network policy;
- whether any adapter may run unattended;
- rollback versus disable semantics.

### Apify

- exact Actor(s), build(s), URL scope, and account;
- MCP discovery only versus REST production path;
- robots/terms/license acceptance rule;
- raw dataset retention and canonicalization;
- maximum pages/items/bytes/runtime/cost;
- admission office and candidate schema mapping.

### Obsidian

- exact vault path;
- local only, desktop Sync, or Headless Sync;
- projection and draft namespaces;
- attachment policy;
- projection regeneration policy;
- conflict behavior;
- which admitted evidence classes may be projected;
- whether private corpus content may sync.

### YC QM

- exact commit/package pin and deployment target;
- self-host/cloud account;
- enabled model harnesses;
- Slack/web scopes;
- allowed CERG tools;
- sandbox network and filesystem policy;
- memory retention;
- identity mapping;
- trigger policy;
- whether `cerg_propose_run` is enabled or status-only.

### Quartermaster Tasks

- project/account;
- MCP scopes;
- repository mapping;
- task-to-run join key;
- visible receipt fields;
- retention and team access;
- whether writes are prohibited or limited to receipt links/status labels.

### Voyage

- whether evaluation is authorized at all;
- exact model;
- exact endpoint;
- output dimension and dtype;
- chunking mode;
- allowed corpus class and exact frozen evaluation set;
- query set and relevance judgments;
- cost/token/latency limits;
- retention/training/data-use terms accepted by Owner;
- selection threshold;
- whether success can propose a future core successor.

Unanswered fields are `HOLD`, not defaults.

## 14. Full-context IR transmission contract

A build IR may be compact, but it is complete only when it transmits this
reference set and exact decisions. It must use repository-relative paths plus
digests, and external URLs plus retrieval dates.

Minimum IR:

```json
{
  "schema": "agng.ir.cerg-perimeter-blueprint-build.v1",
  "documentClass": "BUILD_CERG_PERIMETER_FULL_BLUEPRINT",
  "status": "PROPOSED_NOT_AUTHORIZED",
  "proposal": {
    "path": "docs/operations/blueprints/CERG_RASE_LDLOMLAN_PERIMETER_INTEGRATIONS_BLUEPRINT_PROPOSAL.v1.md",
    "sha256": "PIN_AFTER_CREATE",
    "bytes": 0
  },
  "baseline": {
    "product": "CERG-R(ASe)LDLOMLAN",
    "version": "2.7.0",
    "activation_path": ".agng/state/G0/s13b/LIVE_SECTOR13_G_RAG_OP_CONSTITUTIONAL_CORE.20260917T121232Z.v1.json",
    "activation_sha256": "1ea662d9b2a28ceaf1911c5c454a3886da011f10037c0bfc8939901582c6789c",
    "c0_verification_path": ".agng/state/c0/s13/cerg-v270-activation-20260917T114002Z/C0_V270_EXACT_ACTIVATION_VERIFICATION.20260917T121304Z.v1.json",
    "c0_verification_sha256": "eaf9363a253144747046c6dfedc2d86deacaa84c1e025d4d1850709dc8ad9dda"
  },
  "scope": {
    "integrations": ["APIFY", "OBSIDIAN", "YC_QM", "QM_TASKS", "VOYAGE"],
    "build": "FULL_BLUEPRINT_AND_CONTRACTS_ONLY",
    "implementation": false,
    "external_effects": false,
    "core_swap": false
  },
  "references": [
    {
      "path": "exact repository-relative path",
      "sha256": "exact digest",
      "bytes": 0,
      "role": "why required"
    }
  ],
  "external_references": [
    {
      "url": "exact official URL",
      "retrieved_at_utc": "RFC3339",
      "role": "product/API behavior being relied upon"
    }
  ],
  "owner_decisions": {
    "all section 13 keys": "exact value or HOLD"
  },
  "invariants": {
    "preserve_v270": true,
    "source_registry_read_only": true,
    "g0_singleton_writer": true,
    "external_systems_do_not_attest": true,
    "external_success_not_green_live": true,
    "first_fresh_admission_run_separate": true,
    "result_separate": true,
    "export_separate": true,
    "path1_not_broadened": true
  },
  "deliverables": [
    "full blueprint",
    "reference manifest",
    "machine-readable authority matrix",
    "schemas",
    "acceptance matrix",
    "canary plans",
    "rollback/disable plan"
  ],
  "nextExact": "OWNER_REVIEW_FULL_BLUEPRINT_BEFORE_ANY_IMPLEMENTATION"
}
```

`PIN_AFTER_CREATE` and `bytes: 0` are placeholders in this proposal's example,
not acceptable in the transmitted IR. The sender must hash this document after
creation and fill every placeholder.

The IR must include this sentence verbatim:

> Build the full blueprint and contracts only. Do not install, connect, sync,
> deploy, call an external provider, mutate v2.7.0, consume ADMISSION, run
> result/export, broaden Path-1, or claim GREEN/LIVE.

## 15. Proposed deliverable boundary

The full blueprint should describe a perimeter integration suite sufficiently
for implementation by another lane, while containing no provider token, corpus
body, wheel, external dataset, generated vector, Obsidian vault, QM deployment,
or full source package.

It should reference:

- exact baseline artifacts and their digests;
- exact proposed implementation paths;
- exact schemas and interfaces;
- exact provider identities and official documentation;
- exact authority and security policies;
- exact tests, canaries, stops, and decisions.

That is the intended meaning of “reference, not provide the whole package.”

## 16. Final proposal

Build the perimeter as five independently gated adapters around the activated
CERG-R(ASe)LDLOMLAN core:

1. **Apify** acquires public candidate evidence into quarantine.
2. **Obsidian** presents admitted evidence and exports Owner drafts into
   quarantine.
3. **YC QM** coordinates humans and agents through proposal/status/receipt
   tools.
4. **Quartermaster Tasks** observes engineering delivery without redefining
   completion.
5. **Voyage AI** runs only as an egress-approved shadow retrieval evaluation
   until a separate source successor is selected.

The adapters share envelopes and audit rules, not authority. Each is removable.
Each can fail without disabling the local v2.7.0 product. Each advances only
through its own Owner-selected canary and exact receipt.

Recommended `nextExact`:

`OWNER_REVIEW_AND_BIND_SECTION_13_DECISIONS_THEN_ISSUE_ONE_FULL_BLUEPRINT_ONLY_IR`

