# Cloud Bridge Operations

## Current status

The outbound bridge production composition exists at `apps/cloud-bridge`, but it is intentionally
disabled, not live-paired, and has not made a live provider request.

- **Verified fact:** `CLOUD_BRIDGE_ENABLED=false` is the repository default.
- **Verified fact:** the bridge contains no inbound HTTP listener and its client permits only
  allowlisted `/bridge/v1/*` HTTPS operations; loopback HTTP is test-only.
- **Verified fact:** one mode-`0600` JSON process lock in an owner-only Application Support runtime
  directory prevents a live second instance. Lock acquisition/read/removal rejects symlinks,
  unexpected owner/mode/link count, inode replacement, and non-bridge process identity.
- **Verified fact:** private-key loading is macOS Keychain-only for the initial release.
- **Verified/provider-free:** the production local relay binds a cloud member and immutable claim,
  verifies and persists exact ingress bytes before enqueue, uses the existing BullMQ worker
  capability, maintains leases/provider fences, persists progress/result outbox records, replays
  lost acknowledgements exactly, applies typed cancellation/deletion commands, and reconciles
  signed control snapshots.
- **Verified/provider-free:** local **Check queue now** records an audited owner action and sends
  `SIGUSR1` only to the exact owner-only process-lock PID after verifying its recorded entrypoint and
  current process command. The bridge coalesces that into the next outbound poll; it opens no
  inbound listener.
- **Remaining implementation/live step:** this work has not generated a Phase 6B key pair,
  enrollment, device record, heartbeat, claim, or delivery.

The bridge is not a second BullMQ consumer. It imports through the existing local service boundary,
enqueues one existing local job, observes durable local state/outbox, and delivers a bounded
projection. These paths have focused provider-free tests; the cross-app canonical and live
Netlify/Supabase/provider journeys remain **NOT TESTED**.

## Configuration

The local ignored environment contains names only; the private key is never placed there.

