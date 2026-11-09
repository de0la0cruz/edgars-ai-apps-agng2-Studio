# AG:NG Corpus Architect

AG:NG Corpus Architect is a private, source-grounded Dropbox corpus application. It keeps source selection, revision boundaries, ontology matches, retrieval evidence, citations, synthesis approval, and Dropbox write-back visible. Dropbox source files are never modified; approved artifacts are written only beneath a separately configured output folder.

The repository includes a deterministic mock mode that exercises the complete connect → sync → find → chat → synthesize → preview → approve → write flow without Dropbox or OpenAI credentials. The same typed boundaries contain the production Dropbox OAuth/content adapter and OpenAI Responses/vector-store adapter.

## What is included

- A Next.js App Router application with Corpus, Chat, Synthesize, Runs, and Settings workspaces.
- A BullMQ worker for durable synchronization, ingestion, indexing, and synthesis work.
- PostgreSQL metadata, ownership, revision, citation, provenance, and audit schemas managed with Drizzle.
- Dropbox OAuth code flow with `state`, PKCE S256, offline refresh tokens, authenticated encryption, cursor synchronization, webhooks, and output containment.
- OpenAI Responses API orchestration with vector stores, `file_search`, pre-search authorization filters, streamed chat progress, result inspection, structured outputs, and deterministic mocks.
- Deterministic normalization for TXT, Markdown, JSON, CSV, text-bearing PDF, and DOCX sources.
- Exact/fuzzy name, path, extension, date, and Dropbox-ID search; the attached 14-category regex ontology plus separately checksummed field-modulation, audited seed, and Corpus-17 critical-correction components; lexical/typed-relation/semantic retrieval; and an auditable reciprocal-rank merge.
- Referentially aware passage inspection that separates lexical occurrence, contextual source posture, modality, transition patterns, and truth-neutral analysis without assigning a truth score.
- Seven legacy synthesis recipes plus the Phase 7 Corpus Artifact Studio with eight governed profiles, exact Corpus-18 bindings (immutable C01–C17 plus the separately authorized NotGod v5 C18 extension), citation/graph validation, separate owner approval and Dropbox save, read-back verification, and an adjacent `agng-provenance-v2` manifest.
- Unit, integration, epistemic, and Playwright mock-flow coverage, including durable chat/write history and provider-aware bounded retry behavior.
- An additive Phase 6B hybrid extension: a separate reduced member portal, a separate cloud-control
  migration track, and an outbound-only local bridge. Its production compositions, onboarding,
  persistent verifier, Storage adapters, and relay pass the complete provider-free G1 gate. It is
  disabled and fail-closed by default; `STATUS: BLOCKED_INCOMPLETE` remains in force until the
  separately authorized live G4–G8 gates pass. The local owner application remains authoritative
  and runs without cloud configuration.
- A separately gated AEN sovereign-devnet workstream. Its `A2_SOURCE_CHECKPOINT` adds the
  repository-native CometBFT-only empty-block application, canonical one-validator identity
  commitment, strict loopback node wiring, owner-only runtime/signer-fencing contracts, and a
  native Darwin/arm64 release-evidence contract. Its exact source lock and static release gates pass
  as source-only checks; committed-mode revalidation remains mandatory before any build. The
  checked `aend` command is a real
  inherited-capability-only entrypoint, but no compatible supervisor or closed scanner/build
  evidence exists, and the committed checkpoint grants no build or activation authority. No validator key, runtime state,
  socket, or finalized block is claimed. A future running D1A
  profile must remain labeled `AGNG_SINGLE_OPERATOR_NON_BFT_DEVNET`; it is not transactional,
  decentralized, BFT, public, bridged, or intended to carry external value.

## Requirements

- Node.js `24.18.0` (see `.node-version`)
- pnpm `11.13.0` (see `packageManager` in `package.json`)
- Go `1.25.12` for the isolated AEN source and release gates
- Docker with Docker Compose for PostgreSQL `18.4` and Redis `8.2.7`

## Run the complete mock application

No external credentials are used by these steps.

> **Phase 6B branch gate:** dependency Gate G0 is green. The official pinned
> `@netlify/functions@5.3.0` and `@netlify/identity@1.2.0` packages and their registry integrities are
> present in `pnpm-lock.yaml`; both the repository and a fresh secret-free copy pass frozen install.
> Commit `331eefe2` remains the verified local-owner baseline. Provider-free G1 is green and is
> committed at `3dbb935df3c38cd6c3ce682a875617e97c30191d`. Private-source G2 is complete at the
> private GitHub remote. Supabase Gate G3 is also complete; Phase 6B itself remains incomplete until
> the live G4–G8 gates pass.

