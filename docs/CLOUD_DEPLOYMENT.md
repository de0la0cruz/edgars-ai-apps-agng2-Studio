# Cloud Deployment

## Current status

This is the controlled deployment runbook for Phase 6B. It is not evidence that a complete hybrid
portal deployment exists; the current partial provider state is recorded explicitly below.
For operating-role and phase-gate context, read
[Execution authority and phase gates](EXECUTION_AUTHORITY.md). That policy records owner intent but
does not independently grant authorization or override current user, repository, platform, or tool
boundaries.

- **Verified fact:** `de0la0cruz/agng-corpus-architect` is provider-verified `PRIVATE`; `main` and
  `codex/phase6b-hybrid-portal` were pushed without force and matched their local refs.
- **Verified fact:** release-control checkpoint
  `b2d63ebaaa4a29a9c13152197c212ec0691cb34d` was committed and pushed without force to
  `codex/phase6b-hybrid-portal`; GitHub Actions run `29732699152` completed successfully for that
  exact commit. The currently served static proxy artifact is separately bound to source
  `8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`.
- **Verified fact:** four isolated Netlify Free preview sites exist: `agng-preview-member`,
  `agng-preview-device`, `agng-preview-deletion-storage`, and `agng-preview-retention`, each with a
  stable generated `*.netlify.app` origin. An initial authorized deploy attempt was not accepted:
  the member candidate failed before publication, and three Function-bearing support deploys were
  superseded by function-free 404 publishes and then permanently deleted with explicit owner
  authorization. Their provider records are absent and all five old atomic Function URLs return 404. The three support-site function-free containment publishes remain current. Member site
  `742a0fab-3c8f-4df7-af56-bea812128f1b` now serves accepted zero-authority proxy deploy
  `6a5dd33f729238b86b043742`; no privileged member portal or accepted four-site release exists. See
  [Cloud live-deployment incident and release audit](CLOUD_LIVE_DEPLOYMENT_AUDIT.md).
- **Verified fact:** Supabase G3 is complete in the dedicated preview project
  `agng-corpus-architect`, created on 2026-07-17 in `us-east-2` (Ohio) on the Free `$0/month` plan.
  The checksum-bound ledger is live through `0008`; the five runtime logins and the controlled live
  verifier pass. The two exact private Storage buckets remain the bounded preview stores.
- **Verified fact:** no live cloud secret value is recorded in source, documentation, or test
  evidence.
- **Owner policy choice:** private-source G2 and Supabase G3 are complete. Netlify G4 has an
  accepted `LIVE_PROXY_UNPRIVILEGED` checkpoint and remains in incident-recovery/release-hardening
  for the privileged release. Keep Identity, pairing, relay, and later provider actions behind
  their exact sequential checkpoints. The proxy is an accepted bounded increment, not an accepted
  privileged application release.
- **Plan constraint:** GitHub Free returned HTTP 403 for private-repository branch protection.
  Keeping the source private and the plan at `$0` takes precedence over making it public or buying
  GitHub Pro; use pull-request review convention and non-force pushes as the available safeguards.

## Release evidence timing

