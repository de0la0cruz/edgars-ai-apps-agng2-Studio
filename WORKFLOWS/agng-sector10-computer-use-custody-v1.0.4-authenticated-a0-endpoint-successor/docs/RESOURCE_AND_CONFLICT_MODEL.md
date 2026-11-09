# Resource and conflict model

## Canonical resources

| Resource | Default capacity | Compatible concurrency | Required exclusivity |
|---|---:|---|---|
| `GUI_SESSION:<uid-or-account>` | 1 actuator | observers may run against immutable snapshots | every focus/keyboard/pointer/menu/window mutation |
| `GENERAL_PASTEBOARD:<uid-or-account>` | 1 writer | inventory/simulated conflict only in v1 | live mutation is parked; a future clear/write/paste/restore transaction would be exclusive |
| `DISPLAY_CONFIGURATION:<uid-or-account>` | 1 actuator | read-only display inventory | Space/display/resolution/layout mutation |
| `TERMINAL:<terminal-uuid>` | 1 writer | read-only capture if permitted | typing, paste, send, interrupt, resize-sensitive TUI action |
| `WORKTREE:<realpath>` | conservative | multiple reads | any write unless exact disjoint filesets are registered |
| `FILESET:<sha256>` | 1 writer | reads/snapshot reads as declared | ACTIVE only when this exact canonical instance is Owner-signed into W7; overlapping files or parent/child rename/delete boundaries conflict |
| `PROCESS_GROUP:<safe-id>` | candidate/shadow only in v1 | observation model only | ACTIVE control remains parked |
| `EXTERNAL_EFFECT:<surface>:<request-id>` | candidate/shadow only in v1 | independent readback model | ACTIVE effect mediation remains parked; AEN law governs the real one-shot |

Sector 10 v1 has no generic `AGENTASTIC_SESSION`, `GIT_REF`, or
`DATABASE_HEAD` dynamic template. Agentastic send is represented by the exact
terminal resource. Git common-dir/ref, index, lockfile and database conflicts
must be included in a proved FILESET when inside the configured worktree;
otherwise the operation uses the conservative WORKTREE claim plus its existing
AEN custodian. If separate worktrees share a Git common directory or database
outside that boundary, W0 keeps the operation cooperative/parked until a
source-supported exact resource is added. A documentation-only resource name
is not claimable.

## Compatibility predicate

Two claims may overlap only when every pair of resources is compatible:

```text
compatible(a,b)
= same current protocol/epoch context
  and no identical exclusive resource
  and no ancestor/descendant or rename-boundary FILESET overlap
  and no same ref/database/effect request writer
  and no GUI ACTUATE overlap
  and aggregate root and resource capacity remains available
```

`READ + READ` is compatible. `READ + WRITE` conflicts unless the read is bound
to an immutable snapshot or the resource contract explicitly proves isolation.
`WRITE + WRITE` conflicts unless exact subresources are disjoint. Names alone
do not prove disjointness: realpath resolution, symlink handling, case
normalization, parent directories, rename/delete scope, generated artifacts,
and shared Git index/ref/database state must be included.

## Fileset registration

W0 compiles a candidate runtime catalog from the exact worktree reported by
Agentastic's supported JSON interface and filesystem readback. A fileset record
has exact runtime metadata and no extra fields:

- `paths`: nonempty NFC worktree-relative paths, slash-delimited, with no
  absolute, empty, dot or dot-dot segment; sorted and unique after case-folding
  when `caseSensitive=false`;
- `renameBoundary`: null or one similarly normalized worktree-relative parent
  containing every path;
- `caseSensitive`: the freshly observed volume policy; and
- `worktreeRealpathSha256`: SHA-256 of the UTF-8 NFC configured canonical
  worktree path.

SHA-256 over canonical JSON of exactly those four fields yields
`FILESET:<sha256>`. Operation class, base file/revision digests, shared
generated outputs, producer and evidence freshness remain separately
digest-bound by the registration evidence and operation intent; adding them to
runtime FILESET metadata would change the source contract and is rejected.

The candidate broker registers the exact digest before shadow admission. For
ACTIVE v1, the Owner authorization must instead include the complete exact
entry in `authorizedDynamicResources`, binding registration evidence and the
configured root/endpoint/work-order/task/current-epoch/AEN authority. The
compiler revalidates canonical metadata, strips templates, and embeds the
concrete FILESET plus a matching enforcement row. Runtime registration remains
denied. A path not covered by an Owner-signed compiled fileset forces a static
whole-worktree claim or a typed rejection; it cannot claim fine-grained
parallelism.

## Terminal and Agentastic rules

Each Agentastic terminal is an independent input resource, so C0, A0, and G0
can receive input concurrently when their terminal UUIDs differ. A second
writer to the same terminal conflicts even if it is a different transport.
Terminal output observation may overlap, but resizing, focus-sensitive TUI
keystrokes, Ctrl-C, paste, and prompt submission are mutations.

The supported Agentastic `dev` system CLI may send to an exact current terminal
only after Sector 9 invocation permission, AEN task/custody, and the relevant
Sector 10 terminal/session lease are all current. The raw Unix socket is an
implementation transport and is never written directly by this package.

## Root capacity and fairness

A root may hold independent resources concurrently only within the existing
AEN aggregate capacity. Sector 10 does not enlarge that capacity. A request
declares priority and hard deadline; custodyd applies the fixed class ordering
then queue aging. Priority does not bypass incompatibility, Owner gates, or
readback. v1 has no broker preemption operation: Sector 9 may notify a holder,
and custody changes only through dual-consent atomic handoff or typed expiry,
readback and recovery. An unresponsive holder is never force-reassigned as a
successful handoff.

## Handoff

Handoff is a successor claim, not a token copy:

1. current holder stops new steps;
2. it seals current state and expected continuation;
3. a distinct configured root signs a fresh, exact, current-boot
   `SUBMIT_READBACK` precommit for the old lease; this evidence alone does not
   release it;
4. the successor rereads AEN and submits its own claim;
5. custodyd returns a new fence after commit; and
6. only the new fence may mutate.

The broker's atomic form requires both signatures. The successor first signs a
bounded `PREPARE_HANDOFF_SUCCESSOR` intent whose complete claim names the
identical resource vector, its own root/endpoint, unused idempotency key and
exact operation-intent digest. After the predecessor enters DRAINING, it signs
`ATOMIC_HANDOFF` over the exact successor precommit/claim/authorization
digests, its checkpoint, and the unconsumed independent `readbackId` plus
`readbackReceiptSha256`. Release and the successor's higher fence commit
together. An expired/restarted successor or readback precommit is known
noncommit and cannot be consumed. Silence, transport, and clipboard contents
never constitute any consent or readback.
