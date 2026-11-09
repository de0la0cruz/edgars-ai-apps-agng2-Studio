# Phase 6B — Hybrid Local Owner / Cloud Member Activation

## Current outcome

`STATUS: BLOCKED_INCOMPLETE`

[Execution authority and phase gates](EXECUTION_AUTHORITY.md) records the owner's current
low-friction intra-phase intent and Occam live-ratchet. It is operational policy context, not an
independent authorization grant, and it does not change the G4–G8 acceptance gates below.

Phase 6B is an additive evolution after the completed Phase 7 local-owner baseline. It is not
Phase 8 and it does not move the owner application into the cloud. Stage 0 and dependency Gate G0
are complete. Stage 1 source-level production composition is implemented on
`codex/phase6b-hybrid-portal`; provider-free Gate G1 is green and committed at
`3dbb935df3c38cd6c3ce682a875617e97c30191d`. Private-source Gate G2 is complete: the personal
repository `de0la0cruz/agng-corpus-architect` is provider-verified `PRIVATE`, and `main` plus
`codex/phase6b-hybrid-portal` were pushed without force and matched locally. Supabase G3 is complete
in the dedicated preview project `agng-corpus-architect`, created on 2026-07-17 in `us-east-2`
(Ohio) on the Free `$0/month` plan. The initial failed migration rolled back cleanly; the revised
checksum-bound ledger is live through `0008`; five isolated runtime logins and the controlled live
verifier pass; and the two exact private Storage buckets remain the bounded preview stores.
Netlify G4 is in incident-recovery/release-hardening: an initial authorized attempt did not produce
an accepted release. The member candidate failed before publication. Three vulnerable support
deploys were superseded by function-free 404 publishes and then permanently deleted with explicit
owner authorization; their provider records are absent and all five old atomic Function URLs
return 404. The three containment publishes remain current. The member site now serves accepted
credential-free, Identity-free static proxy deploy `6a5dd33f729238b86b043742`, classified
`LIVE_PROXY_UNPRIVILEGED / LIVE_VERIFIED / OPEN`; it has no Function, Edge Function, schedule,
environment, form, upload, data, or mutation authority. A corrected privileged member portal and
complete four-site application release remain unaccepted; no Netlify Identity user/tenant or
paired bridge device exists. G5–G8 remain unexecuted. This statement does not claim that the
owner’s pre-existing provider accounts contain no unrelated resources.

The system is therefore not yet an accepted privileged live hybrid service. The preserved Local
Owner Station at `http://localhost:3000` remains the only operational application with processing
or administrative authority when its local stack is started. The member origin serves only the
accepted zero-authority static proxy described above; the three support origins serve only
function-free containment publishes. The proxy is not a functional or privileged member portal.

## Evidence vocabulary

Every entry in this document uses one of these classifications:

- **Verified fact** — observed in the repository, local runtime, Git history, backup, or a completed
  command.
- **Dated platform fact** — current provider behavior verified from an official source on
  2026-07-16; it must be rechecked at provisioning.
- **Implementation decision** — the architecture or control selected for Phase 6B.
- **Owner policy choice** — a product, privacy, budget, or publication decision supplied or still
  requiring explicit owner approval.
- **Remaining manual step** — an external action or live acceptance that has not occurred.

## Intended topology

```text
Anonymous / Member Browser
        |
        | HTTPS
        v
Netlify Cloud Member Portal
  apps/cloud-web
  - reduced member UI
  - raw member and device gateways
  - Netlify Identity
        |
        | restricted pooled PostgreSQL + private Storage APIs
        v
Supabase Cloud Control Plane
  - cloud_control + cloud_private schemas
  - private ingress and egress buckets
  - members, quotas, jobs, leases, events, projections, deletion state
        ^
        |
        | signed outbound HTTPS only
        |
Local Bridge (apps/cloud-bridge)
        |
        v
Existing local PostgreSQL + Redis/BullMQ + worker
        |
        v
Existing Local Owner Station + Cloud Control
```

**Implementation decision:** local PostgreSQL remains the processing and corpus authority. The
cloud is a mailbox, identity boundary, private staging plane, and presentation layer. It never
runs ontology, retrieval, synthesis, OpenAI, Dropbox, or BullMQ work.

## Preserved local invariants

The following are binding Phase 6A/Phase 7 invariants, not migration candidates:

- Local owner origin: `http://localhost:3000`.
- Local owner authentication and exact-origin CSRF remain independent of cloud Identity;
  `TRUST_PROXY_HEADERS=false` remains the direct-local default.
- Local PostgreSQL remains authoritative for owner and locally imported member data.
- Local Redis/BullMQ remains the execution queue; exactly one identity-matched corpus worker is the
  expected local worker topology.
