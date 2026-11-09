# Local S13 + S26 browser adapter

The `/studio` page uses `/api/cerg`. This is a loopback-only local owner interface to the sealed runtime at `bin/cerg-play`; it does not use the old mock-session cookie, the Dropbox workflow, or a cloud mailbox. Runtime 1.2.0 source files and accepted runs are unchanged. Generation and review use the existing Claude account; evidence processing and storage remain local.

Enable only the dedicated local web process with `AGNG_CERG_LOCAL_OWNER=true` and `CERG_WEB_ORIGIN=http://127.0.0.1:3000`, bound to `127.0.0.1`. The normal deployment remains disabled for these endpoints. The launcher owns startup and creates `runtime/studio-web/OWNER_CAPABILITY.json` with this schema:

```json
{
  "schema": "cerg-studio-web-owner-v1",
  "capability": "<32 random bytes encoded as unpadded base64url>"
}
```

The directory is owner-only mode 0700 and the file is mode 0600. Paths may not traverse symlinks. The launcher puts the capability in the URL fragment, never a query string. The browser removes the fragment before exchanging it through `POST /api/cerg/session`. It receives a random signed HttpOnly SameSite=Strict owner cookie and a session-bound CSRF token. The constant mock cookie grants no access. Origin, Host, forwarded-host, session and mutation CSRF checks apply independently of the old application's mock mode. GET requests require a real owner session too. This is a same-host-owner boundary; processes already running as the filesystem owner remain trusted.

## HTTP contract

`apps/web/lib/cerg-browser-types.ts` defines the public response shapes.

- `POST /api/cerg/session`: exchange `{capability}`; returns session CSRF and expiry. `GET` restores an existing valid session without a capability.
- `GET /api/cerg/runtime`: bounded readiness and service-health projection.
- `GET /api/cerg/sources`: opaque IDs, readable relative names, size, current SHA-256 pins and selectable/pending status. No source bodies.
- `GET /api/cerg/jobs`: owner history, including the recorded installation canary as a read-only entry.
- `POST /api/cerg/jobs`: `{sources:[{id,sha256}],question,idempotencyKey}` with `x-csrf-token`. Identical retries observe the original job; changed input on the same key conflicts.
- `GET /api/cerg/jobs/:id`: stage observations, status and safe HOLD code. It never starts work.
- `GET /api/cerg/jobs/:id/result`: only a completed, reverified final result, bounded citation excerpts, source revisions and coverage.

Every response is private/no-store. Browser input cannot select a path, executable, provider, environment or arbitrary CLI arguments. The JSON and document sizes are bounded. The UI disables model/source-authored links and images.

## Durable execution

Private job records live in `runtime/studio-web/jobs`, outside immutable runtime run directories. A create-exclusive `ACTIVE.json` permits one web job at a time. The adapter also respects the sealed runtime's own global phase lock. The detached supervisor uses a fixed executable and argument list with `shell:false` and a reduced environment; it does not inherit provider-key, OAuth-token or Node command overrides.

The supervisor first dispatches `run --stop-after freeze`. It compares the runtime's frozen document hashes with the selected browser pins and performs source verification before creating the one `resume` dispatch marker. Dispatch and supervisor claim records are create-once and precede effects. A page reload, HTTP retry or server restart observes the same job; it never replays a consumed dispatch. PID and process start identity distinguish a live supervisor from a reused PID. Missing acknowledgement after launch grace, timeout, supervisor journal write failure or unknown process outcome produces a reconciliation HOLD and retains the active lock.

Stage events are decoded independently from stdout and stderr and matched to the requested run. Only known event/stage metadata is retained. Authenticated job reads also recover progress from bounded, ordered runtime started/done receipts whose run, stage, plan, start receipt and predecessor references match. A receipt still being written is treated as not yet observed; the validated prefix and saved observation are retained. This fallback writes nothing, dispatches nothing, cannot clear a HOLD, and cannot admit a completed result.

There is deliberately no browser cancel or automatic retry endpoint. Sealed runtime workers have separate process groups; killing only their parent could leave work running. Effectful supervisor deadlines therefore preserve an uncertain outcome instead of killing the parent and pretending cleanup. The sealed worker deadlines remain in force. A normal completion or HOLD releases the web lock only when all dispatched workers have affirmative cleanup receipts. An uncertain lock requires explicit reconciliation by the local operator; deleting it is not a retry mechanism.

Before exposing a result, the adapter calls the sealed `verify` command and checks hashes and containment for the result, accepted candidate, semantic audit, mechanical validation and selection. The candidate, audit and validation must refer to the same accepted artifact. Citation quotes must occur in the selected exact spans. The installed canary additionally binds the installation and independent-review records. Private raw model traces, reasoning, credentials and absolute internal paths are never projected through these endpoints. A verified result remains a proposed noncanonical draft, not production GREEN or publication approval.

Focused tests use temporary synthetic files and mocked CLI transport. They do not call a model or modify the sealed runtime. Root's separate browser verification exercises the production build and, when explicitly selected, one durable real run.
