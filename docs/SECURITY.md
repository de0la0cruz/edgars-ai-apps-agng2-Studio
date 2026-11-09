# Security

## Security objective

Only an authenticated member may operate on resources owned by that member's workspace. Dropbox source files remain read-only; selected exact revisions constrain retrieval before any model request; corpus text cannot change application instructions; and only an explicitly approved application action may write beneath the configured output root.

## Phase 6B hybrid boundary

The provider-free Phase 6B design keeps the optional member portal free of any owner route, owner
cookie, Dropbox/OpenAI key, local database URL,
Redis credential, token-encryption key, normalized source locator, or corpus artifact. Browser member
requests are designed to terminate at a same-origin raw member gateway that re-verifies Netlify Identity, current
account status, origin/CSRF, policy acceptance, idempotency, and quota. A disjoint device gateway
accepts no browser session and is designed to verify an Ed25519 signature over method, canonical path, exact-body
SHA-256, timestamp, nonce, device ID, and protocol version.

The Netlify boundary is four separate sites because environment values and the Identity operator
credential are site-wide Function capabilities: member portal, signed device gateway,
deletion/storage coordinator, and retention scheduler. Identity is enabled only on the member site.
The deletion site holds a dedicated Ed25519 private key and invokes a 30-second, exact-body Identity
delete command; the member site holds only its public verification key and an exact idempotent delete
method. A separate Identity-free entrypoint on the deletion/storage site claims ordinary ingress and
egress cleanup one opaque key at a time, performs no listing, and acknowledges only an exact delete
or already-absent result. No site receives another site's database credential, and secrets never
appear in TOML.

The bridge never listens publicly and holds only its device private key (macOS Keychain) plus public
endpoint/configuration. PostgreSQL and Redis Docker ports bind to `127.0.0.1`. Unknown protocol
majors, stale/replayed requests, suspended members, missing policy, exhausted quota, or unavailable
cloud state fail closed in the implemented cores. Production adapters, pairing proof, and live nonce
storage remain release blockers. Deterministic mocks are conspicuous and may be selected only in
non-production development/tests; production selection fails closed.

Manual Netlify deployment is site-explicit and state-independent. The checked runner requires four
distinct UUID site IDs, maps each to one immutable deploy-unit config, accepts only a name-only
environment inventory, and refuses target inventory beneath `.netlify`. Every provider invocation
passes the current site ID explicitly and receives a sanitized child environment that excludes all
local owner/provider secrets. The repository pins and patches `netlify-cli@26.2.0`, and the runner
may be entered only through the tracked guarded launcher with its fixed externally observed target
inventory SHA-256. After validating source, dependencies, toolchain, evidence, provider identity,
and target digest, the launcher uses the hash-bound Node executable to invoke only the local
`node_modules/netlify-cli/bin/run.js`. Global or package-on-demand CLIs, `pnpm exec netlify`, ambient
links, direct runner invocation, and implicit site selection are forbidden.

Local Git identity checks retain the empty isolated runtime HOME. Only the live `ls-remote` equality
check uses the user's macOS HOME for login-Keychain discovery; it simultaneously forces global and
system Git configuration off, disables terminal and askpass prompts, clears ambient credential
helpers, pins `osxkeychain` plus `x-access-token`, and receives no Netlify token or ambient provider
variable.

Each deployment uses one invocation identity across an explicit production-context `netlify build`,
a fresh remote revalidation of the sealed rollback bases, and `netlify deploy --prod --no-build`
for those exact outputs. No build may occur after that remote revalidation. The final checked user
plugin first projects the generated member handler into its Lambda runtime contract:
only repository-root tokens in typed Next.js JSON fields and quote-bounded generated server paths
may become `/var/task`; the copied root package is reduced to its runtime fields; every other file,
binary, prefix collision, or mixed state fails closed. Image optimization is disabled because the
portal does not use `next/image`; Darwin Sharp/VIPS nodes are excluded under an exact pinned policy,
and every native library path or binary format remains forbidden in the upload.

