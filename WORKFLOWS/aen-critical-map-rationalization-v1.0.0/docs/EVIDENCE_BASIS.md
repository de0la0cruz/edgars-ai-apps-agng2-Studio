# Evidence basis

Evidence was ranked rather than blended.

## Local exact source

The determination was derived from these supplied package files:

- `aen-triad-mcp-workflow/docs/PROTOCOL.md`
- `aen-triad-mcp-workflow/prompts/UNIVERSAL_ROOT_PROMPT.md`
- `aen-triad-mcp-workflow/src/constants.js`
- `aen-triad-mcp-workflow/src/service.js`
- `aen-triad-mcp-workflow/migrations/001_init.sql`
- `aen-executable-truth-addendum-v1.1.0/machine/constitution.json`
- `aen-executable-truth-addendum-v1.1.0/machine/adoption-plan.json`
- `aen-executable-truth-addendum-v1.1.0/docs/ADOPTION_RUNBOOK.md`

At package-authoring time, the supplied triad suite passed 10/10 tests. The
executable-truth suite passed 14/14 tests and its verifier reported 37 files
valid. Those results establish the supplied bytes, not the user's desktop
installation or live ledger state.

## Primary external sources

- Cosmos SDK genutil documents distinct `gentx`, `collect-gentxs`, and
  `validate-genesis` operations and the genesis construction boundary:
  <https://docs.cosmos.network/sdk/v0.53/build/modules/genutil/README>
- Cosmos node/genesis documentation explains genesis validators and the need
  for sufficient online voting power after genesis time:
  <https://docs.cosmos.network/sdk/latest/node/run-node>
  <https://docs.cosmos.network/hub/latest/resources/genesis>
- Cosmos SDK transaction documentation separates unsigned generation,
  signing, broadcasting, simulation, CheckTx/mempool admission, and committed
  execution. CheckTx occurs when a node receives broadcast bytes and is not a
  pre-sign dry run or a commitment terminal:
  <https://docs.cosmos.network/sdk/v0.53/user/run-node/txs>
  <https://docs.cosmos.network/sdk/v0.53/learn/beginner/tx-lifecycle>
- Netlify distinguishes deploy previews from production and requires `--prod`
  for a manual production deploy; Git-enforcement can prohibit direct
  production publication by CLI/MCP/API:
  <https://docs.netlify.com/deploy/deploy-types/deploy-previews/>
  <https://docs.netlify.com/api-and-cli-guides/cli-guides/get-started-with-cli/>
  <https://docs.netlify.com/build/git-workflows/overview/>
- Supabase recommends development rather than production MCP use and supports
  project scoping, read-only mode, feature filtering, and manual approval:
  <https://supabase.com/docs/guides/ai-tools/mcp>
- Supabase's 2026 Data API change confirms explicit grants and RLS are separate
  controls:
  <https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically>

## Evidence classifications

- `LOCAL_SOURCE_VERIFIED`: exact supplied package source/test evidence.
- `PRIMARY_DOC_VERIFIED`: current official vendor/protocol documentation.
- `OWNER_REPORTED_CURRENT`: supplied current-status statement awaiting host
  readback.
- `DESKTOP_READBACK_REQUIRED`: cannot be promoted without authenticated local
  evidence.
- `INFERENCE`: a dependency conclusion derived from verified predicates and
  explicitly identified as such.

The package contains no direct readback from the owner's macOS host, Agentastic
panes, provider accounts, validator machines, Netlify, Supabase, or Cosmos.

## Superseding Owner report

During construction, the Owner reported that the local AEN triad validators
went green. The package treats this as the newest planning input and requires
current authenticated readback before it is consumed as E1. The report does
not by itself establish Path-1 external validator-domain E3, any surface E4-E7,
or joined product GREEN.
