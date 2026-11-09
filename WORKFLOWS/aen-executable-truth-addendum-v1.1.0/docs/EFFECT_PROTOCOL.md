# External effect protocol

## 1. Claim, permit, attempt, readback

External authority is expressed through four distinct objects:

- **Effect claim:** exact arm, target, operation, candidate digest, expected
  poststate, prerequisites, and terminal profile.
- **One-shot permit:** fresh Owner authorization for one claim, executor,
  target, idempotency key, resource epoch, and expiry.
- **Attempt:** the actual invocation receipt. Claiming the attempt consumes the
  permit even if the network response is lost.
- **Readback:** independently obtained external state compared with the expected
  poststate.

```text
NOT_ATTEMPTED -> ATTEMPTING -> KNOWN_NONCOMMIT
                            -> COMMITTED -> READBACK_VERIFIED -> CLOSED
                            -> UNKNOWN -> RECONCILING -> {KNOWN_NONCOMMIT|COMMITTED|UNKNOWN}
```

An effect adapter must be idempotent where the provider permits it, but
idempotency does not justify retrying an unknown outcome without reconciliation.

Routine Arm A model generation uses this same machinery. A previously
Owner-ratified runtime policy may issue the exact one-shot permit automatically;
the provider invocation is still an external effect. The resulting bytes are
only a candidate, and any unprovable provider outcome quarantines the invocation
resource/idempotency key.

## 2. Netlify production ladder

```text
candidate bytes sealed
  -> build reproduced
  -> draft/preview deployed
  -> preview/browser/accessibility/runtime evidence current
  -> exact production site and digest permitted
  -> one production invocation
  -> deploy ID and provider state read back
  -> public URL serves the expected immutable release
  -> terminal receipt closes permit
```

`netlify deploy` creates a draft deployment by default; `--prod` crosses the
production boundary. Production is not a rehearsal. For one immutable release,
each changed required site receives at most one successful publication.

If the candidate digest already equals the independently read live-release
digest, the correct branch is `ALREADY_LIVE` with zero new publication.

A Netlify background-function HTTP 202 proves invocation acceptance, not job
completion. The job remains unestablished until application/provider readback.

## 3. Supabase boundaries

### Data plane

Browser and authenticated product operations use publishable keys, explicit
grants, and RLS. A publishable key identifies the project; user/session claims
and policies authorize rows. Tables created with raw SQL must have RLS enabled
when exposed through the Data API.

### Trusted server plane

Secret keys are server-only and elevated; they bypass RLS. Use separate secret
keys per backend component, least privilege, rotation, and non-logging. A model
provider key is also server-only and is never stored in a client bundle or a
public MCP payload.

### Control plane

Schema migration, policy/grant changes, Edge Function deployment, Auth
configuration, secret rotation, project/account actions, and bulk repair are
external control effects. Each requires a migration/artifact digest, dry-run or
branch evidence, security review, exact target, one-shot permit, and poststate
readback.

Supabase's hosted MCP is a development tool. It should not be connected to
production data; if real data must be inspected, use project scoping and
read-only mode with manual tool approval. Production mutation adapters are
separate from the shared context bridge.

## 4. AEN Cosmos ladder

Until live-chain activation, the local hash chain and anchor outbox are the
only authoritative continuity ledger. They may prepare a content-addressed
anchor manifest but may not represent it as chain state.

The live ladder is:

```text
binary/version verified
  -> chain ID/RPC/genesis verified
  -> signer and bounded one-shot authority verified
  -> exact transaction bytes signed
  -> submitted
  -> CheckTx admitted
  -> included and executed in a finalized block
  -> transaction result queried by hash/height
  -> application state read back
  -> next committed header/AppHash correspondence proved
  -> restart/recovery preserves state
  -> product join receipt sealed
```

`BROADCAST_MODE_SYNC` waits for `CheckTx`, not inclusion or execution. A
transaction hash, mempool admission, or `CheckTx` code 0 is therefore an
intermediate receipt. The canary's write authority closes after one proved
deed. Later writes require fresh permits.

## 5. Quarantine and recovery

When an adapter loses the response, times out after dispatch, observes
contradictory provider state, or cannot bind readback to the exact candidate,
it records `UNKNOWN` and creates an active quarantine reservation for the
target resource.

Only a reconciliation work order may act next. It is read-only until it proves
`KNOWN_NONCOMMIT` or `COMMITTED`. Lease expiry, agent recusal, process restart,
or Owner revocation cannot erase the reservation.

If noncommit is proven, close the original claim and issue a successor claim.
If commit is proven, continue the original claim's readback ladder. Never
rewrite the original attempt.

## 6. Current official source facts

Verified 2026-08-13 against primary documentation:

- Supabase API keys: <https://supabase.com/docs/guides/getting-started/api-keys>
- Supabase RLS: <https://supabase.com/docs/guides/database/postgres/row-level-security>
- Supabase MCP security: <https://supabase.com/docs/guides/ai-tools/mcp>
- Netlify CLI deploy modes: <https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/>
- Netlify background functions: <https://docs.netlify.com/build/functions/background-functions/>
- Cosmos SDK transaction broadcast: <https://docs.cosmos.network/sdk/v0.53/learn/advanced/transactions>
- Cosmos SDK transaction lifecycle: <https://docs.cosmos.network/sdk/v0.53/learn/beginner/tx-lifecycle>
- CometBFT application commitment: <https://docs.cosmos.network/cometbft/v0.37/spec/abci/abci%2B%2B_app_requirements>