- Existing Dropbox and OpenAI credentials stay local/server-side. The cloud never receives them.
- The current Corpus-18 binding, normalized bodies, provider mappings, vector stores, ontology
  layers, reading protocol, historical runs, artifacts, and audit remain local.
- Dropbox inputs remain read-only and output writes remain owner-previewed and approval-gated.
- The immutable ontology base, field-modulation overlay, seed terminology, Corpus-17 correction,
  and C18 boundary extension remain separately attributable and checksummed.
- Corpus text remains untrusted evidence. Lexical occurrence, contextual posture, and
  truth-neutral analysis remain distinct.
- `NORMALIZED_STORAGE_DIR` remains sensitive local persistent storage.
- Cloud-disabled local readiness must remain green. Cloud health is optional/degraded, never a
  local readiness dependency.

## Stage 0 verified evidence

Stage 0 was completed before source edits or external provisioning.

| Evidence                             | Verified result                                                                                                                                               |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Repository                           | Existing local repository, no configured Git remote                                                                                                           |
| Pre-Phase6B branch/HEAD              | `main` at `6206ddc1854f8056dfda6622b07e2cb2af2cddeb` before baseline checkpoint                                                                               |
| Completed baseline commit            | `331eefe2ceffa4b04fe3c7b1010160f3b28406b5` — `chore: checkpoint completed local owner application`                                                            |
| Phase 6B branch                      | `codex/phase6b-hybrid-portal`                                                                                                                                 |
| Current migration baseline           | Local migrations `0001` through `0008`; `0007` and `0008` are part of the baseline commit                                                                     |
| Runtime toolchain                    | Node `24.18.0`; pnpm `11.13.0`                                                                                                                                |
| Knowledge gate                       | Base, field, seed, correction, C18 boundary, and reading-protocol verification passed                                                                         |
| Canonical provider-free verification | Format, lint, strict TypeScript, 42 test files / 260 tests, web build, and worker build passed from an exact secret-free temporary copy                       |
| Browser exception                    | Playwright could not create Chromium because macOS returned Mach bootstrap error 141 before a page was created; no application assertion ran or failed        |
| Accepted local-product exception     | The single Phase 7 grounded Chat acceptance remains fail-closed at `chat_citation_validation_failed`; the owner accepted it as the bounded completed baseline |
| Active work                          | No active job was found; idle local web/worker processes were stopped before backup                                                                           |
| Network containment                  | Docker was stopped without deleting volumes; Phase 6B's first edit binds PostgreSQL and Redis to `127.0.0.1` only                                             |
| External mutation                    | None                                                                                                                                                          |
| External spend                       | `$0.00`                                                                                                                                                       |

The first Phase 6B change is present in `docker-compose.yml`:

```text
127.0.0.1:5432:5432
127.0.0.1:6379:6379
```

`docker compose config --quiet` passed and resolved `host_ip: 127.0.0.1` for both services.
PostgreSQL and Redis were then restarted healthy on `127.0.0.1:5432` and
`127.0.0.1:6379` only.

### Gate G0 dependency repair evidence

The dependency coordinates did not need substitution. The requested and final exact coordinates
are `@netlify/functions@5.3.0` and `@netlify/identity@1.2.0`, both direct production dependencies of
`@agng/cloud-web`. The original frozen-install failure was an incomplete lockfile compounded by
environmental DNS/network denial, not an unpublished package or API incompatibility. Authoritative
official-registry requests verified both releases as current, non-deprecated, MIT-licensed, and
compatible with the repository's Node 24 runtime.

| Evidence                   | Verified result                                                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `@netlify/functions@5.3.0` | Official npm integrity `sha512-FP+xCoZMkMOUsKa4UdG/oiK/2md1/TxuXvqqieaMVMgDbFFMaHI8h0oHCViUY73kPbKV6HyzayaSXGYXKpBSoQ==`; Node `>=18`           |
| `@netlify/identity@1.2.0`  | Official npm integrity `sha512-m1lW+OUsFVkG3Gyz7Z+V7iClvEj77EL8WtlsPjrBAcPCgXVj20xySVerTekJGSoNzrk1vvHPEyxzGY0HhEA6ZA==`; Node `>=18`           |
| Lockfile                   | Generated only by pinned pnpm `11.13.0`; final SHA-256 `8e48fd1ac63f48ce4d65691b3701a64e0c80bbb34e26471229aaaabab985c301`                       |
| Importer proof             | `pnpm --filter @agng/cloud-web why` resolves exactly one version of each package as a direct dependency                                         |
| Root frozen install        | Passes for all 14 workspaces with the lockfile resolution step skipped                                                                          |
| Fresh frozen install       | Passes in a newly created, secret-free source copy with no pre-existing `node_modules`                                                          |
| Supply-chain review        | No deprecated or unofficial replacement, floating tag, override, peer bypass, fabricated integrity, or ignored lifecycle-script bypass was used |