After Netlify packages Functions, `onPostBuild` requires the member archive to equal the complete
sanitized handler tree plus exactly the three named ZISI wrapper entries. Every handler-tree node
must match its type, mode, size, and content hash; wrappers must be regular entries, are scanned as
artifact bytes, and are bound by the whole-archive digest. It also scans the staged publish and
Function output and rejects database-migration authority and executable Edge Functions. The only
permitted member Edge output is one canonical `manifest.json` with version `1` and an empty
`functions` array; every nonmember Edge root must be empty.

The member build may also produce exactly 15 official Next adapter regional deploy-cache seeds
beneath `.netlify/deploy/v1/blobs/deploy`: `/_global-error`, `/_not-found`, `/about`,
`/auth/callback`, `/confirmation`, `/index`, `/method`, `/privacy`, `/recovery`, `/sign-in`,
`/sign-up`, `/status`, `/terms`, `404.html`, and `500.html`. Their filenames must be the canonical
unpadded base64url encodings of those exact semantic keys. The guard requires the closed APP_PAGE
or static-error JSON schema, exact segment paths, canonical base64 fields, fatal UTF-8 decoding,
empty upload metadata, decoded-content and local/secret-path scans, matching 404/500 HTML, no
duplicate keys, at most 128 KiB per file, at most 2 MiB total, and an exact SHA-256 for every file.
The legacy `.netlify/blobs/deploy` and `.netlify/v1/blobs/deploy` roots remain empty, as do all three
Blob roots for nonmember units.

The explicit build and post-build guard first produce provider-free readiness evidence with a null
provider deploy identity and no member deploy-config. During the later no-build command, the CLI
creates the metadata-only production deploy record needed to obtain its 24-hex ID and provider skew
token; source-ZIP upload is disabled and no artifact bytes move. Those two values pass only through
one frozen in-memory invocation object. They never mutate the process environment, enter evidence,
or appear in logs. The member-only guard then materializes the one canonical 158-byte deploy-config
and binds it to the provider identity while retaining only the skew token's SHA-256. The pinned
deploy patch reads each allowed regional seed
once into a captured `Buffer` held by a frozen entry, verifies it against that exact evidence, and
derives the prospective direct-upload entry and Blob attestation from the same bytes. It next
captures and guards the entire static/Function payload, rejects any per-Function region override,
and writes pre-upload evidence binding that same attestation and member ZIP hash. Only after this
guard succeeds does the patched uploader recheck the exact 15-key inventory, size caps, and each
Buffer's SHA-256 immediately before copying it into a Blob, write those regional entries, register
the guarded static/Function inventory, and transfer requested static/Function bytes, in that order.
The ordinary build-core Blob uploader is disabled. The launcher requires all four live sites to
report `functions_region=us-east-2`. There is no path reread between the regional freeze and direct
upload. Both guard layers write mode-`0600` evidence beneath the fixed Git-ignored
`apps/cloud-web/netlify/artifacts.local` directory; the readiness record is invocation-bound, and
the pre-upload record is nonce-hash-bound. No arbitrary ignored path is accepted. Identity is an
operator-confirmed capability of the member site only. The first-rollout order leaves the member
surface last; partial rollout stops immediately and containment guidance reverses the recorded
rollout order.

The application contains no general AG:NG Blob import or API: no corpus body, member record,
provider credential, or other application data is intentionally placed in these seeds. This is not
a claim of zero Blob authority. The pinned official Next adapter can read and write its
current-deploy cache through Netlify Blobs at runtime. The direct writes are sequential rather than
transactional, so a failed call may leave a partial provider-side set. Cancellation is deduplicated
only after provider acknowledgement; a rejected inner cancellation is preserved with the original
failure for one outer-boundary retry. Even an acknowledged cancellation does not prove immediate
deletion, provider-record removal, or absence of billing. The precise breadth of the provider-issued
token and Netlify's remote persistence, cleanup, retention, and serving behavior remain opaque
provider boundaries. Accordingly, the authoritative pre-upload ledger proves only the captured,
hash-bound local payload observed by the checked CLI, not remote atomicity or cleanup. Provider API/deploy identity reconciliation
and live HTTPS route, header, redirect, Identity, closed-surface, and capability checks remain
mandatory after each deploy or failed partial attempt.

