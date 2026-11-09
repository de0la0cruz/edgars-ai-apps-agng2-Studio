# Data model

## Ownership model

`workspaces` are tenants. An authenticated `users` row gains access only through `workspace_members`. Every workspace-owned table carries `tenant_id`; composite foreign keys connect records through the same tenant wherever the relationship is security-sensitive. Repository operations require the authenticated tenant and reject an absent or mismatched membership.

## Phase 6B local/cloud split

Local migration `0009_phase6b_hybrid_control_plane` adds only owner-side coordination records:
`cloud_extension_settings`, immutable cloud-member-to-local-tenant mappings, frozen processing
profiles/source releases, cloud-job idempotency mappings, a delivery outbox, deletion reconciliation,
and reasoned owner commands. These tables are tenant-scoped and do not copy the cloud control-plane
schema into the owner database.

`packages/cloud-db/migrations` is an independent repository migration track. The preview Supabase
project is hosted through `0005`, while the repository head is `0008`.
Its `cloud_control` records are user-safe status/projections; its `cloud_private` records hold
identity mappings, full request envelopes, leases, nonces, audit, cleanup, and reconciliation.
Neither migration journal may be pointed at the other database. A Netlify Identity subject maps to
an internal cloud member UUID and then to a distinct local workspace UUID; email is never the join
authority, and cloud members never become members of the owner Private Corpus workspace.

The local owner migration track does not declare PostgreSQL row-level security; tenant enforcement
therefore depends on both composite schema constraints and tenant-scoped service/repository access.
The separate cloud track enables and forces RLS and uses least-privilege routines. Any new query
must preserve the applicable boundary.

All timestamps use timezone-aware PostgreSQL values and are treated as UTC internally. The UI renders local time.

## Entity groups

Phase 7 adds `workspace_runtime_profiles` for the enabled protocol selector,
`corpus17_binding_sets` for immutable active/retired binding identities, and
`corpus17_source_bindings` for ordered C01–C18 provider/document/version/normalized-locator
records. `retrieval_runs` and `synthesis_runs` carry protocol, binding, reading-plan,
evidence-packet, and content-fingerprint hashes; synthesis runs additionally carry artifact kind,
coverage mode, method trace, validation issue codes, and the existing authenticated approval
identity. These additions are tenant-owned and use composite tenant foreign keys.
The `corpus17_*` physical names are retained for backward compatibility; current bindings carry
schema `agng-corpus18-binding-v1` and boundary profile `audited_corpus18_v1`.

