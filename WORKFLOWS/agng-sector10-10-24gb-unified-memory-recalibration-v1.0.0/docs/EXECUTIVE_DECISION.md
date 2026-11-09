# Executive Decision

The corrected 24-GiB Mini should be allowed to do more, but the extra capacity belongs primarily to **phase headroom and better local-model/index canaries**, not to permanently co-resident copies of every Sector 13 component.

The most promising candidates for expansion are:

1. larger or fuller-context already-installed local model profiles;
2. larger embedding micro-batches;
3. better Neo4j/LanceDB hot-set retention during bounded graph queries;
4. a modest Spark heap/partition successor for isolated catalysis;
5. one additional useful agent/tool lane where measured local residency—not provider-side inference—was the bottleneck;
6. reduced phase-transition churn and fewer evictions.

The least justified expansions are:

- more approval roots or writers;
- larger Sector 14 control processes;
- simultaneous Ollama generation, MLX dense kernels, Spark, and store compaction;
- blanket Docker memory growth;
- treating cloud-model parameter counts as Mini memory use;
- filling RAM merely to demonstrate utilization.

The decision rule is verified yield per wall time under unchanged safety and quality gates. S10.10 must preserve the smaller profile wherever the additional 8 GiB fails that test.
