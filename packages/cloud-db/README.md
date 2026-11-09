# AG:NG cloud control-plane migrations

This package is a separate migration track for the Phase 6B Supabase control plane. It never
reuses the local `DATABASE_URL`, local Drizzle journal, or any local owner table.

The repository head is `0008_revoke_recovery_composite_type_usage`; the hosted preview project
remains at the separately verified `0005` checkpoint. G5 is unexecuted. Source presence alone does
not authorize applying `0006`–`0008` to that project.

## Boundaries

- Application relations live only in the unexposed `cloud_control` and `cloud_private` schemas.
- Netlify Identity remains authoritative; no table or policy uses Supabase Auth claims.
- `cloud_portal_runtime` can read only the exact RLS-filtered columns consumed by member-safe
  projections and call an explicit member routine allowlist. It has no whole-table or direct
  private-record privilege.
- `cloud_bridge_gateway_runtime` has no direct table privilege. It can call only signed-device
  routines after the raw device gateway establishes transaction-local device context.
- All five runtime roles are non-login group roles, own no relation, and have no `BYPASSRLS`.
- `anon`, `authenticated`, `service_role`, and `PUBLIC` receive no custom-schema authority.
- A non-login `cloud_schema_owner` owns relations and privileged routines. The migration role is
  the only application group path that may assume it; Supabase's controlled provider administrator
  necessarily retains its catalog-created `SET` edge and is never an application runtime identity.

## Controlled migration

Run migrations only from a controlled release shell with the exact credential-free project origin
and its bound direct or session-pooler migration connection. The connection URL must have exactly
one query parameter: `sslmode=verify-full`.

```bash
CLOUD_DEPLOYMENT_ENVIRONMENT=preview \
CLOUD_SUPABASE_PROJECT_URL='https://<project-ref>.supabase.co' \
CLOUD_DATABASE_URL_MIGRATIONS='<bound direct/session URL ending ?sslmode=verify-full>' \
pnpm --filter @agng/cloud-db migrate
```

The runner intentionally ignores `DATABASE_URL` and `CLOUD_DATABASE_URL_RUNTIME`, verifies every
file against the separate checksum journal, disables prepared statements, applies each explicit SQL
transaction once, and records its checksum. It is not imported by the portal, bridge, request path,
or startup path.

The first application requires a Supabase database administrator because it creates non-login group
roles and the two schemas. After migration, create or rotate the five environment-specific LOGIN
principals through the controlled utility below. Supply the administrator URL and five independently
generated passwords only through the process environment or a hosting secret runner; the utility
never prints or persists them and the migration history never contains them.

Supabase's managed `postgres` role is a non-superuser `CREATEROLE` administrator. The baseline
therefore creates every protected group role once with all elevated attributes disabled and then
asserts the catalog contract; it never tries to remediate those attributes with privileged
`ALTER ROLE` clauses. A pre-existing protected group-role name aborts the transaction. On
PostgreSQL 17, the group-role bootstrap sets `createrole_self_grant` to `set` and requires exactly
two creator rows per group: an OID-10 superuser `ADMIN` grant without `SET`, plus a non-superuser
`postgres` self-grant with `SET` but without `ADMIN` or `INHERIT`. The setting is reset immediately
afterward.

```bash
CLOUD_DEPLOYMENT_ENVIRONMENT=preview \
CLOUD_SUPABASE_PROJECT_URL='https://<project-ref>.supabase.co' \
CLOUD_DATABASE_URL_ADMIN='<bound direct/session URL ending ?sslmode=verify-full>' \
CLOUD_PORTAL_DATABASE_PASSWORD='…' \
CLOUD_BRIDGE_DATABASE_PASSWORD='…' \
CLOUD_RETENTION_DATABASE_PASSWORD='…' \
CLOUD_DELETION_DATABASE_PASSWORD='…' \
CLOUD_OWNER_EXPORT_DATABASE_PASSWORD='…' \
pnpm --filter @agng/cloud-db provision:runtime-logins
```

Repeat with `CLOUD_DEPLOYMENT_ENVIRONMENT=production` and different passwords. The utility creates
`agng_<environment>_{portal,bridge,retention,deletion,owner_export}_login` as `LOGIN NOINHERIT` principals, grants
each exactly one matching NOLOGIN runtime group, revokes the other runtime-group memberships, fixes
its search path to `pg_catalog`, and rotates all five atomically. Build each service's database URL
in the platform secret manager from its matching login name and password. Never use the Supabase
administrator, migration, schema-owner, or service-role credential in a web/bridge/maintenance
runtime.

The login provisioner pins `createrole_self_grant` to empty. A newly created hosted LOGIN must have
exactly the OID-10 superuser creator `ADMIN` row with `INHERIT FALSE` and `SET FALSE`. Before rotating
an existing password, the provisioner rejects any of the five elevated attributes, a non-canonical
role configuration, or any outgoing LOGIN membership beyond the exact creator row. Its
reprovisioning `ALTER ROLE` changes only `LOGIN`, `NOINHERIT`, connection limit, password, and an
explicit infinite password-validity horizon; the elevated attributes are catalog assertions, not
privileged remediation attempts.

