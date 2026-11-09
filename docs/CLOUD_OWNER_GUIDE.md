# Cloud Owner Guide

## Current state

The Local Owner Station remains the only authoritative application. Phase 6B provider-free work
adds a local **Cloud Control** navigation item and additive local migration `0009`, but this work has
not linked or created a live Phase 6B Netlify/Supabase service or member.

Current verified local defaults after migration `0009` are fail-closed:

```text
extension disabled
intake paused
maintenance/read-only true
bridge disabled
bridge/station offline
zero provider allowance
```

The visible Cloud Control implementation reads a safe snapshot and exposes typed, version-checked,
reason-coded owner controls for member state/quota, intake/provider fences, device operations,
profile/release publication, bounded inspection, upload/job moderation, export, deletion, and
reconciliation. These controls remain provider-free Stage 1 source until their exact cloud action
and key-ceremony paths pass G1; their presence on the screen is not a live activation claim. Resume
remains ineffective for real cloud work until the extension is configured, paired, and explicitly
enabled.

## Starting the preserved local stack

Dependency Gate G0 is green: the exact official Netlify dependencies are locked, and root plus
fresh secret-free frozen installs passed with pnpm `11.13.0`. Commit `331eefe2` remains the
verified local-owner baseline while the additive Phase 6B work stays uncommitted until G1. Do not
reset, clean, or switch away from that work merely to run the local application.

Run from the repository:

```bash
docker compose up -d --wait
pnpm db:migrate
pnpm dev
```

The local owner app remains `http://localhost:3000`. PostgreSQL and Redis bind only to loopback:

```text
127.0.0.1:5432
127.0.0.1:6379
```

The cloud bridge is a separate process and stays disabled by default. Do not run it enabled before
the pairing/relay gate.

Stop the foreground app/worker with `Control-C`. Stop Docker without deleting data:

```bash
docker compose down
```

Do not add `-v` unless intentionally deleting local volumes after a separate recovery decision.

The workflows below describe the required operational behavior. A visible or queued control is not
called operational until its authoritative signed response, retry behavior, and relevant G1/live
acceptance have passed.

## Cloud Control information architecture

The completed owner surface must show, without secrets:

- extension enabled/disabled; intake active/paused; maintenance/read-only;
- Netlify URL/deploy identity, Identity mode, and safe configuration health;
- Supabase migration/advisor and database/Storage/egress watermarks;
- bridge pair/revoke/protocol/build/heartbeat/claim/delivery state;
- queued/leased/importing/running/delivery/stale counts, age, attempts, and reconciliation errors;
- members by pending/active/suspended/deleting state;
- each member's quota, storage, provider allocation/usage, jobs, uploads, result projections, and
  deletion state;
- public processing profiles/releases and the exact bounded aliases/capabilities published;
- privacy-safe cloud audit/admin events;
- Netlify credits, Supabase watermarks, OpenAI cloud allocation, and projected budget state.

All cloud state is optional/degraded for local readiness. A Netlify/Supabase outage must never make
the local owner Corpus, Chat, Artifact Studio, Runs, Settings, Dropbox, OpenAI, or ontology features
unhealthy.

## Activation checkpoints

Do not combine these into one broad permission. Reach each only after the preceding tests pass:

1. provider-free repository gate;
2. private source/manual deploy destination;
3. dedicated Supabase Free project and region;
4. Netlify Free site and generated URL;
5. secret entry in platform/local controls without printing values;
6. Invite-only HTTPS Identity acceptance with two controlled users;
7. final Privacy/Terms wording and versions;
8. exact public corpus boundary—or explicit no-owner-corpus choice;
9. exact cloud-member OpenAI allowance—default zero;
10. one-device pairing identities;
11. one non-sensitive bounded real workflow and maximum expected provider cost;
12. production deploy;
13. separate Open-registration approval;
14. any exact nonzero charge.

The `$20` one-time and `$5/month` recurring ceilings are maximums, not standing purchase authority.

## Target member approval and quota

New accounts are `pending_owner_approval` and receive no local compute/provider allowance. Before
approval, review policy acceptance and the safe account record. Approval creates a reason-coded
local/cloud audit event and an immutable mapping to a new isolated local member workspace—never the
owner `Private Corpus` workspace.

Initial quota profile:

- 10 MiB/file; 5 files/job; 25 MiB pending ingress; 5 retained sources;
- 1 concurrent local AI job/member; 2 queued/running/member;
- 3 provider-bearing jobs/member/day;
- 2 MiB maximum cloud result copy;
- global provider-bearing concurrency 1;
- monthly provider allowance `$0.00` and token allowance zero until explicitly changed.

Quota increases require a new versioned profile and evidence that global/provider/free-tier
allocations remain safe. Do not grant unlimited work.

## Target public processing profiles

The default profile is member uploads only, no Corpus-18, no OpenAI allowance. To publish any owner
source, create a new draft profile/release that freezes:

- exact logical source and revision selected;
- sanitized public alias/title;
- ontology, terminology, reading-protocol, and system-prompt identities;
- allowed source-scope modes and request/artifact types;
- retrieval, expansion, output, citation/excerpt, continuation, token, and monetary limits;
- provider processing permission;
- active/revoked state and effective date.

Review the complete preview and select **Publish** only after explicit confirmation. Local `18 of 18
active` is not a publish action. Never project Dropbox paths/IDs, local revision IDs, vector/store
IDs, full files, provider locators, private roots, or owner workspace IDs.

