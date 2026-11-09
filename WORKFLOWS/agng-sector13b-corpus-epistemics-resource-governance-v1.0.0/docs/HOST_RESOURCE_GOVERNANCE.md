# Host Resource Governance — Apple Silicon M4 / 16 GB

## 1. Objective

The objective is not maximum instantaneous utilization. It is maximum completed,
verified work per unit time without memory-pressure collapse, swap amplification,
writer interruption or corrupted partial state.

Apple unified memory is shared by macOS, GPU and CPU workloads. Ollama/MLX model
residency, context/KV cache, Spark JVM/Python processes, Neo4j heap/page cache,
LanceDB mappings, Docker and the six agent front ends compete for the same
physical budget. Sector 13 B therefore schedules workload phases, not just
tasks.

## 2. No fictional allocation matrix

The reference's fixed `5.0 + 3.0 + 2.5 + 1.2 + 4.3 GB` division is an experiment
candidate, not a guarantee. The host profile must measure:

- physical memory from the host;
- macOS memory-pressure state;
- free, active, inactive, wired and compressed pages;
- swap used and swap delta during the canary;
- resident/private memory per relevant process/container;
- model identity, quantization, context limit and active context;
- Neo4j heap/page-cache settings and observed peaks;
- Spark driver, JVM overhead, Python worker and temporary/shuffle peaks;
- LanceDB/vector file footprint and access mode;
- free disk and high-water temporary space;
- CPU load, elapsed time and thermal state where observable; and
- concurrent Agentastic/provider process footprint.

The profile is bound by digest to exact component, model and source-snapshot
identities. A changed model, context, graph size, Spark plan or host configuration
creates a successor profile.

## 3. Workload phases

| Phase | Intended residents | Default exclusions | Exit condition |
|---|---|---|---|
| `STEADY_GRAPH_QUERY` | bounded Neo4j, embedded LanceDB reads, light LangGraph/LlamaIndex | Spark, heavy model generation, compaction | query/checkpoint receipt |
| `OLLAMA_EMBED_BATCH` | loopback embedding model, bounded graph/cache reads | Spark, MLX dense, compaction | batch receipt and optional unload |
| `OLLAMA_GENERATION` | one admitted generative model/profile | Spark, MLX dense, compaction | candidate/checkpoint receipt; `keep_alive: 0` when release required |
| `MLX_DENSE` | one admitted MLX kernel/model profile | Spark, Ollama generation, compaction | kernel output receipt and buffer release |
| `SPARK_CATALYSIS` | inherited `local[2]`, 2 GiB driver, eight partitions unless a successor is approved | resident heavy model, MLX dense, compaction | typed derivation receipt and Spark stop |
| `MAINTENANCE_COMPACTION` | one scoped store and its verifier | synthesis, writer-critical transitions, other compaction | maintenance receipt and reachability recheck |

Small embedding/query coexistence may be admitted only after a canary measures
it. The default exclusive set is conservative; it is not a claim that concurrent
execution can never be safe.

## 4. Admission algorithm

For phase `p` at time `t`:

```text
ResourceReady(p,t) =
  host_profile_current
  AND source_profile_current
  AND required_measurements_present
  AND memory_pressure_not_critical
  AND system_reserve_satisfied
  AND disk_reserve_satisfied
  AND swap_delta_within_profile
  AND exclusive_lock_available
  AND prior_writer_effect_not_unknown
  AND checkpoint_and_abort_path_proved
```

The compiled ready set is the intersection of resource readiness with the
existing dependency/custody/permit/quarantine/finality readiness. A task that is
logically ready but resource-blocked stays queued; it does not rove into another
office.

## 5. Binding the host profile

The installer must collect a baseline while Sector 13 is idle, then run bounded
canaries in this order:

1. steady graph query;
2. embedding micro-batch;
3. one bounded local generation;
4. one bounded MLX dense kernel;
5. inherited Spark catalysis canary;
6. run-close/lifecycle scan; and
7. only the specific coexistence pairs proposed for admission.

Each canary records before/peak/after measurements, elapsed time, pressure
transitions, swap delta, files/bytes written, cleanup and output digest. A crash,
OOM, persistent critical pressure, unresolved swap escalation, disk-reserve
breach or unclean release fails the profile.

No package-wide 8B maximum is imposed. An admitted model must instead fit its
exact measured profile with the configured context and batch. An 8B Q4 model
may be a reasonable experiment; it is not assumed safe, and a smaller model may
still exceed budget at a large context. Models not required by the active
profile need not be deleted merely because they are large; they are simply not
admitted for this workflow.

## 6. Component-specific controls

### Spark

- Inherit `local[2]`, 2 GiB driver memory and eight shuffle partitions.
- Set a bounded `spark.driver.maxResultSize`; never collect an unbounded corpus
  or graph to the driver.
- Record JVM and PySpark/native overhead, not heap alone.
- Stop the Spark context after each catalysis receipt.
- Increase memory/parallelism only through a measured successor profile.

### Neo4j

- Explicitly configure heap and page cache; do not accept host-wide startup
  heuristics on a shared 16 GB machine.
- Run `neo4j-admin server memory-recommendation` against a deliberately limited
  Neo4j allocation, then adjust with measured graph/query data.
- Account for OS filesystem cache, especially if vector indexes exist.
- Keep graph depth/node caps and bounded query timeouts from Sector 13.

### Ollama

- Bind literal loopback, model name/digest, context, dimensions where relevant,
  truncation policy and generation parameters.
- Use per-request `keep_alive` deliberately; unload after an exclusive heavy
  phase when the schedule requires release.
- Never pull or replace a model during a frozen run.

### MLX

- Bind kernel/model/precision/batch identity.
- Use micro-batches and release arrays/buffers at phase end.
- MLX has numerical compute only and no durable write or authority role.

### LanceDB and Delta

- Bound batch sizes and working-set projections.
- Separate query compaction from active synthesis.
- Never run Delta `VACUUM` as generic cleanup; it has a retention effect and
  requires a scoped permit, history/recovery check and receipt.

## 7. Pressure response

On warning pressure:

1. stop new admissions;
2. checkpoint the current safe node;
3. finish or roll back the current bounded store transaction;
4. release rebuildable model/cache residency;
5. record measurements and typed reason; and
6. reschedule only after the ready set recompiles.

On critical pressure or imminent disk breach, use the proved abort path. Never
delete immutable evidence or kill a durable writer in a state that turns effect
into an untracked unknown. If effect becomes unknown, preserve quarantine and
reconcile before retry.

## 8. Efficiency measurements

Measure throughput by completed verified artifacts, not CPU occupancy or lane
count. Report:

- queue delay and resource-block delay;
- phase dwell and transition overhead;
- completed/failed/retried work;
- peak memory, swap delta and disk amplification;
- writer and approval latency;
- cache hit/rebuild cost;
- quality metrics per unit time; and
- downstream idle time.

This permits later, evidence-based relaxation without turning a conservative
initial profile into permanent underutilization.