```bash
corepack enable
corepack prepare pnpm@11.13.0 --activate
pnpm install --frozen-lockfile
cp .env.example .env
set -a
. ./.env
set +a
docker compose up -d --wait
pnpm db:migrate
pnpm terminology:install
pnpm db:seed
pnpm knowledge:verify
pnpm dev
```

Open `http://localhost:3000`, choose **Sign in to demo workspace**, then:

1. Connect the mock Dropbox account.
2. Keep `/AGNG Sources` as the source and `/AGNG Output` as the output.
3. Affirm the indexing privacy notice and synchronize the three files.
4. Use **Exact database** to resolve the JSON file deterministically.
5. Ask: “What is the canonical system name, and which forms are only inflections?”
6. Open a citation and inspect its revision and locator.
7. Create a **Synthetic Architecture** draft from the three selected revisions.
8. Inspect retrieval and regex provenance, approve the draft, and write both mock artifacts.

In mock mode, approval and saving are separate visible actions: first **Approve frozen draft**, then
**Save approved artifact**. See [Phase 7 Agentic Artifact Studio](docs/PHASE_7_AGENTIC_ARTIFACT_STUDIO.md)
for the exact live C01–C18 workflow and its current acceptance evidence, including the explicitly
accepted bounded baseline exceptions.

The three attached ontology files are preserved byte-for-byte in `knowledge/regex/`; mock Dropbox copies live in `fixtures/dropbox/`. The bounded `field-modulation` overlay is independently versioned and checksummed beneath `knowledge/regex/calibration/`. `pnpm knowledge:verify` validates the authoritative JSON, its required counts, the enabled overlay and terminology manifests, the additive C18 source-boundary extension, and the current reading protocol without changing the base artifacts.

## Methodological calibration

The field-modulation calibration is an interpretive method, not a replacement ontology or a metaphysical, paranormal, or clinical claim. It treats differential changes in attention, salience, memory accessibility, affective charge, resonance, bodily/speech state, and action as describable evidence while remaining agnostic about hypothetical para-real structures. Its working scale is **relationally local**: the evolving neighborhood of relations through which experience reorganizes, neither an isolated individual nor a totalized social whole.

Retrieval may expand a relevant query around observable transitions and organize synthesis through:

```text
monad -> nodal capacity -> mode of nodalization
      -> observed field modulation -> historical archive / differential trace
```

and, as a search hypothesis only, `attention -> salience -> charge -> resonance -> action`. Neither ordering is asserted as an invisible causal mechanism or universal empirical law. Earlier, contrary, hypothetical, analogical, negated, quoted, cultural, and physics-specific source formulations remain distinguishable and cited.

The inspector therefore shows **Lexical match** separately from **Contextual status**. Status records how a passage speaks—using deterministic rules by default, with versioned structured-model or human review states where configured—not whether its referent exists. Exact evidence spans, reason codes, review state, annotation version, selected filters, and the query-expansion profile remain inspectable and reconstructable in provenance.

## Verify the repository

Install Playwright's browser once, then run the full definition-of-done check:

```bash
pnpm exec playwright install chromium
AUTH_SECRET="$(openssl rand -base64 48)" pnpm test:all
```

The ephemeral secret is needed only because `test:all` includes a production Next.js build; mock requests still use the deterministic demo session and never call external services.

