# Phase 6 hosted-private decision: Option 2A

Decision date: 2026-07-15, America/Detroit.

## Decision

**Option 2A—hosted private application with the fewest moving parts—is selected.** The production target is one persistent Railway application service containing the existing Next.js web process and the existing BullMQ worker process, one private Railway Redis service, one persistent volume attached to the application service, and one dedicated Supabase Postgres project. Dropbox and the dedicated OpenAI project remain the external provider boundaries.

This phase is a topology decision and activation runbook, not a deployment authorization. No Railway service, Supabase project, paid plan, GitHub repository, production database, production credential, public callback, or webhook was created by this decision.

## Smallest topology supporting the code as written

1. **Railway application service:** one always-on Node 24 container, one public HTTPS Railway domain, and two supervised child processes:
   - `pnpm --filter @agng/web start --hostname :: --port "$PORT"`
   - `pnpm --filter @agng/worker start`
2. **Railway persistent volume:** mounted into the application container at `/data/agng-normalized`; set `NORMALIZED_STORAGE_DIR=/data/agng-normalized`. Both child processes therefore see the same private POSIX files at the same absolute path.
3. **Railway Redis service:** reachable only over the Railway project private network through its private `REDIS_URL`. It remains the BullMQ queue/lock backend.
4. **Dedicated Supabase Postgres project:** the database of record. The application continues using its existing Better Auth tables, Drizzle migrations, and tenant-owned schema. Supabase Auth is not enabled for this application.
5. **Dropbox App Folder application:** the source and approval-gated output provider.
6. **Dedicated OpenAI project:** the model and vector-store provider, retaining the current project-level spend policy.

Only the web port is public. Redis and the normalized volume are never public. The worker has no public route.

## Why the web and worker share one Railway service

Railway volumes attach to a service. The repository requires the worker to write normalized bodies and the web process to read those same bodies later. Two independent Railway services with independent local filesystems would violate that contract unless a shared filesystem or object-storage architecture were added.

Running the two existing processes under one supervisor in one service gives them one mounted volume and one secret set. It is therefore the fewest-moving-parts deployment that preserves the current architecture. The tradeoff is deliberate: web and worker deploy/restart together, and the service should remain a singleton. Horizontal web scaling requires a shared-storage redesign and is outside Option 2A.

## Build, release, and health contract

- Package manager: pnpm `11.13.0`
- Node: `>=24.18.0 <25`
- Install: `pnpm install --frozen-lockfile`
- Build: `pnpm build`
- Migration: `pnpm db:migrate`
- Web process: `pnpm --filter @agng/web start --hostname :: --port "$PORT"`
- Worker process: `pnpm --filter @agng/worker start`
- Health/readiness: `GET /api/health`
- Knowledge check: `pnpm knowledge:verify`

The production entrypoint must use a real process supervisor that forwards `SIGTERM`, restarts crashed children, and waits for the BullMQ worker to close. A shell background operator alone is not sufficient supervision. Migrations run once as a controlled release task, not on every web request and not concurrently in both child processes.

## Supabase connection choice

Use a direct Supabase connection for migrations when the deployment network can reach the project's IPv6 endpoint. Use the Supavisor session pooler on port 5432 when the migration runner or persistent Railway service is IPv4-only. The persistent combined web/worker service should also use direct or session connectivity.

The repository's Postgres.js/Drizzle client already sets `prepare: false`, so a transaction-pooler URL is compatible in principle. It is unnecessary for this persistent singleton topology and is not the migration connection. Supabase transaction mode remains intended for transient/serverless clients and does not support prepared statements.

A current changelog review found no blocker for this repository: the application already uses Node 24, and a new Supabase project will use a currently supported Postgres release. The application does not depend on Supabase Auth, Storage, Realtime, or `supabase-js`.

## Production variable placement

The Railway application service receives the complete server-side application contract because it runs both child processes:

- Secrets: `AUTH_SECRET`, `DATABASE_URL`, `REDIS_URL`, `TOKEN_ENCRYPTION_KEY`, `OPENAI_API_KEY`, `DROPBOX_APP_SECRET`
- Server configuration: `NODE_ENV`, `APP_BASE_URL`, `OPENAI_MODEL`, `DROPBOX_APP_KEY`, `DROPBOX_REDIRECT_URI`, `DROPBOX_ACCESS_TYPE`, `MOCK_EXTERNAL_SERVICES`, `TRUST_PROXY_HEADERS`, `LOG_LEVEL`, `NORMALIZED_STORAGE_DIR`

Required production settings include `NODE_ENV=production`, `MOCK_EXTERNAL_SERVICES=false`, `TRUST_PROXY_HEADERS=true`, an HTTPS `APP_BASE_URL`, a matching HTTPS Dropbox redirect URI, and the absolute volume path. No application variable is exposed with a `NEXT_PUBLIC_*` name.

