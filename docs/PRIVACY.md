# Privacy

## Before the first synchronization

The application requires an affirmative, versioned privacy acknowledgement before real ingestion:

> Content in the selected Dropbox source folders will be downloaded by the application, normalized, analyzed for ontology terms, and uploaded to the configured OpenAI project for vector retrieval. Metadata, bounded evidence excerpts, citations, run history, and provenance are stored locally.

Declining leaves the source unindexed. Changing or withdrawing consent stops new ingestion for the affected root until the policy is resolved.

## What leaves Dropbox

For selected source roots and exact revisions, the worker reads:

- file/folder metadata, stable Dropbox file IDs, revisions, paths, hashes, sizes, and modification timestamps;
- source bytes for supported documents selected by synchronization;
- incremental changes discovered through stored cursors.

The application does not modify source files. It writes only user-approved generated Markdown and provenance JSON beneath the configured output root. Output contains source paths/revisions/checksums and bounded provenance by design; review a preview before approval if those identifiers are sensitive.

## What is processed locally

The worker extracts and normalizes supported text, writes checksum-addressed Markdown beneath the private `NORMALIZED_STORAGE_DIR`, computes source/normalized/excerpt SHA-256 values, builds locator maps/chunks, evaluates the immutable ontology plus enabled calibration overlays, derives bounded contextual-status and transition metadata, merges retrieval streams, validates citations, and assembles approved artifacts.

Context annotation retains exact supporting language and enough neighboring-sentence context to preserve disclaimers, qualification, quotation, or reversal. Deterministic rules are the default. If a deployment enables structured-model classification for an indeterminate passage, only bounded selected-source context is sent under the same OpenAI disclosure and source boundary as retrieval; its method/version and `model-derived` review state are recorded. Human review records `human-confirmed` as language-classification provenance, not as verification of an external referent.

Documents are untrusted data. Macros, scripts, embedded objects, event handlers, and document-supplied instructions are not executed. A sentence requesting a secret or model behavior remains corpus content.

## What is stored in PostgreSQL

PostgreSQL stores:

- user/session/workspace membership and privacy consent;
- Dropbox account metadata and an authenticated-encryption envelope for the refresh token;
- source/output roots, display/normalized paths, cursors, and sync history;
- document identity, immutable revisions, provider/application checksums, parser/index status, and normalized storage locators;
- immutable ontology versions, separately checksummed calibration overlays, origin-tagged terms/hits, and per-revision overlay-index state;
- OpenAI vector-store/file IDs, opaque attributes, status, and lifecycle metadata;
- retrieval queries/hashes/configuration, frozen sources, bounded excerpts, locators, signals, regex/transition contributions, and contextual annotations with exact evidence-span hashes, reason codes, methods, versions, and review state;
- chat messages, synthesis plans/drafts/finals, validated citations, approvals, usage metadata, and errors;
- Corpus Artifact protocol/binding/plan/evidence-packet hashes, coverage statuses, method traces, finite validation issues, and authenticated approval identity;
- artifact/manifest paths, Dropbox revisions, checksums, sizes, and audit events.

The normalized-document table stores a locator and locator map, not an ordinary full-body text column. PostgreSQL does store bounded retrieved excerpts and generated/chat text because citation reconstruction and user history require them. Database backups inherit this sensitivity.

## What is sent to OpenAI

The configured OpenAI project receives:

- deterministic normalized UTF-8 Markdown for each indexed source revision;
- opaque vector-store attributes used to enforce tenant/root/document filters;
- bounded retrieved evidence, the user's question/synthesis goal, server epistemic instructions, and structured-output schemas for a Responses request.

The normalized representation includes application-issued source/locator markers and extracted text. Normalizer v2's hosted source header carries opaque document/file identity, Dropbox revision, and ingestion version; it does not include the human-readable Dropbox path. Human-readable Dropbox paths remain in tenant-scoped local source/citation records rather than the hosted header or vector-store attributes. The application does not send Dropbox access/refresh tokens, app secrets, encryption keys, database credentials, or a Dropbox write tool to the model.

A calibration-overlay change alone does not cause normalized content to be uploaded again. Existing checksum-bound local Markdown is matched incrementally for overlay vocabulary; only origin-tagged lexical hits, overlay-index state, and affected cache identities change. Semantic re-upload remains tied to a source/normalizer/hosted-mapping need rather than a lexical overlay rollout.

OpenAI project administrators control provider-side settings. Retention, abuse monitoring, residency, and deletion timing depend on the project's current contract/configuration and OpenAI policy. Review the current [OpenAI data controls guide](https://developers.openai.com/api/docs/guides/your-data) before production indexing.

## What is sent to Dropbox

The application sends standard OAuth and content API requests for the connected account. Source operations are metadata/list/download. Approval alone sends no Dropbox content. A separate visible save action uploads the generated Markdown and adjacent provenance manifest beneath the configured output root and reads both revisions back for hash verification. Disconnect calls token revocation.

