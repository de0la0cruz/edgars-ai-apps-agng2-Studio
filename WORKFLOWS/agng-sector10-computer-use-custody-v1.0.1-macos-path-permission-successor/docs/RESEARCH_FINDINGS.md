# Research findings and corrections

This package uses primary Apple, Docker, and Agentastic documentation plus
local macOS manual pages. The conclusions below replace several overbroad
claims in the supplied references.

## Real conflicts

### One frontmost interaction locus

AppKit exposes one frontmost application for the current workspace, and Cocoa
routes key events through the key window/first responder chain. A standard
logged-in Aqua session therefore does not provide three independent keyboard
focus domains merely because three terminal windows or Spaces exist. Sector 10
serializes GUI actuation per console session. Separate terminal subprocesses
and direct APIs can still work concurrently.

### TCC capabilities are separate

macOS privacy policy distinguishes Accessibility, Input Monitoring, Screen &
System Audio Recording, and Apple Events/Automation. Possessing one is not
evidence of another. Grants attach to a stable application identity/path/code
requirement and are Owner-controlled. The package uses a dedicated actuator
and refuses any attempt to edit the TCC database or silently run `tccutil
reset`.

### General pasteboard is shared mutable state

The general pasteboard is used by ordinary paste operations. It has a change
counter but is not an atomic cross-agent queue or authority channel. Any app or
human can overwrite it between copy and paste. Sector 10 uses content-addressed
records for coordination. Sector 10 v1 registers the pasteboard as a conflict
surface but implements no live pasteboard mutation. Its actuator enters bounded
text directly without copy/paste. A future clipboard successor would require a
separately reviewed fenced transaction.

### Same-user permissions are not root isolation

Darwin file access is evaluated using process credentials and ACLs. C0, A0,
and G0 running under the same effective user are not separated by per-agent
APFS ACLs. Mode-0600 sockets and directories exclude other users but not a
malicious same-UID sibling. Same-user mediation is accurately labeled
cooperative until all direct paths are removed; hard isolation needs separate
OS users or VMs and would complicate the live GUI/session workflow.

### Notifications and advisory mechanisms are not locks

FSEvents reports directory changes asynchronously and may coalesce events; it
is suitable for invalidation/rescan, not transaction admission. `flock` and
`lockf` are advisory. Extended attributes carry metadata but do not block a
writer. These mechanisms may aid observation and recovery but cannot justify
`MEDIATED` by themselves.

## Non-conflicts that should remain parallel

- cloud model inference in separate provider sessions;
- independent reads of immutable repository/capsule bytes;
- separate C0/A0/G0 Agentastic terminal input resources;
- child processes in distinct, registered process groups;
- source writes over exact proven-disjoint filesets with no shared ref/index,
  generated output, database, or rename boundary;
- read-only GUI observation captured as a versioned snapshot, provided no one
  treats it as a later mutation readback.

A global lock would waste these opportunities and create avoidable liveness
failures. The broker instead performs an n-resource compatibility check.

## Technology decisions

| Proposal in reference | Decision | Reason |
|---|---|---|
| per-user LaunchAgent broker | adopt | fits logged-in user session and requires no root daemon |
| stable separate GUI actuator | adopt | minimizes TCC-bearing code and gives one auditable actuation path |
| signed Unix-socket commands | adopt | low overhead and clear local provenance; socket reachability alone remains nonauthority |
| append-only hash-chained journal | adopt | supports WRITE_FORWARD, restart, replay detection, and AEN sealing |
| resource-specific CAS leases | adopt | permits real concurrency without overlapping mutators |
| Docker for every agent | reject as default | Docker Desktop runs Linux containers in a VM on macOS; it is useful for CLI build isolation, not direct native Aqua/TCC computer use |
| three macOS VMs | park | strongest isolation but duplicates GUI/provider state and disrupts the current Agentastic host topology; revisit only if threat model requires hard isolation |
| `sandbox-exec` | reject | deprecated and not a stable modern containment contract |
| restricted shell/command blacklist | reject | incomplete semantic boundary; wrappers may reduce accidents but do not establish confinement |
| EndpointSecurity | park | requires special entitlement, system-extension deployment and elevated privacy/operational surface; unnecessary for minimal coordination |
| DTrace plus SIP weakening | reject | disproportionate host security reduction and excessive system-wide observation |
| `pf` ad-hoc per-domain rules | park | hostname rules are not durable service identity controls and changing host firewall needs a separate privileged design; Sector 10 has no network requirement |
| `script -k` keystroke recording | reject | may record passwords/secrets; structured commands and redacted receipts are safer |
| automatic `git commit -am` | reject | omits untracked files, can capture unrelated user changes, and mutates history without exact scope |
| FSEvents as custody | reject | notification is not transaction fencing |
| clipboard as task bus | reject | global mutable side channel with races and data-leak risk |

## Container and VM boundary

Docker documents that Docker Desktop containers execute inside a Linux VM on
macOS. They can isolate headless CLI build/test workloads with scoped mounts and
resource limits, but cannot transparently share the native Aqua session or
inherit a host app's TCC permissions. Apple's Virtualization framework can run
macOS guests on supported Apple hardware, providing a stronger boundary at the
cost of separate GUI sessions, storage, credentials, and Agentastic
integration. Neither is required for Sector 10 v1's cooperative/mediated
single-session goal.

## Minimal solution selected

The smallest enforceable improvement is:

1. one current-user arbitration daemon with signed claims and atomic
   multi-resource CAS;
2. one stable TCC-bearing actuator;
3. exact terminal/fileset/process/effect resource instances;
4. Owner-input abort and focus/readback checks;
5. an append-only journal and quarantine recovery; and
6. staged shadow/cooperative/mediated cutover with truthful per-resource labels.

No kernel extension, system extension, SIP change, global packet filter,
mandatory VM, Redis dependency, or clipboard bus is needed.

The lock design is informed by SQLite's transactional/isolation guarantees,
etcd's transaction/lease API, ZooKeeper lock recipes, Chubby's lease/fencing
lessons, PostgreSQL's explicit deadlock guidance, and the Linux wound/wait
mutex design. Sector 10 adopts the local principles—atomic compare-and-set,
complete-set admission, deterministic ordering, finite leases, idempotency and
recovery—without introducing a distributed consensus service. Exact primary
links are collected in `SOURCE_REFERENCES.md`.
