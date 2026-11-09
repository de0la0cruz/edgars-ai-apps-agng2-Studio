# Cloud live-deployment incident and release audit

Date: 2026-07-20
Environment: Supabase preview plus four Netlify preview sites
Classification: redacted operational record; no credential values are recorded here

## Purpose and status language

This document records the first authorized live Netlify deployment attempt, the resulting
containment, the associated Supabase migration checkpoint, the source repairs, the accepted
unprivileged live proxy, and the acceptance parameters for the next privileged deployment. It
supplements the [cloud deployment runbook](./CLOUD_DEPLOYMENT.md),
[cloud threat model](./CLOUD_THREAT_MODEL.md), [security policy](./SECURITY.md),
[cloud authority model](./CLOUD_DATA_FLOW_AND_AUTHORITY.md), and
[Phase 6B activation record](./PHASE_6B_HYBRID_ACTIVATION.md). The owner's current low-friction
execution intent and critical-only live-ratchet are recorded in
[execution authority and phase gates](./EXECUTION_AUTHORITY.md); that record is policy context,
not an independent authorization grant.

The following terms are intentionally distinct:

- **Observed** means directly reported by the provider, a completed command, or inspected release
  evidence.
- **Contained** means the relevant live authority was removed or made unusable. Containment alone
  does not imply that a provider-retained atomic deploy artifact was erased.
- **Permanently deleted deploy** means the provider deploy record is absent after an explicitly
  authorized irreversible delete. The redacted ID and prior findings remain incident evidence, but
  the deploy artifact, logs, Functions, and atomic permalink are no longer retained by Netlify.
- **Fixed in source** means the correction exists in the current worktree and has focused local
  evidence. It does not mean that a corrected provider deployment exists.
- **Pending deployment** means the condition must be proved against a new provider deployment
  before the release can be accepted.

## Executive state

| Area                          | State                            | Verified fact                                                                                                                                                                                                                                   |
| ----------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Initial release identity      | Observed                         | The attempt used commit `ffba0826b54f6fc24eb1c3482a58de4fc34df8cf` and build identity `agng-preview-g4-ffba0826b54f6fc24eb1c3482a58de4fc34df8cf`.                                                                                               |
| Release-control checkpoint    | Committed and pushed             | Checkpoint `b2d63ebaaa4a29a9c13152197c212ec0691cb34d` was pushed without force to `codex/phase6b-hybrid-portal`; the accepted static artifact itself was built from `8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`.                                 |
| Release-control GitHub CI     | Completed; success               | Actions run `29732699152` passed for exact checkpoint `b2d63ebaaa4a29a9c13152197c212ec0691cb34d`.                                                                                                                                               |
| Unprivileged live proxy       | `LIVE_VERIFIED`                  | Member deploy `6a5dd33f729238b86b043742` is current and accepted as the credential-free, Identity-free `LIVE_PROXY_UNPRIVILEGED`; its canonical provider-evidence digest is `a339b7096f52a206e7c347ad6516462c256219d4806f419e5b512128fd190024`. |
| Device site                   | Old deploy deleted; safe publish | Vulnerable deploy `6a5ce2f001791bf132365ff8` is absent; function-free deploy `6a5cf7bd883fcb0a7f3652ba` remains current.                                                                                                                        |
| Deletion/storage site         | Old deploy deleted; safe publish | Vulnerable deploy `6a5ce30998d354961e096b32` is absent; function-free deploy `6a5cf7b3f6f76ef5b54de791` remains current.                                                                                                                        |
| Retention site                | Old deploy deleted; safe publish | Vulnerable deploy `6a5ce3227f312e981e7500b3` is absent; function-free deploy `6a5cf786196bfd3c78751eed` remains current.                                                                                                                        |
| Member site                   | Unprivileged proxy accepted      | Site `742a0fab-3c8f-4df7-af56-bea812128f1b` currently publishes deploy `6a5dd33f729238b86b043742`; this does not accept the later privileged member application.                                                                                |
| Function metadata defect      | Fixed in source                  | Deploy wrappers now contain directly parseable literal metadata, and the v4 guard requires exact manifest capabilities.                                                                                                                         |
| Member skew-protection defect | Fixed in source                  | The v4 guard recognizes and binds the provider-generated member deploy-config authority instead of rejecting it categorically.                                                                                                                  |
| Supabase schema               | Observed and verified live       | Checksummed migrations `0006` through `0008` were applied after the backup, and the controlled live verifier passed.                                                                                                                            |
| Corrected four-site release   | Pending deployment               | The proxy is an accepted bounded increment, not an accepted four-site application release; the privileged checklist remains open.                                                                                                               |

The owner explicitly authorized permanent removal of member Identity instance
`6a5b56eb5d47c2736cfe35eb` only after an exact zero-user readback. The first postcondition check
expected a bodyless 404, while Netlify returned the committed 214-byte 404 page. The
reconciled journal therefore conservatively records
`provider-record-absent-after-started-attempt`, not an invented durable HTTP deletion receipt. Two
subsequent public reads returned the exact committed 404 artifact with SHA-256
`f93473b9a9631159d5f1523b53430e1ee957345f863bc9ddbe1d3f33e510571c`; the provider service
inventory contains no Identity instance, and the hidden user-management endpoint returns 404. The
accepted Identity-removal record has SHA-256
`25249c30a5b4463e3017a806cda637654446a7b1ba47fbc8768fa4438c029ad0`. The accepted proxy
closure journal separately has canonical journal-chain digest
`abbe885e99b159fac7d736316cabfac9db1823addd8d583d14f6ac1799fb3179`. No secret value is
recorded in those proofs.

