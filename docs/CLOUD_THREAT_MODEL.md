# Cloud Threat Model

## Status and method

This is the Phase 6B security design and verification checklist. It extends, but does not replace,
`docs/SECURITY.md`. Stage 1 controls are provider-free and must still be proved against real
Netlify/Supabase preview infrastructure before they are live claims.

Stage 1 now contains the production portal database/Storage composition, confirmed-Identity
zero-quota onboarding, persistent device verifier/nonce store, exact initial/rotation/re-pair
ceremonies with response recovery, outbound production relay, owner export, and worker integration
in source with focused provider-free tests. The final canonical aggregate, Phase 6B Playwright
journey, persistent owner-controlled Mac installation, and every real Netlify/Supabase/provider
check remain incomplete. Local source and injected tests are not substitutes for those live
controls.

Classifications used below:

- **Implemented/provider-free** — code or schema exists locally; no real provider proof yet.
- **Required/live** — must pass against the real preview/production boundary.
- **Residual** — a risk that remains after controls and must be disclosed/operated.

## Protected assets

- Local owner session, workspace, Corpus-18, Dropbox roots/tokens, OpenAI key/project, provider
  mappings, vector stores, normalized bodies, provenance, approvals, and audit.
- Cloud member Identity subject/session, profile, uploads, prompts/request parameters, conversations,
  archive projections, memory selections, quotas, deletion state, and policy acceptance.
- Bridge private key, device enrollment/revocation state, nonce history, leases, idempotency maps,
  local outbox, and protocol/build identity.
- Restricted cloud database credentials, Storage signing/deletion capability, private objects,
  migration credentials, and provider dashboards.
- Budget allocations and global stop/maintenance controls.

## Security principals

| Principal         | Permitted authority                                                            | Explicitly forbidden                                                               |
| ----------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| Anonymous browser | Public landing/method/status/Privacy/Terms/signup/signin/recovery only         | Member data, uploads, jobs, pairing administration, owner routes                   |
| Verified member   | Own approved workspace and self-service mutations within quota                 | Owner/admin/bridge role, cross-member access, provider/corpus configuration        |
| Station pairer    | One short-lived enrollment/revocation ceremony                                 | General admin, member listing/content/quota, owner session                         |
| Member gateway    | Server-verified member operations and exact Storage issuance/streaming         | Device impersonation, local compute, provider calls                                |
| Device gateway    | Exact signed allowlisted device operations                                     | Browser session, arbitrary SQL, arbitrary owner command                            |
| Local bridge      | Outbound relay, local import/enqueue, progress/result/deletion acknowledgement | Inbound listener, direct Supabase DB, provider-secret copy, second BullMQ consumer |
| Local owner       | Existing local owner powers plus reason-coded Cloud Control                    | Invisible impersonation or silent evidence rewrite                                 |
| Migration role    | Controlled cloud schema migrations                                             | Ordinary request runtime                                                           |

## Trust-boundary threats and controls