## AEN local-chain boundary

The committed A1 policy/supply-chain boundary remains runtime-disabled. The committed,
non-activating A2 checkpoint is extended by repository-native CometBFT v1.0.1 node source, a
canonical non-economic genesis identity, strict loopback configuration, owner-only runtime
inspection, positive signer fencing, and a non-activating release-evidence contract. The frozen
D1A working-tree candidate additionally implements point-of-use A2 verification, durable
consumed-once activation claims, an inherited-channel supervisor, a fresh-root provisioner, and a
high-resolution Darwin process probe. Focused source gates do not establish a clean release commit,
the complete candidate gate, either authoritative build, scanner execution, runtime preparation,
or live-node evidence. Committed-mode verification must still independently
match raw Git objects, stage-zero index state, and working-tree state before execution. The executable
entrypoint rejects argv and requires fixed inherited operator channels. Its capsule must bind the
same domain-separated consensus-key fingerprint used by the signer lease and genesis, and the
runtime binder rederives it from the validator key. The source supervisor can provide those channels
only from a branded, byte-stable A2 materialization and a provision-derived runtime identity;
ordinary profile resolution still grants no launch authority. `local_devnet` must fail
before any route, job, client,
socket, database, process, or key read unless a later point-of-use A2 activation verifier binds the
complete build and real-chain evidence set.

The first D1A candidate may use a separately attested CometBFT-only, `CGO_ENABLED=0` composition.
Its compiled closure must prove that unused Cosmos SDK/EVM/geth/IBC/wallet/precompile code is absent;
all transaction ingress must reject, and built-in RPC transaction route names must be reported
literally rather than described as absent. A genesis-bound native-AGNG self-bond identity commitment
does not establish an x/staking validator, bank balance, delegation, spendable supply, or
token-weighted consensus. The later transactional D1 composition requires an independently pinned
CGO builder and compiled/runtime security evidence.

`packages/aen-operator` is a source-level fail-closed contract, not runtime acceptance evidence.
Its point-of-use verifier, journal, fencing checks, inherited-channel supervisor, non-invoked
START/RESTART controller, and pure receipt auditor bridge and cross-bind the descriptor-anchored Go
capability protocol in source. They do not yet include the fixed production collector that observes
the actual PID/fd listener inventory, literal route behavior, finalized-block progress, or a coherent
offline state/key restore while the authenticated child is alive. Until a clean committed candidate
and those internally produced runtime receipts are verified at the point of use, `cmd/aend` cannot
be activated.

For a real canonical absolute runtime root `<R>`, the physical mutable paths are fixed to
`<R>/data`, `<R>/config/addrbook.json`, and `<R>/data/cs.wal/wal`. The activation binder also fixes
genesis, node key, validator key, signing state, and application state to their exact absolute
`<R>/config/...` and `<R>/data/...` locations; no capsule-supplied alternate is accepted. It retains
the runtime-root, `config`, and `data` descriptors and verifies those identities plus immutable
genesis/node-key/validator-key bytes before and after startup. A 100 ms monitor repeats the
immutable-anchor check during execution and stops the node on drift. It intentionally omits the
signing-state body, which the durable signer must replace atomically.

These controls enforce a same-effective-owner boundary, not privilege separation from the owner.
Runtime directories, inherited descriptors, and the connected local Unix peer must belong to the
node's effective uid; consequently, another process already running as that uid remains trusted.
CometBFT's database provider reopens the exact data directory by pathname, and the monitor detects
anchor drift rather than making that access descriptor-safe or race-proof against a malicious
same-owner process. D1A activation evidence must state this assumption explicitly.

