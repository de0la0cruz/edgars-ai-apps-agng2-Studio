# Cloud Data Flow and Authority

## Scope and status

This document defines the Phase 6B record-level authority contract. It is an **implementation
decision** and test oracle. The Stage 1 evidence is provider-free. Supabase G3 now supplies the
empty preview schemas, exact runtime-role graph, and two private empty buckets; no live member
record or Storage object exists yet.

Current source includes strict contracts, production gateway/database/Storage composition, a
separately versioned SQL track validated in disposable PostgreSQL, Identity-to-member onboarding,
persistent device verification, signed exact-object Storage ingress, an outbound local production
relay, durable outbox/delivery, and bounded deletion/cleanup units. G3 verifies the live managed
database/Storage boundary, but it does not make the remaining capabilities live: the Netlify and
Identity deployment, canonical cross-app/browser aggregate, stable Mac supervisor, operational
device-key transport, and every real bridge/model-provider journey remain pending.

The short rule is:

```text
cloud = identity, bounded intake, durable mailbox, safe projection
local = processing, corpus, providers, canonical source/result/provenance
```

## Trust boundaries

The following diagram is the intended topology, not observed live traffic:

```mermaid
flowchart LR
  B[Member browser] -->|Netlify Identity + HTTPS| M[Member gateway]
  M -->|restricted transaction| C[(cloud_control / cloud_private)]
  B -->|exact signed create-only bytes| I[(private agng-preview-ingress)]
  D[Device gateway] -->|restricted transaction| C
  L[Outbound local bridge] -->|Ed25519 signed HTTPS| D
  L -->|tenant-scoped import/enqueue| P[(local PostgreSQL)]
  P --> Q[local Redis/BullMQ]
  Q --> W[existing worker]
  W --> O[OpenAI / Dropbox from local boundary only]
  W --> P
  L -->|bounded projection| D
  D --> E[(private agng-preview-egress)]
  M -->|current identity/status check; stream| B
```

The bucket labels above are the exact preview identifiers. Production bucket identifiers remain a
separate G7 decision and must be disjoint from preview. In every environment both buckets remain
private and non-listable, ingress stays create-only with no overwrite, and the configured size and
MIME allowlists remain mandatory.

In the target service, the browser must never supply an authoritative member ID, tenant ID, role,
quota, profile, release, path, checksum, local run ID, job state, or result. The production member
gateway derives identity from a server-verified Netlify session, resolves the immutable mapping,
rechecks current account status, and establishes `app.current_member_id` transaction-locally. The
production repository/runtime and fail-closed composition exist in source and pass focused
provider-free tests; real Identity and pooled Supabase behavior remain live gates.

## Record authority

| Record or body                   | Immediate authority                         | Canonical/long-term authority                                             | Permitted cloud copy                                                   | Prohibited contents                                          |
| -------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------ |
| Netlify identity subject/session | Netlify Identity                            | Netlify Identity for cloud login                                          | Immutable subject mapping, status, policy versions                     | Local owner session, password, cookie, JWT body              |
| Member profile/settings          | Cloud control plane                         | Cloud for presentation; processing-relevant mapping is reconciled locally | Validated display/accessibility/preferences                            | Owner settings, secrets, cross-user data                     |
| Member source upload             | Private ingress while staged                | Local isolated member tenant after verified import                        | Transient exact object plus manifest/checksum                          | Owner corpus path/ID, active HTML/code, provider IDs         |
| Job submission                   | Cloud control plane                         | Cloud mailbox for transport; local mapping/run for execution              | Immutable envelope, safe events, lease state                           | Provider payload, unrestricted prompt logs, local paths      |
| Lease/nonce/device               | `cloud_private`                             | Cloud gateway/control plane                                               | No browser projection beyond safe station state                        | Private key, token plaintext, database credentials           |
| Local imported source            | Local PostgreSQL/private normalized storage | Local                                                                     | No source body after staged copy is deleted                            | Owner corpus namespace, another tenant namespace             |
| Retrieval/vector mapping         | Local                                       | Local                                                                     | Only opaque public profile/release identity                            | Vector/file/store IDs, private locators, full sources        |
| Provider request/usage           | Local provider adapter and local audit      | Local                                                                     | Bounded cost/status aggregate when safe                                | API key, raw response, unrestricted provider payload         |
| Result/provenance                | Local                                       | Local canonical copy                                                      | Bounded private projection, checksum, safe citation/provenance summary | Owner-only diagnostics, private paths, unrestricted excerpts |
| Memory                           | Explicit member action                      | Local tenant record                                                       | Minimum inspectable index/projection needed for offline portal         | Implicit conversation memory, another member's record        |
| Public source release/profile    | Local owner approval                        | Local versioned publication record                                        | Opaque active projection with aliases/limits/checksums                 | Dropbox/local revision/vector IDs or source bodies           |
| Audit                            | Side that performed the action              | Local owner audit plus private cloud audit for boundary actions           | Opaque IDs, states, hashes, counts, safe codes                         | Prompts, bodies, credentials, filenames after deletion       |
| Deletion tombstone               | Cloud during immediate access block         | Both until signed local acknowledgement                                   | Pseudonymous deletion/member UUID and phase state                      | Email, raw subject, filename, prompt, source, result         |