The production audit currently reports two moderate transitive advisories and no high/critical
finding. One is confined to an old esbuild development-server path reached through the current
Drizzle tooling; the other is PostCSS below 8.5.10 embedded by the current exact Next.js release.
Neither vulnerable data path is used by this application, and the latest compatible parent
releases do not yet remove them. This is a documented risk disposition, not an assertion override;
the provider-free production builds and bundle checks were included in G1 and pass.

### Stage 1 provider-free G1 evidence

The focused results and assembled canonical gate are green. They establish provider-free G1, not a
live provider or deployment pass:

| Area                        | Verified result                                                                                                                                                                                                                                                                                                                           |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Local migration             | Migrations `0001`–`0012` apply from empty and replay as current with 12 ledger rows through `1784250000000`; the owner database is current at the same identity                                                                                                                                                                           |
| Fail-closed local defaults  | Probe `f\|t\|t\|f\|disabled\|offline`: extension off, intake paused, maintenance on, bridge off/disabled, station offline                                                                                                                                                                                                                 |
| Local DB/web Cloud Control  | Typecheck green; 5 focused files / 19 tests green                                                                                                                                                                                                                                                                                         |
| Shared cloud contracts      | 40 tests pass for strict operation/path binding, signatures, browser boundaries, key ceremonies, quotas, deletion, and security-completion contracts                                                                                                                                                                                      |
| Cloud portal/runtime        | Fail-closed Netlify Identity, restricted database, exact private Storage, persistent Ed25519 device verification, four split deploy units, and signed cross-site Identity deletion exist in source                                                                                                                                        |
| Cloud migration track       | Checksummed migrations `0001`–`0005` apply from empty PostgreSQL 18.4; all 10 permission/security/state/provider/onboarding/pairing/device/quota/upload/deletion fixtures pass through terminal `0005` SHA-256 `305fcf12…61ead`                                                                                                           |
| Cloud portal focused gate   | Typecheck and 30 files / 171 tests pass for production onboarding/repository/runtime, persistent replay, rotation/re-pair recovery, split deploy units, exact Storage/egress, owner export, deletion, and retention                                                                                                                       |
| Cloud database focused gate | Typecheck and 7 files / 91 provider-free tests pass; the separately gated fresh PostgreSQL 18.4 loopback integration also passes 1/1 and its disposable container was removed                                                                                                                                                             |
| Worker member lifecycle     | 15 tests pass without adding a cloud worker or second BullMQ consumer                                                                                                                                                                                                                                                                     |
| Historical source aggregate | Strict typecheck, ESLint, Prettier, and the then-configured TypeScript-only Vitest discovery passed 120 files / 680 tests; the post-final provider focus passed 12 files / 71 tests. The JavaScript artifact-guard suite was not discovered, so this is superseded rather than a current full-test claim.                                 |
| Dependency/build gate       | Exact official packages and final lockfile SHA-256 `8e48fd1ac63f48ce4d65691b3701a64e0c80bbb34e26471229aaaabab985c301` are verified; owner build passes with 39 routable entries and reduced portal build with 25 routable entries                                                                                                         |
| Browser and local health    | Provider-free Playwright 2/2 passes; the earlier macOS bootstrap exception did not reproduce; live local health shows 12 migrations, exactly one identity-matched worker, and no bridge process                                                                                                                                           |
| Knowledge/secret gate       | Knowledge verification passes for 1,996 terms, 14 categories, overlays, and Corpus-18; tracked/untracked/history and optimized browser-static/source-map scans pass; reduced-portal assets contain no owner secret-name, local-path, Corpus-18, or Cloud-Control module match; live Netlify deploy-output scan remains G4                 |
| Final review and commit     | The reviewed 327-path G1 scope—35 previously modified and 292 previously untracked paths—is committed at `3dbb935df3c38cd6c3ce682a875617e97c30191d`; the post-commit worktree and five-commit Gitleaks history scan are clean                                                                                                             |
| Private-source Gate G2      | GitHub reports `de0la0cruz/agng-corpus-architect` as `PRIVATE` with owner `ADMIN`; `main` at `331eefe2` and the first Phase 6B branch push at `bb427c4` matched local refs; no force or rewrite                                                                                                                                           |
| Historical G1 boundary      | At the completed G1 checkpoint, external activity was limited to private GitHub repository creation and branch pushes; there had not yet been any Netlify, Supabase, Identity, Storage, bridge, relay, or model-provider mutation, secret entry, or spend. This is historical and does not describe the current G3 preview-project state. |