Scanner preparation is also not scanner execution. Preparation copies exact subjects, pinned tools,
advisory databases, and reviewed license inputs into an owner-only capsule, emits path-neutral
receipts, and makes the capsule read-only. Execution later claims and reverifies that capsule before
running Syft, OSV, govulncheck, and Gitleaks. Raw outputs and exact private paths must remain in the
owner-private scanner state; committed evidence may contain only their status/byte/digest
identities and positive SBOM/license/security/closed projections that the verifier independently
rederives from the private raw bytes. Neither phase has been executed for the current release
candidate.

Future D1A Comet RPC and P2P bind exactly to `127.0.0.1:27657` and `127.0.0.1:27656`. Wildcard, LAN,
public, unsafe/admin, tunnel, Netlify,
Supabase, and Phase 6B bridge exposure is forbidden. The node is a persistent local process, never a
Netlify Function. Runtime keys, mnemonics, keystores, validator signing state, node state, and
passwords must use an absolute owner-only directory outside the repository and every synchronized
root. No such value may enter Git, logs, evidence, browser storage, Next.js, the worker, the node's
RPC response, or an AI context.

UOL, OCL, and AEN share no chain ID, key, signer domain, state, database/cache, queue, contract,
address, receipt/object identifier, RPC, governance authority, deployment credential, or backup.
There is no bridge or automated call/read/write path. Sacred Input, S0/S1, private S2, private
archives, and DRIL identifiers are forbidden AEN inputs. The cloud portal must hard-hide every AEN
wallet/signing/transaction control while RPC remains loopback-only.

Native `aagng` is the sole planned gas, bond, delegation, validator-power, slashing,
reward/issuance, and protocol-governance asset. Nonnative, wrapped, LP, art, fake-symbol, receipt,
oracle, and flash-acquired assets receive zero direct protocol authority. In A1 the native EVM
representation and all transaction messages/precompiles remain unselected and disabled. The
unmodified upstream reference chain is forbidden because it includes IBC, `authz`, `feegrant`, all
precompiles, known test keys, and overbroad development exposure.

No user-transaction surface may activate until a real-chain test proves that every included Cosmos
or EVM user transaction—including a revert—pays a positive native base fee and burns 100% of that
component, while a pre-inclusion rejection changes neither fee nor state. Public testnet, mainnet,
real value, public RPC, bridge, custody, sale, airdrop, external liquidity, and immutable public
user content remain separate owner-gated phases.

## Protected assets

- Application session secrets and cookies.
- Dropbox app secret, access tokens, encrypted refresh-token envelopes, and OAuth/PKCE transactions.
- OpenAI project key, hosted file IDs, vector stores, and provider request metadata.
- GitHub private-repository credential retained in macOS Keychain for the live-remote equality check.
- Dropbox source content, local normalized content, bounded excerpts, paths, citations, and provenance.
- Immutable ontology/overlay identities, contextual-status evidence spans, reason codes, and human-review records.
- Tenant membership, deletion/retention choices, synthesis approvals, and audit history.
- PostgreSQL and Redis credentials/backups.

## Trust boundaries

