# Cloud Test Evidence

## Current verdict

`STATUS: BLOCKED_INCOMPLETE`

Stage 0 is verified and protected, and dependency Gate G0 is now green. The exact official
`@netlify/functions@5.3.0` and `@netlify/identity@1.2.0` packages are locked and resolve from the
official npm registry; both a root frozen install and a newly created secret-free frozen install
pass. Stage 1 now has source-level production runtimes/adapters, confirmed-Identity onboarding,
persistent verification, exact key ceremonies, the outbound relay, Cloud Control, and worker
integration. Provider-free Gate G1 is green and the reviewed Stage 1 source is committed at
`3dbb935df3c38cd6c3ce682a875617e97c30191d`: the canonical aggregate, both migration tracks,
optimized builds, browser journeys, cloud-disabled local health, and redacted secret/history checks
pass. Private-source Gate G2 is also green: the private GitHub repository exists, `main` and
`codex/phase6b-hybrid-portal` were pushed without force, and local/remote commits match. Supabase G3
is green in the dedicated Free preview project: the checksum-bound ledger is live through `0008`,
five isolated runtime logins and the controlled live verifier pass, and two exact private Storage
buckets remain. G4 is in incident-recovery/release-hardening: the member candidate failed before
publication; the three vulnerable support deploys were superseded and then permanently deleted
with explicit owner authorization; provider readback reports those records absent; and all five
old atomic Function URLs return 404. Three function-free containment publishes remain current, but
they are not accepted application releases. No corrected member portal, Netlify Identity
tenant/user, or paired bridge exists. G5–G8 are unexecuted, and no relay or model-provider workflow
has been tested; G3 is not a live hybrid-application pass.

## Evidence rules

- Record timestamp, exact scope, command/action, sanitized result/count, and reversible checkpoint.
- Do not include `.env` contents, credentials, JWTs, member/source/result bodies, private paths,
  provider payloads, or unrestricted excerpts.
- A test is `PASS` only if its assertions ran. Environment bootstrap failure is not an application
  assertion pass/fail.
- Live provider tests are separately labeled and require the applicable owner/cost/privacy
  checkpoint.
- Do not weaken an existing assertion to make Phase 6B pass.

## Stage 0 baseline evidence

| Date       | Check                                                                     | Result                                                                                    | Classification              |
| ---------- | ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | --------------------------- |
| 2026-07-16 | Repository branch/HEAD/status/remotes/tags and completed Phase 7 worktree | Reconstructed; no remote; existing work preserved                                         | PASS                        |
| 2026-07-16 | Protected source/database/normalized/provider checkpoint                  | Created under owner-only Application Support backup; hashes revalidated                   | PASS                        |
| 2026-07-16 | PostgreSQL custom dump                                                    | 59,325,306 bytes; `pg_restore --list` passed; SHA-256 `ddce5f5a…327d`                     | PASS                        |
| 2026-07-16 | Knowledge verification                                                    | Base, field, seed, Corpus-17 correction, C18 boundary, and reading protocol passed        | PASS                        |
| 2026-07-16 | Secret-free exact-copy format/lint/typecheck                              | Green                                                                                     | PASS                        |
| 2026-07-16 | Secret-free exact-copy unit/integration                                   | 42 files / 260 tests green                                                                | PASS                        |
| 2026-07-16 | Secret-free exact-copy optimized builds                                   | Existing web and worker green                                                             | PASS                        |
| 2026-07-16 | Playwright Chromium launch                                                | macOS Mach bootstrap error 141 before page creation; zero app assertion executed          | ACCEPTED BASELINE EXCEPTION |
| 2026-07-16 | Phase 7 Chat live acceptance                                              | Existing fail-closed `chat_citation_validation_failed`; owner accepted completed baseline | ACCEPTED BASELINE EXCEPTION |
| 2026-07-16 | Baseline commit                                                           | `331eefe2ceffa4b04fe3c7b1010160f3b28406b5`                                                | PASS                        |
| 2026-07-16 | Phase 6B branch                                                           | `codex/phase6b-hybrid-portal`                                                             | PASS                        |

The bounded exceptions do not authorize weakening citation validation or claiming browser coverage.
They preserve the exact completed local baseline while Phase 6B proceeds.

## Stage 1 provider-free G1 evidence

### Dependency Gate G0

| Date       | Check                                 | Result                                                                                                                                                      | State                     |
| ---------- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| 2026-07-16 | Frozen failure classification         | Reproduced stale/incomplete importer records plus environmental DNS/network denial; neither coordinate was unpublished, renamed, withdrawn, or incompatible | PASS                      |
| 2026-07-16 | Official registry coordinates         | `@netlify/functions@5.3.0` and `@netlify/identity@1.2.0`; official integrity matches `pnpm-lock.yaml`                                                       | PASS                      |
| 2026-07-16 | Root frozen installation              | Pinned pnpm `11.13.0`; 14 workspaces; supply-chain policy passed; lockfile resolution skipped                                                               | PASS                      |
| 2026-07-16 | Fresh secret-free frozen installation | Newly created source copy with no `.env`, dependency tree, build cache, or normalized storage; 618 packages installed from the frozen graph                 | PASS                      |
| 2026-07-16 | Importer resolution                   | Portal `pnpm why` reports exactly one direct version of each Netlify package                                                                                | PASS                      |
| 2026-07-18 | Historical G0/G1 lockfile checksum    | SHA-256 `8e48fd1ac63f48ce4d65691b3701a64e0c80bbb34e26471229aaaabab985c301`; retained only as dated G0/G1 evidence                                           | SUPERSEDED IDENTITY       |
| 2026-07-16 | Production advisory review            | Two moderate transitive advisories dispositioned; no high/critical finding and no supported parent update currently removes them                            | PASS WITH DOCUMENTED RISK |