| Concern             | Tables                                                                                                                                                                                                                                                                                                                                                                                                                                    | Durable purpose                                                                                                                                                                      |
| ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Identity            | `users`, `sessions`, `accounts`, `verifications`                                                                                                                                                                                                                                                                                                                                                                                          | Better Auth-compatible server sessions and account records. Session cookies, not browser-supplied user IDs, establish identity.                                                      |
| Tenancy and consent | `workspaces`, `workspace_members`, `privacy_consents`                                                                                                                                                                                                                                                                                                                                                                                     | Workspace ownership/roles and versioned affirmative indexing consent.                                                                                                                |
| Dropbox             | `dropbox_connections`, `dropbox_oauth_states`, `corpus_roots`, `output_roots`                                                                                                                                                                                                                                                                                                                                                             | Encrypted refresh-token envelopes, short-lived OAuth transactions, read roots, and separate write roots.                                                                             |
| Synchronization     | `sync_cursors`, `sync_runs`                                                                                                                                                                                                                                                                                                                                                                                                               | One incremental cursor per root plus idempotent, observable queued runs.                                                                                                             |
| Documents           | `documents`, `document_versions`, `active_document_versions`, `normalized_documents`                                                                                                                                                                                                                                                                                                                                                      | Stable Dropbox file identity, immutable revisions, one searchable active revision, hashes, parser status, storage locator, and locator map.                                          |
| Ontology            | `regex_database_versions`, `regex_calibration_overlays`, `ontology_components`, `ontology_concepts`, `ontology_senses`, `ontology_surfaces`, `ontology_relations`, `ontology_hyperedges`, `ontology_relation_evidence`, `ontology_recursion_architectures`, `ontology_correction_records`, `ontology_content_equivalence_groups`, `regex_categories`, `regex_terms`, `regex_aliases`, `regex_term_hits`, `document_regex_overlay_indexes` | Immutable base/overlay/component identities, normalized terminology/provenance registries, correction evidence structures, origin-tagged vocabulary/hits, and per-revision indexing. |
| Hosted retrieval    | `openai_vector_stores`, `openai_file_mappings`                                                                                                                                                                                                                                                                                                                                                                                            | One lifecycle-isolated store per corpus root and the exact local revision ↔ hosted-file mapping.                                                                                     |
| Retrieval trace     | `retrieval_runs`, `retrieval_run_sources`, `retrieved_passages`, `passage_context_annotations`                                                                                                                                                                                                                                                                                                                                            | Cache identity, frozen sources, ranks/signals, transition contributions, bounded excerpts, and versioned contextual-status evidence.                                                 |
| Conversations       | `chat_threads`, `chat_messages`, `chat_message_citations`                                                                                                                                                                                                                                                                                                                                                                                 | Tenant/root-scoped messages and citations tied to stored retrieved passages.                                                                                                         |
| Synthesis           | `synthesis_templates`, `synthesis_runs`, `synthesis_sources`, `synthesis_citations`                                                                                                                                                                                                                                                                                                                                                       | Recipes, frozen inputs, plan/draft/final, approval, model usage, and validated passage links.                                                                                        |
| Artifacts and audit | `output_artifacts`, `audit_events`                                                                                                                                                                                                                                                                                                                                                                                                        | Idempotent Dropbox writes, adjacent manifest identity, checksums/revisions, and security-relevant actions.                                                                           |

## Revision and ingestion identity

A document is not identified by filename. The durable identity is:

```text
tenant_id + corpus_root_id + dropbox_file_id
```

An immutable version is additionally keyed by the Dropbox revision. The row stores Dropbox content hash when available, application SHA-256 after download, byte size, provider modification times, parser/version, retries, and ingestion status. `active_document_versions` allows exactly one active version per document and only points to a version belonging to the same tenant/document.

`normalized_documents` is unique by document version plus ingestion version. It records source/normalized SHA-256 values, character/line/chunk counts, a storage locator, and a locator map. It does not contain a general full-body text column. The worker resolves `local-normalized:v1/...` locators beneath `NORMALIZED_STORAGE_DIR`; confirmed connection-data cleanup deletes each affected document-version directory before the connection-owned graph is removed.

Lifecycle:

```text
discovered → downloading → parsing → regex_indexing
           → uploading → vector_processing → searchable
```

Terminal non-searchable outcomes include unsupported, requires OCR, empty, and failed. Updating a Dropbox file creates a new version; it does not mutate revision evidence already cited by an older run.

## Connection deletion lifecycle

A disconnect that retains corpus data moves the connection to `revoked`. A confirmed delete-with-data request instead moves it to `deleting`, pauses connection-owned roots, and requests cancellation before an idempotent cleanup job starts. The connection row remains in that state across retryable failures. Cleanup deletes hosted mappings/stores and local normalized version directories first; the final transaction removes the connection-owned graph and records `dropbox.connection_data_deleted` only if the same deletion-state row is still present.

## Frozen evidence graph

`retrieval_runs` records hashes of the query, source set, base ontology database, retrieval configuration, and tool configuration. It also freezes the ordered ontology component identities, contextual-annotation version/method, selected source-posture and polarity filters, and query-expansion profile. Its unique `(tenant_id, cache_key)` prevents accidental cross-tenant reuse. `retrieval_run_sources` freezes exact document versions with Dropbox file IDs, paths, revisions, source/normalized checksums, content-equivalence group, and independent-evidence weight.

