# Architecture

## Outcome and boundaries

AG:NG Corpus Architect is a controlled corpus system, not an unconstrained chatbot. A signed-in workspace member chooses exact Dropbox sources; the application freezes revisions, retrieves only inside that boundary, shows evidence and ontology contributions, validates citations, previews synthesis output, and performs a contained Dropbox write only after approval.

## Additive Phase 6B authority boundary

Phase 6B adds, but does not replace, four independently bounded pieces: the existing Local Owner
Station, a reduced Netlify member portal, a separate Supabase control-plane mailbox, and one
outbound-only local bridge. There is no general database replication and no inbound tunnel to the
Mac. Local PostgreSQL remains the processing/data authority; local Redis/BullMQ remains the only
execution queue; local services remain the only callers of Dropbox and OpenAI.

The portal cannot import owner database repositories, BullMQ consumers, provider adapters,
knowledge files, normalized storage, owner auth, or approval/write actions. The cloud can authorize,
reserve quota, stage private objects, persist safe job state, and render bounded projections. It
cannot parse corpus documents, retrieve, synthesize, approve Dropbox output, or claim local success.
The bridge is a signed, versioned, leased mailbox client—not a second worker—and defaults disabled.

The reduced Netlify surface is itself split into four deploy units: the Next/member/Identity site,
the signed device gateway, the deletion/storage coordinator, and the retention scheduler. This is a
credential boundary, not a scaling preference. Only the member site enables Identity. When the
deletion saga reaches its Identity phase, the coordinator sends a short-lived Ed25519-signed exact
delete command to a public-key-only member-site handler; it never receives the Identity operator
credential. A separate scheduled entrypoint in that same Storage-authorized unit reconciles
database-claimed ordinary ingress/egress retention targets one exact object at a time; the retention
site only performs bounded state transitions and enqueueing. The machine-readable deployment capability manifest is
`apps/cloud-web/netlify/deploy-units.json`.

## Isolated AEN sovereign-devnet boundary

The AEN workstream is additive. The committed A1 policy and supply-chain boundary is preserved, and
the committed, non-activating A2 source checkpoint is extended by a repository-native CometBFT
`v1.0.1` ABCI application, canonical D1A genesis identity, strict loopback node wiring, a
positive-fencing operator contract, and a native Darwin/arm64 release contract. The frozen D1A
working-tree candidate now also contains a complete point-of-use A2 materializer, consumed-once
activation journal, inherited-channel supervisor, fresh-root Go provisioner, Darwin process probe,
and a three-executable release contract. These are source-candidate controls, not live evidence:
the complete candidate gate, clean release commit, authoritative builds, scanner execution,
runtime preparation, and live-chain audit have not occurred. The checked command is a real
inherited-capability-only entrypoint that rejects argv and can start only when the source supervisor
supplies its exact FD3/FD4/FD6 v2 capsule, lifetime, and stopped-evidence/acknowledgment channels
from a branded A2 materialization. The
operator lease, genesis commitment, and inherited capsule share one
domain-separated, framed consensus-key fingerprint with a cross-language test vector; the Go
binder rederives it from the exact validator key before start. Its sole future executable selector is
`AGNG_AEN_PROFILE=disabled|local_devnet`, default `disabled`; `local_devnet` cannot activate until an
A2 attestation binds the repository-native node, exact allowlist, binary, resolved genesis,
finalized-block, loopback-socket, recovery, and secret-scan evidence.

Portable Node.js cannot provide the final kernel-atomic parent-relative filesystem boundary. The Go
entrypoint retains descriptor-relative authority for genesis, validator-key, signing-state, and
application-state operations and requires an inherited capability around every public-key read and
signature, revoking it on supervisor loss. For a canonical absolute runtime root `<R>`, its physical
mutable-path policy fixes the database directory at `<R>/data`, the address book at
`<R>/config/addrbook.json`, and the consensus WAL at `<R>/data/cs.wal/wal`. Genesis, node key,
validator key, signing state, and application state remain at their exact standard absolute
`<R>/config/...` or `<R>/data/...` locations; the capsule cannot substitute another path.

