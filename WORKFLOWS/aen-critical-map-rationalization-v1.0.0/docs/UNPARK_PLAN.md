# Primary unpark plan

## 1. Goal contract

```text
release_id = immutable digest of the joined release contract

JOINED_PRODUCT_GREEN(release_id) iff
  LOCAL_TRIAD_CANONICAL_GREEN
  and PROVIDER_CANDIDATE_ADMITTED(release_id)
  and SUPABASE_CONTROL_EFFECT_CLOSED(release_id)
  and AEN_COSMOS_EVENT_FINAL(release_id)
  and NETLIFY_RELEASE_LIVE(release_id)
  and SOURCE_PROVENANCE_CLOSED(release_id)
  and THREE_ROOT_JOIN_RECEIPTS(release_id)
  and OWNER_RELEASE_PREDICATES_CLOSED(release_id)
  and ZERO_UNKNOWN_EFFECTS(release_id)
```

No component may substitute its own digest or merely claim semantic
equivalence. The joined terminal compares exact identifiers and observed
poststates.

## 2. Current starting point

The Owner reports the local triad validators GREEN. Treat this as the planning
start and as `OWNER_REPORTED_CURRENT` until current `aen_status`,
`aen_verify_ledger`, and canonical snapshot readback confirm it.

If confirmed:

- consume `T5_LOCAL_TRIAD_CANONICAL_GREEN` as an established predecessor;
- do not restart roots or replay attest/pair/readiness ceremonies merely to
  make newer receipts;
- reopen only a specific failed/stale predicate through a successor ceremony;
  and
- begin surface-specific preflight work in parallel.

If not confirmed, pause only external admissions and execute the narrow local
recovery path. Preserve disjoint read-only preflights.

## 3. Per-surface gate law

Every external claim has its own seven-gate bundle:

| Gate | Claim-local meaning |
|---|---|
| E1 | Current local triad canonical GREEN is read back |
| E2 | Local event chain and relevant predecessor lineage verify |
| E3 | The executor/effect has the required independent verifier; Cosmos additionally has independent validator domains |
| E4 | An exact, unexpired, one-shot Owner or Owner-ratified runtime-policy permit binds action, bytes, target, idempotency key, epoch, and expected revision |
| E5 | Secrets remain in admitted custody and least-privilege boundaries; no secret appears in agent context or artifacts |
| E6 | Exact destination, environment, identifiers, versions, and current revisions are read back |
| E7 | A fail-closed abort/repair/recovery path has been rehearsed against the exact effect class |

`execution_allowed` is computed per effect claim, not inherited from a green
surface label left over from a prior action.

In the supplied `AEN-TRIAD/1.0.0` source, the MCP request tool is named
`aen_request_external_action`. It creates an Owner request and never executes
the effect. Each root must use live tool discovery and record the installed
name/version rather than assuming the reference alias `aen_external_request`.
Owner approval still does not make the MCP server a Supabase, Netlify, signer,
broadcast, or provider executor; a separately admitted effect surface performs
the action.

## 4. Parallel preflight frontier

After triad readback, four disjoint work orders may advance concurrently within
custody/capacity limits:

### Cosmos activation work order

1. finish/read back four independent validator domains and Owner-sealed roster;
2. bind validator identities, voting power, node keys, contacts, control planes,
   chain ID, binary digest, genesis time, peer topology, RPC targets, and one
   exact genesis digest;
3. validate the genesis against the exact binary on every node;
4. verify encrypted/admitted keyring custody without revealing private bytes;
5. rehearse halt, clean restart, and known-nonstart recovery;
6. request one exact chain-start permit;
7. start the validator network; and
8. establish blocks, independent RPC readback, and restart continuity.

Only then may the product-transaction work order generate/simulate exact bytes,
obtain a SIGN permit, sign, obtain a separate BROADCAST permit, broadcast, and
prove finality/application state.

### Supabase work order

1. inspect current source and production metadata read-only;
2. apply/dry-run versioned migrations only on a local restore, development
   project, or branch first;
3. verify explicit Data API grants and RLS as separate controls;
4. inspect Auth, functions, views, privileges, and advisor results;
5. rehearse restore/successor repair on non-production state;
6. seal exact migration and expected schema-head digests;
7. request one exact production control permit; and
8. apply once and independently read back schema, grants, policies, functions,
   advisors, and release linkage.

The hosted Supabase MCP remains development-only. Production control should use
the separately admitted operator surface and must never expose secret or
service-role credentials to a model context.

### Netlify work order

1. build from fresh derived state;
2. run local and staging E2E against the admitted backend/chain configuration;
3. publish or consume a separately admitted Deploy Preview and verify its
   artifact digest;
4. read back exact site ID, production context, environment-variable names and
   digests, deploy method, token scope, and Git-enforcement state;
5. identify and rehearse the exact prior-deploy repair/promotion path;
6. wait for required Supabase and Cosmos product readbacks;
7. request one exact production permit; and
8. deploy once, run canaries, and bind the public URL/deploy ID/bytes to the
   release digest.

Preview completion is not production authority.

### Provider-candidate work order

1. select an allowed provider under an exact Owner-ratified runtime policy or
   fresh one-shot permit;
2. mint one invocation capability for one provider/input/output/cost/concurrency
   envelope and idempotency key;
3. invoke once and seal returned bytes plus provenance;
4. quarantine the invocation/key if outcome is unknown; and
5. have a distinct eligible root verify and canonically admit the candidate.

The provider receives `GENERATE_CANDIDATE` only. It cannot self-admit, deploy,
persist, sign, broadcast, or become architect.

## 5. Joined execution order

Once all preview/dry-run evidence exists, seal `J0_RELEASE_CONTRACT_SEALED`
before production effects. It binds at least:

- release ID/digest;
- local source and build artifact digests;
- admitted parable-candidate digest/provenance;
- Supabase project, migration, and expected schema-head digest;
- AEN chain ID, genesis digest, product transaction intent/idempotency key;
- Netlify site/context and exact deploy artifact digest;
- expected poststates;
- permitted executors and independent verifiers; and
- repair/reconciliation plans.

Default execution order for this joined release is:

```text
Supabase exact production apply + readback
-> AEN exact product transaction sign
-> separate broadcast permit
-> broadcast / CheckTx / inclusion / application readback / AppHash
-> Netlify exact production deploy + URL/byte canaries
-> three-root joined release verification
-> Owner terminal
```

If a source-verified application dependency requires a different order, propose
a safe route amendment proving that every invariant and terminal meaning is
preserved. Do not improvise a reordering during an active effect.

## 6. Unknown-effect rule

Every external permit is consumed when the effect attempt starts. Timeout,
silence, process exit, transport error, token expiry, or recusal cannot reopen
it. An indeterminate result becomes `UNKNOWN`, holds the resource and
idempotency key in quarantine, blocks retry and product join, and creates a
read-only reconciliation work order.

## 7. Continuous safe unpark

After joined product GREEN:

- post-deploy software custody monitors drift without retaining ambient effect
  power;
- routine provider invocations use bounded capabilities under the sealed
  runtime policy;
- every production/control/chain repair is a successor effect claim;
- executable-truth v1.1.0 may be considered through its separate exact adoption
  ceremony; and
- Cursor remains outside every required denominator and credential path.
