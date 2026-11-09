# AEN critical-map rationalization v1.0.0

This is a no-disruption calibration candidate for the Agentastic-hosted AEN
triad. Its primary object is to unpark one joined Regular Exchange release:

```text
JOINED_PRODUCT_GREEN =
  one release digest
  + admitted parable candidate
  + Supabase production head
  + final AEN Cosmos event
  + Netlify production URL/bytes
  + local source provenance
  + independent receipts
```

It preserves the reported authority stack while correcting dependency edges
that are contradicted by the active `AEN-TRIAD/1.0.0` source or by the factual
order of platform effects.

## Determination

The supplied maps are directionally correct but not maximally efficient or
fully typed. Six corrections meet the high bar for change:

1. Namespace local `TRIAD_W8_VALIDATOR_INDEPENDENCE` separately from external
   `CHAIN_W8_VALIDATOR_DOMAIN_INDEPENDENCE`.
2. Remove the edge from external Path-1/W8 completion to local pair seals.
   Local triad closure and Path-1 validator stand-up are concurrent lanes that
   join only at Cosmos chain admission.
3. Distinguish the shared protocol epoch fence from unique custody and
   handshake fences. Never demand one global operation fence or reuse one.
4. Bind final canonicalization to one immutable snapshot digest and valid
   ledger ancestry, rather than requiring every receipt to equal a historical
   moving ledger head.
5. Evaluate E3 per surface. The Path-1 four-domain roster closes Cosmos E3;
   Supabase, Netlify, and provider effects each require their own independent
   executor/verifier evidence.
6. Start and prove the successor chain before broadcasting a product
   transaction. Generate/simulate, sign, broadcast/CheckTx, commit/readback,
   and AppHash/restart evidence are distinct rungs.

Additional conditional improvements avoid needless serialization:

- Inspect whether Agentastic launch actually consumes `role-map-LATEST.path`.
  If it does and that pointer is stale, its correction is a prerequisite to a
  new/restarted root session; otherwise it is bounded maintenance.
- Determine whether C0's reported PEACH watcher participates in the current
  pair transport. Repair it before pair closure only if it is on that path.
- Keep Arm A surfaces independently gated, then join them. For this package's
  primary Regular Exchange terminal, the release contract explicitly sets
  `cosmos_required_for_this_release=true`.
- Treat the executable-truth package as a capacity-subordinate parallel audit
  candidate, never as active law or a blocker.

## Preserved authority

- `AEN-TRIAD/1.0.0` remains the active local control-plane protocol unless
  current authenticated host evidence says otherwise.
- `AEN-EXECUTABLE-TRUTH/1.1.0` remains `CANDIDATE_NOT_ACTIVE` until its separate
  audit, exact-byte seal, dry run, and fresh Owner activation ceremony close.
- Cursor/CUR0/CUR1 remain historical or bounded non-custodial endpoints and
  are outside the triad denominator.
- No model brand confers architecture, validator, deployment, database, or
  chain authority.
- No Netlify, Supabase, provider, billing, signing, broadcast, or chain-start
  effect is authorized by this package.

## Superseding status report

The Owner reported during package construction that the local AEN triad
validators went green. This supersedes the earlier planning row that called
the local triad parked. The report is used to position the new critical-path
frontier at surface preflights; every root must still read back current
`triad.state=GREEN`, current epoch, ledger validity, and the canonical snapshot
before any external gate relies on it. If readback confirms it, do not replay
attestations, pair seals, or W5-W8 ceremonies.

## Verification

From this directory:

```sh
node --version
npm --version
npm test
npm run verify
```

The verifier checks the package manifest, graph acyclicity, required joins,
forbidden dependency edges, status, and schema/example consistency.