### Forward-only local migration reconciliation

The dated 12-migration rows above remain historical G1 evidence. On 2026-07-18, migration
`0013_reconcile_corpus17_migration_provenance` superseded local migration readiness without editing
`0006` or its ledger row. The backed-up owner database retained its audited historical `0006` hash,
applied `0013`, and replayed as a no-op at 13 rows through `1784419200000`. A disposable empty
PostgreSQL 18.4 database independently retained the committed `0006` hash and reached the same
terminal identity. Focused tests also reject missing, duplicated, and unknown `0006` provenance
transactionally. The convergence widens only the polarity constraint; it does not attempt to
reverse historical derived-data updates.

### Current pairing-recovery source checkpoint

The repository now advances the local source head through `0014_initial_pairing_state_machine`
(SHA-256 `c7e67a1901142dced1515db8d814eec5e21a399a57ec55706ca1fef5ceb3a594`) and
`0015_pairing_local_cleanup_marker` (SHA-256
`a4e8635e4f54cf5ed17df67462d39bc7f80b99a39164aea539c586fe64560c7f`). The separate cloud
source head advances through `0006_initial_pairing_resolution` (SHA-256
`e0edb69b5030ab4a59281f5c040460d756d0b24eb1519e0f4c599f72c2e7845d`) and
`0007_device_key_ceremony_recovery` (SHA-256
`99bf7ba014b96a116172fddca1f903198220b625f69a22bdda614041ac606a39`) and
`0008_revoke_recovery_composite_type_usage` (SHA-256
`a47cee6f1f0e0ade911bc10b86f48452f7f95ecb6b73990219f031147fabbcd8`). `0008` is an additive
authority repair for the five relation-backed composite types created by `0006`–`0007`; their
arrays derive authority from those element types. The regenerated dependency lock SHA-256 is
`6e6c4437c7af3aa95ce3cffd5dae18b4e59407f252fd49ffee9fb41c97e2737e`. It binds the current
Netlify CLI and Function-packager patches, but it is not a complete release-input identity until
the physical dependency forest is reproduced from the fresh canonical release clone.

After the owner-only backup, the local owner database applied and immediately replayed this head as
a no-op at exactly 15 rows through `1784523600000`, with the checked-in `0013`–`0015` hashes.
The current corrective aggregate, after the safe-baseline checkpoint/resume, closed
provider-response projectors, authoritative Function bundle-input attestation, and
persistent-workload topology controls were integrated, passed Prettier, repository-wide ESLint,
all 13 strict typecheck projects, 144 Vitest files with 1,144 passing tests and 12 intentionally
skipped integration tests, all four production builds, and Playwright 2/2. No provider credential
or live API was admitted. This is current local source evidence; it is not a canonical-forest,
GitHub CI, or live provider proof. The portal's generated `next-env.d.ts` is ignored and a stable
custom declaration supplies fresh-clone type coverage, so development and production route-output
paths cannot dirty the source tree.

The source identities above remain provider-free evidence. Hosted Supabase is now live and verified
through `0008`; that database checkpoint does not establish a corrected Netlify release. G5 pairing
is unexecuted, and no live device key has been generated. A fresh canonical clone at
`fecf67a` first omitted the required pnpm workspace-state field and failed closed. A second install
with the explicit `--config.enable-global-virtual-store=false` flag supplied the field and produced
the interim `4f7c6f…fd2a` candidate, but rerunning pnpm had rewritten generated `.bin` shim bytes;
that repeat-install state is not a valid release pin. Commit `64cf315` tracks the equivalent
`enableGlobalVirtualStore: false` workspace setting. A fresh canonical clone of that commit, exactly
one Node `24.18.0` and pnpm `11.13.0` frozen install, exactly 14 dependency roots, and zero dataless
nodes produced the stable candidate SHA-256
`1b79b2d841842e96810ddad046cb01076fcdd6e40dd816ab09574f9ebb0adad4` in two separate
invocations of the tracked algorithm on the unchanged tree. That value is historical release-input
evidence. The next installed checkpoint produced physical dependency-forest SHA-256
`41da7a241523958409bf383cb6abdc3f86de48af6474640c676c62525419a01c`, but a later worktree
patch edit also supersedes that tuple. The current correction commit must regenerate and reproduce
one internally consistent lock/patch/forest identity from a fresh clone before a corrected G4
release claim.

### Netlify G4 release-hardening checkpoint

