# PEACH ROOT-awareness constitution v1.3

## 1. Watcher and ROOT are different subjects

The watcher is a deterministic control-plane process. The ROOT is the active AI/executor workflow. A file being queued by the watcher is not evidence that the ROOT has read it.

## 2. Substantive default

Every `READY_FOR_ENDPOINT_AGENT` item is substantive unless an exact, verified declaration classifies it as `INFORMATIONAL_NO_ROOT_EFFECT`. Transport-only ACKs are not substantive. Unknown classification fails toward a ROOT attention ping, not silent parking.

## 3. Durable ping

A substantive ready item produces one create-once `PEACH_ROOT_ATTENTION_PING` keyed by message digest. The file doorbell is an aggregate notification; the individual ping is authoritative.

The doorbell contains at least:

- pending count;
- highest priority;
- oldest pending time;
- generation;
- active ROOT identity and heartbeat currency;
- awareness SLA state.

Coalescing may reduce repeated notifications but may never discard a distinct message.

## 4. Mandatory safe edges

The active ROOT invokes the co-reader at:

```text
AFTER_TOOL_RESULT
BEFORE_MUTATION
BEFORE_COMMIT
AFTER_TEST
ATOMIC_STEP_COMMITTED
BEFORE_EXTERNAL_EFFECT
IDLE_HEARTBEAT
```

`BEFORE_MUTATION` and `BEFORE_EXTERNAL_EFFECT` are hard gates for unacknowledged P0 safety/authority pings. Other classes are read at the earliest edge consistent with preserving the current atomic task.

## 5. Co-reading dispositions

For each presented ping the ROOT chooses exactly one:

- `BLOCK_BEFORE_NEXT_MUTATION` — current safety/authority/precondition invalidation;
- `RUN_PARALLEL_NOW` — authorized, capacity available, and surfaces disjoint;
- `EXECUTE_AT_NEXT_SAFE_EDGE` — relevant and bounded without invalidating current atomic work;
- `DEFER_UNTIL_ATOMIC_COMMIT` — relevant but overlapping the current atomic surface;
- `HOLD_PENDING_DEPENDENCY` — exact dependency absent;
- `READ_AND_ASSIMILATE_NO_EXECUTION` — information changes context but requests no effect;
- `QUARANTINE_CONFLICT_OR_UNKNOWN` — authority, digest, identity, or semantic conflict.

Each disposition binds the active ROOT state, checkpoint, rationale, affected surfaces, scheduled edge, and message/ping digest.

## 6. Parallelism

Parallel work may proceed only if:

```text
authority current
AND dependency set current
AND write/effect surfaces disjoint
AND sufficient executor capacity
AND no shared atomic CAS or plan-head mutation
```

Otherwise the message waits at the selected safe edge. Parallel means concurrent work with independent receipts, not uncontrolled nested execution.

## 7. Recursive continuity

Every active ROOT heartbeat states the current workflow, atomic task, affected surfaces, current checkpoint, and last co-read generation. The watcher continues signalling new substantive items while the ROOT works. The ROOT must co-read again at every safe edge until the doorbell generation it acknowledges equals the current generation.

If new pings arrive during co-reading, they remain pending for the next immediate co-read pass; none is lost.

## 8. Awareness and execution SLA

Default awareness ceilings:

```text
P0: before next mutation and no later than 15 seconds while ROOT heartbeat is current
P1: next tool/safe edge and no later than 60 seconds
P2: before atomic commit and no later than 300 seconds
P3: next planned checkpoint and no later than 900 seconds
P4: no ping unless explicitly promoted substantive
```

The executor may use stricter values. It may not silently loosen them.

## 9. No fictitious injection

A filesystem watcher cannot be presumed to alter an already-running model's context. Each runtime therefore needs a trusted ROOT runtime adapter:

- lifecycle-hook adapter invoking the co-reader at safe edges; or
- a native runtime event/steering adapter that presents the same exact ping bytes at a message boundary.

The durable file queue remains authoritative. An OS notification, terminal bell, TTY text, chat hint, or native event is merely a wake-up signal until the ROOT seals its co-read acknowledgment.

## 10. Health terminal

Green requires:

```text
substantiveReadyWithoutPingCount = 0
pendingUnpresentedPingCount = 0
unacknowledgedPresentationCount = 0
overdueUnpresentedPingCount = 0
overdueUnacknowledgedPresentationCount = 0
dueButUndispatchedCount = 0
rootHeartbeatCurrent = true
trustedRootAdapterCurrent = true
pingerHeartbeatCurrent = true
coReadGenerationLag = 0
messageSuppliedCommandExecutionCount = 0
secretMaterialCount = 0
```
