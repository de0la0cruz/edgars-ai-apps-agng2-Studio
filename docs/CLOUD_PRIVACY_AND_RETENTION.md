# Cloud Privacy and Retention

## Draft status and owner review

This document is the technical privacy/retention contract and a draft source for member-facing
Privacy and Terms language. It is not legal advice or a legal certification. **Remaining manual
step:** the owner must approve the exact public wording and version numbers before Invite-only live
testing accepts member uploads or jobs.

No live Netlify/Supabase member data exists yet. Stage 1 uses conspicuous provider-free fixtures
only.

Operational behavior below remains policy and an acceptance contract. Production database/Storage,
signed ingress, local relay/import, restricted cleanup, moderation/suspension, exact owner export,
and multi-phase deletion components now exist in source with focused provider-free tests. The
canonical cross-app journeys, member-memory completion, stable Mac runtime, and all live
Netlify/Supabase/provider behavior remain unproved. Public wording must stay conditional until each
relevant live gate passes.

## Plain-language disclosure draft

The target cloud member portal would use Netlify to serve the site and manage the member
login/session. It would use Supabase to hold profile and control records, temporarily staged private uploads and request
parameters, job state, and bounded private result/conversation/archive projections according to the
retention schedule below.

The owner-operated Mac would remain the processing station. Processing may wait while the Mac
sleeps, is offline, or is paused. After an upload is verified, the Mac must store the canonical imported source,
processing records, result, and provenance in a member-isolated local workspace. The portal may
retain a disclosed private cloud copy of a result so the member can access it while the Mac is
offline. This is not end-to-end encryption from the owner.

OpenAI may receive selected member content for inference or vector processing only when an
owner-approved processing profile grants provider allowance. The default allowance is zero.
Dropbox remains an owner provider. A cloud member cannot connect Dropbox, synchronize the owner
corpus, approve an owner artifact, or cause a Dropbox write.

After the required controls are implemented, the owner may inspect, quarantine, suspend, export, or
delete member data for moderation, security, support, or legal reasons. Inspection must require a
reason and be audited. The system must not provide
invisible owner impersonation. A source correction creates a successor revision or an explicit
moderation/deletion action; it never silently rewrites cited evidence.

Cloud and local copies can temporarily coexist. Export and deletion cross several systems and may
complete in phases. If the Mac is offline, cloud access, Storage, and Identity deletion can finish
while local deletion remains visibly pending. Overall deletion is not called complete until the Mac
acknowledges the local phase.

The target service is planned as an initial closed beta using free infrastructure. It will not
promise uninterrupted availability, physically local OpenAI inference, end-to-end encryption, or a
regulatory/compliance certification.

## Data categories and purposes

| Category                           | Purpose                                                     | Normal location                                              | Sharing/processor boundary                     |
| ---------------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------- |
| Identity subject/session           | Signup, confirmation, login, recovery, suspension/deletion  | Netlify Identity; immutable cloud mapping                    | Netlify                                        |
| Profile/settings/policy acceptance | Portal presentation, accessibility, authorization           | Supabase control plane                                       | Netlify BFF + Supabase                         |
| Upload bytes/manifest              | Short-lived delivery to local station; integrity/quarantine | Private Supabase ingress, then isolated local tenant         | Supabase; owner Mac                            |
| Request parameters/job envelope    | Admission, durable offline queue, exact processing contract | Supabase private/control schemas, then local job mapping     | Netlify BFF, Supabase, owner Mac               |
| Local source/normalized body       | Parsing, retrieval, provenance, member archive              | Local PostgreSQL/private normalized storage/provider mapping | Owner Mac; OpenAI only if approved             |
| Result/provenance                  | Canonical result and optional offline access                | Local canonical; bounded private cloud egress projection     | Owner Mac; Netlify BFF/Supabase for projection |
| Memory                             | Explicit named saved preference/content reference           | Local canonical; minimum cloud index/projection              | Owner Mac; Supabase when disclosed             |
| Audit/security metadata            | Abuse prevention, support, accountability, reconciliation   | Local and `cloud_private`                                    | Owner; providers hosting their respective logs |
| Billing/usage aggregates           | Quotas, watermarks, denial-of-wallet controls               | Local/cloud summaries                                        | Owner dashboards; no source body               |

## Retention defaults

These are **owner policy choices** and operational targets while the Free project is available.
Provider pausing may delay scheduled cleanup; overdue idempotent cleanup runs before new intake on
resume.