Both controlled tools parse `CLOUD_SUPABASE_PROJECT_URL`, require the administrator username and
endpoint shape for that exact project, reject plaintext/non-Supabase/cross-project endpoints and
all URL parameters other than the sole `sslmode=verify-full`, and explicitly enable certificate
verification in the client. The only non-Supabase exception is a numeric-loopback, no-query,
disposable PostgreSQL mode that is callable only from tests under `NODE_ENV=test`; the CLI never
exposes it.

Runtime BFF transactions must resolve the immutable Netlify subject first, call
`cloud_private.set_member_context($1)` with a parameter, and execute every member query in that same
transaction. The setter uses `set_config(..., true)`, so context cannot survive transaction pooling.

## Controlled live verification

After migrations and runtime-login provisioning, run the live verifier from the same controlled
secret-injection shell:

```bash
CLOUD_DEPLOYMENT_ENVIRONMENT=preview \
CLOUD_SUPABASE_PROJECT_URL='https://<project-ref>.supabase.co' \
CLOUD_DATABASE_URL_ADMIN='<bound direct/session URL ending ?sslmode=verify-full>' \
CLOUD_DATABASE_URL_PORTAL_RUNTIME='<portal transaction-pooler URL ending ?sslmode=verify-full>' \
CLOUD_DATABASE_URL_DEVICE_RUNTIME='<bridge transaction-pooler URL ending ?sslmode=verify-full>' \
CLOUD_DATABASE_URL_MAINTENANCE_RUNTIME='<retention transaction-pooler URL ending ?sslmode=verify-full>' \
CLOUD_DATABASE_URL_DELETION_MAINTENANCE_RUNTIME='<deletion transaction-pooler URL ending ?sslmode=verify-full>' \
CLOUD_DATABASE_URL_OWNER_EXPORT_RUNTIME='<owner-export transaction-pooler URL ending ?sslmode=verify-full>' \
pnpm cloud-db:verify-live
```

The five runtime URLs must use the sole query parameter `sslmode=verify-full`, the exact
environment-specific LOGIN principals, one common Supabase project/pooler/database, and
transaction-pooler port 6543. The direct or session-pooler administrator URL must resolve to that
same project. The verifier
checks the checksummed ledger and catalog authority under one forced-rollback administrator
transaction, creates two randomized isolation fixtures only inside that transaction, and compares
row-count snapshots for every application table after rollback. It validates and temporarily
disables only the exact member change-log trigger around those inserts, re-enables it before the
sentinel, and proves every application sequence retains the same state. It then opens all five
actual runtime connections, proves each `NOINHERIT` login has one hardened membership
(`INHERIT FALSE`, `SET TRUE`, `ADMIN FALSE`) and can assume only its matching group role, checks
representative allowed and denied routines, and proves the portal member context does not cross a
transaction boundary. Output contains check names, migration versions, and role names only—never
URLs or credentials.

For hosted PostgreSQL 17, the verifier requires the exact 25-row protected-role graph: fourteen
group-role creator rows, five LOGIN creator rows, and six application memberships. Every tuple pins
the grantor OID, grantor name, grantor superuser class, recipient, and all three membership options.
The disposable-superuser path has only the six application memberships; neither path accepts an
arbitrary provider or application membership.

Run preview first. Production verification is a later, separately authorized checkpoint. Never run
`tests/sql/permission_matrix.sql` against a live project: its later acceptance-fixture section
intentionally commits test records and state changes. The live verifier extracts only its
catalog-read assertions and contains no explicit `COMMIT` or destructive-routine invocation.

`tests/live-verifier.integration.test.ts` applies preview migrations to a database that must be
disposable, authenticates a runtime LOGIN before and after rotation with distinct passwords, proves
the old password and an extra outgoing LOGIN grant fail closed, injects hostile incoming
memberships/direct grants and a permissive RLS policy, and reprovisions. It also proves real
PostgreSQL rollback leaves no fixture rows or sequence advancement. CI supplies its ephemeral
PostgreSQL service; a local run requires an explicitly disposable
`CLOUD_DB_INTEGRATION_DATABASE_URL`.

## Verification

Provider-free checks:

```bash
pnpm --filter @agng/cloud-db typecheck
pnpm --filter @agng/cloud-db test
```

`tests/sql/permission_matrix.sql` is the empty-database migration/permission acceptance fixture. Run
it only against a disposable database after applying all migrations. It asserts forced RLS,
missing-context denial, member A/member B isolation, transaction-local context reset, least-privilege
grants, exact portal-column projections, denial of every superseded runtime signature,
illegal-transition rejection, and one atomic device claim.

`tests/sql/upload_bearer_quota.sql` adversarially proves that each outstanding Supabase ingress
bearer reserves the full 10 MiB provider bucket ceiling regardless of a smaller declaration,
serializes admission on the member counter, and releases the authoritative ledger amount exactly
once after validation, quarantine, or expiry.

`tests/sql/provider_spend_gate.sql` proves provider-start fencing, exact billed-failure settlement,
and post-start uncertainty handling. Its uncertainty cases cover byte-exact incident replay,
changed-body rejection, terminal/no-retry state, retained reservations across UTC day/month
rollover, conservative-maximum owner resolution, exact command replay, rejection of invented
observed usage, and a provider pause that remains in force after reconciliation.

For a real Supabase project, the Stage 2 gate still requires current security/performance advisors
and an anonymous/member-A/member-B/portal/bridge/migrator permission matrix. These local tests do not
substitute for that provider checkpoint.