| Date       | Area                                     | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | State                       |
| ---------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| 2026-07-16 | Docker Compose loopback binding          | Healthy PostgreSQL/Redis publishers show `127.0.0.1:5432` and `127.0.0.1:6379` only                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | PASS                        |
| 2026-07-17 | Local migrations `0001`–`0012`           | Empty apply and no-op replay produce 12 ledger rows through `1784250000000`; the owner database is current at the same identity; migration `0012` SHA-256 is `fc18c835…99d74`                                                                                                                                                                                                                                                                                                                                                                                                  | PASS                        |
| 2026-07-18 | Local migration `0013` reconciliation    | The backed-up owner history retains audited `0006` hash `2f7132…2694`; the clean-install history retains `77298d…574e`; both apply/replay to exactly 13 rows through `1784419200000` with one `0013` row and the wide polarity constraint. Eight focused source/disposable-PostgreSQL tests pass, including conservative legacy-narrow compatibility and late-DDL rollback; missing, duplicate, or unknown `0006` provenance rolls back. No historical derived row is rewritten.                                                                                               | PASS                        |
| 2026-07-16 | Local fail-closed defaults               | Probe `f\|t\|t\|f\|disabled\|offline`: extension off, intake paused, maintenance on, bridge off/disabled/offline                                                                                                                                                                                                                                                                                                                                                                                                                                                               | PASS                        |
| 2026-07-17 | Shared cloud contracts                   | 7 files / 44 tests pass, including strict provider-uncertainty report/owner-resolution schemas and operation/path binding                                                                                                                                                                                                                                                                                                                                                                                                                                                      | FOCUSED PASS                |
| 2026-07-16 | Portal gateway and production adapters   | Member/device separation, current-status/CSRF/origin, bounded bodies, persistent Ed25519/device replay verification, exact Storage adapters, and fail-closed production composition tested                                                                                                                                                                                                                                                                                                                                                                                     | FOCUSED PASS                |
| 2026-07-17 | Cloud database package                   | Typecheck and 7 files / 91 tests pass for the checksummed migration track, restricted runtime boundaries, provider-uncertainty terminalization/reconciliation controls, managed-role graph, and runtime-login provisioning; the default provider-free command correctly skips the separately gated disposable-PostgreSQL file                                                                                                                                                                                                                                                  | FOCUSED PASS                |
| 2026-07-17 | Disposable cloud DB integration          | A fresh isolated PostgreSQL 18.4 container ran the explicit loopback integration 1/1 green. It applied `0001`–`0005`, rotated to distinct passwords, rejected the old password, pinned non-expiring validity, rejected outbound escalation and a duplicate wrong-grantor membership, and preserved rollback counts/sequences. The disposable container was then stopped and auto-removed.                                                                                                                                                                                      | PASS — ISOLATED             |
| 2026-07-17 | Cloud migration track                    | Checksummed migrations `0001`–`0005` apply from empty PostgreSQL 18.4 and all 10 permission, security-completion, state-machine, provider-uncertainty, onboarding, pairing, device-key, quota, upload, and deletion/minimization fixtures pass through terminal `0005` SHA-256 `305fcf12…61ead`                                                                                                                                                                                                                                                                                | PASS                        |
| 2026-07-17 | Supabase PG17 role-creator probes        | Two uniquely named disposable live roles were created and dropped in rollback-safe probes. `createrole_self_grant='set'` produced an OID-10 superuser `ADMIN`/no-`SET` row plus a `postgres` no-`ADMIN`/`SET` row; an empty setting produced only the OID-10 row. Follow-up catalog checks found zero probe roles or memberships. The exact hosted protected graph is 25 rows, superseding the earlier 18-row assumption.                                                                                                                                                      | PASS — ZERO RESIDUE         |
| 2026-07-17 | Managed-role compatibility source gate   | Rewritten baseline hashes are `0001` `6a8aab37…fc29b1` and `0004` `7466074e…0a962d`; the journal verifier, focused 47-test role/migration/verifier suite, package typecheck, formatting, provider-free package tests, and isolated PostgreSQL integration pass. No live Supabase migration was executed for this source gate.                                                                                                                                                                                                                                                  | PASS                        |
| 2026-07-17 | Worker member lifecycle                  | 15 tests pass for one-attempt provider fencing, exact billed-failure settlement, terminal uncertainty, and existing cloud-member lifecycle; no cloud worker or second BullMQ consumer is created                                                                                                                                                                                                                                                                                                                                                                               | FOCUSED PASS                |
| 2026-07-17 | Canonical private storage                | 4 tests pass for pre-write recovery, simulated commit-failure cleanup, committed-artifact preservation, deterministic no-op replay, and ingress isolation                                                                                                                                                                                                                                                                                                                                                                                                                      | FOCUSED PASS                |
| 2026-07-17 | Local outbound bridge                    | Bridge typecheck and 20 files / 83 tests pass, including byte-identical uncertainty-report replay, no provider restart, supervision, durable acceptance/outbox, owner export, and device-key recovery                                                                                                                                                                                                                                                                                                                                                                          | FOCUSED PASS                |
| 2026-07-17 | Local live handoff health                | Loopback owner web, PostgreSQL, Redis, 12 migrations, Dropbox/OpenAI configuration, and exactly one identity-matched worker report healthy; the cloud bridge process is absent/disabled                                                                                                                                                                                                                                                                                                                                                                                        | PASS                        |
| 2026-07-17 | Cloud portal focused verification        | Cloud portal typecheck and 30 files / 171 tests pass, including the signed uncertainty incident route plus production onboarding/runtime, gateways, replay, controlled device-key recovery, exact Storage/egress, export, deletion, and retention                                                                                                                                                                                                                                                                                                                              | FOCUSED PASS                |
| 2026-07-17 | Historical TS-only aggregate             | Strict typecheck, ESLint, Prettier, and the then-configured TypeScript-only Vitest discovery passed 120 files / 680 tests; post-final provider focus added 12 files / 71 passing tests. This predates discovery of the JavaScript artifact-guard suite and is not the current full-test claim.                                                                                                                                                                                                                                                                                 | SUPERSEDED SCOPE            |
| 2026-07-18 | Optimized builds                         | Owner Next.js build passes with 39 routable entries; reduced cloud portal Next.js build passes with 25 routable entries                                                                                                                                                                                                                                                                                                                                                                                                                                                        | PASS                        |
| 2026-07-17 | Provider-free browser composition        | Playwright 2/2 passes in 58.5 seconds: owner mock flow and portal authority boundary; the earlier macOS bootstrap exception did not reproduce                                                                                                                                                                                                                                                                                                                                                                                                                                  | PASS                        |
| 2026-07-17 | Knowledge verification                   | 1,996 terms, 14 categories, seed and critical-correction overlays, and the Corpus-18 18-source contract pass                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | PASS                        |
| 2026-07-17 | Git/environment/token checks             | High-confidence tracked, untracked, history, optimized browser-static, and source-map token scans report no finding; reduced-portal browser assets contain no owner secret-name, local-path, Corpus-18, or Cloud-Control module match; `.env`/`.env.local` are ignored, zero tracked, and zero in path history                                                                                                                                                                                                                                                                 | PASS                        |
| 2026-07-17 | Final review and commit                  | The reviewed 327-path G1 scope—35 previously modified and 292 previously untracked paths—is committed at `3dbb935df3c38cd6c3ce682a875617e97c30191d`; the post-commit worktree and five-commit Gitleaks history scan are clean                                                                                                                                                                                                                                                                                                                                                  | PASS                        |
| 2026-07-17 | Private-source Gate G2                   | GitHub provider reports `de0la0cruz/agng-corpus-architect` as `PRIVATE` with owner `ADMIN`; `main` at `331eefe2` and the first Phase 6B push at `bb427c4` matched local refs exactly; both pushes were non-force                                                                                                                                                                                                                                                                                                                                                               | PASS                        |
| 2026-07-17 | Supabase preview project checkpoint      | Dedicated project `agng-corpus-architect` exists in `us-east-2` (Ohio) on the Free `$0/month` plan; no paid add-on is claimed                                                                                                                                                                                                                                                                                                                                                                                                                                                  | PASS                        |
| 2026-07-17 | Supabase migration and runtime roles     | Migrations `0001`–`0005` applied with their exact checked-in hashes; immediate replay was a no-op; five isolated runtime logins provisioned and then idempotently reprovisioned                                                                                                                                                                                                                                                                                                                                                                                                | PASS                        |
| 2026-07-17 | Supabase live verifier/catalog audit     | `migration-ledger`, `catalog-authority`, `rollback-isolation`, `runtime-logins`, and `portal-context-reset` pass; independent readback reports 2 schemas, 64 tables, exact 25 protected edges, 5/5 hardened logins, and zero public app objects or platform-role authority                                                                                                                                                                                                                                                                                                     | PASS                        |
| 2026-07-17 | Supabase advisor review                  | Post-Storage rerun: Security Advisor reports zero findings; Performance Advisor reports 97 INFO-only observations (38 unindexed foreign keys and 59 unused indexes) on the empty preview database, with no warning/error finding                                                                                                                                                                                                                                                                                                                                               | PASS WITH INFO              |
| 2026-07-17 | Supabase private Storage                 | `agng-preview-ingress` and `agng-preview-egress` are private, empty, and have zero policies; exact limits are 10,485,760 and 2,097,152 bytes with the checked-in six-type and three-type MIME allowlists                                                                                                                                                                                                                                                                                                                                                                       | PASS                        |
| 2026-07-17 | Historical post-G3 aggregate             | The then-configured `pnpm test:all` passed Prettier, ESLint, strict typechecks, 122 TypeScript-discovered test files / 740 tests, both production builds, and Playwright 2/2; the JavaScript artifact-guard suite was not discovered. The separately gated live-database integration passed 1/1. This is retained as historical evidence, not the current full-test claim.                                                                                                                                                                                                     | SUPERSEDED SCOPE            |
| 2026-07-17 | Historical provider-free G1 boundary     | At the completed G1 checkpoint, external activity was limited to private GitHub repository creation and branch pushes; there had not yet been any Netlify, Supabase, Identity, Storage, bridge, relay, or model-provider mutation, and provider spend was `$0`. This row is historical and does not describe the current G3 preview-project state.                                                                                                                                                                                                                             | PASS                        |
| 2026-07-18 | Historical Netlify site checkpoint       | Four isolated Free sites had stable generated origins and zero deploys at this dated checkpoint. The later authorized deployment/containment incident supersedes this state; retain it only as pre-deployment history.                                                                                                                                                                                                                                                                                                                                                         | SUPERSEDED STATE            |
| 2026-07-18 | Guarded release supply-chain contract    | Root `@netlify/plugin-nextjs@5.15.12`, member automatic detection, function-only literal skip, hook-only artifact-guard main, patched CLI instrumentation disable, patched ZISI V2 TypeScript aliasing, and the narrow frozen regional-Blob uploader contract are pinned; the complete four-unit local guarded predeploy `build-scan` remains unclaimed                                                                                                                                                                                                                        | SOURCE GATE ONLY            |
| 2026-07-19 | Exact Function ZIP member selection      | All 42 checked-runner tests pass, including 12 focused cases for literal Info-ZIP metacharacters, glob-neighbor non-concatenation, exact/case/NFKC/file-directory collisions, unsafe paths, and archive-order mode pairing. This focused source result does not establish a corrected build-scan or deployment; the later live incident rows govern provider state.                                                                                                                                                                                                            | FOCUSED PASS                |
| 2026-07-19 | Regenerated dependency identities        | Lockfile SHA-256 `5d7ee6064383b5d37e1dec1f5083fcf86cdb6777bd0f2a3ed109650d69a4a2ac`; `netlify-cli@26.2.0` patch SHA-256 `4607ed1d5e27a99d4418991b6058dd0641d265c013a52fc0aa8a7f5d290a2565`; `@netlify/zip-it-and-ship-it@14.7.1` patch SHA-256 `cf5f6e571c794f3861aaf58ea951a3cae162a417cfb3dfdfdfceaba9dfe87eaa`; active patched manifest SHA-256 `a8cf8c29663683d06e1c2582d7a92844a8c326cf01103d8fb76960fdf500612b`. Frozen install and installed-source sentinels pass. The final canonical physical-forest digest is still pending fresh-clone reproduction.               | FOREST REPRODUCTION PENDING |
| 2026-07-19 | Local pairing migrations `0014`–`0015`   | Empty/current and constraint-focused tests pass; after owner-only backup the owner database applies and replays at exactly 15 rows through `1784523600000`, with `0014` hash `c7e67a19…a594` and `0015` hash `a4e8635e…0c7f` and unchanged prior hashes                                                                                                                                                                                                                                                                                                                        | PASS                        |
| 2026-07-19 | Cloud recovery migrations `0006`–`0008`  | Fresh PostgreSQL 18 applies all eight checksummed migrations and passes the 96-test cloud-db suite, complete permission matrix, rollback/live verifier, recovery/replay/race fixtures, and exact 69-table forced-RLS catalog. `0008` hash `a47cee6f…fabbcd8` revokes effective `PUBLIC` authority from the five late recovery row types and their derived arrays; `0006`/`0007` remain `e0edb69b…e7845d` and `99bf7ba0…606a39`. G5 is unexecuted and no live pairing occurred.                                                                                                 | PASS — ISOLATED             |
| 2026-07-19 | Hosted recovery migrations/live verifier | After a mode-`0600`, checksum-recorded application-schema backup, exact migrations `0006`–`0008` advanced hosted Supabase. The controlled verifier passes `migration-ledger`, `catalog-authority`, `rollback-isolation`, `runtime-logins`, and `portal-context-reset`; the five runtime roles were reasserted. No secret value is recorded.                                                                                                                                                                                                                                    | PASS — LIVE                 |
| 2026-07-19 | Netlify incident containment             | Member never published. Three vulnerable support deploys were superseded by function-free 404 publishes. Site-level secrets were removed for future deploys, but this did not revoke the old deploy snapshots.                                                                                                                                                                                                                                                                                                                                                                 | CONTAINED                   |
| 2026-07-19 | Authorized permanent deploy deletion     | Owner explicitly authorized irreversible deletion of `6a5ce2f001791bf132365ff8`, `6a5ce30998d354961e096b32`, and `6a5ce3227f312e981e7500b3`. Targeted provider readback reports all three records absent; direct probes of the five old atomic Function URLs return HTTP 404. Raw provider responses and secret values were suppressed.                                                                                                                                                                                                                                        | PASS — LIVE                 |
| 2026-07-19 | Recovery hostile review                  | Temporary-key fingerprinting precedes every live Keychain access, enrollment/proof clipboard cleanup is exact and failure-visible, initial key version is exactly `1`, and the independent re-review reports no remaining P0/P1 blocker                                                                                                                                                                                                                                                                                                                                        | PASS                        |
| 2026-07-19 | Current corrective full aggregate        | After the safe-baseline checkpoint/resume, closed provider-response projectors, authoritative Function bundle-input attestation, and persistent-workload topology controls were integrated, the complete corrective worktree passed Prettier, repository-wide ESLint, all 13 strict typecheck projects, 144 Vitest files with 1,144 passing tests and 12 intentionally skipped integration tests, all four production builds under the secret-shadowed deterministic smoke environment, and Playwright 2/2. No provider credential or live API was admitted to this aggregate. | PASS — CURRENT LOCAL        |

