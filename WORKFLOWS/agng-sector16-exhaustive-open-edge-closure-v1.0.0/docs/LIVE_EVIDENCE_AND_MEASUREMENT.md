# Live Evidence and Measurement

## Bounded evidence sweep

The local executor first resolves the current source manifest and parser offset
unit. It then compiles all `LIVE_READ` and `LIVE_DIFF` rows into the smallest
set of source operations. Work may fan out only when paths and byte ranges are
disjoint and the ready-set predicate is true.

Every operation records:

- source snapshot, relative path, revision, digest, line/byte range, and offset
  unit;
- exact command or parser identity;
- rows satisfied;
- positive or negative result;
- before/after source hashes;
- producer, independent verifier, and Mini approver;
- result and receipt hashes.

The permitted negative outcomes are first-class: `EVIDENCE_ABSENT`,
`RELATION_NOT_ADMITTED`, `UNNAMED_COUNTERPART`,
`UNANSWERED_SOURCE_QUESTION`, and `CLAIMED_NOT_VERIFIED`. Absence closes the
bounded search; it does not close the philosophical world.

The six coverage gaps are grouped with their paired questions where possible:

| Operation | Rows closed | Work |
|---|---|---|
| Failure corrective read | G-001, Q-054 | read bounded corrective block; map only explicit relations |
| v4 principles read | G-002 | receipt principles 1–3 |
| v10 layers read | G-003, Q-056/Q-062 as evidence | receipt mixed/real continuation |
| Center read | G-004, Q-076 | record evidence; mint no core |
| TET continuation | G-005, Q-061 | name counterpart or `UNNAMED_COUNTERPART` |
| 7.1–7.5 diff | G-006, Q-053 | byte and normalized comparison |

## Four expiring measurements

Measurements close the decision **for the measured operating profile**. They
expire after source, topology, model, or workload drift, or at the explicit
`valid_until`, whichever comes first.

### SYS-09 — generative yield

Measure at least:

- schema/citation validity rate;
- exact and normalized duplicate rate;
- supported-distinction yield per output;
- insufficiency rate;
- cross-cycle transformation rate;
- unsupported-claim rate;
- words or tokens per admitted distinction.

Do not use essay count as a proxy for yield. If a quota produces padding, the
runtime profile lowers concurrency or output count without changing historical
contracts retroactively.

### SYS-12 — useful concurrency

Run the same representative, non-effectful workload serially and with bounded
fan-out. Record wall time, CPU/GPU/memory pressure, ready nodes, conflicts,
blocked joins, retries, and downstream utilization. Select the highest lane
count that improves completed validated work without swapping, collision, or
quality loss. Eighteen identities never imply eighteen ready tasks.

### SYS-13 — writer throughput

Record queue delay, writer dwell, batch size, conflict rate, retry rate,
downstream idle time, approval latency, and fsync/commit duration. Optimize
admission batching and queue discipline before considering topology changes.
The measurement cannot create a second writer.

### SYS-23 — Owner review budget

Record batch size, review latency, reversal rate, exception rate, and time spent
per effect class. Emit one finite delegation profile for harmless local work,
one batch window for exact successor metadata, and one-off approval for public
or constitutional effects. Ambient standing authority is forbidden.

## Resource guard

The canaries must use the current host profile rather than assumed capacity.
They sample memory pressure and avoid simultaneously peaking Ollama/MLX, Spark,
Neo4j, Docker, and multiple cloud-agent toolchains. This package changes
scheduling parameters only through an expiring measurement receipt; it does
not redesign RASe, RLDLOMLAN, Sector 13, or Sector 14.