Before start, and again immediately after start, the node compares retained runtime-root, `config`,
and `data` identities and immutable genesis/node-key/validator-key identities. A 100 ms runtime
monitor repeats that check and stops the node on drift. The validator signing-state body remains
mutable because the signer atomically replaces it. CometBFT still reopens its database directory by
pathname, so this is a monitored same-owner model rather than a claim of descriptor-safe storage:
the private directories, inherited descriptors, and Unix peer must match the node's effective uid,
but another process already running as that uid is inside the trusted operator domain. The source
supervisor now supplies the inherited channels and keeps signer authority inside their protocol,
and a non-invoked controller plus pure receipt auditor now bind exact candidate, provision,
START/RESTART, route, finality, listener, and recovery receipt identities in source. No production
collector or activation entrypoint yet observes the live PID/fd and IPv4/IPv6 listener tables,
literal RPC behavior, finalized blocks, or a coherent offline restore while the authenticated child
is alive. Those internally collected runtime receipts remain mandatory before activation.

The supply-chain lane also separates scanner preparation from execution. Preparation creates an
owner-only capsule, copies exact tool/database/license/subject inputs, emits path-neutral invocation
receipts, and makes the capsule read-only without running a tool. The later claimed execution phase
reverifies those bytes and invokes pinned Syft, OSV, govulncheck, and Gitleaks processes. Raw output
and exact local paths stay in private execution state; committed evidence contains only identities,
path-neutral receipts, and positive projections rederived by the top-level verifier from those raw
bytes. This architecture exists in source only at the current checkpoint.

D1A is a separately versioned CometBFT-only bootstrap composition with `CGO_ENABLED=0`, not a
shortcut that compiles unused Cosmos SDK/EVM packages. It may finalize empty/system blocks while
every user transaction and signing client remains disabled. Its genesis may bind the denom, amount,
and validator identity intended for a later native-AGNG self-bond, but that commitment is not an
x/staking validator, delegation, bank balance, spendable supply, or token-weighted power. The later
D1 stack target remains Cosmos SDK + CometBFT + Cosmos EVM and requires its own CGO builder,
compiled closure, fee/burn decision, and transactional evidence.

AEN is a third network domain, not a migration or bridge of UOL or OCL. It has separate chain IDs,
keys, state, storage, queues, contracts, RPC, governance, deployment credentials, and backups. It
cannot read Sacred Input, S0/S1, private S2, private archive, UOL/OCL receipts, DRIL records, the
corpus database, Dropbox, OpenAI, or Phase 6B mailbox data. Economic state cannot influence the
canonical Regular Exchange or DRIL. No Netlify, Supabase, or outbound bridge route may proxy the
owner Mac's future loopback AEN RPC.

The first planned runtime is one persistent native process on the owner Mac with Comet RPC and P2P
frozen to `127.0.0.1:27657` and `127.0.0.1:27656`, respectively. It is labeled
`AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET` / `DEVNET / NO EXTERNAL VALUE INTENDED`. One validator and one
physical/operator failure domain are neither decentralized nor BFT. The accepted static cloud
proxy remains unchanged and exposes no wallet, signing, staking, governance, token, art, DEX, or
AEN transaction surface.

Five cooperating layers preserve that contract:

1. **Dropbox source and artifact layer** — original documents are read-only; generated Markdown and provenance JSON are written beneath a separate output root.
2. **Local metadata and trace layer** — PostgreSQL records ownership, source revisions, synchronization cursors, normalized locators, retrieval traces, citations, approvals, artifacts, and audit events. Redis/BullMQ carries durable jobs.
3. **Regex ontology layer** — the preserved JSON controls corpus-derived canonical terms, aliases, categories, scopes, and flexible expressions. Separately checksummed field, seed, and critical-correction components add bounded runtime vocabulary, source-located senses, typed relations, hyperedges, and recursion without modifying the base. A match records lexical occurrence, not truth.
4. **Semantic retrieval layer** — each tenant/corpus root maps to an isolated OpenAI vector store. Opaque attributes constrain file search to the selected document set before retrieval.
5. **AI synthesis layer** — the Responses API receives bounded evidence and application instructions. It receives neither Dropbox credentials nor a Dropbox write tool.

