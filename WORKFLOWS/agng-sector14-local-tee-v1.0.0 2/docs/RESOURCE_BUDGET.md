# Apple M4 Mini 16 GiB resource budget

Sector 14 is a control plane, not an inference workload. It must not compete
materially with Agentastic, Claude/Codex/Grok clients, RASe, Sector 13, Ollama,
Neo4j, Spark, or the canonical project.

## Baseline caps and targets

| Component | Memory | CPU | Lifetime | Network |
|---|---:|---:|---|---|
| Coordinator | target under 64 MiB RSS | normally sleeping; one bounded evidence cycle per slot | persistent | loopback/local only; no chain key |
| Native signer helper | target under 32 MiB RSS | one bounded sign request | invoked per slot | none |
| Watchdog CLI invocation | target under 32 MiB RSS | one notify-only check every 300 seconds | scheduled, not persistent | none |
| Docker verifier container | hard cap 128 MiB | exact policy/host JSON string `cpu_limit="0.25"` | persistent or on-demand per adopted implementation | `none` |
| Transient evidence spool | hard cap 256 MiB / 2,048 objects | incremental I/O | admitted-and-archived transport may age out after 72h | none |
| Cosmos publication/finality client | existing Sector 12.5 budget | bounded per slot | on-demand | admitted RPCs only |

These are operational targets, not claims about a build that has not run on the
physical Mac. Activation records observed peak RSS/CPU/disk and blocks on an
unexpected sustained increase.

The spool is not the evidence archive. It may prune an object only after exact
receipts prove both durable G0/AEN admission and preservation in the bound
evidence archive. Pending, failed, unadmitted, or sole-copy evidence is never
evicted. Reaching a byte/object cap stops new attestations with
`RED_DISK_PRESSURE`; it does not silently delete evidence or raise the cap.

## Hash discipline

- Hash immutable manifests and changed measured files, not the entire project
  every hour.
- `attested_component_tree_digest` means the deterministic tree of the selected
  Sector 14 executable/configuration/plist/verifier/schema measurements and
  three runner executable/configuration pairs. It includes the exact Node
  runtime and both stable coordinator/watchdog adapter modules but excludes its own digest,
  `runtime_config_digest`, and
  `code_signature_state`. It never means the repository worktree.
- Cache only digest results whose byte identity/metadata proof is part of the
  binding; never trust path and modification time alone.
- Do not hash process memory.
- Do not rehash multi-gigabyte model weights hourly. Reference the exact
  model/profile digest admitted by its owning sector.
- Do not scan corpus, REGEX registries, generations, Delta, Neo4j, LanceDB, or
  Spark tables unless a separate evidence contract explicitly owns that cost.
- Bound every evidence file, root-specific envelope/receipt, and public
  projection size.

## Docker Desktop

Docker Desktop on Mac runs a Linux VM and its global memory setting may default
to a substantial portion of host RAM. Sector 14 does not change that global
setting because other constitutional components may already depend on it. The
installer records the live setting and applies the per-container caps above.

Do not create three agent VMs. The cloud-backed terminal agents remain in their
existing sessions; Sector 14 measures lightweight local runner bindings.

Do not enable Docker Kubernetes, AI model runner, host networking, broad file
sharing, privileged mode, or Docker socket mounts for Sector 14. Resource Saver
may pause the Docker VM; if the verifier cannot return within the slot window,
the slot is not green.

## Pressure response

If macOS memory pressure, swap, thermal pressure, disk pressure, or Docker
restart prevents timely verification, emit the exact typed failure and a gap if
the deadline passes. Never preserve green by increasing limits automatically or
terminating unrelated agents. Capacity changes require a recorded policy/binding
successor.