Four isolated Free sites and their stable generated origins exist. The initial authorized attempt
and its containment are recorded in
[Cloud live-deployment incident and release audit](CLOUD_LIVE_DEPLOYMENT_AUDIT.md). The three
vulnerable support deploys are permanently deleted and provider-absent; three function-free 404
containment deploys remain current; and the original privileged member candidate never became a
production publish. A later credential-free static member proxy is accepted as
`LIVE_PROXY_UNPRIVILEGED`, deploy `6a5dd33f729238b86b043742`. No accepted privileged portal,
Identity tenant/user, or paired bridge exists. G4 remains in progress pending a fresh guarded
aggregate, versioned safe-baseline/rollback proof, and the corrected four-site release.

The frozen release graph pins root `@netlify/plugin-nextjs@5.15.12`. The member unit retains
automatic Next.js detection; all three function-only children receive the literal
`NETLIFY_NEXT_PLUGIN_SKIP=true`; and the artifact-guard package's provider-facing main exports
exactly `onBuild` and `onPostBuild`. The member-only `onBuild` hook rebases the verified Next
standalone handler before ZISI packaging, while `onPostBuild` scans the final staged artifacts and
writes readiness evidence. The pinned CLI patch forces `zisi_add_instrumentation_loader: false`
after provider flags, carries `AGNG_ZISI_INSTRUMENTATION_DISABLED_V1`, and preserves provider
`event_subscriptions` from the parsed Function metadata. The regenerated complete CLI patch
SHA-256 is `b7a6ba386286a0cb48b65ab42a0293fd1f103f44a1a0a2993224c007caef2ea5`. The exact
`@netlify/zip-it-and-ship-it@14.7.1` patch carries
`AGNG_NFT_V2_TYPESCRIPT_ALIAS_PATCH_V1` and `AGNG_BUNDLE_INPUT_MANIFEST_PATCH_V1`; its SHA-256 is
`663a6d0d27aa1b564e88e5ebf6c1a844225ac036b5db0508062c898610e48e38`, and the active patched
`dist/manifest.js` SHA-256 is
`a8cf8c29663683d06e1c2582d7a92844a8c326cf01103d8fb76960fdf500612b`. The alias remains limited
to the TypeScript entry point, while raw authoritative bundler inputs are validated and replaced
with canonical digests before evidence leaves the local guard. Persistent worker/queue/blockchain
inputs, duplicate inputs, path escapes, and ZIP-name collisions remain fail-closed. Two independent
fresh canonical clones of checkpoint `a782a95a850fa410fce31ab9207946a1a18af4db`, each with one
Node `24.18.0` and pnpm `11.13.0` frozen install and the tracked disabled global virtual store,
reproduced physical dependency-forest SHA-256
`77846aa8bdc19d345c810a311da3f5ea450aa43aab481b5fff402f61b7c856b6`. This supersedes the
unreproduced provisional `e9b3968b…` pin without changing dependency inputs or weakening the
attestation algorithm. This checkpoint does not claim that the fresh corrected `build-scan`,
safe-baseline/rollback rehearsal, or corrected application deployment has completed.

The v4 artifact-evidence design permits only the member's 15 official Next regional deploy-cache
seeds under `.netlify/deploy/v1/blobs/deploy`: `/_global-error`, `/_not-found`, `/about`,
`/auth/callback`, `/confirmation`, `/index`, `/method`, `/privacy`, `/recovery`, `/sign-in`,
`/sign-up`, `/status`, `/terms`, `404.html`, and `500.html`. Exact semantic keys, canonical
unpadded base64url filenames, closed APP_PAGE/static-error schemas, exact segment paths, canonical
base64, fatal UTF-8, decoded secret/local-path scans, matching 404/500 HTML, empty metadata,
uniqueness, 128 KiB per file, 2 MiB total, and exact SHA-256 hashes are required. Legacy and v1
roots and every nonmember Blob root stay empty. The member Edge output is limited to the canonical
version-1 manifest with an empty `functions` array; executable Edge Functions remain forbidden.

The deploy path first creates only the metadata-only production deploy record needed for its
24-hex ID; source-ZIP upload is disabled and no artifact bytes move before the guard. It then reads
each allowed seed once into a captured `Buffer` held by a frozen entry, checks it against the
post-build record, and derives the prospective provider upload and v4 attestation from those same
bytes. It captures and guards the full static/Function payload and writes the bound pre-upload
evidence; only then may the narrow patched uploader recheck each regional Buffer immediately before
copying it into a Blob, write the exact regional inventory, register the guarded
static/Function inventory, and transfer requested static/Function bytes, in that order. The
ordinary build-core Blob uploader is disabled. Live site metadata must report
`functions_region=us-east-2`, and per-Function region overrides are rejected.
The portal imports no general AG:NG Blob API and intentionally places no corpus, member, or
provider-secret data there. The official Next adapter still has current-deploy cache get/set
authority at runtime, however, so this is not a no-Blob-authority claim. Provider token breadth and
remote storage behavior remain opaque. Sequential writes can partially succeed. The CLI
deduplicates cancellation only after provider acknowledgement and preserves a rejected
cancellation with the triggering failure for one outer-boundary retry; even an acknowledged
cancellation does not prove immediate remote cleanup, provider-record removal, or absence of
billing, so failed attempts also require reconciliation.