Dropbox stores original sources and approved outputs under the user's Dropbox account and Dropbox's own retention/account policies.

## Data minimization

- Only configured roots are synchronized.
- Exact document selection bounds semantic retrieval before the model request.
- Normalized content is uploaded once per revision rather than repeatedly sending the corpus.
- Hosted attributes prefer opaque local IDs; readable paths remain in the local citation map.
- Model requests use bounded retrieved evidence, not whole corpora.
- Contextual status retains bounded evidence spans and versioned labels instead of producing an opaque probability or truth score.
- Logs contain counts/opaque IDs/statuses and redact tokens, authorization/cookie headers, prompts, document bodies, and sensitive paths where appropriate.
- Retrieval cache entries are tenant-specific and require identical frozen revisions, base/overlay checksums, annotation version/filters, query-expansion profile, and retrieval/model configuration.

## Interpretive privacy and scope

The field-modulation calibration is a methodological aid, not a metaphysical assertion or clinical diagnostic system. It describes relationally local changes in attention, salience, memory accessibility, affective/bodily state, speech, resonance, hesitation, urgency, and action without treating them as proof of hidden forces, paranormal activity, telepathy, mutual participation, consent, intention, or hostile agency. It also preserves literal physics usage, cultural/linguistic usage, hypothesis, analogy, source assertion, denial, and indeterminacy as different passage postures.

These derived labels can still be sensitive because they quote or characterize source language. Access, export, backup, retention, and deletion controls therefore treat contextual annotations and exact evidence spans as corpus data. Source disagreement is retained rather than silently normalized into the calibration.

## Retention choices

Retention settings should separately cover:

- local metadata/audit history;
- chat and synthesis content;
- normalized-object storage;
- bounded retrieval excerpts;
- contextual annotations, review history, and overlay-index traces;
- OpenAI hosted files/vector stores and optional expiry days;
- approved Dropbox artifacts.

Do not promise a universal duration unless the deployment has configured and operationalized one. A policy change applies prospectively and schedules cleanup for existing records where requested; immutable provenance already written to Dropbox remains under the user's control.

## Disconnect, delete, and revoke

The Settings workflow must explain and confirm scope:

1. **Disconnect Dropbox** — revoke the token, deactivate the connection, and stop new synchronization. Retained local history/hosted data follows the chosen retention policy.
2. **Delete local corpus data** — move the connection to `deleting`, pause its roots, request cancellation, delete affected tenant/version files from `NORMALIZED_STORAGE_DIR`, and remove connection-owned corpus/retrieval/chat/synthesis metadata—including overlay indexes and contextual annotations—after provider cleanup succeeds.
3. **Delete OpenAI retrieval data** — remove vector-store associations, hosted files, and unused vector stores, with visible retry/error status until reconciled.
4. **Delete generated Dropbox artifacts** — a separate action because artifacts are user-owned outputs; never infer this permission from disconnect.
5. **Delete account/workspace** — invalidate sessions, revoke integrations, complete remote cleanup, then remove local identity/tenant data according to legal/audit policy.

The Settings request returns after durable cleanup is queued, not after deletion is complete. Retryable failures leave the connection in `deleting`; completion is recorded only after intended local/provider actions have succeeded. Provider-side deletion remains subject to provider processing and policy.

## Access and incident handling

Workspace members can inspect their source boundary, citations, retrieval contributors, runs, and artifacts. Operators should restrict database/backups/log access, audit privileged access, and avoid browsing source text during routine support.

## Optional cloud-member data

Phase 6B is disabled by default. If the owner later activates it, Netlify handles cloud-member
identity/session delivery and Supabase holds the minimum profile/control metadata, temporary private
uploads/request envelopes, durable safe status, and bounded private result/archive projections. The
local member workspace remains canonical for imported sources, normalized data, retrieval,
conversations, results, provenance, and opt-in memory. This is a disclosed cloud copy, not an
end-to-end-encrypted store inaccessible to the operator.

Cloud ingress is transient; failed/abandoned uploads target 24 hours and never-imported objects an
absolute 72 hours. Accepted private request payloads target removal within 24 hours, unpinned result
projections 30 days, safe status 90 days, and non-content audit metadata one year. Memory is opt-in.
Suspension blocks new intake and egress immediately at the gateway; a previously issued exact-path
signed upload bearer capability may retain bounded write-only power until provider expiry but cannot
be processed without a fresh status/manifest check. Deletion is a visible multi-system saga rather
than a false instantaneous promise.

If source content or credentials may have been disclosed, revoke affected credentials, stop jobs, inspect audit/provider request IDs, reconcile hosted and Dropbox data, and notify affected users under the deployment's incident policy without copying sensitive content into tickets or chat.

## Mock mode

Mock mode uses the three attached ontology artifacts, the separately versioned calibration overlay, deterministic contextual rules, and deterministic in-memory responses. It does not contact Dropbox or OpenAI. The UI privacy notice remains visible so the real ingestion boundary can be reviewed during acceptance testing.
