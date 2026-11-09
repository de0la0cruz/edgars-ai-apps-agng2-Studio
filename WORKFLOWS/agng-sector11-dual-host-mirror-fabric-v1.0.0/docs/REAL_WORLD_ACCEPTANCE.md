# Real-world acceptance suite

Architecture is not proof of acceleration. Record one baseline on Mini alone
and one dual-host run using the same workload and model/provider settings.

## Required host proofs

1. **Identity:** each of six root-phase sessions reports the correct qualified
   endpoint; every Air environment reports no `AEN_ROOT_ID`.
2. **Pair routing:** A0, C0, and G0 each complete Mini→Air→Mini round trips. A
   deliberate `AIR/A0`→`MINI/C0` envelope must fail before network transmission.
3. **PEACH:** adoption bytes receive SSH, durable, wake, and local AEN PEACH
   receipts with distinct states and the same payload digest.
4. **Outage:** disconnect the preferred link after queuing; no message is lost;
   reconnect and confirm exact replay plus one agent wake.
5. **Divergence:** modify one byte while retaining the message ID; receiver must
   report `DIVERGENT_REPLAY_QUARANTINED`.
6. **Authority:** every attempted Air publish/approve/canonical-write path is
   blocked. A delivery receipt cannot satisfy an AEN or external-effect gate.
7. **Continuity:** existing sessions adopt the new label without being recreated,
   and their terminal UUIDs match the binding.
8. **Idle cost:** with no pending envelope for 30 minutes, model invocation count
   remains zero while link/watcher health remains visible.

## Performance record

For a representative nine-shard workload record:

- Mini-only wall time versus dual-host wall time;
- Mini and Air CPU time, memory pressure, and thermal throttling;
- payload uncompressed/compressed bytes and Git object bytes;
- queue wait, SSH transfer, Air execution, Mini verification, and integration;
- model turns/tokens, retries, duplicate suppressions, merge conflicts, and
  stale-base rejections;
- number of tasks with semantic success, blocked, failed, or recused terminal.

Promote to all 18 lanes only if wall time or throughput materially improves
without increasing incorrect outcomes, merge conflict rate, or authority
violations. “24 cores” is a scheduling hypothesis until this receipt is GREEN.