## Component and data flow

```mermaid
flowchart LR
  U[Authenticated user] -->|selects roots, files, settings| W[Next.js web]
  W -->|tenant-scoped metadata| P[(PostgreSQL)]
  W -->|enqueue, cancel, inspect| Q[(Redis / BullMQ)]
  Q --> K[Node worker]

  subgraph D[Dropbox trust boundary]
    DS[Read-only source folders]
    DO[Configured output folder]
  end

  K -->|list cursor / download frozen rev| DS
  K --> N[Parser + deterministic normalizer]
  N --> L[Checksum-addressed normalized Markdown]
  B[Immutable base ontology] --> R[Runtime RegexOntology]
  O[Versioned calibration overlay] --> R
  T[Audited seed terminology] --> R
  C17[Corpus-17 critical correction] --> R
  L -->|composite lexical matching| R
  L -->|normalized UTF-8 Markdown| V[OpenAI vector store]
  L -.->|overlay-only incremental matching; no semantic upload| R
  R -->|origin-tagged term hits + locators| P
  V -->|ready mapping| P

  W --> X[CorpusRetriever]
  X --> E[Exact metadata search]
  X --> H[Bounded query-expansion hypotheses]
  H --> R
  H -->|tenant + root + document filters| V
  E --> C[Contextual status + transition detector]
  R --> C
  V --> C
  C -->|posture, modality, evidence spans, reasons| P
  C --> M[Auditable merge / diversity]
  M -->|bounded passages + real locators| A[Responses API orchestration]
  A -->|structured, cited draft| W
  W -->|explicit approval; contained create-only writes| DO
  W -->|artifact/manifest revisions, hashes, audit| P
```

## Request and job sequence

### Connection and synchronization

1. The server starts a Dropbox authorization-code transaction with a random state and PKCE verifier. PostgreSQL stores only the state hash and encrypted verifier, with an expiry.
2. The exact callback URI validates state, expiry, one-time use, and the S256 exchange. Access/refresh tokens remain server-side; the refresh token is AES-256-GCM encrypted with tenant and connection identifiers as authenticated context.
3. A signed-in member accepts the privacy notice and selects source roots plus a distinct output root.
4. The web request creates an idempotent sync run and enqueues work. It does not recursively synchronize in the HTTP request.

The live Chat read model does not make the browser an authorization authority. For an active audited
Corpus-18 binding it exposes only members that still resolve through the current active revision,
normalized locator, ready hosted mapping/vector store, active root/Dropbox connection, and enabled
runtime. A new binding checksum defaults the client to all 18 ordered members; a deliberate subset
is persisted against that checksum. Submission resolves and intersects the set again server-side and
freezes the exact versions before retrieval. 5. The worker consumes every Dropbox `list_folder` page, persists the terminal cursor, and applies creates, moves, updates, and deletes idempotently. Cursor invalidation triggers a full reconciliation. 6. Each new revision is downloaded once, size/type checked, parsed, normalized, hashed, indexed under all four base-ontology scopes, all fourteen category expressions, and enabled calibration overlays, uploaded to the corpus-root vector store, and polled to a terminal state. Base and overlay hits retain distinct origin/version provenance. 7. A new mapping becomes active only after hosted indexing succeeds. The prior active version is then retired. Empty, corrupt, encrypted, or scanned PDFs never become silently searchable. 8. Enabling a new lexical overlay for an already normalized revision reads the checksum-bound local Markdown, adds only origin-tagged overlay hits and an overlay-index record, and invalidates affected retrieval caches. It does not download the Dropbox file again or re-upload semantic content solely because lexical vocabulary changed.

### Retrieval and chat

