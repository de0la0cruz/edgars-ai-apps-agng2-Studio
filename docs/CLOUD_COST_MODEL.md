# Cloud Cost Model

## Outcome

The Phase 6B target remains `$0/month` recurring cloud infrastructure and `$0` one-time spend. This
fits the owner ceilings of at most `$5/month` recurring and `$20` one-time, but only on Netlify Free
plus one Supabase Free project with conservative application-level admission pauses.

The private personal GitHub repository, dedicated Supabase Free preview project, and four isolated
Netlify preview sites exist. The earlier predeploy `$0` actuals are historical and must not be used
as the current usage ledger: Netlify deployment activity has since occurred, including the
accepted zero-authority member proxy and function-free containment publishes recorded in
[the cloud live-deployment audit](CLOUD_LIVE_DEPLOYMENT_AUDIT.md). Exact Netlify credits, remaining
monthly capacity, and current aggregate provider spend have not been re-audited from the provider
dashboards. Report them only after a dated redacted dashboard readback; do not infer them from the
number of commands, deploy records, or the Free-plan list price.

Supabase G3 was created on the Free `$0/month` plan without a paid add-on. That plan fact is not an
account-wide spending statement. No current actual-spend total is asserted by this document.

The existing local hardware, local PostgreSQL/Redis, Dropbox, and OpenAI account are preserved. The
model does not treat OpenAI variable inference/storage as part of the `$5` infrastructure
subscription ceiling, but it remains zero by default and bounded by the existing project hard limit
plus an explicit local cloud-member allocation.

## Dated official plan facts

Verified from official sources on **2026-07-17**. Provider dashboards are authoritative for the
owner's actual account/legacy plan and must be rechecked at each provisioning or go-live checkpoint.

### Netlify

| Plan/fact               | 2026-07-17 official state                                                | Budget consequence                                          |
| ----------------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------- |
| Credit-based Free       | `$0/month`; 300 credits/month; hard limit; no auto-recharge option       | Selected if account/dashboard confirms it                   |
| Personal                | `$9/month`; 1,000 credits; optional paid recharge                        | Exceeds `$5/month`; not permitted                           |
| Pro                     | Starts at `$20/month`; 3,000 credits; connected private repos/shared env | Exceeds `$5/month`; not permitted                           |
| Free exhaustion         | Fixed/hard credit limit; service may stop rather than charge             | Availability tradeoff; fail read-only before limit          |
| Free rate limiting      | 2 code-based rules/project                                               | Reserve one for `/api/v1/*`, one for `/bridge/v1/*`         |
| Environment scopes      | Functions-only/build-only scope restriction requires Pro                 | On Free, minimize site vars and scan build/bundle/output    |
| Connected private repos | Pro feature in current credit-based documentation                        | Use the checked manual deploy on Free; never publish source |

