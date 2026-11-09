# Phase 2 redacted live-activation audit

Audit date: 2026-07-14, America/Detroit.

Scope: read-only repository and current-platform audit. No credential values were read or printed, no external provider API was called, no deployment was created, and no production code or remote database was changed.

## 1. Environment-variable contract

The application schema recognizes these names. The categories below describe effective process use; all values remain server-side because the repository defines no `NEXT_PUBLIC_*` variable.

### Both web and worker

- `NODE_ENV`
- `AUTH_SECRET` — used by the web; the worker's shared live-mode validator currently also requires the name even though worker job code does not consume the value
- `DATABASE_URL`
- `REDIS_URL`
- `TOKEN_ENCRYPTION_KEY`
- `NORMALIZED_STORAGE_DIR`
- `OPENAI_API_KEY`
- `OPENAI_MODEL`
- `DROPBOX_APP_KEY`
- `DROPBOX_APP_SECRET`
- `DROPBOX_REDIRECT_URI`
- `MOCK_EXTERNAL_SERVICES`

### Web-only behavior

- `APP_BASE_URL`
- `DROPBOX_ACCESS_TYPE`
- `TRUST_PROXY_HEADERS`

### Worker-only behavior

- `LOG_LEVEL`

### Migration-only

There is no migration-only name. `pnpm db:migrate` reads only `DATABASE_URL`, which is also used by both runtime processes.

### Local-only

There is no intrinsically local-only name. Local/mock activation uses local values for `NODE_ENV`, `APP_BASE_URL`, `DATABASE_URL`, `REDIS_URL`, `DROPBOX_REDIRECT_URI`, `NORMALIZED_STORAGE_DIR`, and `MOCK_EXTERNAL_SERVICES`; the same names take deployment-appropriate values in production. Docker Compose's PostgreSQL container variables are internal Compose configuration, not additional application activation variables.

### Public/non-secret configuration

Non-secret by type: `NODE_ENV`, `APP_BASE_URL`, `OPENAI_MODEL`, `DROPBOX_APP_KEY`, `DROPBOX_REDIRECT_URI`, `DROPBOX_ACCESS_TYPE`, `MOCK_EXTERNAL_SERVICES`, `TRUST_PROXY_HEADERS`, and `LOG_LEVEL`. They are still server environment variables in this implementation. Treat `NORMALIZED_STORAGE_DIR` as sensitive deployment and corpus-storage metadata rather than public configuration.

Secret or credential-bearing names: `AUTH_SECRET`, `DATABASE_URL`, `REDIS_URL`, `TOKEN_ENCRYPTION_KEY`, `OPENAI_API_KEY`, and `DROPBOX_APP_SECRET`.

In live mode, the shared validator requires `AUTH_SECRET`, `DATABASE_URL`, `REDIS_URL`, `TOKEN_ENCRYPTION_KEY`, `OPENAI_API_KEY`, `DROPBOX_APP_KEY`, `DROPBOX_APP_SECRET`, and `DROPBOX_REDIRECT_URI`. Production correctness additionally requires explicit production values for the URL, mode, model, access-type, storage, proxy, and logging settings rather than relying accidentally on development defaults.

## 2. Dropbox OAuth callback

- Route path: `/api/dropbox/oauth/callback`
- Local exact URI: `http://localhost:3000/api/dropbox/oauth/callback`
- Production exact pattern: `https://<production-host>/api/dropbox/oauth/callback`

`DROPBOX_REDIRECT_URI` must equal the URL constructed from `/api/dropbox/oauth/callback` and `APP_BASE_URL`; the Dropbox App Console registration must match exactly. Production uses HTTPS. HTTP is accepted only for localhost or `127.0.0.1` development.

## 3. Dropbox webhook

- Route path: `/api/dropbox/webhook`
- Production pattern: `https://<production-host>/api/dropbox/webhook`

Verification behavior:

1. `GET` validates a 1–255-character challenge and echoes it as `text/plain` with `X-Content-Type-Options: nosniff`.
2. `POST` reads at most 1 MiB of exact raw request bytes.
3. It validates the 64-hex-character `X-Dropbox-Signature` by computing HMAC-SHA256 with `DROPBOX_APP_SECRET` and comparing digests in constant time.
4. Only after authentication does it decode UTF-8 and validate the JSON payload shape.
5. It enqueues cursor-based synchronization work and returns HTTP 200 quickly. Invalid signatures return 403; configuration/processing failure is redacted.

