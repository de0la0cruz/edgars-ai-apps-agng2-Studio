# Production deployment research basis

Research checked: 2026-08-11. The executing AI must recheck current changelogs, installed CLI `--help`, and the repository's pinned versions immediately before provider or production mutation.

## Supabase production implications

Supabase's 2026 Data API change makes explicit Postgres grants part of the deployment contract: new public-schema tables are no longer reliably exposed automatically. Grants and RLS are separate controls, so a production migration must state both. The verifier must test actual Data API access instead of inferring it from table existence.

Sources:

- https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically
- https://supabase.com/docs/guides/database/secure-data
- https://supabase.com/docs/guides/deployment/going-into-prod
- https://supabase.com/docs/guides/security/product-security

Production rules derived from those sources:

- enable RLS on every exposed table;
- use explicit least-privilege `GRANT` statements for `anon`/`authenticated` only where the app needs them;
- pair `TO authenticated` with a real ownership/authorization predicate;
- give updates both `USING` and `WITH CHECK` conditions;
- do not make ordinary views or public `SECURITY DEFINER` functions an RLS bypass;
- keep secret/service-role keys out of the browser because they bypass RLS;
- run Security/Performance Advisors and two-principal isolation tests; and
- verify project settings because exposure defaults now vary by project and rollout date.

Supabase's May 2026 notice ended supported `supabase-js` operation on Node.js 20 after June 30, 2026. The deployment AI must use the repository's supported pinned Node 22-or-later runtime when current installed packages require it, commit the lockfile, and verify the build.

Source: https://supabase.com/changelog/45715-deprecation-notice-dropping-support-for-nodejs-20

This package targets hosted Supabase unless the actual repository already has an admitted self-hosted topology. It therefore does not assume the July/August 2026 self-hosted Kong-to-Envoy gateway migration. If self-hosting is discovered, the AI must explicitly reconcile that breaking change rather than applying hosted-platform assumptions.

Source: https://supabase.com/changelog/48048-self-hosted-supabase-envoy-becomes-the-default-api-gateway-b

## Netlify production implications

Netlify supports draft/preview deploys and explicit production deploys. The normal shortest path is a passing preview followed by `netlify deploy --prod`, unless the linked site enforces Git-only production deployment; in that case the AI must use the admitted production branch workflow rather than disabling the enforcement.

Sources:

- https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/
- https://docs.netlify.com/deploy/deploy-types/deploy-previews/
- https://docs.netlify.com/build/git-workflows/overview/

Environment variables have explicit scope and deploy-context controls. Production secrets should be marked secret, scoped to the component that needs them, and omitted entirely when browser code does not need them. Environment changes require a new build/deploy to take effect.

Sources:

- https://docs.netlify.com/build/environment-variables/overview/
- https://docs.netlify.com/build/environment-variables/secrets-controller/
- https://docs.netlify.com/manage/security/secret-scanning/

The public client may receive only non-secret configuration, such as the Supabase URL and publishable key. Netlify Functions can be used for server-side application behavior, but this topology deliberately leaves chain signing on the local secured host. Netlify is not the validator and its HTTP response is not a ledger receipt.

## CometBFT production implications

CometBFT separates network genesis parameters, `node_key.json`, service configuration, databases, and validator signing state. The accepted genesis and validator identity must be copied exactly into a distinct production home; development initialization must not silently generate replacements.

Sources:

- https://docs.cometbft.com/main/references/config/
- https://docs.cometbft.com/main/references/config/priv_validator_key.json

CometBFT production guidance discourages public validator RPC and prohibits unsafe RPC exposure. A public application does not require a public validator RPC: the local bridge can use loopback RPC and publish bounded, authenticated application readbacks. If a public read endpoint is later required, use a separate hardened non-validator/sentry node with authentication, rate limiting, endpoint allowlisting, and DDoS controls.

Sources:

- https://docs.cometbft.com/v0.37/core/running-in-production
- https://docs.cometbft.com/v0.38/spec/p2p/legacy-docs/node
- https://docs.cometbft.com/v0.38/spec/p2p/legacy-docs/config

Each validator's consensus private key and last-sign state are coupled safety material. Unknown or stale signing state cannot be repaired by copying a key, resetting data, or starting two validators with the same identity. This package therefore requires exactly one active sign-state writer per admitted validator identity and prohibits destructive reset/double-sign recovery.

## Chosen minimal production architecture

The present local signer and single validator are an integration topology, not the final value-bearing production topology. CometBFT's operational guidance protects validator keys and network surfaces, but it does not turn colocated validators into independent fault domains. The admitted local V2/§B9 rule therefore controls: public mutation waits for production custody and an independently administered validator set with proven `BFT_FAULT_TOLERANCE >= 1`.

The shortest externally useful route is two-stage:

1. public read-only pilot — Netlify + Supabase Auth/RLS and a bounded status gateway, with value-intent creation, signing, and broadcast structurally disabled; then
2. public value canary — enabled only after production custody, independent validators, superseding genesis acceptance if identities changed, and every live gate are green.

```text
Netlify production client
  -> Supabase Auth
  -> RLS-protected ledger_intents/application tables
  -> outbound-polling bridge service on Owner host
  -> private admitted AGNG application/Comet RPC topology
  -> committed agng-aen-value-1 block
  -> authoritative transaction/balance/supply readback
  -> Supabase ledger_receipts/projection
  -> Netlify UI receipt
```

This avoids opening validator RPC to inbound internet traffic. During the read-only pilot there is no value-intent delivery path. After the production gate, intent delivery is durable when a bridge is temporarily unavailable: the UI reports `PENDING` truthfully and the bridge resumes from a lease/idempotency cursor after restart.

The measured host must also satisfy the admitted hermetic-host/load predicate before deployment-heavy execution. A process-presence test failure is repaired through a repository-controlled fixture or exact service harness; skipping the test is not evidence. Managed CLI fencing is treated as an authority boundary: an installed global binary is not a substitute for an admitted, time-bounded Netlify capability release.

## Database state model

At minimum, use separately authorized tables/schemas equivalent to:

- `public.application_profiles` — user-owned application identity;
- `public.ledger_intents` — immutable user/Owner intent plus state and idempotency key;
- `public.ledger_receipts` — user-visible committed/rejected outcome;
- `public.ledger_projection` — repairable current projection with chain height/app hash;
- `private.bridge_claims` or equivalent — leases, retries, reconciliation reservations;
- `private.deployment_audit` — non-secret administrative lineage.

Exact names may follow the existing application. The required semantics are more important than inventing parallel tables.

## Availability and truthful public status

The local blockchain/bridge must run under launchd or systemd, start on boot, restart after failure, and keep its state outside temporary directories. The public app must distinguish:

- `ONLINE_COMMITTING`;
- `DEGRADED_QUEUEING` when Supabase is accepting durable intents but the local bridge is unavailable;
- `READ_ONLY_MAINTENANCE`; and
- `RECONCILIATION_REQUIRED` for unknown transaction outcome.

It must never convert an accepted HTTP/database request into a false “on-chain committed” result.