| Threat                                               | Required control                                                                                                                                                                                                                                                                                                                                                   | Evidence target/status                                                      |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Browser forges member/tenant ID                      | Derive subject from `getUser()`; immutable subject mapping; server-derived internal UUID; transaction-local RLS context                                                                                                                                                                                                                                            | Contract/schema controls provider-free; real member A/B test required       |
| BOLA/IDOR across job/upload/artifact/memory/deletion | Ownership on every row/object; exact server-generated paths; same-origin BFF; RLS defense in depth; non-oracular safe errors                                                                                                                                                                                                                                       | Real guessed/list/race/signed-capability tests required                     |
| Editable role metadata creates privilege             | Ignore `user_metadata`; only server-controlled role/config; recheck private control record                                                                                                                                                                                                                                                                         | Netlify Identity preview test required                                      |
| Stale JWT after suspension/deletion                  | Every protected call rechecks current `account_status`; egress/new admission blocked immediately; narrow Identity admin action                                                                                                                                                                                                                                     | Live stale-token test required                                              |
| CSRF/forged Origin                                   | Same-origin APIs; `verifyRequestOrigin()`/exact allowed origin; CSRF token where cookie semantics require; state-changing method/content-type/body checks                                                                                                                                                                                                          | Gateway unit plus HTTPS preview test required                               |
| CORS wildcard/credential leak                        | No wildcard credentialed CORS; exact same-origin BFF; only signed exact-path Storage byte transfer is cross-origin                                                                                                                                                                                                                                                 | Header/deploy inspection required                                           |
| XSS in filename/Markdown/citation/diagram/error      | Treat output as untrusted; inert text; sanitize bounded Markdown; server-render diagrams; CSP; no raw provider HTML                                                                                                                                                                                                                                                | Browser hostile-fixture tests required                                      |
| Public/guessable Storage                             | Private buckets; opaque member/job/object keys; no browser listing; exact create-only signed ingress; same-origin egress                                                                                                                                                                                                                                           | Real publishable-key/object tests required                                  |
| Upload overwrite/path smuggling                      | Server-generated paths; no upsert; original filename display-only; uniqueness and manifest binding                                                                                                                                                                                                                                                                 | Contract, Storage integration, concurrency tests                            |
| Issued ingress token survives suspension             | No read/list/overwrite; current status and manifest rechecked before processing; short provider-supported lifetime                                                                                                                                                                                                                                                 | **Residual:** documented two-hour bearer write capability                   |
| Signed download survives revocation                  | Do not expose general signed egress URLs; gateway streams after current authorization                                                                                                                                                                                                                                                                              | Live copied-URL test required                                               |
| Browser receives service/database key                | No secret in `NEXT_PUBLIC_*`; site controls only; bundle/source-map/log scan; restricted DB roles                                                                                                                                                                                                                                                                  | Pre-push and deploy-output scans required                                   |
| Free-plan all-scope env exposure                     | Keep secrets out of source/config; minimize build surface; scan build output because Functions-only scopes require Pro                                                                                                                                                                                                                                             | **Residual:** Free cannot restrict site vars to Functions-only scope        |
| Malicious document/parser exploit                    | Allowlist, magic/type/size/checksum/page/decompression limits; quarantine; no code/URL execution; staged import                                                                                                                                                                                                                                                    | Parser/quarantine adversarial suite required                                |
| Document prompt injection                            | Corpus is untrusted evidence; frozen sources; server instructions; bounded tools; application-issued citations; post-validation                                                                                                                                                                                                                                    | Existing local boundary plus member-tenant tests required                   |
| Owner corpus extraction                              | Default profile is uploads-only; explicit public aliases/revisions; excerpt/output/rate limits; no bulk download/enumeration                                                                                                                                                                                                                                       | Publication/profile acceptance required                                     |
| Cross-member normalized/vector leakage               | One local tenant namespace/mapping per Identity subject; no shared unscoped store/cache/conversation                                                                                                                                                                                                                                                               | Local tenant-adversarial tests required                                     |
| Member mutates Dropbox/ontology/provider             | Portal dependency boundary and absent routes; no provider adapters/credentials; local owner-only operations                                                                                                                                                                                                                                                        | Import graph and deployed-output audit required                             |
| SSRF via URL/avatar/import/reference                 | No user-provided server fetch; no arbitrary webhook/import URL; allowlisted provider endpoints only                                                                                                                                                                                                                                                                | Endpoint/schema scan and hostile tests                                      |
| Bridge key theft                                     | Keychain private key; one device; narrow routes; rotation/revocation; no other cloud/provider secrets on bridge                                                                                                                                                                                                                                                    | Pairing/rotation and lost-Mac drill required                                |
| Enrollment theft                                     | Short-lived one-use code + controlled Identity pairer + signed key challenge + local/cloud identity confirmation                                                                                                                                                                                                                                                   | Real single-use/expiry/wrong-subject tests required                         |
| Signature confusion/replay                           | Domain-separated length-prefixed payload; exact body SHA; method/path/version/device/timestamp/nonce; 5-minute skew; persisted nonce                                                                                                                                                                                                                               | Provider-free byte fixtures; real device gateway tests required             |
| Protocol downgrade                                   | Reject unknown major; safe `incompatible_protocol`; no guessed compatibility                                                                                                                                                                                                                                                                                       | Implemented in shared contracts; gateway test required                      |
| Lease race/duplicate provider call                   | Atomic claim/lease; exact token/device/row version; durable cloud-start receipt; pre-call abort outbox if the local gate closes; one application attempt with SDK retries disabled for member work; exact settlement/result fences                                                                                                                                 | Concurrency/crash/reclaim/lost-ack suite required                           |
| Ambiguous provider outcome after start               | Terminal non-retryable incident; exact signed evidence binding; reservation retained across rollover; global spend pause; exact-dashboard or conservative-maximum owner settlement; no fabricated usage/result                                                                                                                                                     | Provider-free replay/rollover/deletion tests; live dashboard drill required |
| Filesystem result written but DB commit fails        | Deterministic canonical locators; durable pre-write recovery marker; hash-bound reconcile/preserve/cleanup; repeated write may confirm only identical bytes                                                                                                                                                                                                        | Crash/commit-failure/adversarial storage tests required                     |
| Forged completion/result                             | Completion requires signed lease holder, expected row version, local outbox identity, exact checksum/metadata                                                                                                                                                                                                                                                      | Device gateway integration test required                                    |
| Registration/queue/storage flooding                  | Invite-only pilot; two coarse Netlify rate rules; atomic identity/global quotas; upload caps; kill switch; 90% pause                                                                                                                                                                                                                                               | Real rate-limit/admission/concurrency tests required                        |
| Denial of wallet                                     | Free hard limits; zero provider allowance by default; local provider allocation/kill switch; no automatic paid upgrade                                                                                                                                                                                                                                             | Dashboard and provider-allocation acceptance required                       |
| Deletion race/resurrection                           | Immediate access block; explicit saga; Storage API confirmation; pseudonymous tombstone; idempotent local acknowledgement                                                                                                                                                                                                                                          | Partial-failure/retry/cross-user tests required                             |
| Compromised Netlify/Supabase credential              | Least-privilege roles; rotate; maintenance; revoke device; inspect audit; never restore deleted content                                                                                                                                                                                                                                                            | Incident drill/manual runbook required                                      |
| Failed corrected deploy retains an atomic artifact   | Unique commit/unit/invocation title; delayed-visibility reconciliation (zero remains indeterminate); truthful candidate-live state after baseline restore; durable seal-bound rejection ledger; exact action-time deletion with two-call maximum, provider absence, every artifact Function URL plus member-root 404 proof; no credential restoration on ambiguity | Corrective-release hostile/crash-retry suite; live provider proof required  |
| Owner misuse/invisible inspection                    | Disclosed owner access; reason required; append-only local/cloud audit; no impersonation                                                                                                                                                                                                                                                                           | Owner Cloud Control test required                                           |
| Concurrent untrusted process under owner UID         | Trusted local OS/session prerequisite; exclusive release window; stop unreviewed same-UID processes; descriptor/inode/mode/hash binding                                                                                                                                                                                                                            | **Residual:** guards are not a sandbox against the owning principal         |

