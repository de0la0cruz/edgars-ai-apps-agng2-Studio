# Research basis and architecture — Fork A Steps 3–5

Research checked: 2026-08-11. Primary sources govern; the repository's pinned dependency versions govern exact APIs.

## Runtime and transaction execution

Cosmos SDK documents `BaseApp` as the ABCI execution engine between CometBFT and modules. Its transaction pipeline decodes transactions, applies ante-handler signature/sequence/fee/gas checks, routes registered messages, and uses cached state so failed message execution does not flush message writes. The local implementation should reuse this machinery when it is already in the pinned graph rather than building parallel signature or store semantics.

Sources:

- https://docs.cosmos.network/sdk/latest/learn/concepts/baseapp
- https://docs.cosmos.network/sdk/latest/learn/concepts/app-go
- https://docs.cosmos.network/sdk/latest/modules/auth/auth
- https://docs.cosmos.network/sdk/latest/learn/concepts/accounts

`app.go`/application construction must complete keepers, modules, services, stores, genesis ordering, and the ante handler before `LoadLatestVersion` seals the application. Step 3 therefore requires a real application constructor/loader, not only a parser.

The `x/auth` model provides account numbers/sequences for replay protection; `x/bank` provides balances/supply. Module accounts are registered application identities and must be derived by the pinned app's module-address law, not substituted with random signing keys.

## Genesis

CometBFT defines genesis as the chain starting point. It owns fields including `genesis_time`, `chain_id`, `initial_height`, validators, and `consensus_params`, while `app_state` is application-defined and cannot be validated by CometBFT. Consequently Step 3 must seal both:

1. the parser's exact canonical application state; and
2. the complete Comet genesis produced by the actual application/genesis command.

Source:

- https://docs.cometbft.com/main/spec/core/genesis
- https://docs.cometbft.com/main/spec/core/state

Initial height must be positive. The validator account allocation is not interchangeable with the Comet validator consensus public identity.

## Go provenance and hermetic tests

Go `1.25.12` is an official archived release. The finalizer must detect host OS/architecture and verify the downloaded distribution against the official release hash rather than accepting only the version string.

Official Go 1.25.12 distribution hashes used by this work order:

| Artifact | SHA-256 |
|---|---|
| `go1.25.12.darwin-arm64.tar.gz` | `fa2c88bbcf64bd3b2aef355f026cfec6d3a4a01c132f999c8f8c964eb767164f` |
| `go1.25.12.darwin-amd64.tar.gz` | `00a2e743b82bccec03c51c4b0f7e46d5fec52184075fd6c5183c3bb39ae9fb00` |
| `go1.25.12.linux-amd64.tar.gz` | `234828b7a89e0e303d2556310ee549fbcf253d28de937bac3da13d6294262ac1` |
| `go1.25.12.linux-arm64.tar.gz` | `8b5884aef89600aef5b0b051fb971f11f49bb996521e911f30f02a66884f7bd2` |

Sources:

- https://go.dev/dl/
- https://go.dev/doc/go1.25
- https://go.dev/ref/mod
- https://pkg.go.dev/testing#T.TempDir

Required provenance includes `go version`, distribution digest, `go env -json`, `go mod verify`, `go list -m -json all`, `go.mod`, `go.sum`, `go version -m -json <binary>`, source commit/tree, and two clean builds with identical artifact bytes under the same pinned inputs.

`go mod verify` checks that module-cache zip/extracted content has not changed since download; it complements rather than replaces `go.sum`. Tests must use repository `testdata` or `t.TempDir`, not stable external `/tmp` paths.

## Step-5 Netlify/Supabase boundary

The browser may use only a Supabase publishable key (or legacy anon key) with RLS and least-privilege grants. Supabase secret/service-role keys bypass RLS and must remain server-side. Every exposed table requires RLS and an ownership/authorization policy, not only `TO authenticated`.

Sources:

- https://supabase.com/docs/guides/database/secure-data
- https://supabase.com/docs/guides/functions/secrets
- https://supabase.com/docs/guides/functions/auth

Netlify secrets belong in scoped environment variables, never `netlify.toml` or browser-prefixed variables. Chain-signing operations do not belong in the static client. A Netlify Function or Supabase Edge Function may authenticate and enqueue a request, but the local/secured ledger adapter must perform signing and authoritative readback.

Sources:

- https://docs.netlify.com/build/configure-builds/environment-variables/
- https://docs.netlify.com/build/functions/overview/

The Step-5 implementation must recheck the then-current Supabase changelog/CLI help and Netlify CLI help before mutation because both platforms change independently of this Step-3 freeze.

## Chosen critical-path architecture

```text
Netlify client
  -> authenticated server/edge request
  -> Supabase RLS-protected intent/projection row
  -> private idempotent ledger bridge/worker
  -> local or secured AGNG signer + RPC
  -> agng-aen-value-1 committed ledger state
  -> authoritative readback
  -> projection update in Supabase
  -> user-visible confirmation
```

Supabase never becomes the ledger of record. A projection can be repaired from chain readback. A database row or HTTP 200 response cannot substitute for committed chain state.