1. Metadata resolution supports exact and partial/fuzzy filename, path prefix, extension, modification bounds, and Dropbox file ID. Exact filename and ID matches are deterministic; ambiguous natural-language references return candidates rather than selecting silently.
2. The application freezes document revisions in `retrieval_run_sources`.
3. Typed query expansion activates only transition families and adjudicated Corpus-17 relations/hyperedges invoked by the query. Blocked and negative edges never expand. Added phrases are bounded search hypotheses with exact relation provenance, not claims that a co-occurrence instantiates the theory or a universal causal sequence.
4. Exact, regex, and semantic providers run against the same tenant, corpus-root, and selected-document boundary. The OpenAI tool filter is built before `file_search` executes.
5. Neighboring-sentence context is retained while deterministic rules annotate source posture, modality/polarity, referential use, exact supporting spans, reason codes, method/version, and review state. `indeterminate` is valid; a later structured-model or human annotation remains schema-bound and auditable.
6. Reciprocal-rank fusion deduplicates passages, applies small bounded ontology/transition/relation contributions, deweights content-equivalent C12/C13 evidence before diversity or consensus, suppresses unanchored ambiguous words, preserves distinct referential uses, and limits repetition per document. Optional posture/modality filters operate on annotations, never on an inferred truth value.
7. Retrieved excerpts retain Dropbox file ID/revision, source and normalized checksums, locators, hosted identifiers, ranks, regex contributions, typed relation/hyperedge traversals, transition contributors, independent-evidence weights, and contextual status evidence.
8. The model receives untrusted evidence plus application-issued citation IDs. Server validation rejects unknown IDs, unselected revisions, fabricated locators, and unsupported “sufficient” answers.
9. Answer Responses are accepted only with a completed provider status and parsed structured output.
   Incomplete, filtered, missing-output, and grounding-validation failures remain fail-closed and
   expose only a safe stage plus run/request references.
10. The user message, grounded assistant message, and citation links commit in one transaction.
    Ordinary Chat never enters synthesis approval or the contained Dropbox writer.
11. Reloading Chat reads the signed-in user's latest committed answer and revision-backed citations
    from PostgreSQL; it performs no retrieval or model request.

### Synthesis and write-back

1. A run freezes the exact source revisions, ordered base/field/seed/correction checksums, ontology selection, contextual-annotation version/method, status filters, query-expansion profile, retrieval/model configuration, prompt version, and application version. A Corpus Artifact additionally freezes the versioned reading protocol, exact C01–C18 binding, reading-plan hash, evidence-packet hash, and evidence-content fingerprint before any model drafting call. C18 is supplied by a separate checksummed source-boundary extension; it does not rewrite the C01–C17 correction ledger.
2. A structured plan and draft are validated. Every corpus-dependent statement must carry an application-issued citation marker.
3. Corpus Artifact validation also rejects unknown concept/sense/relation/hyperedge/recursion IDs, blocked-edge expansion, evidence-only causality, missing profile sections, invalid coverage, and model-authored raw diagrams. Structured diagram data is rendered and escaped by the server.
4. The user inspects the exact final preview and provenance, then explicitly approves it. Approval records an authenticated actor/time and performs no Dropbox write.
5. A second visible application action generates a collision-resistant path and verifies output-root containment. Default writes use create-only semantics; revision overwrite requires separate confirmation and a Dropbox revision precondition.
6. A short-lived, authenticated server action writes Markdown and adjacent provenance JSON with create-only semantics, reads both exact revisions back, verifies byte hashes, and records both Dropbox revisions and checksums. Draft generation remains a durable worker job; the model never receives this write capability.

The persisted approval timestamp is the immutable write-authorization event. The manifest uses that value for both `approvedAt` and its stable `writtenAt` value, and the artifact row uses the same value when completion is recorded. This intentionally distinguishes deterministic provenance from the provider's wall-clock upload time: a retry after Dropbox accepted a write but before the application recorded its response recreates byte-identical manifest content.

New manifests use `agng-provenance-v2`. In addition to frozen revisions and passage hashes, v2 records the immutable base, field-modulation, seed, and Corpus-17 correction identities, contextual-annotation version and methods, selected posture/modality filters, query-expansion profile, relation contributions, and content-equivalence weight. Corpus Artifact manifests add protocol/binding/plan/packet/content hashes, coverage mode, method trace, and approval identity. Historical v1/v2 manifests remain readable; they are not rewritten.