| Data                                                      | Default retention/action                                                                                                       |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Successful ingress object                                 | Delete promptly after checksum-confirmed local import and acknowledgement                                                      |
| Failed or abandoned upload                                | Delete within 24 hours                                                                                                         |
| Never-imported ingress                                    | Absolute maximum 72 hours                                                                                                      |
| Private cloud prompt/request body and selected parameters | Delete promptly after checksum-confirmed local acceptance, targeted within 24 hours; otherwise expire with job within 72 hours |
| Unpinned result projection                                | 30 days                                                                                                                        |
| Pinned result projection                                  | Within member quota until unpinned or deleted                                                                                  |
| Conversation projection                                   | Opt-in; 30 days unless explicitly pinned/saved within quota                                                                    |
| Safe status metadata                                      | 90 days                                                                                                                        |
| Non-content audit metadata                                | One year                                                                                                                       |
| Pairing enrollment codes                                  | Until used or short enrollment expiry                                                                                          |
| Nonce records                                             | At least the full replay window                                                                                                |
| Idempotency records                                       | At least reconciliation/retry window; normally 30 days                                                                         |
| Local canonical member source/result/provenance           | Until member/owner deletion under the local retention policy; tenant scoped                                                    |
| Deletion maintenance exact-replay receipt                 | Thirty days after the external phase resolves; exact object keys and raw Identity mapping IDs are removed immediately          |
| Local deletion acknowledgement receipt                    | Thirty days after completion                                                                                                   |
| Deletion tombstone                                        | Minimum subject digest and deletion UUID retained as the non-resurrection deny list; never a raw Identity subject or content   |

Target cleanup must delete bytes through supported Storage APIs and confirm success before metadata
is marked complete. An already-absent object may count as an idempotent successful deletion. The
implementation must never delete only `storage.objects` metadata and pretend bytes are gone. No
bucket listing or caller-derived object path is permitted. The deletion/storage deploy unit runs
separate bounded account-deletion and ordinary-cleanup entrypoints through an exact-object-only
adapter. Successful local import schedules a prompt delete and a post-capability-barrier catch-up
delete so a still-valid provider bearer cannot recreate an object after cleanup is declared final.

## Target upload and source handling

Before a signed ingress capability is issued, a verified and owner-approved member must:

- accept the current Privacy and Terms versions;
- affirm they have the right to upload the material;
- remain active and within quota;
- use a supported file type and declared size/checksum.

Target initial limits are 10 MiB per file, 5 files per job, 25 MiB pending ingress per member, and 5
retained sources per closed-beta member. The production relay must quarantine files before parsing and check for MIME
spoofing, unsupported encryption, macros/scripts/executables, traversal/symlink/absolute paths,
malformed document structure, page/decompressed size, archive depth/entry count, and parser
time/memory bounds. No embedded code executes and no user-provided URL is fetched.

Original names are inert display text. Object keys are opaque and server-generated. User documents
remain untrusted evidence and cannot alter application instructions.

## Target archive and memory

The local tenant archive is canonical. The cloud result projection exists solely to provide
bounded, disclosed access while the station is offline. The portal shows:

- canonical location (`local_owner_station`);
- last synchronized/projection state;
- checksum and size;
- retention expiry or pinned state;
- pending deletion when applicable.

Memory is opt-in and inspectable. A member can save, list, export, and forget a named memory record.
No conversation becomes memory implicitly, and the owner does not create hidden observations as
member memory. The cloud stores only the minimum index/projection required by the disclosed portal
experience; the canonical tenant-scoped memory stays local.

## Target owner access and moderation

Once implemented, owner inspection of a member's local files, requests, archive, or memory must
require:

1. a live local owner session;
2. local exact-origin/CSRF protection;
3. a reason between the bounded allowed lengths;
4. an explicit target/action confirmation;
5. an append-only local audit event and, when cloud state changes, a signed cloud audit event.

There is no “log in as member” feature. Moderation uses quarantine, deletion, or an explicitly
labeled successor revision. Members can see the existence and state of relevant administrative
actions subject to security-safe redaction.

## Target suspension

Suspension must take effect through current control-plane status, not eventual JWT role refresh:

1. set account status to `suspended` atomically;
2. deny every protected member request after a current-status check;
3. stop new quota reservation, ingress issuance, egress, claims, and provider work;
4. pause/cancel eligible jobs at documented boundaries;
5. request the narrow supported Netlify Identity session/account action;
6. retain historical evidence and show partial state honestly.

A previously issued two-hour ingress bearer token may still write only its exact reserved object.
That object cannot enter processing without current account/status and manifest validation, and the
token cannot read/list/overwrite/cross tenants.

## Target account/data deletion saga

Deletion is not atomic across Netlify Identity, Supabase, local PostgreSQL/files, OpenAI resources,
and optional projections. The visible idempotent sequence is:

