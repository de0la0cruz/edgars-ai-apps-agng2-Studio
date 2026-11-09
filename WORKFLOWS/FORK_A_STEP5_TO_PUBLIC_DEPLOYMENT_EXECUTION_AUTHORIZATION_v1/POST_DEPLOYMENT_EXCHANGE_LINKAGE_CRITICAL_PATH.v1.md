# Post-deployment exchange linkage — next critical path

The core deployment is complete at `FORK_A_PUBLIC_DEPLOYMENT_GREEN`: blockchain, locally hosted AI/application services, Supabase, and Netlify are live and linked. A conventional exchange connection is the next track, not something to smuggle into the deployment canary.

The executing AI should prepare this track in parallel, but it may not create a listing, trade, deposit, withdrawal, market-making position, or third-party custody under the Step-5 deployment contract.

## E1 — Venue and legal/account admission

- identify the exact jurisdiction, legal/account owner, supported venue, listing/on-ramp route, asset/network compatibility, fees, minimums, sanctions/KYC/AML obligations, and provider terms;
- bind current official API, custody, deposit-confirmation, maintenance, and incident documentation;
- complete provider identity/MFA/terms/billing ceremonies through the Owner channel; and
- create an exact authority for the selected venue and effect limits.

## E2 — Read-only adapter

- implement a provider-specific adapter behind a stable internal interface;
- begin with public/read-only asset metadata, market status, fees, and network availability;
- keep exchange secrets in the OS/provider secret store, never the browser, Git, logs, or evidence; and
- prove rate limits, retries, clock skew, idempotency, outage behavior, and zero financial effects.

## E3 — Deposit/withdrawal safety

- verify chain ID, denom/decimals, memo/tag rules, deposit address ownership, minimum confirmations, reorg policy, maintenance status, and address allowlists;
- use two-person/hardware approval for withdrawal-capable credentials;
- reconcile provider records against authoritative chain transactions, balances, and supply; and
- quarantine unknown deposits/withdrawals instead of retrying or crediting optimistically.

## E4 — Bounded sandbox and production canaries

- use the venue's sandbox/test environment when it accurately models the operation;
- separately authorize an exact smallest production deposit/withdrawal or order, including maximum amount, fee, slippage, destination, expiry, and rollback/reconciliation law;
- require exactly one provider receipt and one authoritative chain readback; and
- keep public trading/custody disabled until independent audit and stabilization pass.

## E5 — Public product activation

Only after the exact exchange authority and evidence are green may the application expose the admitted exchange feature. Netlify remains a presentation/application layer, Supabase remains RLS-protected application state and projection, and neither may claim exchange or ledger settlement without authoritative provider and chain readbacks.