## Implemented provider-free member onboarding flow

1. Netlify Identity confirms the account.
2. The confirmed exact `GET /api/v1/session` path performs idempotent just-in-time registration,
   creating an immutable subject mapping and a member in `pending_owner_approval`; unconfirmed
   identities and arbitrary protected reads cannot create a mapping.
3. The member accepts the current Privacy and Terms versions.
4. No upload, compute, local import, or provider allowance exists while pending.
5. The Local Owner Station receives a signed bounded projection through Cloud Control.
6. An owner approval creates a reason-coded local and cloud audit event, activates the account, and
   assigns a versioned quota profile. Provider allowance remains zero unless separately granted.

Email is never used as an immutable cross-system key. Cloud subject, internal member UUID, local
member tenant UUID, and local owner workspace ID remain distinct.

## Target upload flow

1. The production gateway must verify confirmed Identity, `active` status, policy acceptance, current quota, body
   schema, MIME declaration, and idempotency key.
2. One transaction must reserve ingress quota and create server-generated member/job/object UUIDs.
3. The Storage signer must issue one exact-path, create-only capability for an opaque key under a private
   bucket. Original filenames are display text only. Upsert is disabled.
4. The browser will send bytes directly to that exact private object. No document body may cross a
   Netlify Function.
5. The manifest records expected bytes and SHA-256. The bridge later claims the job and receives
   only the objects bound to that lease.
6. The bridge verifies actual size, checksum, type, job membership, supported parser limits, and
   quarantine rules before local acceptance.
7. After a checksum-confirmed local copy, the ingress object enters the cleanup queue and is deleted
   through supported Storage APIs.

**Dated platform fact (2026-07-16):** Supabase `createSignedUploadUrl` tokens are documented as
valid for two hours. The design therefore does not claim five-minute revocation. A legitimately
issued token remains a bounded write-only bearer capability until expiry, but it cannot list, read,
overwrite, cross tenants, or enter processing after suspension without current status and manifest
validation.

## Target submission and quota transaction

The source-level production composition implements this atomic boundary for every browser mutation;
the real preview must still prove it against Identity, PostgreSQL, and Storage:

1. verify Identity and current account/policy state;
2. parse a strict versioned contract and reject unknown fields;
3. derive ownership and opaque paths server-side;
4. evaluate member and global quotas/watermarks;
5. reserve quota and persist an idempotency record;
6. freeze the exact processing profile/release version and selected aliases/uploads;
7. create the immutable job envelope and first safe event;
8. commit, then return the existing job for a matching idempotent replay.

Reusing an idempotency key with different canonical content is a conflict. Browser code cannot set
processing or terminal states.

## Cloud mailbox state machine

```text
draft
  -> awaiting_upload
  -> queued_cloud
  -> leased
  -> importing_local
  -> accepted_local
  -> running_local
  -> result_pending_delivery
  -> completed

side/terminal:
cancel_requested | cancelled | failed_retryable | failed_terminal
expired | quarantined | suspended | deleting | deleted
```