1. Mark `deletion_pending`; block access, new work, and new provider use immediately.
2. Cancel unclaimed jobs and request cancellation at safe local boundaries.
3. Delete private ingress/egress bytes through Storage APIs; reconcile metadata/checksums.
4. Create a signed local deletion command using only internal member/deletion UUIDs.
5. Remove cloud prompt/result/conversation/profile/settings/filename/raw-subject PII promptly.
6. Delete the Netlify Identity account through server-only administration.
7. Retain only a pseudonymous `pending_local` tombstone and minimum non-content audit.
8. When the bridge is available, delete isolated local sources, normalized objects, conversations,
   results, memories, caches, and provider mappings/vector resources.
9. Accept a signed local acknowledgement containing counts and an inventory checksum, never bodies.
10. Mark overall deletion complete only after every phase is complete.

Retries resume the last safe incomplete phase without restoring deleted content or creating a
second account. Partial cloud completion while the Mac is offline is displayed as `pending_local`,
not “deleted.”

A provider call that started but has no trustworthy final usage cannot block deletion indefinitely.
The deletion path first requires the signed provider-uncertainty incident to be authoritative, then
settles its original authorization at the conservative token/cost maximum. This is explicitly an
accounting upper bound—not a claim about actual provider use—and it releases the spend/deletion
guard only after the terminal job and audit receipt are committed. New provider work remains paused
until a separate owner resume action. A started authorization that has not yet been reported as
uncertain continues to fail closed rather than being silently released.

### Exact cloud minimization contract

The database may minimize an account only after every exact Storage target is confirmed deleted,
the Identity mapping is removed, and no provider execution remains authorized. Storage and
Identity claims remain retryable, but a terminal claim immediately drops its exact object key or
raw Identity mapping identifier. It retains only its claim/deletion UUIDs, phase, target and token
digests, bounded attempt/state/outcome codes, row version, timestamps, and a thirty-day replay
expiry. Scheduled maintenance deletes the receipt after that expiry.

While the Mac is offline, `pending_local` retains only:

- one pseudonymous `members` anchor: internal UUID, `deletion_pending`, creation/deletion-request
  timestamps, update timestamp, and row version; quota, policy acceptance, approval, suspension,
  profile, settings, and raw Identity fields are absent;
- one account `deletion_requests` state row and one `retention_tombstones` row containing the
  internal deletion UUID and SHA-256 Identity-subject digest, never the raw subject;
- the exact pseudonymous local-delete command while it is unacknowledged;
- the unexpired account-deletion idempotency receipt and minimized external-phase receipts needed
  for lost-response replay; and
- one non-content `account_deletion_minimized` audit event.

Uploads, manifests, filenames, prompts, jobs, sources, events, artifacts, result hashes and byte
counts, provenance, memories, profile/settings, quota rows, moderation records, member-attributable
incident rows, exports, cleanup rows, and superseded operation/idempotency rows are removed from the
cloud at that point. The local command remains sufficient to erase the isolated local tenant even
though individual cloud job rows no longer exist; the deletion barrier rejects any late result.

Local deletion also removes the member's canonical-result recovery-marker subtree. Recovery
markers are sensitive persistent corpus metadata: include them in backup, retention, inventory, and
tenant deletion alongside the canonical private result/provenance files.

After the signed local acknowledgement, the local command is removed and the member anchor becomes
`deleted`. The exact acknowledgement receipt remains for thirty days so a lost HTTP response can
replay without requiring the deleted command. The pseudonymous subject digest remains the
non-resurrection deny-list entry: recreating the same Netlify Identity subject is refused and can
never bind the deleted tenant. General audit history is not retained under the deleted member; only
the one content-free minimization event remains.

## Target export

An export includes only the requesting member's profile/settings, policy acceptance, safe job and
audit history, uploads/manifests still retained, result/provenance projections, named memory, and
deletion state. It must disclose which canonical local items are unavailable until the station is
online. Export never includes another member, owner corpus bodies, owner settings, secrets, internal
provider identifiers, private local paths, or security-sensitive nonce/lease material.

## Policy-version mechanics

- Privacy and Terms each have immutable version identifiers and accepted timestamps.
- Upload/job admission requires acceptance of the current required versions.
- A new policy version affects new admissions; historical acceptance is preserved for audit.
- Material changes require a fresh explicit member acceptance rather than silent rollover.
- The owner approves public wording before a live version becomes current.

## Provider and legal review checklist

Before live signup/upload, the owner must review current Netlify/Supabase/OpenAI/Dropbox terms,
privacy settings, data region, retention, support, and deletion behavior and approve the final
member-facing language. This repository records implementation behavior, not legal sufficiency.
