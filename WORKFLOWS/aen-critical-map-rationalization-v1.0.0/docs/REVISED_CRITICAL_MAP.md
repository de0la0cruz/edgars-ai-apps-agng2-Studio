# Revised critical map

## Primary terminal

```text
JOINED_PRODUCT_GREEN
  = LOCAL_TRIAD_CANONICAL_GREEN
  + PARABLE_CANDIDATE_ADMITTED
  + SUPABASE_CONTROL_EFFECT_CLOSED
  + AEN_COSMOS_EVENT_FINAL
  + NETLIFY_RELEASE_LIVE
  + SOURCE_PROVENANCE_CLOSED
  + SAME_RELEASE_DIGEST
  + THREE_ROOT_INDEPENDENT_JOIN
  + OWNER_TERMINAL
  + ZERO_UNKNOWN_EFFECTS
```

## Dependency graph

```mermaid
flowchart TB
  START["Owner reports local triad validators GREEN"]
  H0["Read back package · bridge · epoch · ledger · triad"]
  T5["LOCAL_TRIAD_CANONICAL_GREEN\nconsume; do not replay if current"]

  START --> H0 --> T5

  subgraph PRE["PARALLEL SURFACE PREFLIGHTS — no production effects"]
    C0["Cosmos Path-1 roster + domain evidence"]
    C1["Exact genesis/binary/keys/peers + recovery"]
    S0["Supabase branch/restore migration dry-run"]
    S1["Grants + RLS + Auth/functions/advisors + repair"]
    N0["Fresh app build + E2E + Deploy Preview"]
    N1["Site/context/env/deploy/rollback readback"]
    R0["One-shot provider generation"]
    R1["Candidate provenance + independent admission"]
    C0 --> C1
    S0 --> S1
    N0 --> N1
    R0 --> R1
  end

  T5 --> C0
  T5 --> S0
  T5 --> N0
  T5 --> R0

  subgraph CHAIN["CHAIN ACTIVATION — before product transaction"]
    C2["Cosmos E1-E7 claim + Owner START permit"]
    C3["Start four-validator successor network"]
    C4["Blocks + independent RPC + restart continuity"]
    C1 --> C2 --> C3 --> C4
  end

  J0["Seal one exact joined release contract/digest"]
  C4 --> J0
  S1 --> J0
  N1 --> J0
  R1 --> J0

  subgraph EXEC["OWNER-GATED JOINED EXECUTION"]
    S2["Supabase exact production apply permit"]
    S3["Schema/grants/RLS/function/advisor readback"]
    C5["Generate/simulate exact product tx"]
    C6["Owner SIGN permit → signed-byte readback"]
    C7["Separate Owner BROADCAST permit"]
    C8["Broadcast → CheckTx → block/application/AppHash readback"]
    N2["Netlify exact production permit"]
    N3["Deploy once → URL/deploy/byte canaries"]
    J0 --> S2 --> S3 --> C5 --> C6 --> C7 --> C8 --> N2 --> N3
  end

  J1["3-root mismatch=0 join on exact release digest"]
  J2["JOINED_PRODUCT_GREEN"]
  R1 --> J1
  S3 --> J1
  C8 --> J1
  N3 --> J1
  J1 --> J2
```

## Seven-gate matrix

Each row is evaluated for each exact effect claim. A green row from a prior
effect or different surface is not reusable.

| Gate | AEN Cosmos | Supabase | Netlify | Model/provider |
|---|---|---|---|---|
| E1 | Current canonical local triad | Same | Same | Same |
| E2 | Ledger/genesis/release lineage | Ledger/migration/release lineage | Ledger/artifact/release lineage | Ledger/input/output lineage |
| E3 | Four independent validator domains **and** non-self effect verification | Control executor distinct from security/readback verifier | Build/deploy executor distinct from artifact/URL verifier | Generator distinct from canonical admission verifier |
| E4 | Exact START, SIGN, or BROADCAST permit as applicable | Exact control/apply permit | Exact production deploy permit | One-shot invocation capability from fresh Owner permit or sealed runtime policy |
| E5 | Admitted encrypted signer/keyring custody | No secret/service-role key in client or model context | Scoped token/secrets controller/no secret output | Provider secret server-side and bounded input/output/cost |
| E6 | Exact chain ID/genesis/binary/RPC/keys/sequences | Exact project/ref/schema/revision/tool version | Exact site/context/artifact/env names/deploy method | Exact provider/model/policy/input/idempotency key |
| E7 | Nonstart/halt/restart/reconciliation drills | Restore/successor repair rehearsal on non-prod state | Prior-deploy repair/promotion rehearsal | Idempotent retry prohibition and UNKNOWN reconciliation |

## Mandatory Cosmos order

```text
validated genesis candidate
-> Owner chain START permit
-> network start
-> block/RPC/restart facticity
-> unsigned product transaction candidate
-> simulation/dry-run
-> Owner SIGN permit
-> sign exact bytes
-> signature/byte readback
-> separate Owner BROADCAST permit
-> broadcast signed bytes
-> CheckTx/mempool result
-> block inclusion/execution result
-> application-state readback
-> header/AppHash binding
```

Network start, sign, and broadcast are three distinct effects. `CheckTx` follows
broadcast and is not commitment.

## Current frontier

The Owner's newer status report moves the planning frontier past local triad
ceremony and into readback plus surface preflight:

1. independently read back `LOCAL_TRIAD_CANONICAL_GREEN` and ledger validity;
2. if current, consume it without replay;
3. concurrently close Cosmos, Supabase, Netlify, and provider dry-run/preview
   evidence; and
4. seal the exact joined release contract before requesting production effects.

If the triad readback is not green, only the affected external admissions
pause. The narrow local successor/recovery path reopens; disjoint read-only
preflights remain admissible.

## Allocation, not permanent role

C0/G0/A0 labels in earlier maps are preferred work candidates. The active
scheduler assigns by current factual capability, accepted custody, capacity,
critical path, and recusal. No executor validates its own effect. Cursor is
never in a required denominator and never receives credentials or effect
authority.