Each `retrieved_passages` row must reference both:

- a version in the run's authorized source set; and
- the corresponding normalized document.

It stores an excerpt and excerpt hash, strongest available locator, Dropbox identity, hosted IDs when applicable, per-mode signals, regex contributions, transition contributions, typed-relation/hyperedge contributions, and fused rank. Uniqueness by run/version/excerpt hash deduplicates repeated evidence. Content-equivalent C12/C13 sources remain separately citable while their independent-evidence weights prevent doubled consensus or authority.

Chat and synthesis citations point to these stored passage rows. They do not accept a free-form filename, revision, or locator produced by a model.

## Calibration overlay and contextual annotations

`regex_calibration_overlays` links one immutable overlay identity to its immutable base database version. It stores overlay key/schema/version, SHA-256, `origin=calibration_addendum`, provenance note, term count, and default-enabled state. Base rows remain `origin=corpus_database`; overlay-derived terms and hits carry the overlay foreign key and rationale/provenance rather than being folded into base counts.

`document_regex_overlay_indexes` records whether one normalized document revision has been matched against one overlay checksum and how many hits were written. This makes overlay rollout incremental and idempotent: existing checksum-bound normalized Markdown can receive new lexical hits without downloading the source, re-parsing it, or changing its OpenAI mapping. A failed lexical overlay index is visible and retryable independently of semantic indexing.

`passage_context_annotations` is additive derived metadata keyed to tenant, retrieval run/passage, exact document revision, and normalized-document checksum. It stores:

- bounded context and evidence offsets plus the strongest locator;
- multi-valued source-posture labels and referential uses;
- one modality/polarity label;
- the exact supporting evidence span and SHA-256;
- annotation method/version, concise reason codes, and review state.

Allowed review states are `unreviewed`, `rule-derived`, `model-derived`, and `human-confirmed`; methods are `deterministic_rules`, `structured_model`, and `human_review`. These fields are audit provenance, not confidence levels. An annotation describes how a passage speaks and does not verify or refute a referent. The unique tenant/passage/annotation-version key permits a new ruleset without mutating an older trace.

## Synthesis and approval

`synthesis_runs` freezes source/configuration hashes, recipe, prompt/application/model versions, base and overlay identities, contextual-annotation configuration, selected posture/polarity filters, query-expansion profile, structured plan, draft, final Markdown, citation validation, provider request/usage data, retries, and timestamps. `approved_at` and `approved_by_user_id` must be both absent or both present. `synthesis_sources` independently freezes every source revision used by the artifact. Artifact generation reuses the persisted `approved_at` as its stable manifest `writtenAt`/local completion value, which makes provenance bytes deterministic across a retry after an ambiguous provider response.

New adjacent manifests use `agng-provenance-v2`: `regex.baseDatabaseSha256` remains distinct from `calibration.overlay.{sha256,version}`; calibration also records contextual-annotation version/methods, selected source-posture/modality filters, and query-expansion profile. The reader accepts historical v1 manifests but never silently upgrades their bytes or invents missing calibration metadata.

`output_artifacts` uses a tenant-scoped write idempotency key and is unique by synthesis run/format. It stores distinct output/manifest paths, SHA-256 values, byte size, Dropbox file IDs/revisions, status, and error information. The database constraint requires absolute, unequal paths; application path validation additionally proves both are descendants of the configured output root.

## Important uniqueness and integrity constraints