## Bridge request authentication

Every device request signs a canonical, domain-separated envelope containing:

```text
protocol version
HTTP method
canonical /bridge/v1 path
SHA-256 of exact transported body bytes
UTC timestamp
unique nonce
device UUID
```

The signature contract is Ed25519. The gateway core rejects malformed/unsupported routes,
operation/path/body mismatches, unsupported contract versions, and stale/future timestamps. The
production Postgres device adapter passes the exact body bytes and signing fields to the restricted
bridge database runtime. That runtime locks the active device key, verifies the raw Ed25519
signature, and consumes the hashed nonce plus exact request identity in the same transaction before
dispatch. Provider-free tests cover both the production adapter/runtime seam and injected replay
fixtures. A real multi-instance HTTPS preview must still prove wrong/revoked-key, duplicate-nonce,
device/build, and lease rejection before this becomes a live operational claim. Device verification
and member Identity remain disjoint; neither may satisfy the other.

The default replay/skew window in shared contracts is 300 seconds. Nonce retention must cover at
least the full replay window. Clock failure produces a safe offline/degraded state, never acceptance.

## Database and RLS controls

- `cloud_control` and `cloud_private` are not browser Data API schemas.
- Application tables live outside `public`; unnecessary default grants are revoked.
- `anon`, `authenticated`, and `service_role` receive no custom-schema authority merely because
  Supabase created them.
- Migration, portal runtime, and bridge-gateway runtime are separate non-owning roles without
  `BYPASSRLS`.
- Every application table uses RLS as defense in depth. The production member BFF adapter and cloud
  database runtime derive the internal member UUID from the verified server context, then call the
  private member-context setter with transaction-local `set_config(..., true)` in the same
  transaction as the query. Real member-A/member-B and pooled-connection tests remain live gates.