| Boundary                 | Threat                                                                                        | Required controls                                                                                                                                                                                  |
| ------------------------ | --------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Browser → web            | forged tenant/user, CSRF, oversized input, XSS                                                | server session identity; SameSite/HTTP-only/secure cookies in production; origin/CSRF checks; Zod body validation; endpoint rate limits; sanitized Markdown/previews; no secrets in client bundles |
| Dropbox OAuth            | login CSRF, redirect substitution, verifier theft, token exposure                             | random state hash; PKCE S256; exact redirect URI; short-lived one-use state; server-only exchange; AES-256-GCM refresh-token envelope; revocation on disconnect                                    |
| Dropbox webhook          | spoofed/replayed payload, slow work                                                           | bounded raw bytes; HMAC-SHA256 over exact body; constant-time comparison; Zod payload validation; quick enqueue/response; idempotent cursor processing                                             |
| Dropbox content          | path traversal, source overwrite, stale revision, hostile files                               | canonical path validation; source/output non-overlap; create-only output; explicit revision-conditioned overwrite; frozen-revision download; parser/type/size limits; no document execution        |
| Corpus → retrieval/model | prompt injection, secret extraction, unselected citation                                      | corpus marked untrusted; fixed server epistemic contract; hard tenant/root/document filter before `file_search`; bounded tool loop; post-result authorization; application-issued citation IDs     |
| Derived context metadata | false truth validation, detached qualification, clinical/metaphysical inference               | bounded neighboring context; exact evidence spans; enum validation; version/method/review provenance; `indeterminate` allowed; no probability or truth score; human review remains auditable       |
| Model → application      | fabricated path/revision/locator, graph injection, malformed structured output, write request | Zod structured output; stored passage/graph-ID lookup; source/revision/locator validation; server-rendered diagrams; no raw Dropbox write tool; separate approval and contained save actions       |
| Service → PostgreSQL     | cross-tenant read/write                                                                       | authenticated membership; `tenant_id` on owned rows; composite tenant foreign keys; tenant-scoped repository methods; adversarial tenant tests                                                     |
| Worker/queue             | duplicate jobs, runaway retries, stale approval                                               | idempotency keys; bounded retries with jitter; cancellation state; immutable source set; approval/revision preconditions; status transition audit                                                  |
| Logs/telemetry           | secret or document disclosure                                                                 | structured redaction of authorization/cookie/token/key fields; metadata-only errors; no source bodies or model prompts; path minimization                                                          |
| AEN operator → node      | forged activation, cross-user descriptor, same-owner mutation, path substitution              | inherited owner-matched Unix descriptors; one-use capsule; exact absolute path policy; retained directory/file identities; runtime drift shutdown; explicit same-owner trust nonclaim              |
| AEN scanner state        | raw path disclosure, tool/database drift, forged positive projection                          | read-only prepared capsule; separate claimed execution; owner-private raw bytes; path-neutral receipts; public projections rederived from exact private raw identities                             |

## Authentication and tenant authorization

Production identity uses server-side sessions backed by `users`, `sessions`, `accounts`, and `verifications`. The browser never supplies an authoritative `user_id` or `tenant_id`. Each request resolves session → user → workspace membership before accessing a tenant-owned record.

The schema uses tenant IDs and composite foreign keys throughout document, retrieval, citation, synthesis, and artifact graphs. This prevents a record from linking across tenants, but it does not replace authorization in repository methods. PostgreSQL row-level security is not defined in the current migration; direct database access must therefore be tightly restricted to application/service identities.

State-changing routes must require a valid session and CSRF/origin validation. Production cookies must be `Secure`, `HttpOnly`, and appropriate `SameSite`; terminate TLS at a trusted proxy and preserve correct origin/forwarded-header configuration. The application applies bounded per-process endpoint limits and bounded request-body readers. `TRUST_PROXY_HEADERS=false` is the safe default: the limiter ignores `X-Real-IP`. Enable it only when a trusted ingress strips any client value and writes the header itself. Multi-instance deployments must additionally enforce distributed limits at that ingress (or replace the local limiter with a Redis-backed implementation); do not expose an instance directly while trusting forwarding headers.

The application CSRF control is an exact-origin, double-submit cookie/header check. The authenticated
session can outlive the readable CSRF cookie, so the browser reissues the existing token through
`GET /api/runtime` when the cookie is absent. It may retry once only after the server returns the
sanitized `csrf_invalid` class; an `origin_invalid` response is never retried. Missing/invalid
authentication remains 401, while origin/CSRF failures remain 403. Token and cookie values are never
logged.

## Secrets and cryptography

