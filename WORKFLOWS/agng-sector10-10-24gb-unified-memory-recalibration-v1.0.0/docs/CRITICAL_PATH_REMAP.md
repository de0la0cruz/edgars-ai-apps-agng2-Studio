# Critical-Path Remap

The numerical sector sequence is not the runtime critical path. S10.10 derives the path from the active dependency graph, measured duration, measured peak working set, exclusive resources, writer surfaces, effect state, and approval availability.

## Required node evidence

Each of the 21 seats contributes exactly one current node record with:

- current status and receipt digest;
- dependencies;
- representative elapsed duration;
- measured peak bytes under the candidate profile;
- exclusive resources and writer surfaces;
- effect class;
- any quarantine or permit condition.

Zero is allowed only when the receipt proves the work has no duration or resident footprint. “Not measured” must not be encoded as zero.

## Compilation

The compiler first rejects missing seats, duplicate seats, unknown dependencies, self-dependencies, invalid measurements, and cycles. It then:

1. computes a deterministic topological order;
2. computes the longest duration-bearing dependency path;
3. admits only `READY` nodes whose dependencies are complete;
4. packs a wave while respecting the working-set ceiling, reserved resources, exclusive-resource conflicts, and one-writer-per-surface;
5. returns blocked reasons rather than fabricating reachability.

The generated waves are a plan, not execution evidence.

## Comparative acceptance

Run the same representative work under the last valid pre-S10.10 profile and the candidate 24-GiB profile. Compare:

- verified completions per wall time;
- critical-path and total wall time;
- peak memory, pressure transitions, and swap delta;
- retries, conflict rate, writer wait, approval wait, and downstream idle;
- citation, schema, source-immutability, and generation-quality results.

A larger resident profile that completes less verified work, increases failure, or degrades evidence quality is not leverage. Keep the smaller profile and record the negative result.