Deleting the site-level credential configuration did not modify the environment snapshot of an
already-published Function deploy. Netlify documents that Function environment values are fixed at
deployment time and require a new deploy to change. Initial containment was therefore established
only when the three vulnerable publishes were superseded by the function-free deploys recorded
below. After explicit irreversible authorization, the three vulnerable atomic deploys themselves
were permanently deleted. Their IDs and findings remain in this redacted ledger; their provider
records and artifacts do not.

## Initial deployment inventory

All four sites use stable Netlify-generated HTTPS origins. The recorded deploy state is the state
of the initial attempt, not the desired final state.

| Unit             | Site and origin                                                                       | Initial deploy ID          | Observed initial state                                     |
| ---------------- | ------------------------------------------------------------------------------------- | -------------------------- | ---------------------------------------------------------- |
| Member           | `agng-preview-member` — `https://agng-preview-member.netlify.app`                     | `6a5ce33a13e70ab78fbf253b` | Failed/canceled; no current production publish was created |
| Device           | `agng-preview-device` — `https://agng-preview-device.netlify.app`                     | `6a5ce2f001791bf132365ff8` | Published, superseded, then permanently deleted            |
| Deletion/storage | `agng-preview-deletion-storage` — `https://agng-preview-deletion-storage.netlify.app` | `6a5ce30998d354961e096b32` | Published, superseded, then permanently deleted            |
| Retention        | `agng-preview-retention` — `https://agng-preview-retention.netlify.app`               | `6a5ce3227f312e981e7500b3` | Published, superseded, then permanently deleted            |

The device deploy record contained only the expected `device-gateway` Function, and the
deletion/storage record contained the three expected Function names. Their provider schedule
inventory was empty despite the intended scheduled capabilities. The member deploy record had no
current production publish.

## Incident findings

### 1. Provider skew config was incompatible with the v3 member guard

The provider-bearing Next.js build creates
`.netlify/deploy-config/deploy-config.json` only after Netlify allocates a provider deploy identity.
The v3 artifact guard classified every deploy-config node as forbidden post-build authority. It
therefore rejected the provider-generated skew-protection configuration and aborted the member
deploy after allocation but before a production publish.

This was a fail-closed guard mismatch, not evidence that the provider config could safely be
ignored. No skew-protection token or credential value is stored in this record.

### 2. Re-exported Function metadata was invisible to the pinned static parser

Each deploy wrapper originally re-exported `config` from a source handler. The pinned Netlify
Function parser inspects the deploy entrypoint but did not follow that config re-export. Packaging
therefore lost security- and execution-relevant metadata:

- the device `/bridge/v1/*` route and its rate limit;
- the member `/api/v1/*` route and its rate limit;
- the internal identity-deletion route and its rate limit;
- the deletion-maintenance, owner-export, storage-maintenance, and retention schedules; and
- the `identity_validate` and `identity_signup` event subscriptions.

For the three published Function-only sites, this meant schedule-only privileged maintenance code
was packaged as ordinary Function entrypoints without the intended schedule metadata. The device
gateway also lacked its intended canonical route/rate-limit metadata. This is a security defect
even when a particular invocation later fails because a runtime binding is absent. The failed
member candidate did not become live, so this record does not claim live member exposure from that
candidate.

## Containment record

The following Netlify site bindings were successfully deleted and remain absent. The original
credential material remains in macOS Keychain; only names and site identities are recorded here.

| Site                            | Site ID                                | Removed bindings                                                                                                                                                                         |
| ------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `agng-preview-device`           | `299e2911-0de3-48d5-a84a-52893306e8b7` | `CLOUD_DATABASE_URL_DEVICE_RUNTIME`, `CLOUD_SUPABASE_SECRET_KEY`                                                                                                                         |
| `agng-preview-deletion-storage` | `cbb0058b-a036-48ec-b31f-7636f27c6d05` | `CLOUD_DATABASE_URL_DELETION_MAINTENANCE_RUNTIME`, `CLOUD_DATABASE_URL_OWNER_EXPORT_RUNTIME`, `CLOUD_IDENTITY_DELETION_SIGNING_PRIVATE_KEY_PKCS8_BASE64URL`, `CLOUD_SUPABASE_SECRET_KEY` |
| `agng-preview-retention`        | `37c39a3d-eae2-44b2-8440-33ee2bb8e18a` | `CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME`                                                                                                                                                 |

