# Gap analysis

## Bottom line

The two Macs can operate as one coordinated execution fabric, but ordinary
macOS applications cannot see them as one 24-core symmetric-multiprocessing
machine. The useful unit of distribution is a bounded task, test shard, build,
review, repository analysis, or capsule—not an arbitrary thread or a shared
process address space.

| Gap in the present system | Consequence if ignored | Sector 11 closure | Activation condition |
|---|---|---|---|
| No host-qualified identity | `A0` on Air can be mistaken for the real AEN root | Every identity is `MINI/<id>` or `AIR/<id>`; only the three Mini `/0` endpoints are roots | Both host proofs and bound topology |
| Six child IDs are not present in this artifact | A package could silently invent or omit lanes | Binder requires exactly six identical child IDs from both live v5 role maps | Exact role-map digest plus nine live sessions per host |
| Existing Sector 9 is loopback and triad-only | It cannot route nine mirrored lanes across Macs | Successor relay adds cross-host counterpart envelopes while preserving Sector 9 locally | Root-phase AEN adoption |
| Existing PEACH is local to the Mini ledger | Copying the SQLite DB or calling an Air mirror a root would fork authority | Relay transports signed exact bytes; the exact Mini counterpart performs the real local AEN PEACH ceremony | Mini publication and returned local PEACH receipt |
| PEACH proves receipt, not outcome | Receipt could be mistaken for completion or approval | Every envelope and receipt fixes all authority/outcome assertions to `false` | Semantic receipt produced separately by accountable Mini endpoint |
| A shared writable worktree appears convenient | Concurrent editors, Git index locks, partial writes, and cloud staleness corrupt custody | Mini is canonical; Air uses disposable task clones and returns Git refs/bundles/capsules | Base commit and path manifest match |
| Agentastic instance and terminal UUIDs are host-specific | Copying old Air UUIDs to the new Mini misroutes work | Each host binding contains its own live instance subject and nine terminal UUIDs | Fresh `dev --json` proof on each start/cutover |
| Existing sessions do not automatically reread new project instructions | Merely copying this package does not change a running session | One content-addressed adoption directive is sent to each existing root session; future sessions get an `AGENTS.md` contract | Signed adoption capsule and delivery receipt |
| “Always active” can become constant model prompting | Token burn, prompt contention, and accidental duplicate execution | `launchd` keeps only spool watchers alive; a model is woken only by one verified pending envelope | Finite activation record; one concurrent wake per endpoint |
| A dropped link can drop an in-memory notification | Lost work and repeated human switching between Macs | Durable outbox/inbox, idempotency index, exact replay detection, signed delivery receipt, bounded retry | Outage/recovery acceptance test |
| Raw Redis or control sockets across hosts broaden attack surface | Remote injection and unaudited queue mutation | Redis remains host-local; cross-host transport is constrained OpenSSH | `PermitTTY no`, forwarding disabled, forced command only |
| Air has less GPU/RAM and no canonical files | It cannot safely be equal in the authority hierarchy | Scheduler sends ancillary, parallelizable, bounded work to Air; Mini retains integration and approval | Per-task resource estimate and base commit |
| GUI, focus, and clipboard are host-local | Two agents can contend for one desktop or assume a paste occurred remotely | Sector 10 custody remains per host; Air computer use and clipboard replication start disabled | Separate Air Sector 10 host proof |
| Child publication policy is newer than older packages | Treating it as already adopted would contradict the installed AEN contract | The package models Mini-child candidate publication but parks it until a specific AEN successor publication adopts it | Current epoch/fence, custody, path scope, and root approval |
| Grok Bot can move files but is not a canonical local substrate | Availability or cloud semantics could become a hidden dependency | Grok Bot is optional notification/dispatch only; SSH + Git + signed capsule is canonical | None; core bridge works without it |
| A2A does not pool CPUs or grant authority | Protocol discovery could be confused with execution custody | A2A remains an optional app-level compatibility surface; Sector 11 owns host, custody, and exact-counterpart rules | Agent Card may reference, never override, bound topology |
| No proof that “24 cores” improves this workload | More lanes can increase collisions and token use | Acceptance suite compares wall time, queue time, bytes, retries, conflicts, and model invocations against Mini-only baseline | Measured host run, not an architectural claim |

## Deliberately unresolved at package-build time

The package does not contain the new Mini computer name, either current absolute
worktree path, the two live Agentastic instance subjects, the twelve unknown
child terminal UUIDs per host, SSH host keys, endpoint public keys, or current
AEN epoch/fence. Those are host facts, not portable defaults. The binder refuses
to manufacture them.