Dropbox sends account IDs, not changed file contents. The worker discovers changes with the saved `list_folder/continue` cursor. Manual synchronization and polling remain recovery paths.

## 4. Dropbox scopes and called endpoints

Exactly four scopes are requested:

- `account_info.read` — `usersGetCurrentAccount`
- `files.metadata.read` — `filesListFolder` and `filesListFolderContinue`; also required for webhook notifications
- `files.content.read` — `filesDownload`
- `files.content.write` — `filesUpload`, `filesUploadSessionStart`, `filesUploadSessionAppendV2`, and `filesUploadSessionFinish`

`authTokenRevoke` is also called during disconnect. No sharing, contacts, team-administration, or account-write scope is requested.

## 5. First-user provisioning

There is no public signup or provisioning screen. Better Auth email/password login is enabled and signup is disabled. Provision the first live workspace/account from a trusted shell:

```bash
read -r -s -p "Initial password: " AGNG_INITIAL_PASSWORD
export AGNG_INITIAL_PASSWORD
pnpm db:create-user --email owner@example.com --name "Corpus Owner" --workspace "Private Corpus"
unset AGNG_INITIAL_PASSWORD
```

Optional flags are `--slug` and `--password-env`. The password source defaults to the `AGNG_INITIAL_PASSWORD` environment name and must contain 12–128 characters. The CLI hashes it and creates/updates a Better Auth credential account; it does not print plaintext. With the repository-pinned pnpm 11.13.0, omit the extra `--` separator: including it forwards a literal positional argument to Node 24 and fails. The live sign-in screen is the ordinary email/password form at `/sign-in`.

## 6. Commands and health route

- Build: `pnpm build`
- Web start: `pnpm --filter @agng/web start`
- Worker start: `pnpm --filter @agng/worker start`
- Migration: `pnpm db:migrate`
- Mock seed: `pnpm db:seed`
- Initial live user: `pnpm db:create-user -- ...`
- Health/readiness: `GET /api/health`

The live health route checks PostgreSQL reachability, checked-in migration-journal currency, Redis, at least one registered BullMQ worker, and presence of Dropbox/OpenAI configuration. It returns HTTP 200 with `status: ok` only when all are ready; otherwise it returns 503 with `status: degraded`. Mock mode reports deterministic mock checks and does not prove actual PostgreSQL/Redis reachability.

## 7. Seed behavior

`db:seed` creates a deterministic mock user and mock workspace only. It refuses to run when `MOCK_EXTERNAL_SERVICES=false`. It does not create a live credential account. Therefore the classification is **mock user only**, not live user or both.

## 8. Supabase connection compatibility

Verified repository fact: the database driver is Postgres.js through Drizzle and sets `prepare: false`, so it avoids the prepared statements that Supabase transaction pooling does not support. Runtime web queries are therefore compatible in principle with a Supabase transaction-pooler URL. The persistent worker can also speak through that URL, although it is not the preferred topology for a persistent client.

Verified provider contract: Supabase designates direct connections for migrations and persistent backends, session pooling as the IPv4 alternative for persistent backends, and transaction pooling for transient/serverless clients. Direct connections are specifically documented for migrations. Transaction mode requires prepared statements to be disabled.

Recommendation: inject a direct Supabase connection for `pnpm db:migrate`; use the Supavisor session pooler when the migration runner is IPv4-only. After migration, the Netlify-hosted web runtime may use the transaction pooler because this code disables prepared statements. Prefer direct/session connectivity for the continuously running worker. The repository currently has one name, `DATABASE_URL`, so use different injected values per migration and runtime process rather than storing multiple URLs in source.

## 9. Netlify compatibility of the web app

Verified repository fact: `apps/web` is a conventional Next.js 16.2 App Router application with route handlers and Node.js server dependencies. There is no `netlify.toml`, `.openai/hosting.json`, Dockerfile, or other production deployment manifest in the repository.

Verified current platform fact: Netlify's current OpenNext adapter supports App Router, SSR, route handlers/API routes, Server Actions, and modern Next.js versions automatically.

Conclusion: the **web application code is a plausible zero-source-modification Netlify deployment**, provided the Netlify project is configured for this pnpm monorepo, Node 24, the correct build/package root, all server environment variables, external PostgreSQL/Redis, the separate worker, and the persistent storage contract. This has not been proven by an actual deploy, and “zero source modification” does not mean zero platform configuration. The complete system cannot run solely as the generated Next.js Netlify Function without changing the worker/storage architecture.

