# AGNG Sector 10 — read first

Protocol: `AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0`

Package state: `CANDIDATE_NOT_ACTIVE`

This is an effectful local-install candidate. After an exact AEN work package,
Owner approval, current task custody, and the staged proof described here, it
may install and activate a per-user custody broker for shared computer-use
resources on `Edgars-Air`. The packaged configuration is deliberately
`runtimeMode=CANDIDATE` and `allowActivation=false`; copying these files cannot
activate the broker.

Sector 10 coordinates C0, A0, and G0. C0 leads source and execution
integration, G0 leads host operations, and A0 independently audits. These are
task-scoped allocations, not permanent offices. A1 remains an extra-triad UI
pen accountable to A0 and is not a Sector 10 root. Cursor remains nonessential.

For one frozen candidate/audit-contract tuple, the Owner's operative
single-designated-audit ruling permits exactly one independent semantic audit.
This v1.0.5 successor designates A0 for that one audit. C0/G0 PEACH, digest and
ledger receipts are transport evidence, not additional audits. Once the audit
closes, C0, A0 and G0 immediately rotate to their distinct admitted
WRITE_FORWARD tasks. Re-audit is permitted only for a changed tuple, factual
invalidation or freshness predicate, a distinct higher-control predicate, or
UNKNOWN reconciliation.

The central rule is resource-specific custody. Independent reads, inference,
and disjoint work may run concurrently. The same terminal input, GUI focus,
general pasteboard, display configuration, overlapping files/ref/database
head, or external-effect request may not have overlapping mutators. ACTIVE v1
directly mediates only exact catalogued static resources and Owner-compiled
FILESET entries; PROCESS_GROUP and EXTERNAL_EFFECT remain shadow-only and their
real exclusivity stays with the prior AEN custodian.

Read in this order:

1. `AGENTS_READ_FIRST.md`
2. `config/host-bound.v1.0.json`
3. `config/policy.v1.0.json`
4. `docs/CONSTITUTION.md`
5. `docs/ARCHITECTURE.md`
6. `docs/RESOURCE_AND_CONFLICT_MODEL.md`
7. `docs/RESEARCH_FINDINGS.md`
8. `docs/MACOS_TRUST_AND_PERMISSIONS.md`
9. `docs/AGENTASTIC_SECTOR9_AEN_INTEGRATION.md`
10. `docs/INSTALL_MACOS.md`
11. `docs/OPERATIONS.md`
12. `docs/RECOVERY.md`
13. `docs/SECURITY.md`
14. `docs/VERIFICATION_AND_CUTOVER.md`
15. `docs/RECORD_SCHEMAS.md`
16. `docs/SOURCE_REFERENCES.md`
17. every schema, example, machine document, source file, test, and script
18. the supplement matching the authenticated root under `prompts/`

Then run, without installing dependencies:

```sh
node --version
npm --version
npm test
npm run verify
```

Before any host write, call `aen_status`, prove the current root endpoint,
epoch and fence, submit or claim only the exact READY task, accept its actual
custody token and unpredictable fence, and start it. Never manufacture those
facts from this package or reuse a fence from an example.

Enforcement labels are claims requiring evidence:

- `OBSERVED_ONLY`: state is measured; nothing blocks a bypass.
- `COOPERATIVE_FENCED`: participating agents honor leases; same-user bypasses
  remain technically possible.
- `MEDIATED`: all admitted actions cross the broker/actuator and direct bypass
  paths have been removed or independently proven unavailable.
- `HARD_ISOLATED`: an OS/VM identity boundary prevents the named bypass.

Do not report `MEDIATED` merely because a JSON lease, Unix socket, advisory
file lock, Agentastic message, or UI convention exists.

All packaged PEM paths are mode 0600 under the same macOS UID. A signature
proves exact-byte/configured-key possession, not hostile C0/A0/G0 or Owner
isolation. Under that layout a signing-dependent row is at most
`COOPERATIVE_FENCED`; `MEDIATED` additionally requires A0 evidence of a
separate technical boundary that removes every named same-UID key-read and
direct-actuator bypass.

Terminals:

- package verified: `SECTOR10_SPEC_VERIFIED_CANDIDATE_NOT_ACTIVE`
- shadow observation closed: `SECTOR10_SHADOW_GREEN`
- cooperative CLI/resource fencing closed: `SECTOR10_COOPERATIVE_FENCED_GREEN`
- stable native bytes installed, not executable:
  `SECTOR10_ACTUATOR_MATERIALIZED_NOT_ACTIVATED`
- lawful Owner cutover/start: `SECTOR10_ACTIVE_RUNTIME_STARTED_LOCAL_CUSTODY_ONLY`
  plus an explicit signed per-resource enforcement matrix; only individual
  zero-bypass rows may be labeled `MEDIATED`
- typed non-success: the exact blocker, including `UNKNOWN` quarantine when an
  action may have occurred but readback cannot establish its outcome

W3 writes `SECTOR10_ACTUATOR_BUILD_ARTIFACT` before either fixed executable
path; an exact retry reuses the sealed signed bytes and never rebuilds across
that seam. W7 materialization only stages ACTIVE inputs and plist bytes. After
C0/A0 verification, G0 needs a distinct fresh `sector10-g0-active-start` AEN
task and signed start admission before the one canonical LaunchAgent may be
replaced and bootstrapped. Neither intermediate record is a higher-order
product or external-effect terminal.

Sector 10 never mints AEN authority, Owner E4, a Sector 9 provider-invocation
permit, or a Cosmos/Supabase/Netlify effect permit. AEN remains the authority
plane. Sector 9 may carry digest-bound requests and wake an existing terminal,
but transport and wake-up remain nonauthority.