Use the temporal gates defined in
[Execution authority and phase gates](EXECUTION_AUTHORITY.md#temporal-evidence-gates). Before a
provider mutation, a credible material-risk signal is `CRITICAL_SIGNAL_UNRESOLVED` and stops only
the affected authority while the smallest decisive check runs. Deployment entry requires
`MINIMUM_DEPLOYMENT_READINESS`: known artifact/commit identity, bounded credentials and reach,
ready rollback or containment, the mandated deterministic release checks, and no unresolved
critical signal for that increment. This is deliberately narrower than acceptance.

The stronger `LIVE_RELEASE_ACCEPTANCE` audit begins immediately after each bounded publish and uses
actual provider/runtime readbacks, route and rejection probes, bounded logs, credential/database
reconciliation, and containment evidence. A provider-active deploy is not accepted, integral, or
production-ready merely because its pre-deployment checks passed. Non-critical debt is logged and
must not hold the next bounded publish; a live critical signal contains only the affected surface
and feeds the smallest correction into the next deploy.

The promotion lane is:

`SOURCE_CHECKPOINT -> LIVE_PROXY_UNPRIVILEGED -> PRIVILEGED_UNIT_CANDIDATE -> LIVE_RELEASE_ACCEPTANCE -> CLOSED`.

The cadence/proxy rule is literal: no more than one completed coherent green checkpoint may remain
uncommitted, and a full privileged-release gate must not block an independently safe,
credential-free live proxy. Once a coherent increment passes its proportional checks, commit and
push it before expanding the batch.

The member origin may first carry a credential-free, Identity-free, static-only proxy with no
Functions, Edge Functions, schedules, forms, uploads, mutations, corpus/private data, or privileged
runtime bindings. Its proportional gate is clean commit identity, a redacted secret scan, exact
static inventory, provider proof of zero executable/credential authority, rollback or replacement
readiness, and a minimal header/browser check. This acceptance remains valid until entry into the
privileged-candidate lane. Enabling site-level Identity or restoring a privileged binding formally
supersedes it; a rejected candidate must restore and reverify the zero-authority proxy before that
proxy may again be called `LIVE_VERIFIED`. The three support sites keep their function-free
containment publishes while this independent lane runs.

The static member proxy is now `LIVE_VERIFIED / OPEN`. Current deploy
`6a5dd33f729238b86b043742` serves the artifact built from
`8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`; release-control checkpoint
`b2d63ebaaa4a29a9c13152197c212ec0691cb34d` and successful CI run `29732699152` verify its
acceptance-control implementation. The canonical provider-evidence digest is
`a339b7096f52a206e7c347ad6516462c256219d4806f419e5b512128fd190024`, and its closure
journal-chain digest is `abbe885e99b159fac7d736316cabfac9db1823addd8d583d14f6ac1799fb3179`.
This does not satisfy privileged `LIVE_RELEASE_ACCEPTANCE` or close the privileged incident. The
next promotion lane is the smallest independently bounded `PRIVILEGED_UNIT_CANDIDATE`; its
immediate action is the required Identity and rollback-readiness preflight before allocation.

## Deployment topology

In the target topology, only `apps/cloud-web` will be deployed to Netlify. The Local Owner Station,
local PostgreSQL, Redis/BullMQ, worker, bridge, normalized content, ontology/knowledge files,
Dropbox/OpenAI adapters, and owner auth must remain on the Mac.

The dedicated Phase 6B preview Supabase project must contain only the separately versioned
cloud-control migration track and private ingress/egress Storage. It must never receive the existing
local schema or local `DATABASE_URL`. Its G3 migration, runtime-role, verifier, advisor, and Storage
gates pass; no production project is authorized by that preview completion.

## Prerequisite Stage 1 gate

Before signing in to or mutating any external provider:

1. Reverify the checked-in provider-free portal gateways and production composition; production is
   implemented to fail closed when credentials/adapters are absent.
2. Preserve and reverify the hosted `0001`–`0008` checkpoint against the checksum-bound cloud
   migration manifest and clean-database/idempotency/security matrix after final source
   stabilization. The live migration verifier is database evidence, not Netlify release evidence.
3. Reverify the implemented relay, confirmed-Identity zero-quota onboarding, member mapping, local
   idempotency/outbox, key ceremonies, owner export, and Cloud Control owner actions.
4. Run canonical format, lint, strict TypeScript, unit/integration tests, optimized builds, local
   migration, knowledge verification, and cloud-disabled regression.
5. Run import-boundary, secret/history, browser-bundle/source-map, and deploy-output scans.
6. Commit the provider-free Stage 1 checkpoint intentionally.

Mock portal pages and in-memory adapters are preflight evidence only. They do not satisfy a live
Identity, RLS, Storage, bridge, or relay gate.

## Private source checkpoint

Keep the source in the existing private GitHub repository. **Dated platform fact (2026-07-17):**
Netlify's current credit-based plan documentation lists connected-private-repository support under
Pro, which begins at `$20/month` and is over budget. Unless the account dashboard proves a specific
legacy entitlement, the Free-plan path is the reviewed manual CLI deployment below, without a Git
connection. Never make the source public to avoid a plan limitation.

Run the redacted pre-push checks without printing `.env` contents:

```bash
git status --short
git check-ignore .env .env.local
git ls-files .env .env.local
git log --all --full-history -- .env .env.local
```

The tracked/history commands must return no secret-bearing file. Run the repository's established
secret scanner and a high-confidence pattern scan over tracked source, generated browser bundles,
source maps, and deploy output. If history contains a secret, stop, rotate it, and remediate the
history before any push.

## Supabase project checkpoint

**Owner action only when reached:** sign in to the existing account, create one dedicated project on
Free, select the nearest acceptable region after considering the owner and Netlify Functions
region, and store the generated database password in a password manager—not chat, source, command
output, or screenshots.

Confirm in the dashboard before creation:

- Free plan and `$0/month` project;
- no paid compute/add-on, IPv4 add-on, custom domain, PITR, or paid backup;
- current database, Storage, egress, inactivity-pause, and project-count limits;
- acceptable region and data-processing terms;
- existing project allowance on the account.

Record only the non-secret project reference, region, plan, and creation time in operations
evidence. Never record a database URL or key value in Git/docs/chat.

## Cloud database migration

The cloud track is `packages/cloud-db/migrations`; it is separate from
`packages/db/migrations/meta/_journal.json`. The controlled command is:

```bash
CLOUD_DEPLOYMENT_ENVIRONMENT=preview \
CLOUD_SUPABASE_PROJECT_URL='https://<project-ref>.supabase.co' \
CLOUD_DATABASE_URL_MIGRATIONS='<bound direct/session URL ending ?sslmode=verify-full>' \
  pnpm cloud-db:migrate
```

Do not paste or echo the URL in Codex/chat. Prefer a password-manager/environment injection that
does not enter shell history. `cloud-db:migrate` reads no database URL except
`CLOUD_DATABASE_URL_MIGRATIONS`; it does not read the local `DATABASE_URL` or runtime URL. It also
requires the credential-free
`CLOUD_SUPABASE_PROJECT_URL`, binds the migration username and direct/session endpoint to that exact
project, rejects every URL query/startup parameter except the sole `sslmode=verify-full`, and
explicitly verifies the server certificate. It disables prepared statements, applies
checksummed migrations atomically under an advisory lock, and records the separate cloud migration
ledger in the same transaction.

**Dated platform fact (2026-07-16):** Supabase recommends direct connections for migrations,
`pg_dump`, and maintenance. If direct IPv6 is unavailable, use the supported session pooler for the
controlled migration after verifying semantics. The serverless runtime uses transaction-pooler
port 6543 only with the actual Postgres/Drizzle client configured `prepare: false` and passing
transaction-local RLS-context leakage tests. Never run migrations at app startup or in a request.

After each live migration:

1. verify the exact checksummed migration ledger;
2. provision the five environment-specific runtime logins, then run `pnpm cloud-db:verify-live`
   with the separate administrator URL and all five actual TLS transaction-pooler URLs;
3. confirm the verifier reports anonymous/member A/member B/portal/device/migrator isolation,
   full-table rollback equality, all five runtime login/deny checks, and portal GUC reset;
4. run Supabase security and performance advisors;
5. generate/verify TypeScript types if the deployment code consumes generated types;
6. record advisor status without table data or credentials;
7. stop on any unexplained critical finding.

The runtime verifier accepts only Supabase transaction-pooler port 6543 URLs ending with the sole
query parameter `sslmode=verify-full` whose
usernames match the five expected LOGIN identities and whose project reference, pooler endpoint,
and database agree; the direct/session administrator must bind to the same project. It never prints
connection strings. Every verification fixture is enclosed by a sentinel-forced rollback. The
fixture path temporarily disables only the asserted member audit trigger, re-enables it before the
sentinel, and compares all application row counts and sequence states afterward. Each LOGIN must
have exactly one membership with `INHERIT FALSE`, `SET TRUE`, and `ADMIN FALSE`, plus no direct
custom-schema privilege.

The managed PostgreSQL 17 administrator contract is exact: `current_user` and `session_user` are
the non-superuser, `CREATEROLE`, `BYPASSRLS` role `postgres`. Fresh group roles are created with
`createrole_self_grant = 'set'`, then the setting is cleared. Each group must have the provider's
OID-10 superuser `ADMIN`/no-`SET` creator row and a separate `postgres` no-`ADMIN`/`SET` row, both
with `INHERIT FALSE`. Runtime LOGIN creation uses an empty self-grant setting and must have only the
OID-10 superuser `ADMIN`/no-`SET` creator row. Existing protected group-role name collisions fail
instead of being adopted. Runtime LOGIN reprovisioning is intentional only when the existing role
has safe attributes, canonical settings, infinite password validity after rotation, and no outgoing
membership beyond its exact creator row; every preflight check occurs before changing the password.

The hosted verifier pins all grantor identities and options in the exact 25-row protected graph:
14 group creator rows, five LOGIN creator rows, and six application memberships. A disposable local
superuser produces only the six application memberships. Any additional, missing, or option-drifted
row fails verification.

Do not execute `packages/cloud-db/tests/sql/permission_matrix.sql` directly on a live project: its
later disposable-database fixture deliberately commits mutations. Preview is mandatory before the
separately authorized production namespace.

### Cloud role contract

- `cloud_schema_owner` — group owner, no login/BYPASSRLS.
- `cloud_migration` — controlled migration membership only.
- `cloud_portal_runtime` — non-owning restricted member gateway role.
- `cloud_bridge_gateway_runtime` — non-owning restricted device operations only.
- `cloud_retention_runtime` — non-owning bounded retention routine only.
- `cloud_deletion_maintenance_runtime` — non-owning bounded deletion/cleanup routines only.
- `cloud_owner_export_runtime` — non-owning bounded owner-export claim/read routines only.

`cloud_control` and `cloud_private` must remain excluded from the Data API. `public` must have no
application tables. `anon`, `authenticated`, and `service_role` must receive no custom application
grant. The production portal repository sets only a server-verified internal member UUID
transaction-locally in the same transaction as each member query. Focused provider-free tests and
the live pooled-connection isolation/rollback verifier pass in preview.

## Private Storage

Create private buckets only after the schema/role gate:

- `agng-preview-ingress` — transient exact-path preview uploads;
- `agng-preview-egress` — bounded private preview result projections.

The live G3 readback verifies both buckets are private, empty, and have zero browser policies. The
ingress limit is exactly 10,485,760 bytes with the six MIME types below; the egress limit is exactly
2,097,152 bytes with its three MIME types below.

The post-G3 advisor disposition is deliberately additive. Security Advisor is clean. Performance
Advisor reports 38 unindexed-foreign-key and 59 unused-index observations, all INFO, across an empty
preview workload. Do not drop future-use indexes or rewrite the already-applied migrations. Before
meaningful member/provider traffic, use measured queries and `EXPLAIN` to create a separate
checksummed performance migration for demonstrated gaps, then rerun both advisors.

These are the exact preview identifiers checked into `apps/cloud-web/.env.example`. Production
bucket identifiers are intentionally deferred to the G7 production checkpoint. They must be chosen
and documented there, remain distinct from the preview identifiers, and must not cause a second
competing set of preview buckets to be created.

Both buckets must remain private and non-listable. The ingress bucket has an exact 10 MiB provider
ceiling and allows only `application/json`, `application/pdf`,
`application/vnd.openxmlformats-officedocument.wordprocessingml.document`, `text/csv`,
`text/markdown`, and `text/plain`. The egress bucket has a maximum 2 MiB ceiling and allows only
`application/json`, `text/markdown`, and `text/plain`. Keys are server-generated opaque values
shaped like:

```text
<internal-member-uuid>/<job-uuid>/<object-uuid>/<opaque-name>
```

Upsert/overwrite must be disabled. Browsers must not list either bucket. Member egress must be
streamed by the same-origin gateway without exposing general signed download URLs. Delete bytes
through supported Storage APIs, never by editing Storage metadata tables.

Supabase signed-upload bearers do not encode the member's declared byte count. The ingress bucket
therefore has an exact 10 MiB provider ceiling, and admission reserves that full ceiling in both
pending-ingress and reserved-storage counters for every outstanding bearer. Exact readback settles
the reservation to validated bytes; quarantine, expiry, and failed validation release it from the
authoritative quota ledger exactly once. A member whose remaining pending-ingress allowance is less
than 10 MiB cannot receive another bearer.

## Netlify site checkpoint

The four Free-plan preview sites have been created. The first authorized deployment attempt and its
containment are recorded in
[Cloud live-deployment incident and release audit](CLOUD_LIVE_DEPLOYMENT_AUDIT.md): the member
candidate never became the production publish; the three vulnerable support deploys were
superseded, explicitly and permanently deleted, and are absent through the provider API; and the
three support-site function-free 404 containment deploys remain current. That history is not the
member site's present state: site `742a0fab-3c8f-4df7-af56-bea812128f1b` now serves accepted
`LIVE_PROXY_UNPRIVILEGED` deploy `6a5dd33f729238b86b043742`, built from source
`8e6c4f78de58dd5ff7bb2d51862b0671a831eb9c`. Before a privileged corrected release, reverify
that the sites remain on Free with auto-recharge unavailable/off, retain the generated
`*.netlify.app` URLs, and do not buy a domain. The checked runner deploys to explicit existing site
UUIDs; it never creates, links, or discovers a site from ambient state.

Provider readback proves that the accepted member proxy has empty Function, Edge Function,
schedule, and environment inventories, an absent public Identity surface, and exactly four static
files. The separate Identity-removal record proves the provider service inventory absent. The
bound artifact contract proves no credentials, forms, uploads, mutations, corpus/private data, or
privileged runtime authority. Identity instance `6a5b56eb5d47c2736cfe35eb` had exactly zero users
before its explicitly authorized removal. The public Identity settings path now returns the
committed deterministic 214-byte 404 artifact with SHA-256
`f93473b9a9631159d5f1523b53430e1ee957345f863bc9ddbe1d3f33e510571c`. This is the required
pre-entry state; entering the privileged-candidate lane supersedes it as described above.

The minimum privileged production topology is four separate Netlify sites. Netlify makes a site's
environment and its Identity operator credential available across that site's Functions, so
function-level allowlists alone are not a secret boundary.

| Deploy unit      | Root config                     | Function directory                               | Identity  | Authority                                                                                                                  |
| ---------------- | ------------------------------- | ------------------------------------------------ | --------- | -------------------------------------------------------------------------------------------------------------------------- |
| Member portal    | `netlify.toml`                  | `apps/cloud-web/netlify/deploy/member`           | Required  | Next UI, member gateway, Identity events, exact signed Identity deletion                                                   |
| Device gateway   | `netlify.device.toml`           | `apps/cloud-web/netlify/deploy/device`           | Forbidden | Signed operations, exact ingress read, create-only verified egress                                                         |
| Deletion/storage | `netlify.deletion-storage.toml` | `apps/cloud-web/netlify/deploy/deletion-storage` | Forbidden | Account-deletion and ordinary-cleanup queues, bounded owner export, exact private-object deletion, signed Identity command |
| Retention        | `netlify.retention.toml`        | `apps/cloud-web/netlify/deploy/retention`        | Forbidden | Bounded scheduled retention routines only                                                                                  |

`apps/cloud-web/netlify/deploy-units.json` is the checked capability manifest. The config smoke
test rejects duplicate function directories, any deploy that points back to the mixed source
directory, secrets in TOML, or Identity assigned to another unit:

```bash
pnpm --filter @agng/cloud-web test:deploy-config
```

All configs use the repository root convention and pin Node/pnpm. The repository pins and patches
`netlify-cli@26.2.0`; the checked manual runner invokes only its local `bin/run.js` through the
hash-bound Node 24 executable. It never invokes a global/Homebrew or package-on-demand CLI, `link`,
`init`, site creation, or an ambient `.netlify/state.json`. The checked Netlify build commands still
use the portable `corepack pnpm ...` form, so the launcher separately binds the exact Corepack and
pnpm runtime trees; do not replace those tracked commands with host-specific absolute paths.
Provider deploy operations have occurred, but no corrected four-site application release has been
accepted. The member build remains automatically detected as Next.js, but the official current
`@netlify/plugin-nextjs@5.15.12` runtime bytes are installed from the frozen root lockfile so
Netlify never falls back to package-on-demand `npm install`. The three
function-only units receive a literal `NETLIFY_NEXT_PLUGIN_SKIP=true` in their guarded child
environment, in addition to the same TOML setting; ambient values cannot enable Next detection.
The artifact-guard package's provider-facing `main` is hook-only and exports exactly `onBuild` and
`onPostBuild`. The member-only `onBuild` sanitizer rebases the verified Next standalone handler
before ZISI packaging; `onPostBuild` then scans the final staged artifacts and writes readiness
evidence. Reusable inspection helpers remain in the separate checked module and cannot be
interpreted as additional Netlify lifecycle hooks.

The member adapter's only allowed Blob build output is the closed 15-key official Next regional
deploy-cache inventory under `.netlify/deploy/v1/blobs/deploy`; every other Blob root is empty. The
checked `@netlify/build` patch exposes a narrow direct uploader for the guard's frozen, hash-bound
entries. It is not a general AG:NG Blob client.

The historical G1 frozen-lockfile SHA-256 was
`8e48fd1ac63f48ce4d65691b3701a64e0c80bbb34e26471229aaaabab985c301`. The regenerated lockfile
SHA-256 is `6e6c4437c7af3aa95ce3cffd5dae18b4e59407f252fd49ffee9fb41c97e2737e`. The pinned CLI patch
forces `zisi_add_instrumentation_loader: false` after provider-supplied feature flags and carries the
sentinel `AGNG_ZISI_INSTRUMENTATION_DISABLED_V1`, preventing the optional telemetry loader from
silently re-entering a guarded Function bundle. The separately pinned
`@netlify/zip-it-and-ship-it@14.7.1` patch carries
`AGNG_NFT_V2_TYPESCRIPT_ALIAS_PATCH_V1` and `AGNG_BUNDLE_INPUT_MANIFEST_PATCH_V1`. It applies the
transformed main-file alias only to the V2 TypeScript entry point, so its dependencies retain
distinct archive paths, and supplies the authoritative bundler inputs that the guard confines,
checks against the persistent-workload policy, and replaces with canonical digests. The complete
`netlify-cli@26.2.0` patch SHA-256 is
`b7a6ba386286a0cb48b65ab42a0293fd1f103f44a1a0a2993224c007caef2ea5`. The Function-packager
patch SHA-256 is `663a6d0d27aa1b564e88e5ebf6c1a844225ac036b5db0508062c898610e48e38`, and the active patched
`dist/manifest.js` SHA-256 is
`a8cf8c29663683d06e1c2582d7a92844a8c326cf01103d8fb76960fdf500612b`. This patch/lock/install
tuple is verified locally. Two fresh canonical clones reproduced physical-forest SHA-256
`77846aa8bdc19d345c810a311da3f5ea450aa43aab481b5fff402f61b7c856b6`; the final pushed release
HEAD must reproduce that exact value before provider action. Neither patch weakens
persistent-workload, duplicate-input, artifact-duplicate, or ZIP-name-collision rejection.

### Checked four-site manual runner

This is the `$0` private-source path. It deploys the isolated **preview application/data
environment** to each site's stable **production channel**. “Production channel” means the stable
generated URL, not production corpus/provider authority. The remote values must keep
`CLOUD_PORTAL_ENVIRONMENT=preview`, `PORTAL_RUNTIME_MODE=preview`, preview database roles/schema,
and the two existing preview buckets. A production namespace remains a later gate.

Create the external, non-secret target inventory at its fixed release path:

```bash
install -m 600 apps/cloud-web/netlify/manual-targets.example.json \
  /private/tmp/agng-netlify-manual-targets.json
```

Enter only each site's explicit UUID, stable generated `https://<site>.netlify.app` origin, and the
environment **names** visible in that site's dashboard. The example already contains the exact
name sets from `apps/cloud-web/netlify/deploy-units.json`. Do not add values, tokens, passwords, or
an auth credential to this file. It remains outside the repository and must not be copied into the
release clone or become a source-controlled deployment authority.

Compute the SHA-256 of the exact inventory bytes through an external, trusted local command and
retain the 64-character lowercase digest as a separate operator checkpoint. Do not let the runner
compute and silently trust a changed inventory. Every runner action requires that independently
observed digest through `--target-inventory-sha256` and fails before acting when the file bytes do
not match it:

```bash
shasum -a 256 /private/tmp/agng-netlify-manual-targets.json
```

The inventory contains no credential, but do not paste its contents into chat or logs. Recompute
and re-review the digest whenever any site UUID, stable origin, or environment-name inventory is
intentionally changed. For the guarded rollout, the independently observed digest must exactly
equal `TARGET_INVENTORY_SHA256` in the tracked launcher at the release commit.

Netlify's CLI environment-list operation resolves values, so this runner deliberately never calls
`env:list` or `env:get`. Compare the dashboard's key names to the inventory without copying values,
then run the read-only local contract check. Use the authoritative worktree only when its
dependency tree passes the zero-dataless gate below; otherwise run this after the fresh release
clone and frozen install:

```bash
pnpm cloud:netlify -- preflight \
  --targets /private/tmp/agng-netlify-manual-targets.json \
  --target-inventory-sha256 <64-lowercase-hex>
```

The preflight requires four unique site UUIDs, four unique stable origins, the exact name ownership
for every unit, and the exact root-config/function-directory mapping. CLI 26.2.0 does not accept an
alternate `--config` flag, so each unit has a canonical package-directory `netlify.toml` beneath
`apps/cloud-web/netlify/sites`; preflight requires it to be byte-identical to the corresponding
exact root config and the CLI selects it with `--filter`. It rejects preview/branch aliases and
target files beneath `.netlify`. Every live CLI child receives only a small operating environment
allowlist, the optional Netlify auth token, and the current explicit site ID; local
Dropbox/OpenAI/database values and ambient site/context bindings are not inherited.

### Guarded release workspace

Never perform a provider build or deploy from an iCloud-backed dependency tree that contains
macOS `dataless` placeholders. Before the release run, the dependency scan must report exactly
zero dataless files. If the authoritative iCloud worktree's `node_modules` does not meet that gate,
leave the authoritative worktree untouched and create a fresh, disposable release clone from the
exact private remote at the single canonical non-iCloud path
`/private/tmp/agng-netlify-release`:

```bash
git clone --branch codex/phase6b-hybrid-portal --single-branch \
  https://github.com/de0la0cruz/agng-corpus-architect.git \
  /private/tmp/agng-netlify-release
cd /private/tmp/agng-netlify-release
git remote get-url origin
git status --short
git rev-parse HEAD
git ls-remote --exit-code origin refs/heads/codex/phase6b-hybrid-portal
test "$(git rev-parse HEAD)" = \
  "$(git ls-remote --exit-code origin refs/heads/codex/phase6b-hybrid-portal | cut -f1)"
```

The remote URL must be exactly the private repository above, the worktree must be clean, and local
`HEAD` must equal the live remote branch identity. A previously cloned directory, copied dependency
tree, cached build output, or local-only source patch is not a release input. Install anew from the
committed lockfile with the repository-pinned Node 24 and pnpm 11, then require zero output from the
dataless-file scan. The discovery command must print exactly the 14 root/workspace dependency roots
expected by the tracked launcher; the second command must print nothing:

```bash
corepack pnpm install --frozen-lockfile --config.enable-global-virtual-store=false
find . -type d -name node_modules -prune -print
find node_modules apps packages -type d -name node_modules -prune \
  -exec /usr/bin/find {} -flags +dataless -print \;
mkdir -m 700 apps/cloud-web/netlify/artifacts.local
mkdir -m 700 apps/cloud-web/netlify/safe-release.local
install -d -m 700 /private/tmp/agng-netlify-runtime-home
find /private/tmp/agng-netlify-runtime-home -mindepth 1 -maxdepth 1 -print -quit
```

The tracked `pnpm-workspace.yaml` pins `enableGlobalVirtualStore: false`, and the command-line flag
repeats that setting as defense in depth. This is a release input, not an ambient preference: pnpm
must therefore emit `settings.enableGlobalVirtualStore: false` in
`node_modules/.pnpm-workspace-state-v1.json`, and the launcher rejects a missing or different value.
Run this frozen install exactly once in a release clone. If pnpm is invoked again for any reason,
preserve or discard that clone and restart from a fresh clone at the canonical path.

Run tests in CI or a separate validation worktree at the same commit. After the frozen install in
the release clone, run no tests before invoking the tracked launcher; a test-created `.vite`
directory or any other added cache is dependency-forest drift and must fail the release digest.

If either zero-output command prints a path, or dependency discovery differs from the exact 14-root
inventory, stop. Do not hydrate, copy, or repair individual dependency files during the release
run; discard the whole release clone and recreate it from the private remote at that same exact
canonical path. The launcher rejects every other repository root because pnpm-generated executable
shims contain the absolute clone root and remain raw hash inputs. Recheck live remote equality
immediately before `build-scan` and again before `deploy`.
The tracked guarded launcher reads every physical file in all 14 root/workspace dependency roots,
binds the complete forest to its freshly probed pinned digest, and repeats the
forest/dataless checks immediately before spawning the runner. Semantic normalization is limited to
two strictly validated pnpm metadata fields. For
`node_modules/.pnpm-workspace-state-v1.json`, the launcher first requires its exact top-level
contract, complete project name/version inventory, and complete pnpm settings, then normalizes the
project keys, `lastValidatedTimestamp`, and absolute Netlify patch path. For
`node_modules/.modules.yaml`, it requires valid UTF-8 JSON, one top-level canonical RFC-1123 GMT
`prunedAt` value, and exactly one byte-formatted `prunedAt` line, then replaces only that fixed-width
timestamp. Every other `.modules.yaml` byte, file path, mode, link identity, generated executable,
and cache byte enters the digest unchanged; an extra cache or any other node invalidates it.
Dependency symlinks enter the digest by literal target and may resolve only inside the repository.
Regular-file hardlinks and every symlink in the pinned Node/Corepack/pnpm toolchain trees are rejected.

The last validated physical-forest digest was
`41da7a241523958409bf383cb6abdc3f86de48af6474640c676c62525419a01c`; it belongs to the
superseded patch checkpoint above and must not be reused after patch regeneration.

The launcher also hashes the exact Node executable and complete Corepack and pnpm runtime trees.
`COREPACK_HOME=/private/tmp/agng-corepack` must have only `lastKnownGood.json` and `v1`; `v1` must
contain only `pnpm`, and `v1/pnpm` only `11.13.0`. The mode-`0644`, 24-byte
`lastKnownGood.json` must contain only the pinned pnpm 11.13.0 mapping in the exact expected bytes,
including its final newline. This topology and LKG file are verified once before the Netlify token
is read and again immediately before runner spawn. Any source, dependency, symlink-confinement,
ignored-path, or toolchain drift is a hard failure.

Provider-bearing release steps must use
`apps/cloud-web/scripts/netlify-guarded-launcher.mjs` from the exact clean canonical release root
`/private/tmp/agng-netlify-release`. The
launcher rejects every ambient environment name, including `NODE_OPTIONS`, `NODE_PATH`, and
`NETLIFY_AUTH_TOKEN`; requires `/private/tmp/agng-netlify-runtime-home` to be an exact empty
mode-`0700` directory; validates the live remote commit, fixed target inventory, ignored-path
allowlist, patched CLI, Netlify user/team/site identities, and exact environment metadata; and only
then injects the token into the checked runner child. The authorization record remains read-only at
`/private/tmp/agng-netlify-cli-home/Library/Preferences/netlify/config.json`; neither that directory
nor its parent is ever a runner HOME. The launcher's outer `PATH` is exactly `/usr/bin:/bin`. Each
local repository-identity command keeps `HOME=/private/tmp/agng-netlify-runtime-home`. The live
network `ls-remote` check alone uses `HOME=/Users/edgardelacruz` so macOS can discover the login
Keychain while `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_CONFIG_NOSYSTEM=1` prevent user or system Git
configuration from being evaluated. That subprocess also disables terminal and askpass prompts,
clears all credential helpers, pins `osxkeychain` with username `x-access-token`, and receives no
Netlify token or ambient provider variable. Each runner receives a fresh private mode-`0700`
temporary HOME with a private mode-`0700` `bin`
containing only `node` and `corepack` symbolic links to the already attested Node and Corepack
entrypoints. There is deliberately no `pnpm` shim: Corepack resolves the pinned pnpm 11.13.0
runtime through the attested `COREPACK_HOME`. The runner/build child `PATH` is exactly
`<fresh-child-home>/bin:/usr/bin:/bin`, and the fresh HOME, including its `bin`, is removed after
exit. The checked runner invokes Git and archive inspection only as `/usr/bin/git`,
`/usr/bin/unzip`, and `/usr/bin/zipinfo`, rather than selecting them from ambient `PATH`. The token
is never accepted on the command line or printed, and child output is redacted defensively.

Portable launcher/security fixtures run in CI. The host-specific physical hash, ownership, mode,
and exact-path tests run only on the intended Darwin UID-501 release host with the pinned
`/private/tmp` runtime present; skipping those physical tests on another CI host is not G4 release
evidence.

Configure Identity manually only before the privileged member/four-site candidate. The accepted
static proxy must remain Identity-free until that separate promotion begins:

1. Enable Netlify Identity only on the member site; verify it remains disabled on device,
   deletion/storage, and retention.
2. Set the member site's Identity registration preference to **Invite only** and keep email
   confirmation enabled. Do not enable autoconfirm.
3. Set the member site's stable production URL as the Identity site URL. Invitation, confirmation,
   and recovery links must return through `<member-origin>/auth/callback`.
4. Keep `NEXT_PUBLIC_CLOUD_REGISTRATION_MODE=invite_only`. The checked Identity signup hook assigns
   the `member` role, but confirmation still creates no compute/provider authority; local owner
   approval remains separate.
5. For G5 pairing only, use the member site's Netlify provider-admin Identity surface to invite the
   exact controlled pairing identity, require its email confirmation, and grant it the temporary
   `station_pairer` role immediately before the ceremony. Successful pairing confirmation consumes
   the role. A provider administrator must explicitly re-grant it for each later rotation or
   re-pair ceremony; never make it a standing or self-service role.
6. Enter `CLOUD_PORTAL_ORIGIN` as the exact member origin and
   `CLOUD_IDENTITY_DELETION_ENDPOINT` as
   `<member-origin>/internal/v1/identity-deletions`, without printing either site's secret values.

Build all four units first and write preliminary evidence beneath the single fixed ignored evidence
directory. This action requires a clean committed worktree, verifies the installed pinned patch,
removes only runner-owned package build output, and runs the pinned Node executable against the
installed `node_modules/netlify-cli/bin/run.js` with `build --context production`. The final checked
`onPostBuild` plugin validates the staged authority set, scans static files and Function ZIP
members, rejects source maps, local/owner paths, migration/test material, secret-shaped content,
database migrations, and executable Edge Functions, then writes one mode-`0600` readiness ledger
per unit beneath mode-`0700` directories. The member Edge directory may contain only the canonical
version-1 manifest with an empty `functions` array; nonmember Edge roots remain empty. The member
unit may contain exactly the official 15-key Next regional deploy-cache seed inventory described
below; legacy and v1 Blob roots and every nonmember Blob root remain empty. The runner also writes
one aggregate preliminary
ledger. After all five ledgers are durably written, a successful `build-scan` removes the app
`.next` tree and all four site-package `.netlify` trees. The handoff therefore contains no reusable
framework cache or staged Netlify output. The launcher supplies this mandatory underlying runner
contract; do not invoke this provider-bearing command directly:

The member site's generated `functions-internal/___netlify-server-handler` directory is a
staging-only Netlify/ZISI closure and may contain pnpm's confined package symlinks. It is not an
upload root and is excluded from the preliminary upload-artifact inventory only after its root and
single-handler topology pass exact checks. The final artifact guard independently validates every
staging node and symlink target, proves the handler ZIP is the exact corresponding closure, and
scans that ZIP entry-by-entry. ZIP listing is not extraction authority: Info-ZIP treats member
arguments as patterns even when no shell is involved. The checked runner therefore canonicalizes
each listed member, rejects absolute, dot-segment, empty-segment, backslash, non-NFC, and
case/NFKC-colliding names (including file/directory aliases), and pairs mode records with members in
archive order. For every nondirectory member it encodes literal `[`, `*`, `?`, and `-` characters
in one pass, requires a separate listing query to resolve to exactly the original member, and only
then extracts and scans its bytes. The archive subprocesses receive a fixed minimal environment so
ambient Info-ZIP options cannot widen a selector. Symlinks remain forbidden in every actual
Function, publish, Edge, Blob, configuration, and other upload-authoritative filesystem root.

```bash
pnpm cloud:netlify -- build-scan \
  --targets /private/tmp/agng-netlify-manual-targets.json \
  --target-inventory-sha256 <64-lowercase-hex> \
  --evidence apps/cloud-web/netlify/artifacts.local
```

From the exact clean release root, invoke the tracked launcher with this exact empty-and-rebuilt
environment:

```bash
/usr/bin/env -i \
  CI=true \
  COREPACK_HOME=/private/tmp/agng-corepack \
  HOME=/private/tmp/agng-netlify-runtime-home \
  LANG=C \
  LC_ALL=C \
  LOGNAME=edgardelacruz \
  NETLIFY_TELEMETRY_DISABLED=1 \
  NO_COLOR=1 \
  PATH=/usr/bin:/bin \
  SHELL=/bin/zsh \
  TERM=dumb \
  TMPDIR=/private/tmp \
  USER=edgardelacruz \
  /private/tmp/agng-runtime/bin/node \
  apps/cloud-web/scripts/netlify-guarded-launcher.mjs build-scan
```

The runtime-only `@agng/cloud-db` subpath boundary prevents migration SQL, permission fixtures, and
database administration modules from entering Function archives. Any reappearance is a hard scan
failure. Preliminary evidence binds the exact target inventory, Git commit, site IDs, file sizes,
and SHA-256 hashes; it contains no environment values. It is a readiness gate, not upload
authority. At the deploy checkpoint, the ignored-path inventory must contain only the 14 exact
dependency roots, the transient artifact-evidence root, and the separate persistent safe-release
root. Any stale `.next`, any site or root
`.netlify`, missing evidence, extra evidence, or other ignored path fails closed before deployment
begins. Before reading credentials and again immediately before runner spawn, the launcher accepts
exactly this five-ledger topology:

```text
apps/cloud-web/netlify/artifacts.local/preliminary/<HEAD>/<target-inventory-sha256>.json
apps/cloud-web/netlify/artifacts.local/member/<member-site-id>/<single-build-invocation>/<HEAD>.json
apps/cloud-web/netlify/artifacts.local/device/<device-site-id>/<single-build-invocation>/<HEAD>.json
apps/cloud-web/netlify/artifacts.local/deletion-storage/<deletion-storage-site-id>/<single-build-invocation>/<HEAD>.json
apps/cloud-web/netlify/artifacts.local/retention/<retention-site-id>/<single-build-invocation>/<HEAD>.json
```

The aggregate preliminary ledger uses `agng-netlify-artifact-evidence-v1`. Each unit ledger is the
`agng-netlify-artifact-guard-evidence-v4` `onPostBuild` readiness record from exactly one local build
invocation UUID and must bind that unit, its fixed site UUID, the same `HEAD`, and that invocation as
both `guardInvocationId` and `deployKey`, with `providerDeployId` still null. Every directory in the
topology must be real, non-symlink, mode `0700`; every ledger must be a real, non-symlink,
single-link, nonempty mode-`0600` file. No sibling, stale, second invocation, `.preupload.json`,
provider-deploy, or other extra entry is accepted. The launcher validates the exact five-ledger
topology, schemas, commit, target-inventory digest, unit/site/invocation identities, and each v4
artifact-set digest at this boundary. The member record must additionally bind the sanitized
`/var/task` handler closure, `agng-member-sanitizer-v2` policy, generated wrapper inventory,
excluded-native inventory, exact handler ZIP digest, canonical empty Edge manifest, and exact
regional-Blob inventory; nonmember records must carry null member bindings and no Blob files. After
spawn, the checked runner performs the full artifact-evidence file/hash/size and deployment-output
verification before the deploy command is allowed to allocate a provider production-deploy record.
That control-plane mutation is required to obtain the provider deploy ID. The later
pre-upload guard runs before the first regional-Blob, static-file, or Function byte transfer.

The following baseline contract applies only after explicitly entering
`PRIVILEGED_UNIT_CANDIDATE` and configuring the member Identity preflight above. That entry and
site-level Identity enablement supersede the proxy's prior `LIVE_VERIFIED` zero-authority status;
the deterministic Identity 404 is the required pre-entry state, not a privileged-candidate
failure. If the candidate is rejected, restore and reprove the same zero-authority state before
using the `LIVE_VERIFIED` proxy label again.

Before `build-scan`, complete the function-free privileged baseline, distinct successor, and
reverse-order baseline restore for this exact commit and target inventory. Each completion re-reads the deploy,
current Function inventory, current file inventory, stable and atomic 404 bytes, and public
Identity settings through closed projectors. Omitted/null Function or schedule inventories are not
treated as empty. The member Identity endpoint must report confirmation-required, invite-only,
no-provider settings; every nonmember endpoint must be unavailable. The provider API cannot prove
the member Identity stable site URL and `/auth/callback` dashboard registration, so the operator
must inspect that exact fact and supply
`--confirm-dashboard-member-identity-site-url-and-auth-callback`. The checkpoint and aggregate seal
remain beneath the independent ignored mode-`0700`
`apps/cloud-web/netlify/safe-release.local/` tree. Both normal `build-scan` and `deploy` require the
same-commit, same-target completed seal; clearing transient `artifacts.local` must not remove it.
`build-scan` deliberately remains provider-free and validates only that durable local proof. Before
the first corrected deploy mutation, `deploy` freshly re-reads all four exact sealed baseline deploy
IDs, proves each is still the current published deploy, repeats the full closed containment
projection, and requires its digest to equal the baseline digest bound by the seal. A deleted
baseline, stale current publish, or changed containment stops the entire four-site rollout before
any corrected provider deploy is created. Before every no-build mutation, the runner revalidates
every already-accepted unit's exact corrected deploy ID and attempt title as the current stable
publish, its unit-specific public Identity contract, and its noncurrent sealed rollback artifact.
Every remaining unit must still have its sealed baseline as the current publish. The runner repeats
that complete four-site partition immediately after each mutation and after the loop. Noncurrent
rollback evidence includes the exact deploy Function/schedule contract, atomic 404 digest, and
unit-specific public Identity-settings digest. An accepted corrected ID that is no longer current,
Identity drift, or rollback-artifact loss raises `AGNG_NETLIFY_CONTAINMENT_REQUIRED` before a later
unit can begin.

Each corrected deploy has one unique provider title bound to the current 40-hex commit, unit, and
guard invocation UUID. If the provider-bearing CLI or post-publish verification fails, the runner
performs bounded, delayed-visibility reconciliation and accepts only one stable exact-title
candidate. Repeated empty deploy-list reads after a provider attempt are indeterminate, because an
allocated deploy may not yet be visible. One exact candidate is restored behind and verified
against the sealed stable baseline, but that restore is availability-only: the rejected atomic
deploy and its inherited credential reach remain live. An ambiguous candidate, unrelated current
publish, or unknown allocation stops all later units and requires provider-credential removal or
rotation.

For an observed exact candidate, the runner writes an immutable, mode-`0600`, owner-only receipt
ledger beneath the separately durable
`apps/cloud-web/netlify/safe-release.local/rejected-deploy-receipts-v1/` tree. Its no-replace,
crash-recoverable chain binds the release/seal, commit, unit, site, deploy, invocation/title, exact
provider Function inventory, atomic probe paths, and name-only credential inventory. The initial
state is truthfully `baseline_restored_candidate_live` with credential containment
`required_unverified`; transient build cleanup does not erase this ledger. Accepted corrected
deploys never receive this receipt and therefore cannot be consumed by the deletion action.
The exact directory grammar is
`<release-id>/<commit>/<unit>/<site-id>/<invocation-id>/<deploy-id>/`; it contains the required
`baseline-restored-candidate-live.json`, followed only by the applicable ordered
`delete-started.json`, optional `delete-retried.json`, and `deleted-verified.json` records.
Permanent deletion is never inferred from general deployment authority. After the runner reports
only the bounded unit, 24-hex candidate, and invocation UUID, a separate action-time invocation
must use:

```bash
/usr/bin/env -i \
  CI=true \
  COREPACK_HOME=/private/tmp/agng-corepack \
  HOME=/private/tmp/agng-netlify-runtime-home \
  LANG=C \
  LC_ALL=C \
  LOGNAME=edgardelacruz \
  NETLIFY_TELEMETRY_DISABLED=1 \
  NO_COLOR=1 \
  PATH=/usr/bin:/bin \
  SHELL=/bin/zsh \
  TERM=dumb \
  TMPDIR=/private/tmp \
  USER=edgardelacruz \
  /private/tmp/agng-runtime/bin/node \
  apps/cloud-web/scripts/netlify-guarded-launcher.mjs contain-rejected-deploy \
  --authorize-delete-exact-rejected-invocation-candidate \
  <unit=24-hex-deploy-id@36-char-invocation-uuid>
```

That action uses an Identity-only provider preflight so already-removed site credentials cannot
block cleanup. It requires the durable rejection receipt, rebinds the title to the current commit
and sealed proof, and rejects a baseline, successor, accepted, ambiguous, or unmatched deploy. It
appends a hash-linked `delete_started` receipt before the exact provider call, permits at most one
receipt-recorded retry after reconciling a still-present exact candidate, and appends
`deleted_verified` only after the provider record is absent and every receipt-bound atomic URL
returns 404. The URL inventory includes every exact Function name from the rejected artifact,
including the member-generated `___netlify-server-handler`, plus the member atomic root route. A
retry after a lost provider response reconciles the same ledger and can complete terminal proof
without repeating deletion. It never resumes deployment or restores credentials; the exact
site-side server credential bindings must remain removed and verified until the release procedure
separately authorizes restoration.

Because a preliminary or per-unit checked build has no provider deploy identity, its post-build
record must have `providerDeployId=null` and no `deploy-config` node. During the later member-only
no-build upload preparation, the v4 pre-upload record must add an exact `deployConfig` binding for
`.netlify/deploy-config/deploy-config.json`: 158 bytes, SHA-256
`9ff4a08752f58bba3b829a41fcbed066fc67412971b9504d878051267ed87c9d`, the same 24-hex provider
deploy ID, and a SHA-256 (not the value) of the Netlify skew-protection token that exactly matched
`NEXT_DEPLOYMENT_ID`. The root and the filesystem node remain forbidden for all nonmember units.

The confirmation flags below are operator attestations that the provider-side checks were made. The
deploy action rechecks that clean handoff, the commit, and the preliminary evidence. For each unit,
one nonce-bound invocation performs an explicit checked `netlify build`, revalidates the complete
four-site rollback partition only after the build finishes, then runs
`deploy --context production --prod --no-build --json` against that exact post-build-bound output.
The member upload may add only Netlify's canonical 158-byte skew-protection deploy-config after the
provider ID and equal deployment/skew token exist; the token itself is never persisted. No other
path or byte may differ from the checked build. The launcher supplies the following mandatory
underlying runner contract; do not invoke this provider-bearing command directly:

```bash
pnpm cloud:netlify -- deploy \
  --targets /private/tmp/agng-netlify-manual-targets.json \
  --target-inventory-sha256 <64-lowercase-hex> \
  --evidence apps/cloud-web/netlify/artifacts.local \
  --confirm-environment-name-inventory \
  --confirm-member-only-identity \
  --confirm-stable-preview-production-channel
```

Only after the complete four-unit `build-scan` passes, invoke deployment through the same tracked
launcher and exact sanitized environment:

Establish an exclusive release window before invoking this command: no other operator, automation,
or Netlify UI action may publish, restore, or delete deploys on these four sites until rollout or
containment is complete. Provider APIs cannot make the four independent sites one atomic
transaction; the aggregate preflight, immediate per-unit revalidation, and post-mutation atomic
rollback checks detect drift but cannot prevent a concurrent provider actor from creating it.
The launcher also assumes a trusted local OS and the intended owner UID. Stop untrusted or
unreviewed processes running as that same macOS user for the release window. File modes, inode
binding, hashes, and child-environment guards reduce accidental or cross-principal mutation; they
are not a sandbox against a compromised owner session, which can read the Netlify CLI credential
and call the provider directly.

```bash
/usr/bin/env -i \
  CI=true \
  COREPACK_HOME=/private/tmp/agng-corepack \
  HOME=/private/tmp/agng-netlify-runtime-home \
  LANG=C \
  LC_ALL=C \
  LOGNAME=edgardelacruz \
  NETLIFY_TELEMETRY_DISABLED=1 \
  NO_COLOR=1 \
  PATH=/usr/bin:/bin \
  SHELL=/bin/zsh \
  TERM=dumb \
  TMPDIR=/private/tmp \
  USER=edgardelacruz \
  /private/tmp/agng-runtime/bin/node \
  apps/cloud-web/scripts/netlify-guarded-launcher.mjs deploy \
  --confirm-environment-name-inventory \
  --confirm-member-only-identity \
  --confirm-stable-preview-production-channel
```

The last user `onPostBuild` plugin is the staged-output guard. It permits no executable Edge
Function: the member output must have exactly one `manifest.json` containing version `1` and an
empty `functions` array, and every nonmember Edge root must be empty. Database-migration authority
remains forbidden.

Only the member unit may stage regional deploy-cache Blobs, and it must stage exactly these 15
official Next adapter semantic keys beneath `.netlify/deploy/v1/blobs/deploy`:

```text
/_global-error
/_not-found
/about
/auth/callback
/confirmation
/index
/method
/privacy
/recovery
/sign-in
/sign-up
/status
/terms
404.html
500.html
```

Each filename must be the canonical unpadded base64url encoding of its semantic key. The 13 route
entries must satisfy the closed APP_PAGE JSON and exact segment-path schemas; the two static-error
entries must satisfy their closed schema and equal the HTML in `/_not-found` and
`/_global-error`, respectively. Canonical base64, fatal UTF-8 decoding, decoded-content and
local/secret-path scans, exact empty metadata, uniqueness, a 128-KiB per-file cap, a 2-MiB aggregate
cap, and per-file SHA-256 are mandatory. The legacy `.netlify/blobs/deploy` and v1
`.netlify/v1/blobs/deploy` roots must be empty. All three roots must be empty for device,
deletion/storage, and retention.

After the provider deploy identity exists, the patched CLI reads each permitted regional seed once
into a captured `Buffer` held by a frozen entry, verifies it against the v4 post-build file
inventory, and derives both its attestation and prospective direct-upload entry from those same
bytes. It preserves that frozen entry array without writing it. The CLI then sanitizes the virtual
Netlify configuration and removes local-only build/plugin/path fields, captures every source-backed
static and Function upload into a Buffer, verifies its CLI hash key, scans those exact bytes and
canonical non-byte metadata, rejects any
per-Function `region` or `regions` override, and binds the regional attestation into fresh,
nonce-bound `agng-netlify-preupload-evidence-v4` mode-`0600` evidence beneath:

```text
apps/cloud-web/netlify/artifacts.local/<unit>/<site-id>/<deploy-id>/<commit>.preupload.json
```

Only after that complete pre-upload guard succeeds does the narrow patched `@netlify/build`
uploader accept the frozen closed-shape array, recheck exact inventory and size caps plus each
SHA-256, construct the provider Blobs, and write the encoded filenames with empty metadata to the
`us-east-2` deploy store. The ordinary Netlify build-core Blob uploader is disabled and throws if
invoked. The CLI then registers the guarded static/Function inventory and transfers only the bytes
the provider requests. The launcher separately requires each site's live `functions_region` to be
exactly `us-east-2`, so the deploy-store region and Function region cannot drift.

The runner accepts the deploy result only when that evidence matches the unit, explicit site UUID,
24-character lowercase-hex provider deploy ID, commit, guard invocation, nonce hash, canonical
payload hash, raw v4
post-build evidence digest, artifact-set digest, and—only for the member unit—the exact sanitized
handler ZIP, policy binding, 15-file regional-Blob attestation, and canonical deploy-config upload.
The provider-authority inventory must name that one deploy-config path for the member and none for
the other units. The fixed evidence directory is
Git-ignored, contains no secret values or raw nonce, and cannot be replaced with an arbitrary
ignored path.

Every deploy invocation also supplies the checked package `--filter`, exact `--site`, and JSON
result mode. The order is `device -> deletion-storage -> retention -> member`, leaving the public
member portal until last during a first rollout, and the run stops on the first failure. Returned
site/deploy identities and HTTPS URLs are checked before they enter the redacted ledger.

The application imports no general Blob API and intentionally places no AG:NG corpus body, member
record, or provider credential in those cache seeds. This is not a zero-Blob-authority claim: the
pinned official Next adapter can read and write its current-deploy cache through Netlify Blobs at
runtime. The narrow uploader writes the 15 entries sequentially, so a network failure can leave a
partial provider-side Blob set. The CLI calls the provider cancellation endpoint directly,
deduplicates only an acknowledged cancellation, and preserves a rejected cancellation together
with the original failure so the outer build boundary can retry once. Neither local evidence nor
an attempted or acknowledged cancellation proves immediate Blob deletion, removal of the
provider-visible deploy record, or absence of provider billing. The exact breadth of the
provider-issued token and Netlify's remote storage, cleanup, retention, and serving behavior are
opaque. Evidence therefore proves the bytes and metadata presented by the checked local client,
not byte-for-byte remote persistence, atomicity, cleanup, or runtime isolation. After every deploy
or failed partial attempt, reconcile the provider API identities and deploy state, then test the
live HTTPS routes, security headers, redirects, Identity behavior, closed 404 surfaces, and
function capability boundaries before recording the unit as accepted.

The four stable application-environment surfaces are:

| Unit             | Stable production-channel surface                                                      |
| ---------------- | -------------------------------------------------------------------------------------- |
| Member           | `https://<member-site>.netlify.app/`, `/auth/callback`, and `/api/v1/*`                |
| Device           | `https://<device-site>.netlify.app/bridge/v1/*`                                        |
| Deletion/storage | Stable site origin with a closed 404 publish surface; scheduled Functions only         |
| Retention        | Stable site origin with a closed 404 publish surface; bounded scheduled Functions only |

A complete four-site rollout is four successful production deploys: 60 of the Free plan's shared
300 monthly credits before Function compute, requests, or bandwidth. Do not repeat a full rollout
casually.

The runner always prints reverse containment guidance. To review it without deploying:

```bash
pnpm cloud:netlify -- rollback-plan \
  --targets /private/tmp/agng-netlify-manual-targets.json \
  --target-inventory-sha256 <64-lowercase-hex>
```

Rollback order is `member -> retention -> deletion-storage -> device`. During a guarded rollout,
the runner prints the exact sealed baseline deploy ID for every affected site in that order; do not
substitute a newer deploy ID. The provider-free standalone command above remains generic and is not
a deployment authorization. Do not destructively down-migrate Supabase; stop intake and use
additive forward repair.

After the corrected member deploy is live, inspect the Netlify dashboard and require the Identity
Function to have exactly `identity_validate` and `identity_signup` subscriptions with no extras.
The function-free baseline seal cannot truthfully establish this later-deployed metadata, so this
remains a mandatory post-deploy acceptance gate rather than a pre-release seal claim.

Use current automatic OpenNext support; do not manually configure the legacy Runtime v4 adapter.
The exact current runtime package is a frozen supply-chain dependency, not a `[[plugins]]`
selection. No SPA catch-all may shadow Next.js or raw Function routes. The three function-only
sites publish a closed-by-default 404 surface. Preview and production must use disjoint schemas,
buckets, roles/credentials, object namespaces, jobs, and cleanup state.

The public and service routes are:

```text
/api/v1/*                         member site: browser/member gateway
/internal/v1/identity-deletions   member site: signed exact service command
/bridge/v1/*                      device site: signed device gateway
```

The deletion coordinator cannot access Netlify Identity. For its final Identity phase it signs a
30-second, exact-body Ed25519 command containing only the claim UUID and immutable Identity subject.
The member-site handler has only the public verification key and an exact delete method; it rejects
queries, redirects, stale/tampered commands, and oversized bodies. Replays are safe because exact
Identity deletion is already-absent idempotent. The private signing key must exist only on the
deletion/storage site.

Enable Identity only on the member site and verify it is disabled on the device, deletion/storage,
and retention sites before every preview or production promotion. The member site uses its two
Free-plan rate-limit rules for the browser gateway and exact internal deletion handler; the device
site uses its own rule. Scheduled account deletion and ordinary Storage cleanup use separate
entrypoints. Each is capped at three claims and a 24-second application deadline; ordinary cleanup
runs every five minutes while retention remains a separate bounded daily state-transition/enqueue
function. None is an AI worker. The ordinary cleanup bundle reads no Identity signing setting and
receives exact database-authorized keys only; it cannot list, infer, overwrite, or read objects.

The member gateway now creates the immutable subject mapping only during an authenticated,
Identity-confirmed, exact `GET /api/v1/session` whose verified token carries the exact `member`
role. It invokes the restricted `register_identity_subject` routine, which atomically creates a
`pending_owner_approval` member with the default zero quota, then resolves the exact subject again.
Other reads do not register, and invalid session methods are rejected before registration. Live
HTTPS proof of this fail-closed path remains a Stage 1 gate; it is not an implicit Identity-event
capability.

## Environment and secret placement

Values are always entered in local/provider secret controls without being printed. `.env.example`
files contain names and empty/safe placeholders only.
`apps/cloud-web/.env.example` is checked as the exact union of the four deploy-unit manifests; it
must not carry unused browser names or omit a site-scoped runtime capability.

### Browser-visible non-secrets

| Name                                  | Purpose                                                                          |
| ------------------------------------- | -------------------------------------------------------------------------------- |
| `PORTAL_RUNTIME_MODE`                 | Build-only `preview` or `production`; makes missing CSP origin fail closed       |
| `NEXT_PUBLIC_CLOUD_PORTAL_MODE`       | `netlify` in live deployment; deterministic mock is non-production only          |
| `NEXT_PUBLIC_CLOUD_PROTOCOL_ID`       | Safe contract version, currently `1.0.0`                                         |
| `NEXT_PUBLIC_CLOUD_REGISTRATION_MODE` | `invite_only` for controlled preview; `open` requires its later owner checkpoint |
| `NEXT_PUBLIC_SUPABASE_URL`            | Exact public project origin used for CSP and direct signed ingress only          |

Every live build requires an explicit registration mode. In `invite_only`, the public portal offers
no signup form or signup link; invitation acceptance and recovery continue through
`/auth/callback`. The browser Supabase origin must equal `CLOUD_SUPABASE_PROJECT_URL` whenever both
are present in the member build.

If a direct signed ingress implementation requires them, only the public Supabase project URL and
current publishable key may reach the browser. They grant no table/list/download authority.

The signed-ingress adapter and exact project-origin CSP are implemented, but no live Storage/CORS
acceptance has occurred. A live gate must still validate signed path, expiry, create-only/no-
overwrite behavior, content checks, capability-resurrection barrier, and CORS together. No secret
Storage key may reach the browser.

### Netlify site/server controls only

The exact required-name sets are checked in `apps/cloud-web/netlify/deploy-units.json`. Common safe
runtime metadata (`CLOUD_PORTAL_ENVIRONMENT`, `CLOUD_PORTAL_RUNTIME`, and
`CLOUD_PORTAL_BUILD_ID`) is entered independently on each site; it does not grant a capability.

| Site             | Site-scoped server values                                                                                                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Member           | `CLOUD_PORTAL_ORIGIN`, `CLOUD_DATABASE_URL_PORTAL_RUNTIME`, `CLOUD_SUPABASE_PROJECT_URL`, `CLOUD_SUPABASE_SECRET_KEY`, ingress/egress bucket names, `CLOUD_IDENTITY_DELETION_VERIFY_PUBLIC_KEY_SPKI_BASE64URL`                                                                                    |
| Device           | `CLOUD_DATABASE_URL_DEVICE_RUNTIME`, `CLOUD_SUPABASE_PROJECT_URL`, `CLOUD_SUPABASE_SECRET_KEY`, ingress/egress bucket names; code exposes only exact ingress read and create-only, read-back-verified egress methods                                                                              |
| Deletion/storage | `CLOUD_DATABASE_URL_DELETION_MAINTENANCE_RUNTIME`, dedicated `CLOUD_DATABASE_URL_OWNER_EXPORT_RUNTIME`, `CLOUD_SUPABASE_PROJECT_URL`, `CLOUD_SUPABASE_SECRET_KEY`, ingress/egress bucket names, `CLOUD_IDENTITY_DELETION_ENDPOINT`, `CLOUD_IDENTITY_DELETION_SIGNING_PRIVATE_KEY_PKCS8_BASE64URL` |
| Retention        | `CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME`, `CLOUD_SUPABASE_PROJECT_URL`                                                                                                                                                                                                                            |

Generate the dedicated Ed25519 keypair offline. Encode the private PKCS8 DER and public SPKI DER as
canonical unpadded base64url. Never place the private value on the member site; never place either
value in Git, TOML, build logs, chat, or screenshots. The endpoint must be the exact canonical
member URL ending `/internal/v1/identity-deletions`.

Netlify-supplied Identity configuration remains provider-managed and belongs only to the member
site. Any pairing/CSRF server value added by production composition must be unique per environment
and documented by name before live entry.

**Dated platform fact (2026-07-16):** Functions-only environment-variable scopes require Netlify
Pro. Free values cannot receive that scope restriction. The four-site split is therefore mandatory:
secrets must use the matching site's controls, stay absent from every other site and all TOML, and
pass build/bundle/source-map/output scans on every deploy. Any cross-site credential or secret found
in browser/deploy artifacts blocks release.

### Controlled migration environment only

| Name                            | Purpose                                                                                            |
| ------------------------------- | -------------------------------------------------------------------------------------------------- |
| `CLOUD_DEPLOYMENT_ENVIRONMENT`  | Exact `preview` or `production` namespace to materialize; never inferred                           |
| `CLOUD_SUPABASE_PROJECT_URL`    | Credential-free exact project origin used to bind and validate the controlled migration connection |
| `CLOUD_DATABASE_URL_MIGRATIONS` | Bound direct/session controlled migration connection; absent from ordinary runtime                 |

### Local owner secret/non-secret configuration

| Name                                                                       | Location/meaning                                      |
| -------------------------------------------------------------------------- | ----------------------------------------------------- |
| Existing `OPENAI_API_KEY`, Dropbox, auth/encryption, local DB/Redis values | Existing ignored local environment/server stores only |
| `CLOUD_BRIDGE_ENABLED`                                                     | Local safe default `false`                            |
| `CLOUD_BRIDGE_ENDPOINT`                                                    | Generated public HTTPS endpoint; non-secret           |
| `CLOUD_BRIDGE_ALLOW_INSECURE_LOOPBACK_HTTP`                                | `false`; never enable in production                   |
| `CLOUD_BRIDGE_DOWNLOAD_ORIGIN`                                             | Exact member HTTPS origin; non-secret                 |
| `CLOUD_BRIDGE_DEVICE_ID`                                                   | Opaque paired device UUID; non-secret                 |
| `CLOUD_BRIDGE_OWNER_TENANT_ID`                                             | Server-derived local owner tenant UUID; non-secret    |
| `CLOUD_BRIDGE_LOCAL_DISPLAY_IDENTITY`                                      | Exact controlled pairer email; local ceremony only    |
| `CLOUD_BRIDGE_KEYCHAIN_SERVICE`                                            | Keychain service label; no key value                  |
| `CLOUD_BRIDGE_PROTOCOL_VERSION`                                            | Contract identity                                     |
| Bridge Ed25519 private key                                                 | macOS Keychain only, never `.env`                     |

Resolve the local tenant UUID from the normalized local owner email before setting
`CLOUD_BRIDGE_OWNER_TENANT_ID`:

```bash
pnpm cloud:owner-tenant --email '<local-owner-email>'
```

This command loads the ignored root `.env`, performs only a read, requires exactly one matching
owner membership, and writes only the tenant UUID to standard output. Do not substitute a cloud
member UUID or a manually copied database value.

The local bridge never receives a Supabase database password or secret API key. Netlify/Supabase
never receive local OpenAI, Dropbox, token-encryption, owner-session, local database, Redis, or
bridge private-key values.

## Identity preview acceptance

Keep registration Invite-only and global processing paused. Real Identity acceptance must occur on
an HTTPS deploy preview, not only under `netlify dev`:

1. invite two controlled test identities;
2. test confirmation, login, logout, refresh, recovery, and callback processing;
3. verify every protected function calls current server-side Identity verification;
4. prove pending accounts receive no upload/compute/provider allowance;
5. approve one account from local Cloud Control and verify current-status behavior;
6. suspend it and prove a previously issued token is blocked;
7. prove member A cannot enumerate/infer/read/mutate/download member B;
8. prove no general owner/admin route exists in deployed output;
9. verify security headers and `private, no-store` on user-specific responses.

Preview has zero provider allowance and cannot share production credentials, schema, buckets,
objects, jobs, or cleanup state.

## Production and registration gates

After preview, RLS, Storage, pairing, provider-free relay, deletion, and cost gates pass, the owner
may approve one production deploy. Initial production remains Invite-only and allowlisted during
burn-in. Switching Identity registration to Open is a separate owner checkpoint. Before that switch,
the implemented exact-session onboarding path must be proved over live HTTPS to create one immutable
subject mapping in `pending_owner_approval` with the atomic default zero quota and therefore zero
upload/compute/provider allowance. The Identity event itself does not create or authorize that
record.

No production URL or public processing is recorded until those actions actually pass.

## Application rollback and containment

1. Locally stop claiming new cloud work and set cloud intake maintenance/read-only.
2. Disable new Identity registration/invites if abuse is suspected.
3. Revoke the bridge device if the key may be compromised.
4. Rotate affected Netlify/Supabase credentials through provider controls.
5. Treat site-level environment deletion as future-deploy configuration only. It does not revoke a
   credential snapshot embedded in an already-published Function deploy. Supersede the publish
   with the versioned function-free safe baseline; permanently delete a vulnerable atomic deploy
   only with exact irreversible authorization; then require provider-record absence and direct 404
   probes of every old Function permalink.
6. Roll back the portal only to a deploy compatible with the current cloud schema and never to a
   recorded vulnerable deploy. Rehearse baseline → harmless successor → provider restore before
   restoring privileged bindings.
7. Use additive/expand-contract cloud migrations and forward repair; do not destructively
   down-migrate user data to match an old UI.
8. Preserve result access, export, and deletion where safe.
9. Disable/unpair the bridge without touching the completed local owner app/data.
10. Reconcile external Storage/provider identities before any local database restore.

Free Supabase has no automatic backups. Before an irreversible cloud migration, create a supported
manual logical backup/export and record a checksum within Free-plan capability. Never place the
backup in Git or a public/cloud-synced folder.

## Dated official references

Verified on 2026-07-16; recheck at each provider checkpoint:

- [Next.js on Netlify](https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/)
- [Netlify environment variables](https://docs.netlify.com/build/environment-variables/overview/)
- [Identity overview](https://docs.netlify.com/manage/security/secure-access-to-sites/identity/overview/)
- [Identity in Functions](https://docs.netlify.com/manage/security/secure-access-to-sites/identity/use-identity-in-functions/)
- [Netlify rate limiting](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/)
- [Netlify credit-based plans](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/)
- [Netlify CLI deploy](https://cli.netlify.com/commands/deploy/)
- [Supabase database connections](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase Data API security](https://supabase.com/docs/guides/api/securing-your-api)
- [Supabase private buckets](https://supabase.com/docs/guides/storage/buckets/fundamentals)
- [Supabase signed upload URL](https://supabase.com/docs/reference/javascript/file-buckets-createsigneduploadurl)
- [Supabase pricing](https://supabase.com/pricing)