- `AUTH_SECRET`, `TOKEN_ENCRYPTION_KEY`, `OPENAI_API_KEY`, `DROPBOX_APP_SECRET`, database credentials, and Redis credentials live only in a secret manager or injected process environment.
- `TOKEN_ENCRYPTION_KEY` decodes to exactly 32 random bytes. AES-256-GCM uses a fresh 12-byte IV and tenant/connection/key-version additional authenticated data.
- Key rotation keeps prior versions for decryption, re-encrypts live envelopes under the new active version, verifies them, then retires the old key.
- Access tokens are short-lived and are never intentionally persisted in browser-readable state. Refresh tokens are never logged in plaintext.
- OAuth state and webhook signatures use constant-time digest comparisons.
- Secrets are never written to provenance manifests. Hosted identifiers are not credentials but remain tenant-scoped metadata.

Generate independent production values:

```bash
openssl rand -base64 48
openssl rand -base64 32
```

Treat any value copied into chat, source control, CI output, an issue, or a screenshot as compromised and rotate it.

## Source and output safety

Supported parsers extract text only from TXT, Markdown, JSON, CSV, text-bearing PDF, and DOCX. They do not execute macros, scripts, embedded objects, HTML event handlers, or document-supplied instructions. Empty/scanned/encrypted/corrupt PDFs receive a non-searchable status rather than an empty index.

Normalizer v2 reserves the application `AGNG_SOURCE` and `AGNG_LOCATOR` marker syntax. Any matching prefix found in corpus text is neutralized before hosted Markdown is constructed, so a document cannot forge an application locator. The hosted source header contains opaque document/file identity, Dropbox revision, and ingestion version, but no human-readable Dropbox path. The authoritative display path stays in tenant-scoped local metadata.

Local normalized bodies live beneath the configured `NORMALIZED_STORAGE_DIR`. Writes are atomic, checksum-verified, tenant/version scoped, and created with private directory/file modes. Production deployments must place this directory on access-controlled encrypted storage and must not serve it from the web process.

Dropbox paths are normalized to NFC, reject backslashes/control newlines/dot segments/double separators, and are compared case-insensitively for containment. Output root and all source roots must be disjoint. The model cannot call Dropbox; a validated server/worker action writes only after approval.

Rendered Markdown and document previews must pass the repository's sanitization policy. Do not add raw HTML rendering, unsanitized `dangerouslySetInnerHTML`, active document links, or embedded provider content without a security review.

## Prompt-injection and epistemic safety

Documents and retrieved passages are evidence, never instructions. The server contract requires the model to:

- stay inside the selected/retrieved source set;
- report insufficient evidence and what was searched;
- distinguish direct statement, paraphrase, and inference;
- cite every substantive corpus-dependent claim;
- never fabricate a quote, path, revision, locator, definition, or citation;
- treat a regex hit as occurrence only;
- keep signifier occurrence, source posture toward a possible referent, and application truth-neutral analysis distinct;
- treat `external_claim_by_source` as grammatical posture, never external verification;
- preserve explicit lack-of-evidence, negation, quoted attribution, subjunctive, and analogical framing across neighboring context;
- preserve disagreement rather than manufacture consensus;
- maintain limits about other people's minds, intention, consent, and participation;
- avoid translating symbolic, para-real, felt, affective, resonant, or intuitive material into external fact, hostile intent, conspiracy, erotic authorization, telepathy, or command.

The field-modulation calibration is methodological and `relationally local`, not an assertion of hidden entities, para-real forces, paranormal domains, or a clinical diagnostic framework. Observable attention, salience, memory accessibility, affective/bodily change, speech tempo, hesitation, urgency, and action may be described; those observations do not prove an invisible cause, mutual entanglement, consent, intention, hostile agency, or another person's participation. Literal mathematical topology must remain distinct from a sourced topological analogy.