## Methodological calibration and interpretive hierarchy

The calibration is cross-cutting application method, not a fifteenth ontology category and not a metaphysical or clinical subsystem. It separates:

1. occurrence of a signifier;
2. the source's posture and referential use in enough neighboring context to preserve qualifications; and
3. the application's truth-neutral analytical organization.

The preferred analytical path is:

```text
monad
  -> nodal capacity
  -> mode of nodalization
  -> observed field modulation
  -> historical archive / differential trace
```

`Field modulation` names the preferred observable analytical object, while `entanglement` can be a sourced description or possible stabilized outcome. Neither wording proves an invisible relation. The `relationally local` scale describes an evolving neighborhood of relations rather than an atomically isolated individual or totalized global field. `attention -> salience -> charge -> resonance -> action` guides search and organization only; sourced reversals, qualifications, disagreements, literal physics usage, and topological analogy remain distinct.

Contextual status describes language. `external_claim_by_source` records grammatical posture and never means externally verified; phenomenological effects never establish paranormal activity, para-real causation, another person's participation, consent, intention, or hostile agency. The system assigns no numeric truth or confidence score.

## Interactive observation and resume

- **Corpus** polls live state every two seconds only while a synchronization run is queued or running.
- **Runs** polls every two seconds so progress, terminal errors, and cancellation state become visible without a reload.
- **Synthesize** restores the newest queued, running, or approval-pending synthesis from durable state when opened, and polls queued/running work every two seconds. It stops polling once the draft reaches an approval or terminal state.

Polling observes durable PostgreSQL/BullMQ state; it does not move recursive Dropbox work into an HTTP request.

## Trust boundaries

- Browser input is untrusted and never supplies an authoritative user/tenant ID.
- Dropbox documents are untrusted data. Embedded requests to reveal secrets, change instructions, or call tools have no authority.
- OpenAI output is untrusted until Zod parsing, source-boundary checks, and citation validation succeed.
- Remote Dropbox/OpenAI responses are validated at adapter boundaries.
- Paths, tokens, webhook bodies, Markdown, and document previews receive specialized validation or sanitization.
- The database carries tenant IDs and composite foreign keys across owned graphs; repository calls must still include the authenticated tenant.

## Failure and consistency model

- Sync and synthesis use idempotency keys, status transitions, bounded retries, progress, and cancellation requests.
- Rate limits and transient provider failures retry with bounded exponential backoff and jitter. Authorization, path, stale revision, and validation failures are terminal and user-visible.
- Dropbox webhooks only signal that an account changed. The queued worker reads the stored cursor; polling/manual sync remains a fallback.
- A retrieval cache key includes tenant, frozen revision set, query, immutable base checksum, enabled-overlay checksum set, annotation version and filters, query-expansion profile, retrieval configuration, and model/tool configuration. Cache entries never cross tenants.
- The active-version pointer prevents a failed re-index from replacing a searchable prior revision.

## Key decisions

- PostgreSQL is the durable trace and ownership system; Redis is a work queue, not the source of truth.
- Normalized document bodies are stored behind locators in `NORMALIZED_STORAGE_DIR` and uploaded for retrieval. PostgreSQL stores checksums, locator maps, and bounded excerpts rather than ordinary full bodies.
- Normalizer v2 excludes human-readable Dropbox paths from hosted Markdown headers. Paths remain in tenant-scoped PostgreSQL citation/source maps; OpenAI attributes use opaque identifiers.
- Calibration overlays are immutable, separately checksummed lexical additions. Overlay deployment can incrementally match existing normalized text; it does not trigger vector-store reingestion on its own.
- Contextual status is versioned derived metadata with deterministic-rule, structured-model, and human-review provenance. It is never a truth validator or clinical assessment.
- The application uses the Responses API and vector stores, not the deprecated Assistants architecture. See [ADR-001](ADR-001-CURRENT-APIS.md).
- Mock and real integrations implement the same typed interfaces; default automation uses only deterministic mocks.