The deletion responses established that these values no longer exist in the sites' configuration
for future deploys. They did **not** retroactively remove the values from the already-published
Functions: [Netlify's Function environment documentation](https://docs.netlify.com/build/functions/environment-variables/)
states that each deploy uses the values present at deployment time. Restoring these bindings is a
release action: restore only the exact site-specific matrix immediately before the corrected
guarded deployment, never as a broad or shared configuration copy.

The owner separately authorized the following five runtime-database restorations from macOS
Keychain service `AGNG Phase6B Supabase preview` to the matching Netlify server-side secret store.
This table records the authorization and current redacted status; it makes no claim about any
secret value. Each value must be secret, production-context only, and scoped to builds, Functions,
and runtime. Values must be read in memory, never printed, and verified only through redacted
metadata.

| Site                            | Site ID                                | Netlify variable                                  | Keychain account       | Current release status                |
| ------------------------------- | -------------------------------------- | ------------------------------------------------- | ---------------------- | ------------------------------------- |
| `agng-preview-member`           | `742a0fab-3c8f-4df7-af56-bea812128f1b` | `CLOUD_DATABASE_URL_PORTAL_RUNTIME`               | `portal-runtime`       | Authorized; absent for accepted proxy |
| `agng-preview-device`           | `299e2911-0de3-48d5-a84a-52893306e8b7` | `CLOUD_DATABASE_URL_DEVICE_RUNTIME`               | `bridge-runtime`       | Authorized; pending                   |
| `agng-preview-retention`        | `37c39a3d-eae2-44b2-8440-33ee2bb8e18a` | `CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME`          | `retention-runtime`    | Authorized; pending                   |
| `agng-preview-deletion-storage` | `cbb0058b-a036-48ec-b31f-7636f27c6d05` | `CLOUD_DATABASE_URL_DELETION_MAINTENANCE_RUNTIME` | `deletion-runtime`     | Authorized; pending                   |
| `agng-preview-deletion-storage` | `cbb0058b-a036-48ec-b31f-7636f27c6d05` | `CLOUD_DATABASE_URL_OWNER_EXPORT_RUNTIME`         | `owner-export-runtime` | Authorized; pending                   |

### Explicit authorization and permanent deletion

On 2026-07-19, the owner explicitly approved the irreversible deletion of these three exact
vulnerable deploys after being told that deletion removes their artifacts, logs, Functions, and
atomic permalinks permanently:

| Site                            | Permanently deleted deploy | Redacted provider readback |
| ------------------------------- | -------------------------- | -------------------------- |
| `agng-preview-device`           | `6a5ce2f001791bf132365ff8` | Deploy record absent       |
| `agng-preview-deletion-storage` | `6a5ce30998d354961e096b32` | Deploy record absent       |
| `agng-preview-retention`        | `6a5ce3227f312e981e7500b3` | Deploy record absent       |

The operation was performed idempotently with raw provider responses suppressed. A targeted
post-delete provider query reported all three deploy records absent. Direct probes of the five old
atomic Function permalinks then returned HTTP 404:

- `https://6a5ce2f001791bf132365ff8--agng-preview-device.netlify.app/.netlify/functions/device-gateway`
- `https://6a5ce30998d354961e096b32--agng-preview-deletion-storage.netlify.app/.netlify/functions/deletion-maintenance`
- `https://6a5ce30998d354961e096b32--agng-preview-deletion-storage.netlify.app/.netlify/functions/owner-export`
- `https://6a5ce30998d354961e096b32--agng-preview-deletion-storage.netlify.app/.netlify/functions/storage-maintenance`
- `https://6a5ce3227f312e981e7500b3--agng-preview-retention.netlify.app/.netlify/functions/retention-cleanup`

No credential value, response body, Function log, or provider token was retained in this evidence.
Permanent deletion closes the old atomic-permalink reactivation path; it does not by itself accept
the corrected four-site application release.

### Function-free superseding deploys

The repository-patched application deploy path correctly refused an unscanned emergency artifact.
Containment was instead published from an isolated temporary directory with the official unmodified
Netlify CLI 26.2.0, `--no-build`, and no Function or Edge Function directory. These are emergency
404 deploys, not accepted application releases and not substitutes for v4 guarded evidence.

| Site                            | Current containment deploy | Verified live result                                                            |
| ------------------------------- | -------------------------- | ------------------------------------------------------------------------------- |
| `agng-preview-retention`        | `6a5cf786196bfd3c78751eed` | Root and `/.netlify/functions/retention-cleanup` return 404.                    |
| `agng-preview-deletion-storage` | `6a5cf7b3f6f76ef5b54de791` | Root plus all three former maintenance/export Function URLs return 404.         |
| `agng-preview-device`           | `6a5cf7bd883fcb0a7f3652ba` | Root, `/.netlify/functions/device-gateway`, and `/bridge/v1/status` return 404. |

All three roots also return `Cache-Control: no-store`, a `default-src 'none'` CSP, HSTS, `DENY`
framing, `nosniff`, `no-referrer`, and restrictive camera/geolocation/microphone/payment/USB
permissions. Their stable public origins still exist, but no application or Function capability is
present in the current production publishes.

## Supabase backup and migration record

Before applying the recovery migrations, a redacted custom-format backup of the two application
schemas was created:

| Property        | Verified value                                                                                                                                  |
| --------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Backup path     | `/private/tmp/agng-preview-20260719T153347Z.dump`                                                                                               |
| SHA-256         | `cabe290882337077bbdf62765c420967348507f8700f44ca798bb3034c1f8881`                                                                              |
| Mode            | `0600` (`-rw-------`)                                                                                                                           |
| Size            | 1,056,040 bytes                                                                                                                                 |
| Format/scope    | PostgreSQL custom format; application control and private schemas; no owner or ACL restoration metadata                                         |
| Catalog listing | `/private/tmp/agng-preview-20260719T153347Z.dump.list`, mode `0600`; SHA-256 `6bed6163ffde9fdec6ee9a8eb76b6d77f687f554fdb7cd679ccae4b3fd309baf` |

`/private/tmp` is an ephemeral local location. The hash proves the recorded bytes; it does not turn
that path into durable backup storage. A protected durable copy must be made before relying on this
file for long-term recovery. Any restore after provider side effects must follow the reconciliation
rules in the [cloud owner guide](./CLOUD_OWNER_GUIDE.md), rather than silently rewinding externally
visible state.

Before corrective-release validation continued, both files were copied byte-for-byte to
`/Users/edgardelacruz/Library/Application Support/AGNG Corpus Architect/Backups/cloud-g4-20260719T153347Z/`.
The directory is mode `0700`; the dump and listing are mode `0600`; and their SHA-256 values remain
the two values in the table above. The local execution boundary could not read an authoritative
FileVault status because macOS DiskManagement access failed, so this record does not infer or claim
volume encryption. The durable path is access-controlled but must still be treated as sensitive
database backup material.

The hosted preview ledger then advanced through this checksum-bound migration set:

<!-- prettier-ignore -->
| Version | File                                            | SHA-256                                                            |
| ------- | ----------------------------------------------- | ------------------------------------------------------------------ |
| `0006`  | `0006_initial_pairing_resolution.sql`           | `e0edb69b5030ab4a59281f5c040460d756d0b24eb1519e0f4c599f72c2e7845d` |
| `0007`  | `0007_device_key_ceremony_recovery.sql`         | `99bf7ba014b96a116172fddca1f903198220b625f69a22bdda614041ac606a39` |
| `0008`  | `0008_revoke_recovery_composite_type_usage.sql` | `a47cee6f1f0eade911bc10b86f48452f7f95ecb6b73990219f031147fabbcd8` |

The controlled live verifier subsequently passed `migration-ledger`, `catalog-authority`,
`rollback-isolation`, `runtime-logins`, and `portal-context-reset`. Its success establishes the
live database checkpoint and runtime-role isolation; it does not establish Netlify release
acceptance. See the [cloud database runbook](../packages/cloud-db/README.md) for the verifier's
transaction and role contract.

## Source correction and release-control checkpoints

The two related corrective repairs below were first included in immutable source checkpoint
`f20e0a4ca259361bd6795b12eeadba4db395caf3`, pushed without force to
`codex/phase6b-hybrid-portal`. That is a historical correction checkpoint, not the current release
identity. The live-proxy recovery and acceptance controls are committed at
`b2d63ebaaa4a29a9c13152197c212ec0691cb34d`, and GitHub Actions run `29732699152` completed
successfully for that exact checkpoint. The served static artifact remains byte-bound to source
commit `8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`; the later release-control checkpoint validates
the recovery and acceptance-control implementation. The separately bound provider evidence and
closure journal establish live acceptance without misrepresenting the operation as a redeploy.

### Direct deploy-wrapper metadata

The eight deploy wrappers now keep default-handler forwarding while declaring directly parseable
typed literal metadata. The Identity wrapper exports a local forwarding object whose property names
are visible to the parser. A regression test invokes the repository's pinned
`@netlify/zip-it-and-ship-it` parser over all four real deploy directories and asserts:

- device route `/bridge/v1/*` and a 180-request/60-second IP-plus-domain rule;
- member route `/api/v1/*` and a 120-request/60-second IP-plus-domain rule;
- identity-deletion route `/internal/v1/identity-deletions` and a
  30-request/60-second IP-plus-domain rule;
- schedules `*/15 * * * *`, `*/5 * * * *`, `*/5 * * * *`, and `@daily`; and
- Identity subscriptions `identity_validate` and `identity_signup`.

### v4 artifact and pre-upload guard

The source guard advances the post-build and pre-upload evidence to v4. It now:

- rejects missing, extra, or altered Function routes, traffic rules, schedules, event
  subscriptions, and excluded routes;
- recognizes the provider-bearing member deploy-config only at its canonical path and binds its
  bytes, digest, provider deploy ID, and only a digest of the matching skew-protection identity;
- forbids that deploy-config during preliminary builds and on every nonmember site;
- binds the expected Next handler route metadata; and
- carries those authorities through the frozen pre-upload evidence and four-site runner checks.

The canonical member deploy-config is 158 bytes with SHA-256
`9ff4a08752f58bba3b829a41fcbed066fc67412971b9504d878051267ed87c9d`.
This digest is non-secret; the underlying provider skew token is deliberately absent from source,
evidence, and this audit. The guard design is documented in the
[artifact-guard README](../apps/cloud-web/netlify/artifact-guard/README.md).

## Seven-lesson control lifecycle

The release lessons use one ordered lifecycle:
`OPEN -> IMPLEMENTED_NOT_LIVE -> LIVE_VERIFIED -> CLOSED`. `OPEN` begins when a specific credible
critical-imperfection signal identifies a plausible material consequence; exhaustive proof is not
required before containment. `IMPLEMENTED_NOT_LIVE` requires the bounded corrective control and
focused local evidence. `LIVE_VERIFIED` additionally requires redacted provider/runtime evidence.
`CLOSED` is reserved for a durable control that is automated where appropriate and incorporated
into the permanent tests, audit, documentation, and runbook. The highest evidence burden therefore
belongs after deployment at `LIVE_VERIFIED` and `CLOSED`, not at ordinary deployment entry. Every
lesson remains incident-open until that final condition is met; the status in the third column is
progress, not closure.

| Lesson/control                                         | Current evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Lifecycle state        | Incident closure |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------- |
| Versioned safe baseline and rollback rehearsal         | The versioned static baseline, durable release-role checkpoints, deterministic provider-title reconciliation, successor/restore runner integration, crash-point tests, and full local gate pass. Live publish/restore proof remains.                                                                                                                                                                                                                                                                    | `IMPLEMENTED_NOT_LIVE` | `OPEN`           |
| Environment deletion is not credential revocation      | The three vulnerable deploys were permanently deleted, provider records are absent, and all five old atomic Function URLs return 404.                                                                                                                                                                                                                                                                                                                                                                   | `LIVE_VERIFIED`        | `OPEN`           |
| Literal Function metadata and provider manifest parity | Eight wrappers and parser regressions exist locally; corrected provider manifests and live routes/schedules remain unproved.                                                                                                                                                                                                                                                                                                                                                                            | `IMPLEMENTED_NOT_LIVE` | `OPEN`           |
| Provider-generated skew configuration                  | The v4 guard binds the canonical member deploy-config locally; no corrected member production publish exists.                                                                                                                                                                                                                                                                                                                                                                                           | `IMPLEMENTED_NOT_LIVE` | `OPEN`           |
| Allowlisted provider-response projection (aggregate)   | Closed projectors cover identity/account/site/environment, deploy lists and titles, Function-search wrappers, site files, public Identity settings, and provider failures. The accepted member proxy exercises the site, deploy, file, empty-environment, empty-executable, HTTP, and absent-public-Identity subset live. The aggregate remains `IMPLEMENTED_NOT_LIVE` because the privileged four-site projection surface is unproved.                                                                 | `IMPLEMENTED_NOT_LIVE` | `OPEN`           |
| Persistent-workload topology exclusion                 | The bounded-serverless policy is enforced against repository entrypoints and authoritative ZISI bundle inputs, which are locally sanitized into digest-only evidence; hostile dependency tests and the full local gate pass. Live release proof remains.                                                                                                                                                                                                                                                | `IMPLEMENTED_NOT_LIVE` | `OPEN`           |
| `LIVE_RATCHET_BATCH_SIZE_AND_PROXY_LAPSE`              | More than 10,000 changed lines accumulated over the prior `ffba0826…` checkpoint while coherent focused gates were green, and no static unprivileged member proxy existed. The exact cadence rule is now committed and exercised: release-control checkpoint `b2d63eb…` is CI-green, and current member deploy `6a5dd33…`, built from `8e6c4f78…`, has durable provider evidence and closure proving the accepted zero-authority proxy. This bounded live proof does not accept the privileged release. | `LIVE_VERIFIED`        | `OPEN`           |

No row may advance on documentation alone. Later evidence must record the exact automated gate,
provider identity, and redacted result without copying an unrestricted provider response.

### Verification checkpoints

The exact source scope committed as `f20e0a4ca259361bd6795b12eeadba4db395caf3` passed the complete
local definition-of-done sequence under Node 24.18.0 and pnpm 11.13.0 with isolated database
services:

- repository-wide Prettier and ESLint checks;
- every package TypeScript check;
- 144 Vitest files with 1,210 passing tests;
- production builds for web, worker, cloud bridge, and cloud web when the deterministic smoke-only
  `AUTH_SECRET`, mock-service mode, and loopback application origin were explicitly scoped to the
  build process; and
- both Playwright flows: the owner mock connect-to-write flow and the cloud-member
  provider-exclusion/owner-authority boundary flow.

The `f20e0a4…` result above remains historical local source-checkpoint evidence. The current
release-control checkpoint `b2d63ebaaa4a29a9c13152197c212ec0691cb34d` additionally passed
GitHub Actions run `29732699152`, including the repository definition-of-done job. Provider
evidence SHA-256 `a339b7096f52a206e7c347ad6516462c256219d4806f419e5b512128fd190024`
and closure-journal SHA-256
`abbe885e99b159fac7d736316cabfac9db1823addd8d583d14f6ac1799fb3179` bind the live
acceptance separately from CI.

An unqualified local `pnpm test:all` attempt reached the build phase and failed closed because the
`apps/web` production build process did not receive an `AUTH_SECRET`, even though the ignored
repository-root `.env` contains a sufficiently long local value. No validation was weakened and no
secret was printed or changed. The build and browser legs then passed with the explicit
process-scoped deterministic smoke environment described above. Deployment must continue to use
provider-managed production variables; the smoke environment is verification-only.

## Accepted `LIVE_PROXY_UNPRIVILEGED` checkpoint

The proportional proxy lane is accepted with this bounded evidence:

- [x] Member site `742a0fab-3c8f-4df7-af56-bea812128f1b` currently publishes exact deploy
      `6a5dd33f729238b86b043742`.
- [x] The served artifact is bound to source commit
      `8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`, while release-control checkpoint
      `b2d63ebaaa4a29a9c13152197c212ec0691cb34d` and successful CI run `29732699152`
      validate its recovery and acceptance-control implementation. The provider evidence and
      closure journal below separately establish live acceptance.
- [x] Redacted provider readback proves the empty Function, Edge Function, schedule, and
      environment inventories, the absent public Identity surface, and the exact four-file site
      and HTTP behavior. The Identity-removal record separately proves the provider service
      inventory absent. The bound static artifact contract proves no credentials, forms, uploads,
      mutations, corpus data, or privileged runtime authority. The canonical provider-evidence
      digest is
      `a339b7096f52a206e7c347ad6516462c256219d4806f419e5b512128fd190024`.
- [x] The exact site files are `/404.html`, `/index.html`, `/netlify.toml`, and `/status.json`.
      Environment, Function, Edge Function, site-file, HTTP, and Identity evidence SHA-256 values
      are respectively `4f53cda18c2baa0c0354bb5f9a3ecbe5ed12ab4d8e11ba873c2f11161202b945`,
      `e3a0f15a477ea6bb655e4a2e9f259dc8a552eee7c20ce3cf16b0573a79f5b432`,
      `8e668a3529b9f4b76b3a8d35cd5ee300c88678021294ac37932140ae5a934cea`,
      `720840c15a388cd8da7b9e4987c18ecdd56d9533a323c0f4589b6f81a9d82c27`,
      `47ca6a2595204fe384c27ee874188087d3611504f8ca24c5b0b9acd94c74608e`, and
      `2ea6ce501f5fa3eef571fb722fa71ea26916e13790fd63576bbcc0fd09591134`.
- [x] Identity instance `6a5b56eb5d47c2736cfe35eb` had exactly zero users before its
      explicitly authorized removal. Reconciliation proves the provider record absent and both
      public settings reads serve the exact committed deterministic 214-byte 404 artifact with
      SHA-256 `f93473b9a9631159d5f1523b53430e1ee957345f863bc9ddbe1d3f33e510571c`.
- [x] The immutable accepted closure journal has canonical journal-chain digest
      `abbe885e99b159fac7d736316cabfac9db1823addd8d583d14f6ac1799fb3179`.

This earns `LIVE_VERIFIED`, while incident closure remains `OPEN`. It is never evidence that the
privileged member portal or corrected four-site release is accepted. The next promotion lane is
the smallest independently bounded `PRIVILEGED_UNIT_CANDIDATE`; its immediate action is the
documented Identity, sealed-baseline, successor, reverse-restore, and readiness preflight before
candidate allocation.

## Privileged corrected-release acceptance checklist

All items below remain pending until captured against the corrected privileged provider deploys.
The accepted static proxy does not satisfy any Identity, Function, schedule, sign-in, API, or
four-site application acceptance item. A partially passing privileged deployment is an incident
checkpoint, not an accepted release.

### Release identity and provider inventory

- [ ] Record the corrected 40-character commit and one matching non-secret build identity; neither
      may equal or ambiguously shorten the initial `ffba0826…` identity.
- [ ] Record exactly one new deploy ID and final provider state for each of the four fixed site IDs.
- [ ] Prove the provider's current production publish for each site equals that recorded corrected
      deploy ID.
- [ ] Validate v4 post-build and pre-upload evidence, site/unit identity, artifact hashes, provider
      deploy identity, and the exact no-extra-authority inventories.
- [x] Preserve the three deleted vulnerable deploy IDs and findings above as redacted incident
      evidence, with provider absence and five atomic-URL 404 results; the deleted deploys cannot
      and must not be used as rollback targets.

### Canonical routes and URLs

- [ ] `https://agng-preview-member.netlify.app` serves the expected public shell and sign-in flow.
- [ ] Member API traffic is routed only through the intended `/api/v1/*` gateway contract.
- [ ] Device traffic is routed only through
      `https://agng-preview-device.netlify.app/bridge/v1/*` for the supported bridge contract.
- [ ] `/internal/v1/identity-deletions` exists only on the member site and rejects missing, stale,
      malformed, or incorrectly signed commands.
- [ ] Direct `/.netlify/functions/*` probes do not create a broader unauthenticated capability or
      bypass route, signature, identity, quota, or maintenance controls.
- [ ] The deletion/storage and retention site roots remain closed, non-indexable support surfaces;
      they must not expose an application shell.

### Schedules and Identity subscriptions

- [ ] The provider manifest and dashboard both report exactly:
      `deletion-maintenance = */15 * * * *`, `owner-export = */5 * * * *`,
      `storage-maintenance = */5 * * * *`, and `retention-cleanup = @daily`.
- [ ] No schedule exists on either gateway or the identity-deletion command.
- [ ] Only the member site has Identity enabled.
- [ ] The Identity Function has exactly `identity_validate` and `identity_signup` subscriptions,
      with no missing or additional subscription.
- [ ] Signup validation denies an absent email and signup assignment produces only the intended
      member role under the configured invite-only policy.

### Rate limits

- [ ] The provider manifest retains the member gateway rule: window limit 120, window size 60,
      sliding window, aggregated by IP and domain.
- [ ] The provider manifest retains the device gateway rule: window limit 180, window size 60,
      sliding window, aggregated by IP and domain.
- [ ] The provider manifest retains the identity-deletion rule: window limit 30, window size 60,
      sliding window, aggregated by IP and domain.
- [ ] Live bounded probes observe the provider's rate-limit behavior without consuming privileged
      work or creating member/provider artifacts.

### Authentication, authorization, and isolation

- [ ] Unauthenticated protected member requests fail safely without an existence oracle.
- [ ] Two controlled Identity members prove member-A/member-B row, job, artifact, upload, memory,
      and deletion isolation.
- [ ] Suspended/deleted member and stale-token probes block new admission and egress.
- [ ] Device requests reject invalid keys, revoked keys, stale/future timestamps, duplicate nonces,
      changed bodies, changed paths, and unsupported protocol versions.
- [ ] Maintenance Functions cannot be exercised as unauthenticated on-demand admin operations.
- [ ] All state-changing browser requests retain the exact origin/CSRF/content-type contract.

### Headers, errors, and logs

- [ ] Public and authenticated responses carry the production HSTS, CSP, frame-ancestor,
      `nosniff`, Referrer-Policy, Permissions-Policy, cache, and CORS controls described in
      [SECURITY.md](./SECURITY.md).
- [ ] Function-only support origins retain `private, no-store`, restrictive CSP, `DENY` framing,
      and `noindex, nofollow, noarchive` behavior.
- [ ] Errors expose only bounded safe codes and opaque identifiers, never provider bodies or
      authority details.
- [ ] Review deploy and Function logs for all four sites after probes and one schedule cycle. Logs
      must contain no database URLs, passwords, signing material, Supabase secret keys, Identity JWTs,
      authorization headers, source bodies, prompts, result bodies, private paths, or raw provider
      responses.

### Database ledger and roles

- [ ] Read back the exact `0001`–`0008` application migration ledger and compare every filename and
      checksum to `packages/cloud-db/migrations/meta/_journal.json`.
- [ ] Rerun the controlled live verifier after restoring the exact runtime bindings; require all
      five checks to pass with no residual fixture or sequence change.
- [ ] Prove each of the five environment-specific login principals can assume only its matching
      non-login runtime role and has no elevated role attribute or extra direct grant.
- [ ] Prove `PUBLIC`, `anon`, `authenticated`, and `service_role` have no application-schema
      authority, application relations retain forced RLS, and portal context does not cross a pooled
      transaction boundary.
- [ ] Recheck Supabase security advisors and record any finding before release acceptance.

### Public-versus-secret boundaries

- [ ] Restore only each site's exact required secret-name matrix from protected storage. Do not
      copy all variables to all four sites.
- [ ] Confirm no local Dropbox/OpenAI credential, owner database URL, local auth/encryption secret,
      bridge private key, migration/admin URL, or unrelated site credential is present in Netlify.
- [ ] Confirm every `NEXT_PUBLIC_*` value is intentionally public and no server authority is
      reachable through it.
- [ ] Scan repository history, build output, browser bundles, source maps, deploy files, v4
      evidence, logs, and response bodies for credential values and forbidden secret names.
- [ ] Confirm the public Supabase origin is not treated as authority and private buckets remain
      non-listable/non-readable without the exact bounded signed workflow.

### Rollback and incident closure

- [ ] Verify the backup hash and catalog listing before the corrected deploy, and place a protected
      durable copy outside `/private/tmp` if database rollback is part of the release plan.
- [ ] Record a tested, provider-supported way to unpublish or disable each site. A first-deploy
      rollback that returns the initial vulnerable artifacts is not acceptable.
- [ ] Record the corrected deploy IDs, prior safe state, binding inventory, and the exact
      fail-closed trigger for rollback or immediate containment.
- [ ] If any critical route, metadata, authorization, secret, ledger, or log check fails, remove the
      affected privileged bindings immediately and treat the site as contained but still publicly
      reachable until provider readback proves otherwise.
- [ ] Restore a database backup only after reconciling Netlify, Identity, Storage, device, and other
      provider side effects; never fabricate or silently rewind externally visible evidence.
- [ ] Close the incident only after all four corrected production publishes and every checklist
      category above have durable, redacted evidence.

## Current conclusion

### Accepted zero-authority member proxy

The `LIVE_PROXY_UNPRIVILEGED` increment is accepted at `LIVE_VERIFIED / OPEN`. Member site
`742a0fab-3c8f-4df7-af56-bea812128f1b` currently serves deploy
`6a5dd33f729238b86b043742`, whose static bytes are bound to source
`8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`. Release-control HEAD
`b2d63ebaaa4a29a9c13152197c212ec0691cb34d` passed GitHub Actions run `29732699152` and
validates the control implementation. The canonical provider-evidence and closure-journal-chain
digests recorded above establish acceptance of the exact already-published artifact.

The accepted proxy has no executable, credential, Identity, data, upload, form, or mutation
authority. Identity instance `6a5b56eb5d47c2736cfe35eb` had exactly zero users before its
explicitly authorized removal, and its former public settings path now returns the exact committed
214-byte deterministic 404 artifact. This accepted zero-authority state remains valid only until
entry into the privileged-candidate lane. Enabling Identity or restoring a privileged binding on
the member site formally supersedes this acceptance; a rejected candidate must restore and
reverify the zero-authority proxy before it may again be called `LIVE_VERIFIED`. The incident is
not closed, no privileged four-site application release is accepted, and the immediate next-live
action is the `PRIVILEGED_UNIT_CANDIDATE` readiness preflight.

### Historical safe-release proof hardening and proxy attempts

The release source now separates persistent safe-baseline checkpoint/seal evidence from transient
build/upload evidence. A corrected `build-scan` or deploy must validate a completed same-commit,
same-target baseline → successor → reverse restore seal and uses its exact baseline deploy IDs for
partial-rollout rollback output. Checkpoint completion additionally requires present-and-empty
deploy Function/schedule inventories, an empty current Function search, the exact current 404 file,
bounded stable/atomic HTTP SHA-256 readbacks, and unit-specific public Identity state. The member
Identity site URL plus `/auth/callback` remains an explicit pre-release dashboard attestation;
final `identity_validate`/`identity_signup` subscriptions remain a post-corrected-deploy dashboard
gate because no Function exists during the safe baseline. At that historical checkpoint these were
source/test/runbook changes only; that entry recorded no provider call, live seal, deployment, or
credential transmission. The
local `build-scan` remains provider-free. A corrected deploy must, before its first mutation,
freshly prove that every sealed baseline deploy still exists, is still current, and exactly matches
its sealed containment digest; deleted, stale-current, and remotely changed rollback bases all stop
the four-site rollout before it starts. Each unit repeats that proof immediately before its own
mutation. At every pre/post-mutation boundary, the runner verifies the whole partition: completed
units retain their exact accepted corrected ID/title as the current publish, their unit-specific
Identity contract, and their exact noncurrent rollback artifacts. Remaining units retain current
sealed baselines, and each noncurrent artifact still matches its Function/schedule, atomic 404, and
unit-specific Identity-settings digests. The all-four pass repeats after the loop. Loss raises
`AGNG_NETLIFY_CONTAINMENT_REQUIRED` before a later unit begins. A failed provider-bearing corrected
attempt is bound by an exact commit/unit/invocation title and reconciled with bounded
delayed-visibility polling; repeated zero results after a provider attempt remain indeterminate.
An observed exact candidate is restored behind its sealed stable baseline, but its atomic artifact
and inherited credential reach remain live. The runner records that truth in a durable,
mode-`0600`, hash-linked rejection ledger under `safe-release.local`, and all later units stop.
Permanent deletion requires the separate `contain-rejected-deploy` action with the exact unit,
24-hex candidate, and prior invocation UUID. Its Identity-only preflight works after site
credentials have been removed. The action requires the rejection receipt, records at most two
exact deletion attempts crash-safely, and records terminal success only after provider-record
absence and 404 from every receipt-bound Function URL—including the generated member handler—and
the member atomic root. Lost-response retries reconcile the same receipt and never blindly repeat
deletion. It never resumes rollout or restores credentials. Operations must enforce the documented
exclusive release window because the provider offers no atomic transaction across four sites.
At that historical checkpoint these controls remained `IMPLEMENTED_NOT_LIVE`: the corrective
source checkpoint existed, while passing CI evidence, the sealed rehearsal, and provider readback
remained incomplete.

At that historical checkpoint the next-live action was deliberately smaller than the privileged
four-site release: finish the proportional static-proxy checks, commit and push that single
coherent increment, then deploy the credential-free member proxy and verify its exact
zero-authority provider inventory, headers, root/status behavior, and deterministic 404 boundary.
That required live evidence has since advanced only the proxy lesson to `LIVE_VERIFIED`; it does
not accept the later privileged release.

The local proportional proxy gate passed strict file-scoped ESLint, the `@agng/cloud-web`
typecheck, five focused Vitest files with 91 passing tests, scoped Prettier, and Git diff checks.
The staged Gitleaks scan found no leak in approximately 191 KB, and the protected-value
comparison found zero matches across 17 staged files and nine in-memory credential/token values.
These are local, redacted source checks only; they are not CI or live provider evidence.

The first canonical proxy rehearsal stopped before provider access because the disposable clone
lacked the two required ignored evidence directories. After recreating those exact mode-`0700`
roots, the dependency guard stopped on the provisional `e9b3968b…` forest pin. Two independent
fresh clones of `a782a95a850fa410fce31ab9207946a1a18af4db`, each with one frozen Node
`24.18.0` / pnpm `11.13.0` install, reproduced
`77846aa8bdc19d345c810a311da3f5ea450aa43aab481b5fff402f61b7c856b6`. Dependency inputs and
the attestation algorithm are unchanged; the correction updates only the fail-closed expected
identity and its literal test. No Netlify deploy or credential-bearing read occurred during either
failed rehearsal.

The member-site least-authority preflight found 14 remaining production environment names after
the database-runtime binding was removed. All 14 exact names were deleted from the member site;
the two secret values remain independently preserved in Keychain, the public values remain
derivable from the checked source contract, and a redacted provider readback returned an empty
array. The three support sites were not changed. The next guarded attempt then stopped before
candidate allocation because the runner tried to resolve `@netlify/api` as a direct dependency in
the exact pnpm forest. The stable member origin remained Netlify's generic 404 and no provider
attempt journal was created. Source now resolves the already-pinned `NetlifyAPI` export from
`netlify-cli/dist/index.js`, matching the outer launcher's successful client boundary; six focused
files with 151 tests, strict lint, cloud-web typecheck, Prettier, and diff checks pass locally. No
proxy has yet been published.

After the pinned client loaded successfully, the next pre-allocation read stopped on the one
historical failed member deploy because Netlify's deploy-list record reports its non-secret region
as internal code `cmh`; the already-validated site record reports `us-east-2`. A redacted
field-group probe isolated that sole mismatch without reading the deploy's provider-only skew-token
value. The deploy projector now accepts and preserves only the exact observed `cmh` code in
addition to its existing AWS-region shape, and still rejects unobserved labels. No attempt journal
or candidate deploy was created.

The first CLI-bearing proxy attempt then exited before importing Netlify's deploy implementation:
the generated static command combined `--context production` with `--no-build`, and the pinned CLI
rejects that pair in its command action before dynamically importing `deploy.js`. Repeated exact
title reconciliation returned zero candidates and the member site remained unpublished. The local
journal conservatively recorded `provider_allocation_started`. A one-time recovery bound the exact
old commit, invocation, artifact, journal hashes, pinned CLI command SHA-256 and pre-import
validation order, dead owner, two zero-candidate reads, unpublished site, empty environment, and
unavailable Identity. It closed the attempt as `contained` with a null deploy ID and closure
SHA-256 `c9953f7389ce29408975705def243b9655b5d8c402ed4fbfbef6d0a8335ef1e4`; the hash-linked
journal and its claim hardlink are preserved for rotation by the next commit. The corrected static
command removes only the build-specific context flag and remains draft-first, member-only,
no-build, and bound to the absent-Functions sentinel.

The initial deployment attempt remains historical and was not an accepted release. It produced
three support artifacts
with incomplete Function metadata and one failed member deploy. The three vulnerable production
publishes were superseded by verified function-free 404 containment deploys and then, with explicit
irreversible authorization, permanently deleted. Provider readback reports the three old deploy
records absent, and all five old atomic Function URLs return 404. Their future site-level
privileged bindings remain absent on the affected sites; the Supabase
recovery migrations are live and verified; and the guard/wrapper defects are corrected in source.
The support-site function-free containment publishes are not accepted application releases. The
member site's later zero-authority proxy is accepted only as `LIVE_PROXY_UNPRIVILEGED`. A new
guarded privileged four-site application deployment and the complete privileged checklist above
remain required before the cloud portal can be described as integral or production-ready.