## 10. Why the BullMQ worker is not an ordinary Netlify Function

The current worker:

- creates a continuously registered BullMQ `Worker` that blocks on Redis for new jobs;
- must remain alive between unrelated webhook/UI requests;
- owns Redis job locks, concurrency four, retry/backoff behavior, and one-second cancellation polling;
- serializes work per tenant/corpus root in process memory;
- listens for completed/failed job events;
- requires `SIGINT`/`SIGTERM` handling and graceful `worker.close()`;
- must be externally supervised and restarted after crashes;
- performs synchronization, parsing, indexing, synthesis, cleanup, and potentially large provider transfers whose lifetime is not bounded to a single HTTP request;
- needs durable normalized files to survive invocations and deployments.

An ordinary Netlify Function is invocation-scoped, not a permanently subscribed Redis consumer, and has a finite execution window. A Background Function can run asynchronously for up to 15 minutes, but still exits and therefore does not implement BullMQ's continuously registered consumer, signal-supervised lifecycle, indefinite polling, or persistent local storage. Replacing the worker with Netlify Functions/Async Workloads would be an architectural change, not a deployment setting.

## 11. Filesystem assumptions unsafe on serverless hosting

- `NORMALIZED_STORAGE_DIR` is a persistent, mutable, checksum-addressed filesystem shared by worker writes and web retrieval reads. It must survive deploys/restarts and remain consistent with PostgreSQL locators, backups, and deletion jobs.
- Writes require recursive private directories, exclusive temporary files, `fsync`, atomic rename, read-back integrity checks, and recursive deletion.
- The web process reads those files later by locator, so separate ephemeral function filesystems cannot satisfy the contract.
- The ontology loader walks upward from `process.cwd()` to locate checked-in `knowledge/regex` files and reads the base database, calibration manifest, and overlay synchronously. A deployment bundle must include those files at a discoverable path; an adapter that omits monorepo data files would fail startup/job execution.
- A relative `NORMALIZED_STORAGE_DIR` assumes a stable working directory. Production guidance already recommends an absolute mounted path.

Static bundled ontology files can work on serverless when explicitly included and read-only. Mutable normalized corpus bodies cannot safely use an invocation-local or deploy-local filesystem as written.

## 12. Smallest production topology supporting the code as written

1. One HTTPS Next.js web service exposing UI, auth, API routes, OAuth callback, webhook, and `/api/health`. Netlify is one possible web host after configuration and deployment validation.
2. One continuously supervised Node 24 BullMQ worker process running `pnpm --filter @agng/worker start` with graceful shutdown.
3. One PostgreSQL database. Use direct/session connectivity for migrations and the persistent worker; transaction pooling is suitable for a serverless web runtime because prepared statements are disabled.
4. One Redis service compatible with BullMQ and persistent enough for durable job coordination.
5. One persistent, encrypted, private POSIX filesystem mounted at the same `NORMALIZED_STORAGE_DIR` path for worker writes and web reads, backed up consistently with PostgreSQL. If web and worker are on different hosts, this must be shared storage.
6. Server-side secret injection, outbound HTTPS access to Dropbox/OpenAI, and a public HTTPS route for the Dropbox webhook.

A practical minimum is therefore **one web deployment + one worker service + PostgreSQL + Redis + shared persistent storage**. Replacing shared POSIX storage with object storage or replacing BullMQ with a serverless-native queue requires code changes and falls outside “supports the code as written.”

## Verified sources

- Repository: `.env.example`, `packages/shared/src/config.ts`, `packages/db/src/client.ts`, `packages/db/src/migrate.ts`, `packages/db/src/seed.ts`, `packages/db/src/create-user.ts`, `apps/web/lib/auth.ts`, `apps/web/lib/dropbox-service.ts`, Dropbox OAuth/webhook routes and adapter, `apps/web/app/api/health/route.ts`, `apps/worker/src/index.ts`, `apps/worker/src/queue.ts`, normalized-storage implementations, ontology loader, package scripts, and setup/security/operations documentation.
- Current Supabase connection guidance: <https://supabase.com/docs/guides/database/connecting-to-postgres>
- Current Netlify Next.js guidance: <https://docs.netlify.com/build/frameworks/framework-setup-guides/nextjs/overview/>
- Current Netlify Background Functions guidance: <https://docs.netlify.com/build/functions/background-functions/>