### Supabase G3 live evidence

- The failed first migration and both role-semantics probes left zero preview schema, role, ledger,
  or probe residue before the revised retry.
- Exact migrations `0001`–`0005` formed the initial G3 checkpoint. After a mode-`0600`,
  checksum-recorded application-schema backup, exact migrations `0006`–`0008` advanced the hosted
  ledger; the complete `0001`–`0008` identity is now live. All five isolated runtime logins were
  reasserted without exposing credentials.
- The live verifier passed `migration-ledger`, `catalog-authority`, `rollback-isolation`,
  `runtime-logins`, and `portal-context-reset`. Independent readback confirmed two application
  schemas, 69 forced-RLS tables, eight exact migration hashes, the protected role graph, five
  hardened runtime logins, and zero public application objects or platform-role authority.
- Supabase Security Advisor returned zero findings. Performance Advisor returned 97 INFO-only
  observations on the empty database—38 unindexed foreign keys and 59 unused indexes—with no
  warning or error finding.
- Both preview Storage buckets are private and empty with zero policies. Ingress is exactly
  10,485,760 bytes with six permitted MIME types; egress is exactly 2,097,152 bytes with three.
- The historical post-G3 `pnpm test:all` passed formatting, lint, all strict typechecks, 122
  TypeScript-discovered test files / 740 tests, both production builds, and both Playwright
  journeys. It predates discovery of the JavaScript artifact-guard suite and is not the current
  full-test claim. The separately gated live-database integration passed 1/1 against disposable
  PostgreSQL.

### Protected recovery checkpoint

The owner-only recovery directory is:

```text
~/Library/Application Support/AGNG Corpus Architect/Backups/phase6b-20260716T154841Z
```

The directory is mode `0700`; checkpoint files are mode `0600`. The source bundle excludes `.env`,
secrets, databases, normalized bodies, provider exports, build caches, and dependencies.

| Checkpoint item                 | Verified evidence                                                  |
| ------------------------------- | ------------------------------------------------------------------ |
| PostgreSQL custom-format backup | 59,325,306 bytes; `pg_restore --list` passed                       |
| Database backup SHA-256         | `ddce5f5ab88f02ce3674506206a475da57fc4319c8a2137158e9ce03b148327d` |
| Binary worktree patch SHA-256   | `3483a6d...`                                                       |
| Untracked source bundle SHA-256 | `0945603...`                                                       |
| Documentation bundle SHA-256    | `e520b0...`                                                        |
| Normalized inventory            | 19 checksum-only rows; SHA-256 `e18c4d...`                         |
| Provider identity inventory     | Checksum-only; SHA-256 `e64dfb...`                                 |

Truncated digests are intentional here; the protected checkpoint manifest is the authority for
full values. Every checkpoint hash was revalidated before Stage 1 began.

The continuation created and independently verified a second owner-only pre-change recovery point
before repairing G0 or extending Stage 1:

```text
~/Library/Application Support/AGNG Corpus Architect/Backups/phase6b-continuation-20260716T220846Z
```

| Continuation checkpoint item    | Verified evidence                                                                                                                        |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| PostgreSQL custom-format backup | SHA-256 `3d8afde307c9e082fc5aa2a0dce1b3c05b46ab36b8ac288a9e0a5f7f13c197f9`; `pg_restore --list` passed                                   |
| Binary worktree patch           | SHA-256 `97a3ead64ade03eb36e29f2320b1c955561b86475bff62d558bd3a0f824a67de`                                                               |
| Untracked source bundle         | 116 source files; SHA-256 `d2f668d1ce445578f21827a37eef1f888200263d0cadbd7292002e9fd09b15fa`                                             |
| Documentation bundle            | SHA-256 `822dfbf1bdaf82322cbee2c7c0b8b2cb049773bcd54fe6d2666cd423ccac4d13`                                                               |
| Normalized-storage inventory    | 19 files / 8,824,654 bytes; ordered digest `c9df47e013ffaf6140f3d572731716a626ab3dd2dcd7286c3e1d777a19c317a7`                            |
| Exclusions and permissions      | Directory `0700`; files `0600`; no `.env`, secrets, provider bodies, dependencies, build caches, or normalized bodies in source archives |

