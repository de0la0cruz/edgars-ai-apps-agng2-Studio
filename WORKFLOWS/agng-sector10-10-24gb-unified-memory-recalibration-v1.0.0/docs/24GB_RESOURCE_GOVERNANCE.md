# Twenty-Four-GiB Resource Governance

## Correct interpretation

Apple Silicon uses unified memory shared by macOS, CPU work, GPU work, model weights, KV caches, filesystems, Docker's VM, and every local service. The extra 8 GiB is real capacity, but it is not a separate GPU pool and does not by itself increase memory bandwidth. S10.10 therefore admits a **measured working set**, not the marketing total.

The working-set ceiling is:

```text
physical bytes
− max(host-plus-control idle p99 + safety margin, minimum system reserve)
− in-flight durable-effect reserve
```

The measurements must come from the same physical host, boot identity, active session set, and service profile that will execute the work. If those bindings change, the resource profile becomes stale.

## Phase scheduling

| Phase | Intended residents | Normally excluded until coexistence is proved |
|---|---|---|
| Control only | Agentastic clients, AEN control, Sector 14 coordinator/watchdog | None |
| Graph query | Bounded Neo4j, LanceDB reads, light LangGraph/LlamaIndex | Spark, local generation, store compaction |
| Embedding batch | One pinned embedding model, bounded reads/writes | Spark, MLX dense work, compaction |
| Local generation | One exact Ollama or MLX generation profile | Spark, the other generation runtime, compaction |
| MLX dense | One measured kernel/profile | Spark, Ollama generation, compaction |
| Spark catalysis | Bounded JVM/Python and typed projections | Local generation, MLX dense work, compaction |
| Store compaction | One scoped store and verifier | Model work, Spark, writer-critical transitions |

These are safe initial exclusions, not metaphysical claims. A pair may overlap only after an explicit coexistence canary proves aggregate peak, pressure, swap, latency, and output quality.

## Canary ladder

For each tunable surface, retain the current validated setting as rollback and proceed one dimension at a time:

1. Re-run the current profile on the 24 GiB host.
2. Increase exactly one of model profile, context, batch, cache, heap, thread count, or overlap.
3. Run a micro-canary on cited/rebuildable inputs.
4. Run the full-context or representative workload.
5. Cool down and verify memory/swap stabilization.
6. Compare wall time, successful yield, quality, pressure, swap delta, retries, and downstream wait.
7. Admit only a strict non-regression result with an exact profile digest.

Parameter count and quantization labels are planning hints, not proof of fit. A larger already-installed model may be tested, including a profile beyond the old 16 GiB ceiling, only when its exact weights, quantization/precision, context, KV policy, batch, runner, and peak are bound. Model acquisition requires separate Owner authorization.

## Disk and swap

Disk remains storage, recovery, and temporary high-water space. It is not a planned extension of unified memory. Do not disable macOS swap, because that can reduce system safety. Existing swap use is not automatically failure; sustained or unreconciled swap growth during a candidate workload blocks admission. Silent context truncation, model offload, or batch reduction is also a failure because it changes the tested operation.

## Concrete stop conditions

Stop new heavy admissions and return to the last good profile if any of these occurs:

- memory pressure enters critical/red;
- warning/yellow pressure persists or repeats under the same candidate;
- swap-out grows across successive samples and does not stabilize during cooldown;
- the OS, Agentastic control, AEN writer, Sector 14 window, or durable receipt path misses its service bound;
- a process is killed, a model silently truncates/offloads, Docker restarts, or a graph/store reports recovery;
- generation quality or citation completeness regresses;
- a candidate makes fewer verified completions per wall time despite greater residency.

The pressure response is: stop admissions, preserve any effect identity, checkpoint only rebuildable work, release rebuildable model/cache residency, recompile the ready set, and resume under the last admitted profile.

## What should remain small

Sector 14's coordinator, signer, watchdog, Docker verifier, and spool are security-control surfaces. Their old caps are not bottlenecks merely because the host premise changed. Keep them at their established limits unless their own measured workload—not spare RAM—proves a specific need for a successor.