- Transaction pooler usage must explicitly disable prepared statements and prove no context leakage.
- Private functions have fixed/empty `search_path`, fully qualified objects, and no `PUBLIC` execute.
- State transitions, immutable identity fields, row versions, foreign keys, unique idempotency keys,
  retention, and lease constraints are database-enforced.
- Supabase security/performance advisors and anonymous/member A/member B/runtime/device/migrator
  permission tests are live gates.

## Portal and response controls

The repository contains production header configuration and bounded Function response code with
provider-free configuration tests. These controls are not live claims until an optimized deploy
and live HTTPS response inspection pass.

- Public shells may be cached; authenticated and user-specific responses are `private, no-store` in
  both CDN and function responses.
- Target production headers must include HSTS, a conservative CSP, `frame-ancestors 'none'`, `nosniff`,
  restrictive Referrer/Permissions policies, and no wildcard credentials.
- Public errors contain only opaque request/job ID, safe stage/code, retryability, and a bounded
  message.
- Logs contain opaque IDs, states, hashes, counts, latency, and safe classes—not prompts, source or
  result bodies, cookies/JWTs, authorization headers, private paths, credentials, or raw provider
  responses.
- Netlify Free currently supports two code-based rate-limit rules. One is reserved for the member
  gateway and one for the device gateway; database quotas remain the economic authority.

## Secret placement

| Secret                                                | Allowed location                                    | Forbidden locations                                     |
| ----------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------- |
| Local OpenAI/Dropbox/auth/encryption/PostgreSQL/Redis | Existing ignored local environment/server stores    | Netlify, Supabase rows, browser, Git, docs, screenshots |
| Bridge Ed25519 private key                            | macOS Keychain                                      | `.env`, cloud, logs, backups, browser                   |
| Cloud runtime DB URL                                  | Netlify site secret controls                        | browser, Git, `netlify.toml`, local bridge              |
| Cloud Storage secret key                              | Minimal Netlify signer/deleter adapter only         | general table/job service, browser, bridge, Git         |
| Cloud migration URL                                   | Controlled migration environment only               | ordinary runtime/browser/Git                            |
| Public Supabase project URL/publishable key           | Browser only when required for exact signed ingress | Authority for tables/listing/general Storage            |

**Dated platform fact (2026-07-16):** Netlify environment-variable scope restriction is a Pro/
Enterprise feature. On Free, site variables are effectively available to all scopes. This is an
accepted plan constraint only if the build/bundle/output scans prove secrets are never emitted and
the site has a minimal build/dependency boundary.

## Residual risks

1. A valid, unexpired signed ingress token is a bearer write capability for its exact object path
   until provider expiry, documented by Supabase as two hours.
2. Netlify/Supabase control their platforms and can process stored data. The design is not
   end-to-end encrypted from the owner or providers.
3. A compromised owner Mac or owner account can access member data; reason-coded audit provides
   accountability, not technical prevention against the owner.
4. Free projects may pause or exhaust fixed limits. Availability is best-effort and must fail into
   read-only/offline state.
5. Cancellation cannot necessarily recover cost after a provider call starts.
6. Ed25519 request authentication does not protect a fully compromised Mac while its key is usable;
   break-glass revocation and rotation are required.
7. Provider/platform incident response may require dashboard actions that cannot be fully automated
   at this budget.
8. The guarded launcher trusts the local OS and intended owner UID. A compromised owner session or
   untrusted same-UID process can read the Netlify CLI credential and call provider APIs directly;
   inode checks, hashes, modes, and launch guards detect bounded workflow drift but cannot sandbox
   that principal. Releases therefore require an exclusive local/provider window.

## Release security gate

No public processing is allowed until all items below have live evidence:

- two real HTTPS Identity members and member A/member B isolation;
- no owner route/package/knowledge/local migration/secret in deploy output;
- real RLS/role/advisor and private Storage tests;
- replay/tamper/revocation/lease/idempotency tests;
- offline queue and one provider-free relay without duplication;
- retention cleanup and partial deletion recovery;
- watermarks, maintenance, global intake pause, and local provider-spend pause;
- bundle/source-map/log/Git/history secret scans;
- owner-approved policy, public profile, budget, pairing, and one bounded live workflow.