The focused results and assembled canonical gate establish provider-free G1, including
confirmed-Identity onboarding, the persistent device verifier, exact rotation/re-pair recovery,
the outbound relay, worker integration, current browser acceptance, and cloud-disabled local
health. They do not establish a corrected or accepted live portal, paired live device, stable
reboot-safe Mac installation, or final Netlify/bridge/provider behavior. G4 remains in
incident-recovery/release-hardening, and G5–G8 remain unexecuted.

## Required provider-free command gate

Run from the repository with provider credentials unavailable/empty and test-only adapters
conspicuous:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm knowledge:verify
pnpm test:e2e
```

Additionally run focused packages/apps:

```bash
pnpm --filter @agng/cloud-contracts test
pnpm --filter @agng/cloud-db test
pnpm --filter @agng/cloud-bridge test
pnpm --filter @agng/cloud-web test
```

If a package has no final script/test yet, that is a Stage 1 gap, not an implicit pass.

## Provider-free acceptance matrix

| Area                        | Required evidence                                                                                      | Current state                                                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Protocol/contracts          | Strict valid/invalid schemas, unknown major, stable signature bytes, legal/illegal job/deletion states | Focused green; live/distributed coverage pending                                                                 |
| Portal import boundary      | No owner DB/repo/provider/queue/storage/knowledge import or owner route                                | Source boundary and optimized build pass provider-free                                                           |
| Portal production selection | Missing credentials/runtime fail closed; deterministic mock cannot run in production                   | Production adapters and canonical fail-closed tests pass                                                         |
| Member gateway              | Identity/current status, strict body/method/content type/origin, safe errors/no-store                  | Injected gateway-core tests pass; official package/live HTTPS pending                                            |
| Device gateway              | Independent signature/device/nonce/time/version/route/lease checks                                     | Persistent Ed25519/nonce verifier, strict routes, and tamper/replay tests pass provider-free                     |
| Cloud migrations            | Checksummed journal, empty apply, upgrade, constraints, roles/RLS/privileges                           | Hosted preview and controlled live verifier pass through checksum-bound `0008`                                   |
| Local migration             | Additive `0009`–`0012`, provenance `0013`, pairing recovery `0014`–`0015`, owner-only Cloud Control    | Both audited `0006` histories converge; owner apply/replay is current at 15 rows through `0015`                  |
| Bridge                      | Disabled default, no listener, one process, signing/backoff, fail-closed production relay              | Canonical provider-free tests and live bridge-disabled health pass                                               |
| Local regression            | Cloud absent/disabled reproduces local baseline                                                        | Canonical tests, owner build, browser mock flow, and local health pass                                           |
| Secret/local build output   | No tracked/history/client/source-map secret or owner code/data                                         | Tracked/untracked/history and optimized static/source-map scans pass; live Netlify deploy-output scan remains G4 |
| Browser                     | Local owner plus deterministic cloud portal projects                                                   | Provider-free Playwright 2/2 passes                                                                              |

## Provider-free journey ledger

This ledger distinguishes focused component/integration evidence from the required canonical
owner-plus-portal journey. `FOCUSED PASS` is not a browser or live-provider pass.

| Required journey                                                | Current provider-free evidence                                                                                                                                                                                                                                                                                                                                                                                                                         | State                                                         |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------- |
| Pending member denied, then owner approval and quota assignment | `provider-free-owner-member-journey.test.ts` crosses the real member/device gateway cores and signed bridge client: pending is denied, status-only activation remains denied without quota, an audited quota assignment admits one job                                                                                                                                                                                                                 | INTEGRATION PASS — no live provider claim                     |
| Pairing expiry, single use, and private-key proof               | Pairing/Keychain and SQL replay tests cover initial one-use proof; controlled device-key gateway/UI plus bridge tests cover current-role authorization, exact Ed25519 proof, role consumption, recovery-only CSRF after role removal, durable proof-digest lookup, and exact re-pair row fencing. A cross-app provider-free test sends the bridge's durable selector through the real recovery-session/recovery gateway seam as the consumed operator. | INTEGRATION PASS — live HTTPS/browser ceremony remains a gate |
| Persistent replay rejection across restart                      | Database-backed nonce uniqueness and exact operation receipts pass SQL tests; the provider-free aggregate reconstructs the gateway around a retained replay-store seam and rejects the captured signed request                                                                                                                                                                                                                                         | INTEGRATION PASS — deployed restart remains a live gate       |
| Tampered method/path/body/version/time/device                   | Device-gateway tests reject body/route/version, stale/future timestamp, nonce replay, and differently bound device requests before dispatch                                                                                                                                                                                                                                                                                                            | FOCUSED PASS                                                  |
| Concurrent quota reservation                                    | SQL row-lock/constraint tests are joined by two concurrent gateway clients in the provider-free aggregate; exactly one bounded request receives `202` and the other receives quota `429`                                                                                                                                                                                                                                                               | INTEGRATION PASS — live pool concurrency remains a gate       |
| Private upload and validation/quarantine                        | Same-origin create-only capability, exact byte/type/checksum validation, active-content quarantine, traversal rejection, and no-upsert behavior pass focused tests                                                                                                                                                                                                                                                                                     | FOCUSED PASS                                                  |
| Offline queue to one claim/import/job/result/outbox delivery    | The provider-free aggregate crosses member gateway → signed device gateway → outbound bridge → durable local acceptance → canonical result → exact delivery; the separate worker lifecycle test covers import/job execution                                                                                                                                                                                                                            | INTEGRATION PASS — real process/storage journey is live-only  |
| Lost acknowledgement without regeneration                       | The aggregate commits one result, intentionally loses its first delivery response, retries the byte-identical envelope, and proves one artifact; focused acceptance/provider/deletion lost-response tests retain exact identities                                                                                                                                                                                                                      | INTEGRATION PASS                                              |
| Cross-tenant/BOLA and Storage isolation                         | Member identity is resolved server-side; member A/B SQL permission matrix, exact-object-only adapters, and no-list/no-arbitrary-key boundaries pass                                                                                                                                                                                                                                                                                                    | FOCUSED PASS                                                  |
| Suspension with stale Identity session                          | Member gateway rechecks current control-plane status and rejects a stale role/session mutation after suspension                                                                                                                                                                                                                                                                                                                                        | FOCUSED PASS                                                  |
| Cloud Control CSRF/auth/audit                                   | HTTP/session tests cover auth and double-submit CSRF; the aggregate asserts exact reason/digest audit for signed owner commands; the owner Playwright journey now includes anonymous denial, missing-CSRF denial, and fail-closed UI                                                                                                                                                                                                                   | INTEGRATION PASS; browser execution awaits canonical gate     |
| Partial deletion and retry                                      | Bounded cloud deletion coordinator, already-absent/retry behavior, Identity exact command, and pseudonymous local deletion idempotency pass focused tests                                                                                                                                                                                                                                                                                              | FOCUSED PASS                                                  |
| Production build rejects test adapters                          | Production runtime installation explicitly rejects every test adapter seam; portal mode cannot select deterministic adapters in production                                                                                                                                                                                                                                                                                                             | FOCUSED PASS                                                  |
| Cloud-disabled local owner regression                           | Fail-closed defaults and focused tests pass; the full existing local mock journey now exercises authenticated, conspicuously inert Cloud Control before connect → sync → chat → synthesize → approve → write                                                                                                                                                                                                                                           | ASSERTIONS ADDED — browser execution awaits canonical gate    |

## Live Netlify/Supabase/bridge matrix

A real preview Supabase project exists and is live-verifier checked through `0008`. Four Free
Netlify sites and their stable generated origins also exist. The initial deployment attempt was not
accepted: the member never published, the three vulnerable support deploys were superseded and
permanently deleted, and three function-free containment publishes remain current. Every later
end-to-end item remains `NOT TESTED` until that specific matrix step is executed and recorded. The
database checkpoint and containment evidence do not establish a deployed cloud application pass.

| Live acceptance                                                          | State                                                              |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| Guarded release clone/digest/dataless/build-scan/deploy chain            | INITIAL ATTEMPT FAILED/CONTAINED — corrected chain pending         |
| Generated Netlify HTTPS preview/production reachable                     | MEMBER UNPUBLISHED; three support origins are 404 containment only |
| Old vulnerable deploy records and atomic Function URLs                   | LIVE VERIFIED — 3 records absent; 5 URLs return 404                |
| Versioned safe-baseline successor and rollback rehearsal                 | NOT TESTED                                                         |
| Identity confirmation/login/logout/refresh/recovery                      | NOT TESTED                                                         |
| Invite-only two-member isolation; stale token after suspension           | NOT TESTED                                                         |
| Security/no-store headers on static and function responses               | CONTAINMENT ROOTS PASS; corrected application pending              |
| Supabase cloud migrations, migration identity, types/advisors            | PASS THROUGH `0008`; final advisor rerun pending                   |
| Anonymous/member A/member B/runtime/device/migrator permission matrix    | PASS                                                               |
| Publishable key cannot enumerate custom tables/private buckets           | NOT TESTED                                                         |
| Exact-path create-only upload; overwrite/guess/reuse/expiry controls     | NOT TESTED                                                         |
| Same-origin current-status egress and copied-link rejection              | NOT TESTED                                                         |
| One-use pairing, signature tamper/replay/skew/revocation                 | NOT TESTED                                                         |
| No inbound Mac listener/tunnel/forwarding                                | NOT TESTED LIVE                                                    |
| Offline queue then one provider-free local relay/result/cleanup          | NOT TESTED                                                         |
| Restart/lease/lost-ack idempotency without duplicate local/provider work | NOT TESTED                                                         |
| Privacy/retention cleanup and partial deletion saga                      | NOT TESTED                                                         |
| One minimal real cloud → local → cloud workflow                          | NOT TESTED                                                         |
| Second-browser private result/citation access                            | NOT TESTED                                                         |
| Netlify/Supabase/OpenAI usage and cost inspection                        | PARTIAL — Netlify credits used; exact current inspection pending   |
| Closed-beta burn-in and separate Open-registration approval              | NOT TESTED                                                         |

## Adversarial test catalog

These tests must exist and pass before relevant gates:

### Identity, BFF, CSRF, and output

- anonymous public-only access;
- browser-supplied ID/role/quota/path/state ignored/rejected;
- pending/suspended/deleting/over-quota/current-policy failure;
- stale JWT blocked after suspension;
- wrong Origin, CSRF, method, content type, or oversized body;
- hostile filename/Markdown/Mermaid/citation/error rendered inert;
- safe bounded error envelope and `private, no-store`.

### Database, RLS, and Storage

- empty migration, upgrade, checksum drift, and forward-repair behavior;
- no context in pooled transaction, prepared statements disabled;
- every role's exact grant/RLS matrix;
- member A guessed/list/race/cancel/delete/download attempts against B;
- private bucket not public/listable; server-generated path; no upsert;
- exact signed ingress create once, wrong path/body/expiry fails;
- manifest actual-byte mismatch quarantines/deletes;
- Storage bytes and metadata cleanup reconcile.

### Bridge/distributed correctness

- expired/used enrollment and wrong pairing subject;
- altered method/path/body, duplicate nonce, stale/future timestamp, wrong key/device/build/version,
  revoked key;
- claim race, renew, expiry/reclaim, max attempts, cancellation;
- bridge/worker/network/cloud crash/restart;
- duplicate submission/local acceptance/delivery acknowledgement;
- post-start network/lost-response, missing/over-ceiling usage, and crash-after-response become one
  non-retryable provider-uncertainty incident with byte-identical report replay;
- exact-evidence and conservative-maximum incident resolution settle once, retain reservations
  across UTC rollover, keep global spend paused, and let deletion progress without guessed usage;
- max-result-plus-one settlement racing a cloud `cancel_requested` update returns the locked cloud
  state, preserves cancellation across a stale local snapshot, and replays without duplicate billing
  or a duplicate terminal transition;
- stale cloud cancellation after local canonical persistence scrubs/tombstones undelivered result
  and progress rows atomically, then idempotently erases the exact result/provenance files and
  pending crash remnants before further network work; tombstoned locators are never preserved;
- forged result checksum and owner command;
- heartbeat contains no hostname/IP/path/process/secret;
- exactly one bridge, no inbound listener, no second BullMQ consumer.

### Files, retrieval, privacy, cost

- oversize/unsupported/encrypted/malformed/MIME spoof/traversal/symlink/macro/archive bomb;
- prompt injection/system extraction/corpus bulk extraction/provider coercion;
- no owner Corpus-18/Dropbox/ontology/other-tenant/unscoped-vector entry;
- frozen profile/release and revocation behavior;
- concurrent quota reservation cannot oversubscribe;
- 50/75/90% watermarks and provider/global kill switches;
- reason-coded owner inspection;
- full/partial deletion and one explicit save/export/forget memory.
- canonical result pre-write/recovery preserves a committed artifact, removes abandoned bytes after
  commit failure, refuses a second non-identical canonical write, and makes exact tombstone cleanup
  safe to repeat after a partial file deletion or lost database response.

## Secret and history evidence

Safe filename/history checks were rerun on 2026-07-17: `.env` and `.env.local` are ignored, have
zero tracked paths, and are absent from their Git path history. A high-confidence tracked,
untracked, history, optimized browser-static, and source-map provider-token scan reported no
finding. Reduced-portal browser assets also contained no owner secret-name, local-path, Corpus-18,
or Cloud-Control module match. This is a local-build G1 result; scanning actual Netlify deploy
output remains G4 work. Before push/deploy, repeat the provider checkpoint and capture only safe
results from:

```bash
git status --short
git check-ignore .env .env.local
git ls-files .env .env.local
git log --all --full-history -- .env .env.local
```

Run an established scanner over Git history and tracked files, then scan built browser bundles,
source maps, Function bundles, deploy output, and sampled structured logs. The report may name a
rule/file path and remediation, but never copy a discovered value.

G4 release evidence is valid only when it also records safe, non-secret proof that the release ran
from a fresh non-iCloud clone of the exact private remote at the enforced canonical path
`/private/tmp/agng-netlify-release`, the clean local commit equaled the live remote branch, a frozen
install completed, and all current exact root/workspace dependency roots contained zero macOS
`dataless` files. A fresh canonical clone at `fecf67a` first omitted the workspace-state field
required by the fail-closed normalizer and was rejected before hashing. A second install with the
explicit `--config.enable-global-virtual-store=false` flag supplied that field and produced the
interim `4f7c6f…fd2a` candidate, but rerunning pnpm rewrote generated `.bin` shim bytes; that
repeat-install state is not a valid release pin. Commit `64cf315` tracks the equivalent
`enableGlobalVirtualStore: false` workspace setting. A fresh canonical clone of that commit, exactly
one Node `24.18.0` and pnpm `11.13.0` frozen install, exactly 14 dependency roots, and zero dataless
nodes produced physical-forest SHA-256
`1b79b2d841842e96810ddad046cb01076fcdd6e40dd816ab09574f9ebb0adad4` in two separate
invocations of the tracked algorithm on the unchanged tree. That digest is historical release
evidence. A later installed checkpoint produced physical-forest SHA-256
`41da7a241523958409bf383cb6abdc3f86de48af6474640c676c62525419a01c`, but a subsequent worktree
patch edit invalidates that tuple as final release evidence. The correction commit must regenerate
and reproduce one internally consistent patch/lock/forest identity from another fresh clone before
the corrected deploy. No tests may run
in the release clone between the frozen install and guarded-launcher invocation; `.vite` or any
other extra cache invalidates the forest. The digest may semantically
normalize only the strictly
validated dynamic fields in two pnpm metadata files: project keys, validation timestamp, and the
absolute patch path in `node_modules/.pnpm-workspace-state-v1.json`, plus the single fixed-width
canonical RFC-1123 GMT `prunedAt` line in `node_modules/.modules.yaml`. Every other metadata byte,
executable, and cache byte remains raw. Because generated `.bin` shims embed the clone root, a
different release path is a hard failure rather than another normalization surface.

The regenerated release dependency checkpoint uses lockfile SHA-256
`5d7ee6064383b5d37e1dec1f5083fcf86cdb6777bd0f2a3ed109650d69a4a2ac`; the final contract must
add the reproducible canonical physical-forest identity. It also binds exact root
`@netlify/plugin-nextjs@5.15.12`, member automatic Next.js detection, literal
`NETLIFY_NEXT_PLUGIN_SKIP=true` for the three function-only children, and a provider-facing
artifact-guard main that exports exactly `onBuild` and `onPostBuild`. The member-only `onBuild`
hook rebases the verified Next standalone handler before ZISI packaging; `onPostBuild` scans the
final staged artifacts and writes readiness evidence. The pinned CLI patch forces
`zisi_add_instrumentation_loader: false` after provider flags and is bound by
`AGNG_ZISI_INSTRUMENTATION_DISABLED_V1`; it also preserves provider `event_subscriptions` from the
parsed Function metadata. The complete CLI patch SHA-256 is
`4607ed1d5e27a99d4418991b6058dd0641d265c013a52fc0aa8a7f5d290a2565`. The exact
`@netlify/zip-it-and-ship-it@14.7.1` patch is bound by
`AGNG_NFT_V2_TYPESCRIPT_ALIAS_PATCH_V1` and `AGNG_BUNDLE_INPUT_MANIFEST_PATCH_V1`, has SHA-256
`cf5f6e571c794f3861aaf58ea951a3cae162a417cfb3dfdfdfceaba9dfe87eaa`, and produces the active
patched `dist/manifest.js` SHA-256
`a8cf8c29663683d06e1c2582d7a92844a8c326cf01103d8fb76960fdf500612b`. It confines the V2
TypeScript transformed-name alias to the main entry and supplies the authoritative bundler inputs
that the guard validates, removes, and binds as canonical digests. Neither patch relaxes persistent
workload, duplicate-input, artifact-duplicate, or ZIP-name-collision rejection. The checked
`@netlify/build` patch is bound by
`AGNG_FROZEN_BLOB_UPLOAD_V1` and exposes only the closed frozen-entry uploader needed for the
member's official Next regional cache seeds. These are release-input controls, not evidence that
the complete four-unit `build-scan` has passed.

The G4 evidence contract allows exactly one otherwise empty member Edge manifest
(`{"functions":[],"version":1}`) and no executable Edge Functions. It allows exactly 15 member-only
files beneath `.netlify/deploy/v1/blobs/deploy`, whose canonical base64url filenames decode to
`/_global-error`, `/_not-found`, `/about`, `/auth/callback`, `/confirmation`, `/index`, `/method`,
`/privacy`, `/recovery`, `/sign-in`, `/sign-up`, `/status`, `/terms`, `404.html`, and `500.html`.
The guard requires the exact APP_PAGE/static-error schemas and segment paths, canonical base64,
fatal UTF-8, decoded secret/local-path scans, equal static and route error HTML, empty metadata,
unique keys, 128 KiB per file, 2 MiB total, and an exact SHA-256 per file. Legacy and v1 roots and
all nonmember Blob roots must be empty.

The deploy handoff first creates only the metadata-only production deploy record needed for its
24-hex ID; source-ZIP upload is disabled and no artifact bytes move before the guard. It then reads
each permitted seed once into a captured `Buffer` held by a frozen entry, verifies the v4
post-build record, and derives both prospective direct-upload entries and the pre-upload Blob
attestation from the same bytes. It captures and guards the complete static/Function payload before
the narrow patched uploader may recheck each regional Buffer immediately before copying it into a
Blob, sequentially write the exact 15-key regional inventory, register the guarded
static/Function inventory, and transfer requested static/Function bytes, in that order. The
ordinary build-core Blob uploader is disabled. There is no source-path reread between freezing and
direct upload. The launcher requires every live site to report `functions_region=us-east-2`, and
the pre-upload guard rejects per-Function region overrides. The official Next adapter nevertheless
has current-deploy cache get/set authority at
runtime; this contract does not claim zero Blob authority. AG:NG imports no general Blob API and
intentionally stores no corpus, member, or provider-secret data in the seeds. Sequential writes can
partially succeed. Cancellation is deduplicated only after acknowledgement, while a rejected inner
cancellation is preserved with the triggering failure for one outer-boundary retry. Even an
acknowledged cancellation does not prove immediate remote cleanup, provider-record removal, or absence of billing. Provider token
breadth and remote storage behavior remain opaque and require reconciliation after success or
failure.

The pinned Node, Corepack, and pnpm runtime hashes must pass, and every runner action must use the
externally observed target-inventory SHA-256. `COREPACK_HOME` must have the exact
`lastKnownGood.json -> v1/pnpm/11.13.0` topology with no extra entry, and the mode-`0644`, 24-byte
LKG file must match the expected pnpm 11.13.0 bytes including its final newline. The launcher must
verify that contract before reading the token and again immediately pre-spawn. Provider
build/deploy evidence must come from the tracked guarded launcher under its exact 13-variable outer
environment with the separate empty mode-`0700` runtime HOME; it must prove that the outer `PATH`
was exactly `/usr/bin:/bin` and must never print or place the Netlify token on the command line. The
authorization-record HOME must remain separate and read-only. Each fresh private mode-`0700`
runner HOME must contain only a private `bin/node` and `bin/corepack` linked to the hash-validated
Node/Corepack entrypoints, with no `pnpm` shim; its child `PATH` must be exactly
`<fresh-child-home>/bin:/usr/bin:/bin`, with pinned pnpm resolved by Corepack through
`COREPACK_HOME`, and the entire runner HOME must be removed after exit. Evidence must also show that
the checked runner selected Git and archive tools only through the absolute
`/usr/bin/git`, `/usr/bin/unzip`, and `/usr/bin/zipinfo` paths, while the portable tracked Netlify
commands remain `corepack pnpm ...`. The complete four-unit `build-scan` must pass and bind
preliminary evidence to that same commit and inventory digest, then remove the app `.next` and four
site `.netlify` output trees. Before any `deploy` begins, ignored-path evidence must show only the
14 dependency roots plus the exact nonempty evidence root; stale build output, missing/extra
evidence, or any other ignored path is a hard failure. Before credential access and again
pre-spawn, the launcher must accept exactly five ledgers: the
`artifacts.local/preliminary/<HEAD>/<target-inventory-sha256>.json` aggregate plus one
`artifacts.local/<unit>/<fixed-site-id>/<single-build-invocation>/<HEAD>.json` `onPostBuild`
readiness record for each of the four units. Every directory must be real, non-symlink, mode `0700`;
every ledger must be real, non-symlink, single-link, nonempty, and mode `0600`. Evidence must record
the aggregate `agng-netlify-artifact-evidence-v1` schema and four
`agng-netlify-artifact-guard-evidence-v4` schemas. The aggregate must bind the same commit,
target-inventory digest, and four sites; each readiness record must bind that commit, its exact unit
and site, its single invocation UUID as both `guardInvocationId` and `deployKey`, and a null
`providerDeployId`, plus its canonical artifact-set digest. The member record must additionally
bind `agng-member-sanitizer-v2`, runtime root `/var/task`, the exact handler ZIP digest, generated
wrapper inventory, and excluded-native inventory; nonmember records must have a null member
binding. The member record must also bind the canonical empty Edge manifest and exact 15-file
regional-Blob inventory; nonmember records must bind no Blob files. A stale or second invocation,
pre-upload/provider-deploy subtree, `.preupload.json`,
symlink, or any other extra entry must fail closed. The runner must then perform the full artifact
verification, and `agng-netlify-preupload-evidence-v4` must bind the raw v4 post-build evidence
digest, artifact-set digest, exact member ZIP, regional-Blob attestation, and provider-bound
canonical member deploy-config through to the actual upload bytes. Preliminary and nonmember
evidence must have no deploy-config root or filesystem node. Provider-bearing member evidence must
bind the exact 158-byte deploy-config path and SHA-256, its provider deploy ID, and only the hash of
the matching skew-protection token. The launcher's five-ledger gate is not a substitute for
file/hash/size and deploy-output validation.

The generated member `functions-internal/___netlify-server-handler` tree is packaging staging
source rather than a directly uploaded filesystem root. The runner must require its exact
real-directory/single-handler topology and omit that raw tree from the preliminary upload
inventory. The post-build guard must still inventory every staging file and confined pnpm symlink,
bind that inventory to the exact handler ZIP, and scan every ZIP entry. The runner's independent ZIP
scan must treat every listed name as untrusted: canonical-path and case/NFKC collision checks run
before extraction, mode records are paired in archive order, and literal Info-ZIP selectors for
`[`, `*`, `?`, and `-` must resolve to exactly the original listed member name before `unzip -p`
may read it. Regression fixtures must prove that glob-like neighbors are never concatenated and must
reject duplicate, case-fold, Unicode-normalization, file/directory, traversal, separator, and
mode-suffix ambiguities. Tests must continue to reject a symlink in any actual Function, publish,
Edge, Blob, configuration, or other upload-authoritative root, a linked staging root, an extra
staged handler, and internal staging on any nonmember unit.

CI evidence must identify the split between portable security fixtures, which run on CI, and the
physical-contract tests, which are intentionally gated to the intended Darwin UID-501 host with the
pinned `/private/tmp` runtime. A skipped physical test on another host is not proof of the G4
release-machine contract.

## Hard completion rule

Provider-free G1, private-source G2, and Supabase G3 are green, while G4 is in progress and G5–G8
are unexecuted. Phase 6B remains `BLOCKED_INCOMPLETE` until the live G4–G8 acceptance
matrix in the execution prompt passes, including one real isolated cloud → local OpenAI processing
→ cloud result workflow, while the local owner application remains green and no boundary/cost
violation occurs. A scaffold, mock flow, deploy preview, or closed beta cannot be called complete
unless the owner explicitly redefines the requested scope.