Focused commands:

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:e2e
pnpm knowledge:verify
pnpm aen:verify
pnpm terminology:install
pnpm terminology:reindex
```

Default tests never call Dropbox or OpenAI. The Playwright test is designed to launch the web app
with `MOCK_EXTERNAL_SERVICES=true` and verify the full approved-write flow when Chromium can be
created; the accepted macOS bootstrap failure created no browser and executed no application
assertion.

## Database commands

```bash
docker compose up -d --wait
pnpm db:migrate
pnpm db:seed
read -r -s -p "Initial password: " AGNG_INITIAL_PASSWORD
export AGNG_INITIAL_PASSWORD
pnpm db:create-user --email owner@example.com --name "Corpus Owner" --workspace "Private Corpus"
unset AGNG_INITIAL_PASSWORD
```

The one-shot password must contain 12–128 characters. It is hashed with Better Auth's password routine; the CLI never prints or stores the plaintext value.

`db:seed` is deliberately restricted to mock mode. Migrations are explicit SQL in `packages/db/migrations/`. PostgreSQL stores tenant-owned metadata and bounded evidence; normalized document bodies are addressed by storage locators rather than stored as ordinary database text.

## Local normalized storage and proxy trust

The worker writes normalized Markdown to `NORMALIZED_STORAGE_DIR` using tenant/version-scoped, checksum-addressed files. Configure one absolute, private path that is identical for the web and worker processes; package scripts use different working directories, so a relative path can make worker-written evidence unavailable to web retrieval. Mount this directory on persistent, encrypted storage in production and back it up with PostgreSQL; the database locators are not useful without the corresponding files. A confirmed integration-data deletion removes the affected version directories after active synchronization stops and hosted retrieval cleanup succeeds.

`TRUST_PROXY_HEADERS` defaults to `false`. Leave it false when the application is directly reachable. Set it to `true` only behind a trusted ingress that removes client-supplied forwarding headers and sets `X-Real-IP` itself; the in-process limiter otherwise deliberately ignores that header. Multi-instance deployments still need a distributed ingress or Redis-backed rate limit.

The current normalization identity is `agng-normalizer-v2`. It omits human-readable Dropbox paths from hosted Markdown headers and neutralizes document text that resembles application locator markers. Deployments with older indexed revisions must run the revision-preserving reindex procedure in [Operations](docs/OPERATIONS.md).

## Configure a live deployment

Keep secrets in a deployment secret manager and inject them into the web and worker processes. Do not commit a populated `.env` file.

1. Follow [Dropbox setup](docs/DROPBOX_SETUP.md). Choose App Folder for a new isolated corpus, or Full Dropbox when pre-existing arbitrary folders must be selectable. Register the exact OAuth redirect and public HTTPS webhook URL.
2. Follow [OpenAI setup](docs/OPENAI_SETUP.md). Create a project-scoped server key and review project retention/data controls.
3. Generate independent secrets:

   ```bash
   openssl rand -base64 48
   openssl rand -base64 32
   ```

   Use the first output for `AUTH_SECRET`. Use the second for `TOKEN_ENCRYPTION_KEY`; it must decode to exactly 32 bytes.

4. Set all variables from `.env.example`, set `MOCK_EXTERNAL_SERVICES=false`, use production PostgreSQL/Redis URLs, and use HTTPS for `APP_BASE_URL` and `DROPBOX_REDIRECT_URI`.
5. Run `pnpm db:migrate`, provision the initial private workspace with the password-environment flow shown under **Database commands**, build with `pnpm build`, then run the web and worker as separately supervised services:

   ```bash
   pnpm --filter @agng/web start
   pnpm --filter @agng/worker start
   ```

6. Sign in, connect Dropbox, affirm the privacy notice, choose non-overlapping source/output roots, and start a small synchronization. Confirm the document becomes searchable before enabling a larger corpus.

Before production traffic, complete the validation gates in [Security](docs/SECURITY.md), [Operations](docs/OPERATIONS.md), and [Privacy](docs/PRIVACY.md). A pasted or exposed API key must be revoked and replaced; the application never needs a key in browser code.

## Optional hybrid member portal (Phase 6B)

Phase 6B is a separate extension, not a migration of the owner backend and not Phase 8. Local
PostgreSQL, Redis/BullMQ, Dropbox, OpenAI, normalized storage, Corpus-18, owner authentication, and
approval-gated writes stay on the Local Owner Station. The cloud side is limited to Netlify
Identity/presentation/gateways and a separate Supabase mailbox/private staging plane; the Mac
initiates signed outbound HTTPS polling only.

The checked-in default is `CLOUD_BRIDGE_ENABLED=false`, cloud intake paused, no published owner
corpus, and zero cloud-member provider allowance. The architecture requires the local application
to remain healthy when this extension is absent, disabled, unpaired, or offline; commit `331eefe2`
is the last committed local-owner baseline. At the dated provider-free G1 checkpoint, strict
typecheck, ESLint, Prettier, 120 test files / 680 tests, owner and reduced-portal optimized builds,
and both Playwright journeys passed. Cloud migrations `0001`–`0005` and local migrations
`0001`–`0012` were the heads at that checkpoint; the later provider-free `0013` reconciliation
accepted only the two audited `0006` ledger identities and converged their polarity constraint
without guessing at or reversing historical derived-data updates.

The current repository heads are local `0015` and cloud `0008`. Local `0014` separates initial-pair
confirmation from rotate/re-pair evidence, and `0015` requires durable local-cleanup and typed
terminal-resolution evidence. Cloud `0006` adds authoritative initial-pairing lost-response
resolution/cancellation; cloud `0007` adds exact device-key terminal recovery and pre-proof
cancellation; cloud `0008` removes effective `PUBLIC` authority from the five late recovery row
types and their derived arrays. These are provider-free source identities, not evidence that hosted
Supabase has advanced beyond `0005` or that G5 pairing has occurred. After an owner-only backup, the
local owner database applied and replayed this head at exactly 15 rows through `1784523600000`.
Supabase G3 is complete in the dedicated Free preview project: five checksummed migrations and
their no-op replay, five isolated runtime logins, the live authority/rollback verifier, the advisor
review, and both exact private Storage buckets pass. Netlify G4 has an accepted zero-authority
static proxy, while the privileged four-site release remains OPEN and unaccepted. See
[Phase 6B Hybrid Activation](docs/PHASE_6B_HYBRID_ACTIVATION.md) before further provider
provisioning.

## AEN sovereign local devnet

The AEN implementation is isolated under `aen/`, `packages/aen-config/`, and
`packages/aen-operator/`. The committed A1 policy boundary remains immutable. The current
`A2_SOURCE_CHECKPOINT` adds a CometBFT `v0.39.3`-only ABCI application that rejects all transaction
ingress, finalizes only empty blocks, persists state only at `Commit`, and binds canonical genesis
to exactly one power-1 Ed25519 validator identity without creating bank, staking, delegation,
spendable, or token-weighted state. `pnpm aen:node:verify` proves the isolated readonly module graph,
runs vet, CGO-free and race tests, and cross-builds the actual Darwin/arm64 command;
`pnpm aen:release:verify-static` checks the non-activating native macOS release contract.
Both are green against the exact source inventory; whole-repository committed-mode verification
remains mandatory before build execution. These are committed source facts, not a built or running
blockchain. The separately versioned A2 profile remains evidence-blocked. The
checked `cmd/aend` rejects argv and starts only through fixed
inherited operator channels; the compatible supervisor is still absent, so it cannot self-activate.

`AGNG_AEN_PROFILE=local_devnet` fails closed until a separately versioned A2 contract proves the
repository-native composition and its exact committed binary, resolved genesis, loopback
sockets, restart and backup/restore equality, signer fencing, and secret-free runtime state. The
first D1A bootstrap may bind a native-AGNG self-bond identity commitment, but it must not claim an
x/staking validator, spendable balance, delegation, token-weighted power, or transactional D1.
The TypeScript operator code supplies fail-closed source contracts and hostile race tests; the Go
entrypoint supplies the inherited signing-capability protocol. Neither substitutes for the still
required compatible supervisor, post-bind listener evidence, or executable offline backup/restore
proof.

See [AEN implementation ledger](docs/AEN_IMPLEMENTATION_LEDGER.md) and
[ADR-AGNG-AEN-01](docs/ADR-AGNG-AEN-01-SOVEREIGN-POS-STACK.md). No AEN setting belongs in the
Netlify/Supabase sites or the Phase 6B bridge.

## Documentation

- [Architecture and data flow](docs/ARCHITECTURE.md)
- [Data model](docs/DATA_MODEL.md)
- [Regex ontology](docs/REGEX_ONTOLOGY.md)
- [Corpus-17 critical correction](docs/CORPUS17_CORRECTION.md)
- [Corpus-18 source-boundary extension](docs/CORPUS18_SOURCE_BOUNDARY_EXTENSION.md)
- [Dropbox setup](docs/DROPBOX_SETUP.md)
- [OpenAI setup](docs/OPENAI_SETUP.md)
- [Security and threat model](docs/SECURITY.md)
- [Operations and recovery](docs/OPERATIONS.md)
- [Privacy and deletion](docs/PRIVACY.md)
- [Current API/SDK decisions](docs/ADR-001-CURRENT-APIS.md)
- [Browser verification](docs/BROWSER_VERIFICATION.md)
- [Phase 5 live-workflow verification](docs/PHASE_5_LIVE_WORKFLOW_VERIFICATION.md)
- [Phase 6 hosted-private Option 2A decision](docs/PHASE_6_HOSTED_PRIVATE_DECISION.md)
- [Phase 7 Agentic Artifact Studio](docs/PHASE_7_AGENTIC_ARTIFACT_STUDIO.md)
- [Phase 6B Hybrid Activation](docs/PHASE_6B_HYBRID_ACTIVATION.md)
- [AEN implementation ledger](docs/AEN_IMPLEMENTATION_LEDGER.md)
- [AEN sovereign PoS stack decision](docs/ADR-AGNG-AEN-01-SOVEREIGN-POS-STACK.md)
- [Cloud deployment](docs/CLOUD_DEPLOYMENT.md)
- [Cloud bridge operations](docs/CLOUD_BRIDGE_OPERATIONS.md)

## Canonical naming

`• AntiGod_:_NotGod •` is the standard axiomatic name and `AG:NG` is its standard acronym. `AntiGod_in_NotGod` and `Sir Aging` are inflections, not replacements. `AG|NG` is only the all-caps inflection marking transcendent difference.