`DATABASE_URL` is injected with a direct/session value for the persistent runtime. A controlled migration command may temporarily receive a separate direct/session connection string under the same variable name. Values remain in provider secret controls and are never committed.

## Dropbox production endpoints

After Railway generates the final HTTPS domain:

- OAuth callback: `https://<railway-domain>/api/dropbox/oauth/callback`
- Webhook: `https://<railway-domain>/api/dropbox/webhook`

Register the callback exactly, update both `APP_BASE_URL` and `DROPBOX_REDIRECT_URI`, deploy, and validate OAuth before adding the webhook. The webhook remains HMAC-SHA256 verified against `DROPBOX_APP_SECRET`, operates on the exact raw body, and returns quickly after enqueueing work. Localhost remains a separate registered redirect during local development.

## Deployment order

1. Restore or initialize trustworthy Git metadata for this workspace, create a private GitHub repository, and perform the redacted secret/history checks.
2. Create a dedicated Supabase project in the chosen production region. Do not reuse an unrelated project merely because it already exists.
3. Create one Railway project with one persistent application service, one Redis service, and one volume mounted at `/data/agng-normalized`.
4. Configure the Node/pnpm versions, install/build commands, supervised two-process entrypoint, private Redis reference, health check, singleton replica count, and all production variables.
5. Run `pnpm knowledge:verify`, then `pnpm db:migrate` once with a direct/session Supabase connection.
6. Start the combined service and require `/api/health` to report PostgreSQL, migrations, Redis, worker registration, Dropbox configuration, and OpenAI configuration healthy.
7. Provision the first production owner with `pnpm db:create-user --email <normalized-email> --name "Corpus Owner" --workspace "Private Corpus"`, using a secret-injected password value. Do not run `db:seed` in live mode.
8. Register and validate the Railway Dropbox OAuth callback, reconnect Dropbox, reconfirm the production corpus/output boundaries, and then register the verified webhook.
9. Repeat a one-document live smoke test before promoting the full corpus or enabling routine webhook synchronization.
10. Configure and test PostgreSQL and volume backups, restore procedures, Redis persistence appropriate to queue continuity, log redaction, spend alerts, and worker/queue monitoring.

## Preconditions still requiring owner authorization

The connected Supabase organization is currently on the Free plan and contains an existing healthy project named `fieldbook`. That project was not inspected beyond safe project metadata and is treated as unrelated. A dedicated AG:NG production project should be created only after the owner chooses the region/tier and accepts the provider-reported cost.

Railway account/project creation, billing, region, and any paid resource selection likewise require the owner to review and approve the provider quote. The final production owner email must also be supplied at provisioning time. These are deployment inputs, not missing architecture decisions.

## Historical Git and secret-readiness finding

The following finding records the state on 2026-07-15. It was superseded during Phase 6B: trusted
Git metadata was restored, the complete history and proposed source were scanned without findings,
and `de0la0cruz/agng-corpus-architect` was created and provider-verified as private before the
non-force push.

The workspace contains `.gitignore`, and `.env` is ignored by its rule, but the current workspace copy has no `.git` metadata: `git status` reports that it is not a Git repository. Consequently, Git history cannot yet be audited and no safe GitHub push can be certified from this copy. Do not publish it until the intended repository history is restored or a new private repository is initialized deliberately and the source tree is scanned without printing secret contents.

Minimum pre-push checks after Git metadata exists:

```bash
git status
git check-ignore .env
git ls-files .env .env.local
```

The final command must print nothing. Also inspect the entire proposed commit and Git history for credential patterns before the first push.

## Operational consequences

- Keep one Railway application replica while normalized storage remains a service-attached POSIX volume.
- Back up PostgreSQL and `NORMALIZED_STORAGE_DIR` as one recovery set; the database contains locators whose files must be restored consistently.
- Treat the volume as sensitive source-derived storage and verify the provider's encryption, backup, deletion, and access-control settings during provisioning.
- Keep Redis private and alert on queue depth, queue age, failures, retries, and zero registered workers.
- Preserve Dropbox sources as read-only and require explicit approval for output writes.
- Keep the three ontology files immutable and include the checked-in knowledge directory in the deployment image.

## Current primary references

- Railway persistent services: <https://docs.railway.com/services>
- Railway volumes: <https://docs.railway.com/volumes>
- Railway private networking: <https://docs.railway.com/private-networking>
- Railway Redis: <https://docs.railway.com/databases/redis>
- Railway public domains and TLS: <https://docs.railway.com/networking/public-networking>
- Supabase Postgres connections: <https://supabase.com/docs/guides/database/connecting-to-postgres>
- Supabase prepared-statement guidance for Drizzle: <https://supabase.com/docs/guides/troubleshooting/disabling-prepared-statements-qL8lEL>
- Supabase changelog: <https://supabase.com/changelog.md>