Sources: [credit-based plan documentation](https://docs.netlify.com/manage/accounts-and-billing/billing/billing-for-credit-based-plans/credit-based-pricing-plans/),
[pricing](https://www.netlify.com/pricing/),
[rate limiting](https://docs.netlify.com/manage/security/secure-access-to-sites/rate-limiting/), and
[environment variables](https://docs.netlify.com/build/environment-variables/overview/).

### Supabase

| Plan/fact         | 2026-07-16 official state                                                        | Budget consequence                                  |
| ----------------- | -------------------------------------------------------------------------------- | --------------------------------------------------- |
| Free              | `$0/month`                                                                       | Selected if account/project allowance confirms it   |
| Database          | 500 MB database-size quota; read-only at/over quota; 1 GB underlying disk        | Application pause well before 500 MB                |
| File Storage      | 1 GB                                                                             | Application pause at 700–800 MB                     |
| Egress            | 5 GB uncached + 5 GB cached; egress includes database/Storage/functions transfer | Application pause at 4 GB uncached aggregate        |
| Automatic backups | Not included on Free                                                             | Manual logical backup before irreversible migration |
| Inactivity        | Free projects may pause after one week of low activity                           | Disclosed availability; no fake keepalive           |
| Active projects   | Pricing currently states limit of 2 active Free projects                         | Verify account allowance before creation            |
| Pro               | Starts at `$25/month`                                                            | Exceeds `$5/month`; not permitted                   |

Sources: [Supabase pricing](https://supabase.com/pricing),
[database-size behavior](https://supabase.com/docs/guides/platform/database-size),
[Storage pricing](https://supabase.com/docs/guides/storage/pricing),
[egress](https://supabase.com/docs/guides/storage/serving/bandwidth), and
[Free project pausing](https://supabase.com/docs/guides/platform/free-project-pausing).

## Selected topology and excluded costs

| Component                                           | Selected      |            Monthly estimate | Reason                                           |
| --------------------------------------------------- | ------------- | --------------------------: | ------------------------------------------------ |
| Netlify generated URL, portal, Identity, Functions  | Free          |                        `$0` | Reduced request-scoped UI/BFF only               |
| One Supabase project                                | Free          |                        `$0` | Control-plane DB plus private staging/projection |
| Private personal GitHub or approved manual deploy   | Existing/free |                        `$0` | Source remains private                           |
| Local Mac, PostgreSQL, Redis/BullMQ, worker, bridge | Existing      | `$0` new cloud subscription | Preserves local authority                        |
| Custom domain                                       | No            |                        `$0` | Generated HTTPS URL is sufficient                |
| Hosted Redis/worker/VM/Railway                      | No            |                        `$0` | Local worker remains processing plane            |
| Netlify AI Gateway                                  | No            |                        `$0` | Cloud cannot call models                         |
| Supabase Auth                                       | No            |                        `$0` | Netlify Identity is member authority             |
| Paid backup/add-on/IPv4/custom domain               | No            |                        `$0` | Outside budget/unnecessary for v1                |

No paid plan currently offers a compliant exponential improvement: each relevant paid plan alone
exceeds the total recurring ceiling. If a required capability proves unavailable on Free, the task
must stop `BLOCKED_INCOMPLETE` or receive an explicit owner scope/budget change; it may not hide
promotional or overage pricing.

## Application quotas

The initial closed-beta quota values are encoded in shared contracts and exercised by local cloud
SQL migration tests. No deployed admission adapter enforces them yet:

| Limit                                     |   Initial value |
| ----------------------------------------- | --------------: |
| File                                      |          10 MiB |
| Files/job                                 |               5 |
| Pending ingress/member                    |          25 MiB |
| Retained sources/member                   |               5 |
| Concurrent local AI jobs/member           |               1 |
| Queued/running jobs/member                |               2 |
| Provider-bearing jobs/approved member/day |               3 |
| Cloud result copy                         |           2 MiB |
| Global provider-bearing concurrency       |               1 |
| Monthly member provider allowance         | `$0.00` default |
| Daily member provider token allowance     |     `0` default |

The target admission path must reserve quota atomically before an upload token or job is created. A
repeated matching idempotency key must reuse the original reservation; conflicting content must be
rejected. Pending, suspended, deleting, over-quota, maintenance, or budget-paused accounts must not
create new work. The SQL routines have local focused evidence, but no production portal repository
currently invokes them.

## Workload estimates

These are planning estimates, not provider bills. Measure actual dashboard usage after each live
acceptance.

| Scenario                                | Assumption                                                                      |                                            Approximate Supabase egress exposure | Conclusion                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------: | --------------------------------------------------------------------------------- |
| Provider-free preview                   | 2 identities, tiny fixtures, no processing bodies                               |                                                                      Negligible | Safe within Free if isolated and cleaned                                          |
| Minimal live acceptance                 | 1 small upload plus 1 result under 2 MiB                                        |                                                             Tens of MiB or less | Expected safe; still inspect dashboard                                            |
| Small closed beta                       | 2 members, 3 small jobs/week/member, prompt cleanup and 30-day unpinned results |                                    Low hundreds of MiB/month under normal files | Expected safe if admission/cleanup works                                          |
| Maximum daily job count                 | 2 members × 3 jobs/day × 30 days = 180 jobs                                     |                               Depends on source sizes and repeated result reads | Must be bounded globally, not only per member                                     |
| Theoretical max-sized monthly intake    | 180 jobs × 25 MiB member pending cap downloaded once                            | ~4.5 GB ingress-object download egress before result/download/database overhead | Near/exceeds the 5 GB uncached allowance; cannot be admitted without a 4 GB pause |
| Max result projections at one read each | 180 × 2 MiB                                                                     |                                                      ~360 MiB additional egress | Pushes theoretical total toward ~4.9–5.1 GB before overhead                       |

The per-member 3 jobs/day limit alone is therefore insufficient as a cost ceiling. Global measured
egress/storage/database admission must stop earlier.

## Executable watermarks

General percentage behavior:

| Measured allocation | Behavior                                                                                    |
| ------------------: | ------------------------------------------------------------------------------------------- |
|              `<50%` | Healthy                                                                                     |
|               `50%` | Informational owner notice                                                                  |
|               `75%` | Warning plus forecast and cleanup/reduction review                                          |
|               `90%` | Stop new uploads and jobs; keep auth/results/export/deletion/owner controls where available |
|              `100%` | Exhausted/read-only; no paid upgrade or auto-recharge                                       |

More conservative provider-specific application caps take precedence:

| Resource                           |        Provider allocation |                        Intake pause target | Rationale                                                               |
| ---------------------------------- | -------------------------: | -----------------------------------------: | ----------------------------------------------------------------------- |
| Netlify credits                    |                  300/month |                          270 credits (90%) | Preserve final auth/export/delete/owner-control capacity where possible |
| Supabase database                  | 500 MB read-only threshold |                               400 MB (80%) | Leave index/WAL/cleanup/reconciliation headroom                         |
| Supabase Storage                   |                       1 GB |                                 700–800 MB | Leave cleanup and transient-object headroom                             |
| Supabase uncached/aggregate egress |     5 GB uncached boundary |                                 4 GB (80%) | The theoretical 180-job envelope can exceed Free                        |
| OpenAI cloud allocation            |    Owner-set, default `$0` | Local exact allocation/hard-stop threshold | Provider spend is initiated only locally                                |

The portal and local Cloud Control must display the measured timestamp, current use/allocation,
state, forecast, and whether intake/provider work is paused. Platform IP rate limits complement but
never replace atomic identity/global admission.

## Failure and recovery economics

- Free Netlify cannot auto-recharge. Exhaustion is an availability failure, not purchase authority.
- Supabase Free pausing is accepted. Do not create synthetic traffic to avoid it.
- On project resume, run overdue idempotent cleanup before accepting uploads.
- A lost result-delivery acknowledgement reuses the local canonical result; it never triggers a new
  model call.
- Cloud-member provider execution uses one application attempt and disables SDK retries after the
  durable provider-start fence. A lost response is reconciled as uncertain; it is never replayed as
  a new billable call. Ordinary owner jobs retain their existing bounded transport retry policy.
- A provider response that incurred exact usage but fails completion, grounding, or synthesis
  validation settles that usage once as a terminal failure. Model/usage mismatches remain
  unpriced and uncertain rather than guessing a charge.
- The declared result limit is enforced against exact UTF-8 bytes before any result file, database
  row, or delivery outbox is written. The bounded safe projection and signed gateway body retain
  separate ceilings below the hosting request limit. The over-limit terminal event is deferred
  until exact settlement returns the cloud job state captured under lock; a concurrent cloud
  cancellation suppresses that failure, while the exact usage is still booked once.
- Cancellation after provider start may not recover cost; disclose it.
- Global provider pause blocks a new billable call even when a cloud job is already queued.
- Preserve result/export/deletion access during intake pause where provider capacity permits.

Once the durable provider-start fence exists, any missing or over-ceiling usage report, transport
failure/lost response, or crash after a response is a **provider-uncertain incident**. The local job
becomes terminal and non-retryable, its lease/concurrency slot is released, the full authorization
reservation remains held, and global provider spending is paused. The system does not fabricate
tokens, cost, or a result, and it never starts a second provider call for that job.

Resolution is a separately signed, reason-coded owner action. It accepts either exact provider
dashboard evidence whose token total and calculated price fit the original authorization, or a
conservative maximum settlement that consumes the original token/cost ceilings without pretending
they are observed usage. The retained reservation survives UTC day/month rollover. Account
deletion may use the same conservative maximum settlement so an unavailable dashboard cannot hold
deletion forever. Resolution does not resume provider spending; that requires a distinct owner
control after reconciliation. A resume command is rejected while any provider uncertainty is still
open.

The resolution evidence hash commits to a private, bounded artifact rather than storing its body:
use the provider dashboard receipt/export for exact settlement, or a canonical owner reconciliation
note for conservative-maximum settlement. The latter records an accounting decision and must never
be represented as observed provider usage. See `docs/CLOUD_BRIDGE_OPERATIONS.md` for the exact
artifact fields and a no-output local hashing procedure.

## Charge authorization

Before any nonzero charge, show the owner:

1. current official price and billing cadence;
2. exact capability necessity and free alternatives;
3. cancellation/downgrade terms;
4. projected recurring and one-time totals after the charge;
5. remaining `$5/month` and `$20` budget;
6. whether the charge changes privacy/data location/availability.

Proceed only after explicit confirmation of that exact charge. The budget ceilings themselves are
not authorization.

## Dated deployment usage ledger

Populate only from provider dashboards after deployment. Historical rows remain true for their
timestamps but are not current totals. Do not infer or enter credentials, and do not reuse the
2026-07-17 predeploy row after deployment.

| Timestamp                  |                        Netlify credits |       DB bytes |         Storage bytes | Uncached/cached egress | OpenAI member allocation/use |          Spend | Evidence                                                                                                                                                                                                  |
| -------------------------- | -------------------------------------: | -------------: | --------------------: | ---------------------: | ---------------------------: | -------------: | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-07-16 provider-free   |                                    N/A |            N/A |                   N/A |                    N/A |                    `$0 / $0` |           `$0` | No Phase 6B site/project/provider call by this work                                                                                                                                                       |
| 2026-07-17 G3/G4 predeploy |                                    `0` |   Not recorded | Empty preview buckets |           Not recorded |                    `$0 / $0` |           `$0` | Supabase preview and four Netlify Free sites exist; no Netlify deploy has run                                                                                                                             |
| 2026-07-19 G4 incident     | Used; exact dashboard readback pending | Not re-audited |        Not re-audited |         Not re-audited |                    `$0 / $0` | Not re-audited | Initial Netlify attempt, three function-free containment publishes, and three exact vulnerable-deploy deletions are recorded in the redacted live audit; do not infer credits or spend from command count |
| 2026-07-20 accepted proxy  | Used; exact dashboard readback pending | Not re-audited |        Not re-audited |         Not re-audited |               Not re-audited | Not re-audited | Member deploy `6a5dd33f729238b86b043742` is accepted only as `LIVE_PROXY_UNPRIVILEGED`; the live audit, not this cost model, is authoritative for its bounded provider evidence                           |