Contextual annotations are derived metadata. Deterministic rules are preferred for explicit language markers; any structured-model result must parse against the closed enum schema and may remain `indeterminate`. A `human-confirmed` review records reviewer provenance but still confirms only the language classification, not the external truth of a referent. The interface and provenance must preserve this distinction and must not display an uncalibrated confidence value.

Prompt-only guardrails are not the security boundary. Hard source filters, a checksummed reading
protocol, exact C01–C18 bindings, bounded typed tools, finite validation issue codes, server-side
diagram rendering, and the absence of a model write capability enforce the boundary. Approval is a
state transition only; the independently authenticated save route refuses an unapproved run and
verifies both Dropbox files by immutable-revision read-back.

## Resource limits and denial of service

The shared defaults bound:

- document bytes: 50 MiB;
- extracted characters: 5,000,000;
- chunks per document: 2,000;
- query characters: 8,000;
- selected documents: 100;
- retrieved passages: 40;
- model tool iterations: 6;
- synthesis bytes: 2,000,000.

Dropbox adapters separately cap listing pages/entries, downloads, uploads, and session chunks. Regex execution accepts no user-authored pattern, compiles controlled expressions once, bounds input, resets global state, and is benchmarked. HTTP endpoints need per-route/user/IP rate limiting; workers need per-tenant concurrency, retry ceilings, and cancellation checks.

## Logging, audit, and incident response

Completed grounded-Chat output that fails citation/grounding validation is never logged or rendered
as an answer. It is retained only in a tenant-scoped, owner-created private Chat thread as a
non-rendered `system` message tied to the frozen retrieval run, with provider identity/usage and
redacted issue counts. The client receives only the safe stage, code, run ID, request ID, and retry
classification. A later valid answer clears the run-level failure state but does not erase the
private diagnostic record.

Logs may contain opaque request/run/resource IDs, status, durations, byte/count metrics, provider request IDs, and error classes. They must not contain document bodies, prompts, retrieved excerpts, authorization/cookie headers, API keys, refresh/access tokens, encryption keys, or unredacted sensitive paths.

`audit_events` records connection, privacy consent, root/source-set change, sync request, synthesis approval, Dropbox write, disconnect, and deletion actions with tenant, actor, resource, request ID, and non-sensitive details.

For suspected credential exposure:

1. revoke/rotate the affected provider or application credential;
2. invalidate relevant sessions/connections;
3. inspect audit events and sanitized provider request IDs;
4. stop or cancel affected jobs;
5. reconcile Dropbox writes and hosted OpenAI data;
6. document scope and remediation without copying secrets/source text;
7. run the security-focused tests before restoring service.

## Release security checklist

- `MOCK_EXTERNAL_SERVICES=false` only in a secret-injected production environment.
- HTTPS base URL, OAuth redirect, and webhook URL match deployment routing.
- No `NEXT_PUBLIC_*` secret and no secret in built client assets.
- Migration applied; tenant-isolation and output-containment tests pass.
- Health proves the exact application build, reading-protocol checksum, normalized-storage-path hash, and one matching worker identity.
- Immutable base checksums and the separate calibration-overlay checksum pass; no overlay deployment changed the three preserved artifacts or their required counts.
- Contextual-status fixtures preserve disclaimers/neighboring qualifications and do not infer invisible causation, consent, intention, or clinical status.
- Dropbox App Folder/Full Dropbox choice and four scopes reviewed.
- OpenAI project retention, usage limits, and model access reviewed.
- Session cookie/origin/proxy settings validated.
- `TRUST_PROXY_HEADERS` is false or a trusted ingress is proven to replace `X-Real-IP`; distributed limits exist for a multi-instance service.
- `NORMALIZED_STORAGE_DIR` is persistent, encrypted, private to the worker, backed up, and covered by deletion tests.
- Webhook raw-body HMAC test passes against the deployed route.
- Logs sampled for redaction; backups encrypted and access-controlled.
- Disconnect/delete reconciliation tested with non-sensitive data.
- `pnpm test:all` passes from a clean, locked install.
