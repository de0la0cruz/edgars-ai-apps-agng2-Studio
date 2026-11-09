# Critical path — accepted freeze to public live application

This is the shortest complete route. A phase advances automatically when its green predicate is met.

## Step 4.5 — Reconcile current status and clear the execution host

1. Reverify the exact Step-1 binding and create a create-once successor receipt for Step 2's now-stale `step1...bound=false` predicate; preserve the original bytes.
2. Repair the `processprobe` fixture/harness so the required full suite passes hermetically. Skipping, weakening, or classifying the test away is not green.
3. Wait until admitted V3 load is sustainably below `4.0`; reduce only deployment-owned load and never kill unrelated Owner work.
4. Obtain the exact time-bounded Netlify capability activation. Do not evade the managed fence through the live global CLI; re-quarantine after provider work.
5. Preserve Event A and Event B until a specific admitted transition selects one.

Green: `STEP4_5_STATUS_HOST_AND_CAPABILITY_GREEN`.

## Step 5 — Admit one deployment intent

Inputs: exact Step-3 result, Step-4 acceptance, source tree, binary/genesis, this deployment authorization, provider/account discovery.

Actions:

1. Verify all bytes and create an isolated deployment worktree/run.
2. Discover the actual app framework, service manager, Netlify team/site, Supabase organization/project, current migrations, local credential store, and network constraints.
3. Select the default topology from the Owner contract unless an already-working narrower topology exists.
4. Create one immutable deployment intent binding every target and rollback.

Green: `STEP5_DEPLOYMENT_INTENT_GREEN`.

## Step 5.5 — Establish production custody and validator independence

1. Create hardware-backed or independently controlled multisig custody, recovery, and quorum for the five key-backed allocation roles without exporting secrets.
2. Admit the validator set/failure domains required by local V2/§B9, with fault tolerance of at least one and independent administration/attestation.
3. If any account or consensus identity changes, issue a superseding Step-1 binding and repeat Steps 3–4 for the exact new genesis before deployment continues.
4. Seal `PRODUCTION_CUSTODY_GREEN` and `VALIDATOR_INDEPENDENCE_GREEN` evidence with independent readback.

This phase may require a hardware touch, outside participant acceptance, paid host confirmation, or provider identity ceremony. The AI initiates it and resumes after the smallest necessary confirmation.

## Step 6 — Production blockchain and local service

1. Install the exact accepted binary and genesis in a distinct production home.
2. Put key files in the narrowest local permissions/secure signer available; never copy them into the repository or evidence.
3. Configure validator RPC loopback/private, unsafe RPC disabled, D1A disjoint, and P2P only as required by the accepted topology.
4. Install a launchd/systemd service with restart, log rotation, health check, backup, and boot recovery.
5. Start, finalize blocks, stop/restart, and verify chain ID, genesis hash, app hash, supply, balances, validator identity, and height continuity.

Green: `STEP6_PRODUCTION_BLOCKCHAIN_GREEN`.

## Step 7 — Supabase production layer

1. Verify current CLI help and breaking changes before mutation.
2. Reuse or create the authenticated project without a new paid commitment.
3. Generate committed migrations for auth-linked application records, idempotent ledger intents, claims/leases, transaction receipts, chain projections, and audit lineage.
4. Enable RLS on every exposed table; add explicit Data API grants and precise ownership/bridge policies.
5. Keep private processing data in an unexposed/private schema where appropriate.
6. Run local migration tests, two-user isolation/BOLA tests, production migration, advisors, and read/write verification.

Green: `STEP7_SUPABASE_PRODUCTION_GREEN`.

## Step 8 — Locally hosted AI application and outbound ledger bridge

1. Discover and preserve the existing locally hosted AI application/runtime; connect its authenticated job/result flow to Supabase without publishing model/provider credentials.
2. Implement an outbound-polling ledger worker; do not expose local RPC to the internet.
3. Give each local service a least-privilege production identity stored in the OS keychain.
4. Bind each ledger intent to user, source policy, destination, amount, chain ID, account/sequence, expiry, and idempotency key.
5. Implement claim leases, exactly-once-effect reconciliation, unknown-outcome quarantine, committed-chain readback, and projection repair.
6. Install as restartable services and prove AI request/result, crash/restart, duplicate-delivery, and secret-boundary behavior.

Green: `STEP8_LEDGER_BRIDGE_GREEN`.

## Step 9 — Netlify application, preview, and public read-only pilot

1. Preserve the existing app and configure its exact framework/build output.
2. Browser variables may contain only the Supabase URL and publishable key plus non-secret public configuration.
3. Implement authentication, intent state, chain status, receipt/readback display, error/maintenance states, and no false “committed” UI.
4. Link/create the Netlify project, set context/scoped variables, retain secret scanning, and deploy a preview.
5. Run build, unit, browser, auth, RLS, accessibility, responsive, CSP/security-header, and preview end-to-end tests.
6. If production custody or validator independence is not green, publish only the exact read-only application: no value-intent insert permission, bridge signing path, broadcast control, funding, or canary UI.

Green: `STEP9_NETLIFY_PREVIEW_GREEN`; optional interim public terminal: `FORK_A_PUBLIC_READ_ONLY_PILOT_GREEN_AWAITING_PRODUCTION_CUSTODY`.

## Step 10 — Atomic public cutover and canary

Precondition: Step 4.5, Step 5.5, preview, and rollback are all green.

1. Freeze the production build, migrations, services, deployment ID, rollback target, and health predicates.
2. Apply production migration/configuration; start the chain and bridge; publish the passing Netlify production deploy.
3. Verify public HTTPS, authentication, application health, and chain status.
4. Submit the exact `1 aagng` canary through the public application path.
5. Require one committed transaction, authoritative chain readback, unchanged supply, exact projection, and correct UI receipt.
6. On any unknown or failure, freeze new intents and reconcile or rollback—never blindly retry.

Green: `STEP10_PUBLIC_CUTOVER_GREEN`.

## Step 11 — Stabilization and terminal receipt

1. Run a bounded stabilization observation window with chain-height, service, queue, database, and public synthetic checks.
2. Prove reboot/restart recovery, backup readability, projection repair, previous-Netlify-deploy rollback, and maintenance mode.
3. Seal URLs, project/site IDs, source/build/migration/genesis hashes, service identities, canary transaction, monitoring, and recovery commands.

Green: `STEP11_STABILIZATION_GREEN`.

Terminal: `FORK_A_PUBLIC_DEPLOYMENT_GREEN`.

## Dependency order

```text
accepted Step 3 + Step 4
  -> Step-2 successor status + hermetic host/process/capability gate
  -> immutable deployment intent
  -> production custody + independent validator set
  -> production local blockchain
  -> Supabase schema/auth/RLS
  -> outbound local bridge
  -> Netlify preview
  -> frozen rollback target
  -> production publish
  -> exact canary commit/readback/projection
  -> restart + stabilization proof
  -> public deployment receipt
```

Where production custody cannot yet be completed, the safe parallel branch ends at a public read-only pilot. It never skips into the canary branch.