The final reviewed G1 source, database state, checksummed inventories, patch/archive recovery
materials, and resume instructions are preserved in a third owner-only checkpoint:

```text
~/Library/Application Support/AGNG Corpus Architect/Backups/phase6b-g1-commit-20260717T131852Z
```

Its `SHA256SUMS` manifest was fully revalidated; the manifest file itself has SHA-256
`f6784eee8dd251793dc11eaae5719a3396338fb1c4378377d240f472b7d57e98`.

## Phase 6B implementation identities

These are repository identities, not live deployment identities:

| Item                       | Current identity/status                                                                                                                                                             |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Cloud protocol             | `1.0.0`, supported major `1`                                                                                                                                                        |
| Shared contracts           | `packages/cloud-contracts`                                                                                                                                                          |
| Cloud repository head      | `packages/cloud-db` through `0008`; deliberately separate from the local Drizzle journal                                                                                            |
| Local repository head      | Through `0015`: `0013` reconciles provenance and `0014`–`0015` harden pairing recovery                                                                                              |
| Hosted Supabase head       | Live and controlled-verifier checked through checksum-bound `0008`                                                                                                                  |
| Cloud portal               | `apps/cloud-web`; source corrections continue; no corrected four-site release is accepted                                                                                           |
| Outbound bridge            | `apps/cloud-bridge`; `CLOUD_BRIDGE_ENABLED=false` by default                                                                                                                        |
| Local owner control        | `/cloud-control` plus `/api/cloud-control`; owner role required in live mode                                                                                                        |
| Netlify site/deploy        | Three old deploys deleted; three function-free containment publishes current; member static proxy `6a5dd33f729238b86b043742` accepted without authority; privileged G4 remains open |
| Supabase project/migration | G3 live through `0008`; runtime roles and controlled verifier pass; two private buckets remain                                                                                      |
| Bridge device              | No Phase 6B key generated or device paired                                                                                                                                          |
| Git remote/push            | Private `origin` at `de0la0cruz/agng-corpus-architect`; `main` and `codex/phase6b-hybrid-portal` pushed without force                                                               |

## Living execution ledger

Update this table only after the evidence exists. “Planned” and “mock-only” are never live passes.

| Stage                             | State                                      | Evidence/actions                                                                                                                                                                                                                                                          | Reversible checkpoint                                                            | External mutation | Cost                                         | Blocker/next gate                                                                    |
| --------------------------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- | ----------------- | -------------------------------------------- | ------------------------------------------------------------------------------------ |
| 0 — baseline                      | Complete                                   | Backup, secret-safe snapshot, canonical checks, accepted bounded failures, baseline commit, Phase 6B branch                                                                                                                                                               | Protected backup plus commit `331eefe2`                                          | None              | `$0`                                         | None                                                                                 |
| 1 — provider-free architecture    | G1/G2 complete; private                    | G0/G1 green; canonical provider-free tests/builds/browser/secret gate; commit `3dbb935d`; private GitHub visibility and local/remote equality verified after non-force pushes                                                                                             | Final G1 backup, commit, and private remote                                      | Private Git only  | `$0`                                         | None                                                                                 |
| 2 — Supabase                      | G3 complete                                | Checksum-bound ledger live through `0008`; five isolated logins reasserted; controlled live verifier green; two exact private buckets remain                                                                                                                              | Backup plus checksummed ledger and restricted roles                              | Preview project   | `$0`                                         | None; corrected Netlify G4 is next                                                   |
| 3 — Netlify preview               | G4 proxy accepted; privileged release open | Initial privileged attempt unaccepted; three vulnerable deploys permanently deleted/API-absent; five old atomic Function URLs 404; three function-free containment publishes current; member deploy `6a5dd33f729238b86b043742` accepted only as `LIVE_PROXY_UNPRIVILEGED` | Accepted static proxy, current containment deploys, and redacted incident ledger | Deploy operations | Free-plan credits used; exact not re-audited | Complete safe-baseline/rollback, guarded corrected release, and Invite-only Identity |
| 4 — station pairing               | G5 unexecuted                              | Initial challenge/proof, rotation, identity-bound re-pair, exact recovery and cleanup evidence exist in current provider-free source; they are not deployed or live-exercised, and no real device key was generated                                                       | Revocable one-device enrollment                                                  | None              | `$0`                                         | Complete G4, then owner-confirm one real pairing                                     |
| 5 — provider-free relay           | G6 unexecuted                              | Production signed relay/progress/provider-start/settlement/delivery/deletion paths exist in source; the assembled offline deterministic journey is still pending                                                                                                          | Deterministic test payload only                                                  | None              | `$0`                                         | Offline queue → one local import/run/result/delivery without duplication             |
| 6 — one real workflow             | G7 unexecuted                              | No Phase 6B model/relay workflow request was made                                                                                                                                                                                                                         | Explicit profile, budget, privacy, source/query checkpoint                       | None              | `$0`                                         | Owner approval and complete prior gates                                              |
| 7 — closed beta/open registration | G8 unexecuted                              | No accepted Phase 6B production application release                                                                                                                                                                                                                       | Netlify rollback plus maintenance/read-only                                      | None              | `$0`                                         | Burn-in, production checkpoint, then separate Open-registration approval             |