Legal transitions are versioned in `packages/cloud-contracts`. Cloud database constraints/routines
must enforce the same graph. The browser can request cancellation but cannot assert that work was
cancelled or completed.

## Target claim, lease, and local acceptance

1. The production device gateway must verify method, canonical path, SHA-256 of exact body bytes, timestamp,
   nonce, device ID, Ed25519 signature, protocol/build identity, device status, and route allowlist.
2. It must atomically claim one eligible row with skip-locked/compare-and-set semantics and return a
   random lease token only to the verified device.
3. Renew, progress, completion, and deletion acknowledgement require the same device, lease token,
   row version, and a fresh non-replayed signed envelope.
4. The bridge downloads and verifies the immutable manifest and objects.
5. Local PostgreSQL resolves `cloud_job_id + idempotency_key` before cloud acknowledgement.
6. Exactly one existing BullMQ job is enqueued through the local service boundary. Redelivery
   resolves to the existing local run.
7. Local services freeze source scope and perform the work. A lease is transport authority, never
   provider or owner-corpus authority.

This is at-least-once transport with idempotent local effects. It does not promise mathematically
exactly-once distributed execution.

## Target result delivery and archive

1. The local worker must save the canonical result/provenance first.
2. The same local transaction commits an immutable delivery-outbox item.
3. The bridge uploads a bounded result copy to an opaque private egress object and reports its
   checksum/metadata through the signed device gateway.
4. Cloud artifact/job completion is atomic and requires the expected lease and checksum.
5. Lost acknowledgement retries delivery of the same canonical bytes. It never regenerates an
   answer or creates a new provider call.
6. Downloads are streamed by the same-origin member gateway after current Identity, account status,
   ownership, and checksum checks. A general signed download URL is not exposed.
7. If authoritative cancellation wins before delivery, the local settlement transaction scrubs the
   pending outboxes and tombstones the canonical row; the bridge then erases the two exact private
   files and crash remnants before any later network operation.

The portal labels `local_owner_station` as canonical, shows cloud-copy retention and synchronization
state, and never claims every local detail remains accessible while the station is offline.

## Public profile authority

The initial profile is:

```text
scope: member uploads only
owner Corpus-18 access: none
semantic/OpenAI allowance: zero
publication state: draft/disabled
```

Publishing owner sources is a separate local owner action. Each release freezes exact approved
source/revision binding, safe aliases, ontology/terminology/protocol identities, request/artifact
types, retrieval/output/citation/provider limits, state, and effective time. Revocation blocks new
jobs without rewriting truthful historical provenance.

Local “18 of 18 active” is not public authority. The cloud never receives Dropbox paths/IDs, local
revision IDs, vector-store IDs, owner workspace IDs, or raw sources merely because a release exists.

## Target offline semantics

- The portal remains reachable subject to Netlify/Supabase availability.
- If no fresh signed heartbeat exists, the portal says exactly: **Owner station offline · processing
  will resume when available**.
- While offline, only quota-bounded profile changes, uploads, and queued requests are accepted.
- No state says `running_local` without a signed local event. No model call is implied.
- Local owner routes and data remain usable when the cloud is down or the bridge is disabled.
- Provider-dependent local features still require internet; “local processing” does not mean
  OpenAI inference is physically offline.

## Target suspension and deletion authority

Suspension is immediate at the BFF/control plane even if a previously issued Identity JWT remains
valid. Every protected request rechecks `account_status`. New quota, ingress, egress, claims, and
provider allowance stop. A previously issued ingress token retains only its documented bounded
residual capability until expiry.

Account deletion is an idempotent saga:

```text
requested
  -> access_blocked
  -> cloud_deleting
  -> pending_local
  -> local_reconciling
  -> completed

retry path: failed_retryable -> last safe incomplete phase
```

Cloud access, Storage, PII, and Identity phases do not wait indefinitely for the Mac. After those
phases, only a pseudonymous deletion command/tombstone remains. Overall deletion is never marked
complete until a signed local acknowledgement reports non-content counts and an inventory checksum.