- Case-insensitive unique user email and unique workspace slug.
- One membership per tenant/user.
- One Dropbox connection per tenant/account.
- One source/output root per normalized connection path; at most one non-deleted default output per tenant.
- One cursor per corpus root and one sync/synthesis row per tenant idempotency key.
- One Dropbox file ID per tenant/root; one active non-tombstoned normalized path per tenant/root.
- One document revision per tenant/document.
- One ontology database per SHA-256, with unique category keys, canonical terms, and alias surfaces inside its version.
- One calibration overlay identity per base/key/version and one row per overlay SHA-256; one ordered terminology component per component ID/version/checksum; stable concept, sense, surface, relation, hyperedge, recursion, correction-record, and content-equivalence identities within that component; one overlay-index record per normalized document/overlay.
- One hosted mapping per vector store/document version/ingestion version.
- One retrieval source per document version and one passage rank per run.
- One contextual annotation per tenant/retrieved passage/annotation version, with offsets constrained inside its context window.
- One citation marker/ordinal per chat message or synthesis run.
- One artifact write per tenant idempotency key.

## Migrations and bootstrap

The authoritative schema is `packages/db/src/schema.ts`; explicit SQL is in `packages/db/migrations/`. `0004_field_modulation_calibration.sql` is backward-compatible and additive. `0005_seed_corpus_terminology.sql` adds the separately versioned component registry and nullable run/hit provenance fields. `0006_corpus17_critical_correction.sql` adds evidence-only arrow storage, relation-contribution provenance, content-equivalence weights, and the versioned Corpus-17 contextual vocabulary without rewriting source revisions or earlier ontology artifacts. `0008_corpus18_source_boundary_extension.sql` advances only the active source boundary, binding constraints, runtime protocol selector, and Corpus Artifact template while preserving historical v1 rows. `0013_reconcile_corpus17_migration_provenance.sql` accepts exactly the audited historical-owner or committed-clean-install `0006` ledger hash and converges both histories to the wide polarity constraint. It intentionally performs no data-changing DML: derived rows changed by the historical migration remain historical evidence rather than being guessed backward. `0014_initial_pairing_state_machine.sql` separates initial-pair confirmation from rotate/re-pair evidence. `0015_pairing_local_cleanup_marker.sql` adds a durable cleanup marker and typed terminal-resolution receipt/hash; consumed cleanup requires the complete cloud/local evidence chain, while cancelled/expired/failed cleanup requires terminal evidence. In the cloud track, `0006_initial_pairing_resolution.sql` adds cancellation tombstones and one advisory-lock domain for create, consume, and cancel; `0007_device_key_ceremony_recovery.sql` adds immutable terminal events/receipts, exact proof-bound and pre-proof resolution, and atomic rollback; `0008_revoke_recovery_composite_type_usage.sql` revokes effective `PUBLIC` authority from exactly those five late relation-backed composite types and their derived arrays without changing table ownership, RLS, or managed-principal grants.

```bash
docker compose up -d --wait
pnpm db:migrate
pnpm terminology:install
pnpm terminology:reindex
pnpm db:seed
```

`terminology:install` verifies exact checked-in artifact/dependency checksums and declared counts before idempotently registering the seed and critical correction. `terminology:reindex` rematches only checksum-verified, already-active local normalized revisions. Neither command creates users, fetches or synchronizes corpus sources, calls external providers, uploads vector files, or changes the immutable base and field-modulation artifacts.

The migration enables `pgcrypto` for UUID generation and `pg_trgm` for fuzzy filename search. `db:seed` creates only the deterministic mock workspace and seven built-in synthesis recipes; it refuses to run when `MOCK_EXTERNAL_SERVICES=false`. For a live private workspace, run:

```bash
read -r -s -p "Initial password: " AGNG_INITIAL_PASSWORD
export AGNG_INITIAL_PASSWORD
pnpm db:create-user -- --email owner@example.com --name "Corpus Owner" --workspace "Private Corpus"
unset AGNG_INITIAL_PASSWORD
```

The one-shot password must contain 12–128 characters and is immediately stored only as a Better Auth credential hash.

Schema changes require a reviewed migration, tests for tenant separation/idempotency, and an updated model description here.