Revocation blocks new jobs. It does not falsify or rewrite historical provenance. C12/C13
content-equivalence weighting and all ontology/protocol checksums remain enforced locally.

## Target member inspection and moderation

Inspecting member files, requests, archive, or memory requires a reason, explicit target, local
owner session, CSRF/origin protection, and audit on both sides. There is no impersonation. Use one of
these auditable actions:

- inspect for security/support/legal reason;
- quarantine suspicious content;
- create a labeled successor revision for an owner correction;
- delete with confirmation and preserve the allowed provenance/tombstone;
- suspend/reactivate account;
- request export or multi-system deletion reconciliation.

Never silently edit cited evidence. Never admit member data to Corpus-18, owner Dropbox roots,
another tenant, ontology evidence, or an unscoped shared vector store.

## Job operations

- **Check queue now** refreshes the bounded local snapshot; the separately supervised bridge keeps
  its outbound-only adaptive poll and no inbound webhook is created.
- **Stop claiming new cloud work** pauses new lease claims without deleting queued evidence.
- **Resume claims** is allowed only when extension, device, protocol, profile, quota, and budget are
  healthy.
- Cancel/retry only legal states and show best-effort provider-cost semantics.
- Reconcile expired leases against local idempotency/outbox before retry.
- A missing cloud projection triggers re-delivery of the canonical local result, never regeneration.

## Budgets and emergency stops

Watermark behavior:

- 50% — informational;
- 75% — owner warning and forecast;
- 90% — stop new uploads/jobs while preserving retained results, export/deletion, authentication,
  and owner control where available;
- 100% — exhausted/read-only; no implicit paid upgrade.

Conservative Free-plan application pauses target roughly 400 MB database, 700–800 MB Storage, and
4 GB uncached egress, before provider limits. Review Netlify account credits and Supabase usage
after each live acceptance. Keep Netlify auto-recharge unavailable/off.

OpenAI cloud-member work is separately controlled by the existing project hard limit and a local
allocation. **Emergency provider-spend pause** is present as a typed, audited owner command and is
enforced again at the immediate pre-call authorization fence. It must pass the assembled G1 and
live acceptance before a cloud-member billable call is permitted. Cancellation after a call starts
may not recover cost.

## Pair, rotate, revoke

Initial **Pair station** is available through the fail-closed `pnpm cloud:pair` workflow documented
in Cloud Bridge Operations. It requires the HTTPS Identity/control-plane gate and one controlled
`station_pairer` session, confirms both displayed identities, and keeps the private Ed25519 key in
macOS Keychain. Completion records the device offline and leaves the bridge disabled. Rotation and
revocation remain separate activation gates. The bridge receives no Supabase/Netlify
admin/database credential.

Rotation and identity-bound lost-key re-pair use only the controlled `/device-key-ceremony` page.
The page accepts the exact local command or repair-authority document, challenge/proof documents,
and a complete proof-bound recovery or pre-proof resolution query; it has no device inventory or
general administrator surface. The pre-proof path returns only an authoritative terminal receipt
for the exact enrollment digest and refuses ceremonies with proof evidence. Lost-key staging binds
the same consumed station-pairer subject and atomically revokes the old key. The separate
provider-dashboard administrator repair function remains incident-only break-glass and is never
exposed by this page.

For compromise or lost Mac: stop intake, revoke the cloud device through the provider break-glass
path, rotate affected cloud credentials, invalidate enrollments, inspect safe audit, and reconcile
leases/outbox/deletions before re-pairing.

See [Cloud Bridge Operations](CLOUD_BRIDGE_OPERATIONS.md) for exact operational semantics.

## Suspension and deletion

Suspension must update the control-plane status immediately, block every member gateway request,
stop claims/provider allowance, and invoke the narrow Identity action where supported. Do not rely
only on eventual JWT role refresh.

Deletion remains visibly phased. Cloud/Identity cleanup may finish while the Mac is offline. Only a
signed local acknowledgement after tenant/provider cleanup completes the saga. Retry the last safe
phase without restoring deleted content or creating a duplicate account.

## Target incident runbook after activation

Only **Stop claiming new cloud work** exists in the current local surface. Provider-spend pause,
cloud maintenance, Identity administration, device revocation, and reconciliation controls below
remain implementation and live-acceptance requirements; this list is not a claim that they can be
operated now.

1. **Stop claiming new cloud work.**
2. Set maintenance/read-only and provider-spend pause.
3. Disable Identity registration/invites if needed.
4. Revoke device and rotate affected credentials if compromise is possible.
5. Preserve current member result access, export, and deletion where safe.
6. Inspect redacted audit by opaque IDs/stages/counts only.
7. Reconcile cloud lease, local mapping/outbox, Storage, provider identities, and deletion state.
8. Resume only after format/type/test/build/security and live boundary checks pass.

Do not restore a local database backup after external provider effects without reconciling those
objects. Do not destructively down-migrate cloud user data just to match an old portal deploy.

## Handoff evidence

At live handoff, record the local URL, generated portal URL, branch/commit, sanitized Netlify
site/deploy and Supabase project/migration identities, device/protocol identity, current watermarks,
actual recurring/upfront spend, OpenAI cloud allocation/use, start/stop/restart instructions,
remaining risks, and every hard acceptance result. No secret or member content belongs in the
handoff.