## Dated platform boundary

**Dated platform facts (2026-07-16):** Netlify Free is `$0` with 300 monthly credits, a hard
limit, and no auto-recharge. Personal is `$9/month`; Pro starts at `$20/month`, so neither paid tier
fits the owner’s `$5/month` recurring infrastructure ceiling. Supabase Free is `$0` with a 500 MB
database-size limit, 1 GB file storage, 5 GB uncached egress plus 5 GB cached egress, no automatic
backups, and possible inactivity pause after one week. Supabase Pro starts at `$25/month` and also
exceeds the ceiling. See [Cloud Cost Model](CLOUD_COST_MODEL.md) for sources and executable
watermarks.

**Owner policy choices:** recurring cloud infrastructure may not exceed `$5/month`; one-time
external spend may not exceed `$20`; no expense has been approved merely by those ceilings. The
current plan consumes neither reserve. Cloud-member OpenAI allowance starts at zero.

## Preserved provider-free gate evidence

Provider-free G1 has proved all of the following locally:

- cloud contracts reject unknown protocol majors, excess fields, illegal transitions, and unsafe
  envelopes;
- the portal cannot import local owner/database/provider/knowledge packages;
- cloud migrations apply from empty PostgreSQL and pass role/RLS/adversarial tests;
- the bridge is disabled by default, opens no listener, cannot select a test adapter in production,
  and fails closed without a production relay;
- local migrations `0009`–`0012` are additive; forward-only `0013` reconciles the audited
  migration histories, and provider-free `0014`–`0015` harden pairing state and cleanup evidence;
- `pnpm format:check`, `pnpm lint`, `pnpm typecheck`, `pnpm test`, and `pnpm build` pass;
- browser acceptance either passes or a new, exact, owner-approved exception is recorded;
- a redacted Git/history/bundle scan finds no secret-bearing file or client-bundle leak.

These results were prerequisites for the already completed G2/G3 checkpoints and the later G4
activity. They did not by themselves authorize or prove a Netlify deployment, Identity activation,
pairing, provider call, or spend; subsequent provider events are recorded separately above and in
the live-deployment audit.

## Current containment and rollback

Provider deployment records now exist, but no corrected application release is accepted. Keep the
local application untouched and preserve the bounded provider state:

1. Keep `CLOUD_BRIDGE_ENABLED=false`.
2. Stop the provider-free cloud processes if they were started.
3. Return to the completed baseline commit through a non-destructive branch switch only after
   preserving any Phase 6B work; never reset or clean user work.
4. Keep local PostgreSQL/Redis volumes. Do not use `docker compose down -v`.
5. Use the protected backup only after reconciling provider side effects. G3 created the dedicated
   preview schema/roles and two empty private Storage buckets; containment must preserve or
   deliberately retire that state through the supported provider controls.
6. Preserve the three current function-free containment publishes until a versioned safe baseline
   and provider-supported rollback rehearsal are proved. The three vulnerable deploy IDs are
   incident evidence only: their provider records were permanently deleted and must never be
   treated as rollback targets.

For corrected live activation, use the containment and forward-repair procedure in
[Cloud Deployment](CLOUD_DEPLOYMENT.md) and [Cloud Bridge Operations](CLOUD_BRIDGE_OPERATIONS.md).

## Remaining owner checkpoints

No checkpoint is being requested by this document. G0–G3 are complete and Netlify G4 is in
incident-recovery/release-hardening: the old vulnerable deploys are permanently deleted, the three
function-free containment publishes remain current, and the member origin serves only accepted
zero-authority static proxy deploy `6a5dd33f729238b86b043742`. A fresh full aggregate, guarded
safe-baseline/rollback rehearsal, exact server-side secret restoration, corrected privileged
four-site deployment, and Invite-only Identity acceptance remain.
G5–G8 are unexecuted. Subsequent checkpoints are Privacy/Terms wording, public source
boundary (default none), provider budget (default zero), one-device pairing, one bounded live
workflow, production deploy, and finally a separate Open-registration decision.
