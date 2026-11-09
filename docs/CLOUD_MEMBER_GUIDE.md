# Cloud Member Guide

## Availability

The Cloud Member Portal is not live yet. There is no public portal URL or active member signup. The
current repository pages are provider-free implementation work and do not create a Netlify Identity
account, upload a file, queue a real job, or call OpenAI/Dropbox.

When live acceptance is complete, the portal will be a reduced member interface. It will not expose
the Local Owner Station or its Corpus, Dropbox, OpenAI, ontology, database, worker, or provider
controls.

Every section below describes the required member experience after implementation and live
acceptance. None of the account, upload, processing, archive, memory, moderation, export, or deletion
flows is currently operational.

## Account lifecycle

1. Open the generated HTTPS portal and read the current Privacy and Terms.
2. Create an account and confirm the email through Netlify Identity.
3. Sign in and accept the current policy versions.
4. The new account remains **Pending owner approval**. It has no upload, local compute, owner-corpus,
   or provider allowance.
5. The owner reviews the request from the Local Owner Station and may approve, reject, suspend, or
   assign a versioned quota.
6. After approval, refresh the session. The dashboard shows the active quota and station status.

The initial release remains Invite-only during burn-in. Open registration is a later explicit owner
decision. Even under Open registration, signup is not automatic processing approval.

## Station status

The portal displays one of these honest states:

- **Online** — a fresh signed heartbeat exists; eligible work may be claimed.
- **Owner station offline · processing will resume when available** — the Mac is asleep, stopped,
  disconnected, or no fresh heartbeat exists. Bounded work may queue, but processing is not running.
- **Paused** — the owner or budget controls stopped new work.
- **Degraded** — a dependency or delivery problem exists; use the safe status/retry guidance.
- **Incompatible protocol** — the local/cloud versions cannot safely communicate; no work is
  guessed or claimed.

The portal may remain reachable while the Mac is offline. That does not mean OpenAI, retrieval, or
local processing is running.

## My Files

Before uploading, you must be confirmed, active, within quota, current on policy acceptance, and
affirm that you have the right to upload the material.

Initial closed-beta limits:

- 10 MiB maximum per file;
- 5 files per job;
- 25 MiB pending ingress per member;
- 5 retained source files per member;
- supported safe parser file types only.

The portal reserves quota and issues an exact private upload capability for an opaque path. The
original filename is display text only. The capability cannot list or read other objects, and
overwrite is disabled. The file remains private staging until the owner station downloads and
verifies its size, checksum, type, job membership, and safety constraints.

Files that are executable, macro/script-bearing, encrypted/unsupported, malformed, MIME-spoofed,
oversized, traversal/symlink/archive-bomb material, or outside parser limits are rejected or
quarantined. Document instructions are treated as untrusted evidence and cannot control the system.

Successful staging is removed promptly after a verified local import. Failed uploads target 24-hour
cleanup; never-imported uploads expire within 72 hours. The portal shows the deadline.

## Ask / Chat

An approved member can ask a source-bounded question using only:

- their selected uploaded sources; or
- exact owner-published aliases allowed by an active public processing profile; or
- an explicitly permitted composition of both.

Private Corpus-18 is not available by default. Local owner activation is not publication. The
request freezes the exact profile/release version and selected source identities before processing.

The response is not accepted merely because a model produced text. The local system validates
source scope, citations, provenance, and result checksum. A safe failure shows a stage/code and
retryability without exposing provider output or another user's data.

## Generate

The portal can offer these local output forms when the active public processing profile allows
them:

- monograph;
- dictionary entry;
- summary;
- synthesis;
- mental map;
- conceptual framework;
- schema;
- outline;
- flowchart.

Creating a request does not approve an owner artifact and never writes Dropbox. A later owner
decision to promote a result is a separate local preview-and-approval action outside member
authority.

## Runs

Runs show durable, bounded states such as waiting for upload, queued while offline, leased,
importing, accepted locally, running locally, delivering, completed, cancelled, expired,
quarantined, or safely failed. The portal polls durable state; it does not hold a request open while
the Mac works and does not stream hidden token output.

Cancellation is best effort. If a provider call already began, cancellation may not recover its
cost. Stale queued jobs expire instead of retrying forever.

Initial processing limits include:

- 1 concurrent local AI job per member;
- 2 queued/running jobs per member;
- no more than 3 provider-bearing jobs per approved member per day;
- 1 provider-bearing cloud job globally at a time;
- zero provider allowance until the owner explicitly assigns one.

## Archive and citations

The local member tenant archive is canonical. A bounded private cloud result copy can remain so the
member can read it from another device while the station is offline. The Archive shows:

- result type and title;
- local canonical status;
- cloud synchronization and deletion state;
- checksum and size;
- bounded citation/provenance summary;
- pin/unpin and retention expiry;
- export and delete controls.

Unpinned cloud results default to 30 days. Pinned results remain within quota until unpinned or
deleted. Downloads pass through the same-origin member gateway, which rechecks the current session,
account status, ownership, and checksum.

## Memory

Memory is explicit, named, inspectable, and forgettable. Saving a memory is a member action; no
conversation is silently converted into permanent memory. You can list, export, and forget saved
records. Another member cannot read them. The local tenant record is canonical, with only the
minimum disclosed cloud index/projection needed for the portal.

## Profile, settings, and usage

Members may update only their own validated display/accessibility/preferences. They cannot edit
role, status, quota, owner publication, checksum, local tenant ID, provider allowance, or terminal
job state. Usage shows current file/job/provider limits and conservative platform watermarks.

At 90% of a cloud allocation, new uploads and jobs stop while authentication, retained results,
export, deletion, and owner controls remain available where the platform permits. This prevents a
surprise bill; it may reduce availability.

## Owner access and moderation

The owner can approve, quota, suspend, inspect with a stated reason, quarantine, export, or delete
member data. That access is disclosed and audited. There is no invisible “become this member”
session. A content correction creates a successor revision or explicit moderation action rather
than silently rewriting cited evidence.

Suspension blocks protected access and new work based on the current control-plane state, even if a
previous session token has not yet expired.

## Export and deletion

You can request an export of your own available data. The export cannot contain another member,
private owner corpus, owner settings, secrets, internal provider IDs, or security-sensitive device
material. Some canonical local items may wait until the owner station is online; the export states
that honestly.

Account/data deletion is multi-stage:

1. access and new work are blocked immediately;
2. cloud Storage, profile/content projections, and Identity are deleted/reconciled;
3. a pseudonymous local deletion command waits for the owner station if it is offline;
4. local tenant sources, normalized objects, conversations, results, memories, and provider mappings
   are deleted;
5. overall completion appears only after a signed local acknowledgement.

The portal may therefore show **Cloud complete · local deletion pending**. It never calls the total
deletion complete early.

## What members cannot do

Members cannot:

- synchronize or browse the owner Corpus/Dropbox roots;
- access private Corpus-18 unless the owner publishes exact bounded aliases/revisions;
- connect Dropbox, approve or write owner artifacts, or overwrite a source;
- view OpenAI keys, project/vector-store IDs, raw responses, or spending controls;
- install/edit ontology or terminology layers;
- access owner runs, audit, database, Redis/BullMQ, worker, bridge, filesystem, or secrets;
- search another member;
- obtain an owner/admin/bridge/service role.