| Variable                                    | Safe default/constraint                                                                                                                      |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUD_BRIDGE_ENABLED`                      | `false`; the bridge exits without cloud work                                                                                                 |
| `CLOUD_BRIDGE_ENDPOINT`                     | Required only when enabled; HTTPS, no credentials/query/fragment; loopback HTTP test-only                                                    |
| `CLOUD_BRIDGE_ALLOW_INSECURE_LOOPBACK_HTTP` | `false`; only an explicit non-production local test may set `true`; production rejects plaintext HTTP even on loopback                       |
| `CLOUD_BRIDGE_DOWNLOAD_ORIGIN`              | Required HTTPS member origin when enabled; no credentials, path, query, or fragment                                                          |
| `CLOUD_BRIDGE_DEVICE_ID`                    | Required UUID only when enabled                                                                                                              |
| `CLOUD_BRIDGE_OWNER_TENANT_ID`              | Required server-derived local owner tenant UUID for pairing and enabled operation                                                            |
| `CLOUD_BRIDGE_LOCAL_DISPLAY_IDENTITY`       | Required by pairing/key-rotation commands; exact controlled `station_pairer` email shown for owner comparison                                |
| `CLOUD_BRIDGE_KEYCHAIN_SERVICE`             | `AGNG Corpus Architect cloud bridge`                                                                                                         |
| `CLOUD_BRIDGE_PROTOCOL_VERSION`             | `1.0.0`                                                                                                                                      |
| `CLOUD_BRIDGE_ACTIVE_POLL_MS`               | 5,000 ms                                                                                                                                     |
| `CLOUD_BRIDGE_IDLE_POLL_MS`                 | 60,000 ms                                                                                                                                    |
| `CLOUD_BRIDGE_MAX_BACKOFF_MS`               | 900,000 ms                                                                                                                                   |
| `CLOUD_BRIDGE_LEASE_SECONDS`                | 180 seconds                                                                                                                                  |
| `CLOUD_BRIDGE_LOCK_FILE`                    | `~/Library/Application Support/AGNG Corpus Architect/runtime/cloud-bridge.lock`; an override must be absolute with an owner-only parent      |
| `CLOUD_BRIDGE_OWNER_EXPORT_DIR`             | `~/Library/Application Support/AGNG Corpus Architect/owner-exports`; exact canonical exports are mode `0600` beneath a mode `0700` directory |
| `CLOUD_BRIDGE_NODE_EXECUTABLE`              | Persistent absolute Node `24.18.0` path for LaunchAgent installation; see below                                                              |

Timing values are bounded in code. Polling uses jitter, a short active interval, approximately one
minute idle interval, exponential backoff, `Retry-After`, and a maximum delay. No synthetic
keepalive is used to evade Supabase pausing.

## One-device pairing ceremony

The initial challenge/proof ceremony is implemented as one local interactive process. Rotation,
revocation, and live Identity validation remain later gates; pairing does not enable the bridge.

Resolve the local owner tenant from the normalized local owner email instead of copying or guessing
a UUID:

```bash
pnpm cloud:owner-tenant --email '<local-owner-email>'
```

The read-only command loads the ignored root `.env`, requires exactly one matching owner
membership, and writes only that tenant UUID to standard output. Store it as
`CLOUD_BRIDGE_OWNER_TENANT_ID` in the ignored local `.env`.

Before running the ceremony, keep `CLOUD_BRIDGE_ENABLED=false`. In the member site's Netlify
provider-admin Identity surface, invite the exact controlled identity when it does not yet exist,
require email confirmation, and grant that confirmed identity the temporary `station_pairer` role.
Set `CLOUD_BRIDGE_LOCAL_DISPLAY_IDENTITY` to that exact email, open the narrow cloud Pair station
page in the same session, then run:

```bash
pnpm cloud:pair
```

The command moves enrollment, challenge, proof, and the strict redacted confirmation through the
macOS clipboard. It prints neither the one-time code nor the proof, persists only the enrollment
hash and public identity, finalizes the Keychain key only after an exact cloud confirmation, clears
only the exact related clipboard payload, and removes a temporary Keychain key only before its
enrollment is exposed or after authoritative terminal cloud cancellation.

1. The owner starts `pnpm cloud:pair` from the Local Owner Station and opens the narrow cloud Pair
   station page.
2. The local app generates an Ed25519 key pair using Node/platform cryptography.
3. The local app first stores the PKCS#8 private key under a temporary enrollment account, then
   moves it to the device UUID account only after exact confirmation; the Keychain service is
   `CLOUD_BRIDGE_KEYCHAIN_SERVICE`.
4. Only the public key, device UUID, build/protocol identity, status, and rotation history are sent
   to the cloud.
5. The owner receives a short-lived single-use enrollment code and sees the local display identity.
6. In the narrow Netlify pairing page, a controlled confirmed `station_pairer` session displays the
   cloud/local identities. The owner explicitly confirms the match.
7. The cloud issues a challenge; the local app proves possession of the Ed25519 key.
8. One active initial device is bound atomically and the enrollment code is consumed.
9. The temporary pairer role is removed; the user refreshes/logs out. The pairing page never becomes
   a general cloud owner console.
10. A signed heartbeat and replay/tamper tests pass before job claims are enabled.

Successful confirmation consumes `station_pairer`. It is never a standing role: a Netlify
provider administrator must re-grant it immediately before each later rotation or re-pair ceremony,
and each successful confirmation consumes it again.

If the local process exits after an enrollment or proof may have reached the cloud, rerun
`pnpm cloud:pair`; do not delete the temporary Keychain item or start another enrollment. The
command enumerates every cleanup-incomplete initial ceremony and fails on ambiguity. It prints a
non-secret `agng-initial-pairing-resolution-query-v1` selector bound to the enrollment, device, key
version, public-key fingerprint, and stable request identity. Paste that selector into the Pair
station recovery panel. `GET /api/v1/pairing/recovery-session` supplies recovery-only CSRF state;
`POST /api/v1/pairing/resolution` returns exactly one of `consumed`, `pending`, or
`terminal_unconsumed`. Only `consumed` may reconstruct the exact redacted confirmation, and only a
typed `terminal_unconsumed` receipt permits local temporary-key deletion. Cancellation writes a
cloud tombstone under the same transaction lock used by session creation and proof consumption, so
either proof consumption wins and returns its confirmation or cancellation wins and later proof is
rejected. The CLI never treats a local clock, null lookup, or expiry alone as deletion authority.

The owner must not paste the enrollment secret, private key, database URL, or platform credential
into chat. The bridge stores no Supabase secret key/database password, Netlify admin token, OpenAI
key copy, or Dropbox key copy.

## Start, stop, and supervision

Every operational bridge command loads the ignored repository-root `.env` and fails closed if that
file is absent. Confirm it remains ignored and never print its values. Then run provider-free/
disabled verification:

```bash
pnpm --filter @agng/cloud-bridge start
```

With the default false setting, this records only the safe disabled state and performs no cloud
request. Do not enable the bridge until pairing, stable-runtime supervision, canonical regression,
and live activation gates are complete.

When live-paired, start exactly one instance under the repository LaunchAgent supervisor. Before
installing it, provision official Node `24.18.0` arm64 and run `pnpm install --frozen-lockfile` directly in this
repository on persistent, owner-controlled storage. A disposable Codex path under `/private/tmp`,
`/tmp`, or `/var/folders`, or a repository `node_modules` symlink into one of those locations, is
rejected because it cannot survive logout/reboot. Do not copy the current temporary runtime.

Set `CLOUD_BRIDGE_NODE_EXECUTABLE` in the ignored local `.env` to the absolute persistent Node
executable. The variable is optional only when the process running the install already uses a
persistent executable reporting exactly `v24.18.0`. No machine path is committed in
`.env.example`.

Install and start at owner login:

```bash
pnpm cloud:bridge-supervisor install
```

The installer validates `.env`, the pinned Node executable, the frozen workspace dependency store,
the exact `tsx` loader, every declared bridge runtime dependency, and the bridge entry point before
writing anything. It writes a mode-`0600` user LaunchAgent named
`com.agng.corpus-architect.cloud-bridge`; no secret values are copied into the plist. `RunAtLoad`
starts the bridge at owner login and `KeepAlive` restarts only unsuccessful exits with a 15-second
throttle. Logs are under `~/Library/Logs/AGNG Corpus Architect/`.

Lifecycle commands:

```bash
pnpm cloud:bridge-supervisor status
pnpm cloud:bridge-supervisor stop
pnpm cloud:bridge-supervisor start
pnpm cloud:bridge-supervisor restart
pnpm cloud:bridge-supervisor uninstall
```

`stop` sends `SIGTERM`; the bridge aborts its poll wait and releases the process lock. `uninstall`
stops the agent and removes only its plist. It does not remove the local databases, corpus data, or
Keychain keys. A second bridge instance still fails closed before claiming work.

Installing the LaunchAgent changes owner-login persistence and remains an explicit G5 owner
checkpoint. At this checkpoint, the bundled persistent Codex Node is `v24.14.0`, below the
repository floor, while exact `v24.18.0` exists only under `/private/tmp`. Installation therefore
remains blocked until G5 installs/verifies official Node `v24.18.0` arm64 in owner-only Application
Support storage, sets `CLOUD_BRIDGE_NODE_EXECUTABLE`, and performs the frozen install there. The
installer intentionally does not copy binaries or dependencies.

## Normal cycle implemented provider-free

The steps below exist in the production composition and focused tests. They are not a claim of live
Netlify/Supabase/OpenAI operation.

1. Send a privacy-minimized signed heartbeat containing protocol/build identity, availability,
   bounded capacity, and queue counts—never hostname, IP, paths, process details, secrets, or source
   text.
2. Claim at most one eligible job using a fresh signed request.
3. Verify lease, manifest, immutable objects, size, checksum, type, member mapping, and frozen
   profile/release.
4. Resolve the local cloud-job/idempotency mapping transactionally.
5. Import into the member's isolated local workspace and enqueue exactly one existing local job.
6. Acknowledge `accepted_local`; emit bounded durable progress.
7. Save the local canonical result/provenance, commit a local outbox item, and deliver the same
   bounded bytes/checksum.
8. Mark the outbox delivered only after cloud acknowledgement.
9. Let the separate restricted cloud cleanup unit delete ingress after the verified import barrier;
   the local bridge has no Storage list/delete credential.

### Post-start provider uncertainty and canonical recovery

The provider-start fence is the point of no automatic retry. If a started call has a network/lost
response, missing or invalid usage, usage outside its authorization, or a crash after the response,
the worker persists a deterministic incident record and the bridge retries only the signed
`report_provider_execution_uncertain` operation at
`POST /bridge/v1/jobs/:jobId/provider-incidents`. The operation binds the job, authorization,
expected row version, reason, evidence SHA-256, operation ID, idempotency key, and exact request-body
SHA-256. A replay must be byte-identical. The cloud transition is terminal `failed_terminal`, keeps
the reservation held, pauses global provider spending, and exposes an owner-reconcilable incident;
it never supplies fake usage/result data or permits provider execution to restart.

Owner resolution evidence remains outside the repository, application database, logs, and chat.
For an **exact provider-dashboard** resolution, preserve one bounded provider receipt/export that
identifies the incident and supports the entered token and cost totals, then submit the lowercase
SHA-256 of those exact bytes. For a **conservative maximum** resolution, preserve a canonical
UTF-8 owner reconciliation note that binds the authorization ID, job ID and row version, original
receipt/evidence hashes, uncertainty reason, the decision to account the full authorized maximum,
and the owner-approved timestamp; submit the SHA-256 of that note. If the note is locally signed,
the signature is part of the hashed artifact. The hash is a locator/integrity commitment, not proof
that the application's observed usage equals the conservative maximum.

On macOS, copy only the digest to the clipboard without printing the evidence or digest in the
terminal:

```bash
shasum -a 256 "/path/to/private-evidence-file" | cut -d ' ' -f 1 | pbcopy
```

Paste that 64-character lowercase digest into Cloud Control. Keep the source artifact in a private
owner-controlled location outside the checkout and do not paste its contents into Codex or logs.

Canonical private output uses deterministic paths and a durable recovery marker written before the
result/provenance files. The marker binds the intended hashes and storage outcome. Recovery preserves
an already committed canonical artifact, finishes a known partial write, or removes uncommitted
bytes after a database commit failure. A repeated write can only confirm the same bytes; it cannot
create an untracked second canonical result. Lost cloud acknowledgement continues to redeliver that
same committed outbox payload.

Exact usage settlement also returns the cloud job state captured under the same job lock and
persists that state with the settlement receipt for exact-bound replay. The local bridge treats
`cancel_requested` or `cancelled` as authoritative even when its last snapshot is one row version
behind. An over-limit provider result is staged for settlement without publishing bytes or a local
terminal event; only the signed settlement response may turn it into `failed_terminal`, and a
cloud cancellation wins instead. Retrying a lost settlement response reuses the same authorization,
usage, result hash, and stored cloud state, so billing and the local transition each apply once.
When cancellation wins after canonical persistence, that same local SQL transaction terminalizes
and scrubs every undelivered result/progress outbox and tombstones the canonical result. The
tombstone is durable cleanup intent: before the next network action, the bridge validates both
tenant/job/checksum-derived private locators, idempotently removes the result, provenance, and any
`.pending` remnants, then removes the tombstoned row. A crash or lost database response can only
repeat exact deletion; worker recovery never preserves locators from a tombstoned result.

### Owner member-export retrieval

`export_member_data` remains pending while the dedicated cloud export worker builds and finalizes
the bounded document. A later signed replay of the exact same owner command may return only the
strict `OwnerMemberExportRetrieval` (maximum 2 MiB); there is no generic Storage download
capability. The bridge verifies canonical JSON, command/member/export identity, byte count,
SHA-256, record count, row version, and retention timestamps before persisting exact bytes as a
mode-`0600` file under the owner-only export directory. PostgreSQL and audit receive metadata only,
never the document body.

Local Cloud Control deliberately has no export list or export snapshot. Queueing the typed export
command returns its safe command receipt, and the owner UI prefills that exact command UUID. Only an
authenticated owner may call `GET /api/cloud-control/exports/:commandId`; the route accepts one UUID
path segment, no query or caller-supplied file path, and resolves only the same tenant's acknowledged
export command with unexpired receipt metadata. It reconstructs the filename from the bound export
identity, rejects stored-path substitution, reopens without following symlinks, rechecks ownership,
mode, link count, bounded size, SHA-256, and the strict canonical document contract, then returns the
raw JSON attachment with receipt metadata headers and `Cache-Control: private, no-store`. It never
renders or logs the export body as status.

Lease renewal occurs before one-third of the lease duration. Expired leases are reclaimed only
below the attempt limit and after local idempotency reconciliation.

## Station states

| State                   | Member meaning                            | Operational response                                                                            |
| ----------------------- | ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `online`                | Fresh signed heartbeat; capacity reported | Claims may occur if intake/member/profile/budget permit                                         |
| `offline`               | No fresh heartbeat                        | Show **Owner station offline · processing will resume when available**; queue only bounded work |
| `paused`                | Owner/global intake or provider stop      | Do not claim; preserve result/export/deletion access where possible                             |
| `degraded`              | Cloud/network/local dependency problem    | Back off and show safe status; local owner app stays usable                                     |
| `incompatible_protocol` | Protocol major/build contract rejected    | Stop claims; upgrade/rollback deliberately; never guess                                         |
| `revoked`               | Device key no longer authorized           | Stop immediately; re-pair only through a fresh ceremony                                         |

Cloud health is not part of local owner readiness. Existing local provider-dependent features still
require internet because OpenAI and Dropbox are remote.

## Manual queue check

Local **Cloud Control → Check queue now** records a bounded, idempotent audited local owner command,
then reads the owner-only JSON process lock, checks the PID's entrypoint and current process command,
and sends `SIGUSR1`. The running bridge coalesces repeated signals into its next outbound poll. A
missing process is reported safely as `not_running`; no inbound webhook, port, or tunnel is opened.
The action is disabled when the bridge is unpaired/disabled.

## Rotation, revocation, and unpairing

### Rotation/re-pair provider-free state

The strict local ceremony, operator command, durable recovery store, and cloud HTTP boundary are
implemented and focused-tested provider-free. They are not live-tested. Run the local operator
transport only from the owner station:

```bash
pnpm cloud:device-key
```

Open the controlled `/device-key-ceremony` page only while using the dedicated ceremony Identity.
Immediately before each ceremony, a Netlify provider administrator must re-grant that confirmed
identity the temporary `station_pairer` role; the prior ceremony's grant cannot be reused.
For rotation, first queue and deliver `begin_device_rotation` in Local Cloud Control. The CLI
surfaces one exact command ID; the page calls `POST /api/v1/device-key-ceremony/authorize` with only
that ID and the explicit identity-match affirmation. Raw command JSON and caller-provided hashes are
not accepted. The cloud returns a checksum-valid, short-lived one-use authorization receipt. The
CLI binds that exact receipt to the acknowledged local command, local device row/key version,
staged next key, old-key signature, challenge/proof, activation confirmation, authoritative cloud
device row version, local metadata commit, and final Keychain cleanup.

The controlled browser obtains CSRF state from `GET /api/v1/device-key-ceremony/session`, then uses
`POST /api/v1/device-key-ceremony/challenge` with `{enrollment, identitiesMatch:true}` and `POST
/api/v1/device-key-ceremony/confirm` with `{challenge,proof,identitiesMatch:true}`. New
authorization, repair staging, and challenge creation require the current `station_pairer` role,
as does proof confirmation; all use the same consumed operator subject, same-origin validation, and
double-submit CSRF. Successful confirmation consumes the temporary Identity role. Only the exact
read-only recovery path below can return the already-committed receipt after role removal. The page
clears the one-time enrollment and proof after successful use.

Lost-key re-pair deliberately does not pretend the missing old key signed anything. The CLI first
generates a strict repair-authority request containing the exact command, ceremony, device, current
row/key versions, owner-confirmation digest, idempotency key, reason, and lifetime. Under the current
pairing role, `POST /api/v1/device-key-ceremony/repair-authority` binds that request to the same
immutable subject and revokes the old key atomically before the command is authorized. Ordinary
signed `re_pair_station` execution remains rejected. If the local prior device row is `r`, the
repair request binds `r`, the atomic cloud revocation produces an authorization receipt for `r+1`,
and successful re-pair activation confirms `r+2`; rotation instead requires the authorization row
to equal the unchanged local prior row. Stale or future local rows fail closed.

If the final response is lost, the same authenticated subject may obtain recovery-only CSRF state
from `GET /api/v1/device-key-ceremony/recovery-session` after role removal. `POST
/api/v1/device-key-ceremony/recovery` accepts only the complete strict query binding every command,
ceremony, device, key, row, challenge, and proof digest; broad, mismatched, differently authenticated,
or uncommitted lookups fail. The bridge persists only the non-secret SHA-256 digest of the proof
signature before activation so an exact query survives a process crash; it never persists the
proof, signature, or one-time code.

The bridge also arms a durable exposure marker before requesting a challenge. If the challenge
request commits but its response is lost, the bridge submits an exact non-secret selector to `POST
/api/v1/device-key-ceremony/pre-proof-resolution`. That selector binds the authorization, command,
ceremony, device, key and row versions, owner confirmation, and enrollment-code digest. The cloud
returns only an exact terminal-unconsumed receipt after it locks and cancels the matching session;
it refuses this path after any proof digest or proof-request digest exists. Local cleanup then locks
and revalidates the exact ceremony row, holds that lock through idempotent Keychain deletion, and
atomically records the typed receipt and cleanup marker. An ambiguous database response therefore
retains staged secrets rather than deleting them without durable evidence.

The restricted provider-dashboard administrator repair routine remains available as a separate
incident-only break-glass path and is not routed through the controlled page. Never substitute a
generic owner-command success for rotation/re-pair activation. The live HTTPS ceremony and
post-process-crash recovery drill remain activation gates.

### Revoke/unpair command path

Typed, versioned, reason-coded revoke/unpair owner commands, cloud execution, exact acknowledgement,
local mirror fencing, and snapshot reconciliation exist provider-free. Live revocation and the
final post-confirmation Keychain/config cleanup drill remain **NOT TESTED**. Never remove the
Keychain item before cloud revocation/unpair is authoritative or an explicit incident procedure is
in effect.

### Target lost-Mac break glass after pairing

From the Netlify/Supabase provider dashboards, revoke/disable the device record and set global
intake maintenance/paused. Rotate any affected cloud gateway credential, invalidate pairing
enrollments, inspect nonce/device audit, and preserve member export/deletion access where safe. A
break-glass cloud action cannot list member content or grant owner application access.

## Target reconciliation and recovery

The local retry/reconciliation mechanisms below exist in focused tests; cross-process, sleep/wake,
deployed cloud, and provider evidence remain live acceptance requirements rather than operational
claims.

- Bridge or worker restart resolves the local idempotency map before any re-enqueue.
- Lost completion acknowledgement re-delivers the existing local outbox bytes; it does not rerun
  synthesis or call a provider.
- A pending provider-uncertainty outbox is retried byte-for-byte; provider execution itself is never
  retried. Exact or conservative owner reconciliation settles the held authorization once.
- Canonical-result recovery reconciles the durable pre-write marker with the database outcome before
  any new write, preserving committed bytes and deleting abandoned bytes after commit failure.
- Expired cloud lease is compared with local mapping/run/outbox before reclaim.
- Cloud outage preserves local canonical work and retries delivery with backoff.
- Netlify/Supabase outage leaves local non-cloud routes/data usable and marks cloud degraded.
- Mac sleep/wake moves the heartbeat offline/online and resumes bounded polling without duplicate
  acceptance.
- Stale quota reservations, orphaned objects, expired nonces/capabilities, and partial deletion are
  handled by explicit idempotent reconciliation.
- Never restore local PostgreSQL after OpenAI/Dropbox/Storage side effects without reconciling the
  external identities first.

## Target incident containment after activation

Local Cloud Control implements separate **Stop claiming new cloud work** and **Pause provider
spending** actions, plus separately authorized **Resume provider spending**, typed maintenance,
device revocation, and reconciliation commands. A resume is never inferred from local intent: it
waits for the later signed, checksummed authoritative control snapshot. These
controls and restricted cloud/Identity units have provider-free evidence only; this runbook remains
non-operational until deployment and incident drills pass.

1. Local Cloud Control: **Stop claiming new cloud work**, then separately **Pause provider
   spending**.
2. Set maintenance/read-only and no new ingress through the typed cloud control command.
3. Disable Identity registration/invites if abuse is suspected.
4. Revoke the device if key compromise is possible.
5. Rotate affected cloud credentials without displaying them.
6. Preserve safe audit, member result/export/deletion access, and local canonical data.
7. Reconcile leases, outbox, Storage, and deletion before resuming.

## Live operational acceptance

Before calling the bridge operational, prove with timestamped evidence:

- one active instance and no inbound listener/tunnel/forwarding;
- signed heartbeat and exact safe fields;
- wrong key/device/build/version, method/path/body tamper, stale/future timestamp, duplicate nonce,
  and revoked key all fail;
- claim race yields one active lease;
- restart/crash/network outage/lease expiry/lost acknowledgement do not duplicate local/provider
  execution;
- disabled/unpaired/cloud-down bridge leaves local owner workflows and readiness healthy;
- sleep/wake and login/reboot supervision update status and recover safely.
