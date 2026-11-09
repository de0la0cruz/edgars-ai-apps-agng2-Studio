# Canonical architecture

The labels below are normative. “Mini” is the Mac Mini canonical host; “Air” is
the MacBook Air ancillary host.

```mermaid
flowchart LR
  subgraph MINI[Mac Mini — canonical host]
    direction TB
    MA0[MINI/A0\nAEN root · audit/approval]
    MC0[MINI/C0\nAEN root · source/execution lead]
    MG0[MINI/G0\nAEN root · operations lead]
    MC1[MINI/child-1]
    MC2[MINI/child-2]
    MC3[MINI/child-3]
    MC4[MINI/child-4]
    MC5[MINI/child-5]
    MC6[MINI/child-6]
    CAN[(Canonical worktree\nAEN ledger · blockchain\nexternal gates)]
    MA0 --> CAN
    MC0 --> CAN
    MG0 --> CAN
    MC1 -->|candidate publish only| CAN
    MC2 -->|candidate publish only| CAN
    MC3 -->|candidate publish only| CAN
    MC4 -->|candidate publish only| CAN
    MC5 -->|candidate publish only| CAN
    MC6 -->|candidate publish only| CAN
  end

  subgraph RELAY[Durable two-way mirror relay]
    direction TB
    SSH[Constrained OpenSSH\nThunderbolt/private LAN\nTailscale direct fallback]
    CAPS[Ed25519 + SHA-256\nBrotli capsules\nidempotent spools]
    PEACH[PEACH relay envelope\ntransport receipt ≠ AEN outcome]
    SSH --> CAPS --> PEACH
  end

  subgraph AIR[MacBook Air — ancillary mirror host]
    direction TB
    AA0[AIR/A0\nmirror · never root]
    AC0[AIR/C0\nmirror · never root]
    AG0[AIR/G0\nmirror · never root]
    AC1[AIR/child-1]
    AC2[AIR/child-2]
    AC3[AIR/child-3]
    AC4[AIR/child-4]
    AC5[AIR/child-5]
    AC6[AIR/child-6]
    REP[(Disposable task clones\nlocal caches · no AEN DB\nno canonical chain writes)]
    AA0 --> REP
    AC0 --> REP
    AG0 --> REP
    AC1 --> REP
    AC2 --> REP
    AC3 --> REP
    AC4 --> REP
    AC5 --> REP
    AC6 --> REP
  end

  MA0 <-->|exact counterpart| AA0
  MC0 <-->|exact counterpart| AC0
  MG0 <-->|exact counterpart| AG0
  MC1 <-->|same bound child ID| AC1
  MC2 <-->|same bound child ID| AC2
  MC3 <-->|same bound child ID| AC3
  MC4 <-->|same bound child ID| AC4
  MC5 <-->|same bound child ID| AC5
  MC6 <-->|same bound child ID| AC6
  MINI <--> RELAY <--> AIR
```

`child-1` through `child-6` are diagram slots only. At installation they are
replaced by the six real logical IDs in the live role map. No numeric assignment
in the picture is authoritative.

## Responsibility rule

Each pair owns its own liveness and handoff state. For example, `AIR/G4` reports
to and is watched by `MINI/G4`, not by a generic root relay. The operations
watcher aggregates health, but it cannot change the destination. This distributes
the watcher burden without creating a fourth authority or a root bottleneck.

## Data planes

1. **Control plane:** bound topology, trust registry, activation record, finite
   wake permission, and Sector 10 resource custody.
2. **Capsule plane:** signed, compressed task/result/PEACH exact bytes over SSH.
3. **Source plane:** Git fetch/push/bundle into a Mini ingress repository; never
   simultaneous writes to one worktree.
4. **Authority plane:** existing AEN MCP and blockchain on Mini only.
5. **Observability plane:** host-local receipts and optional OpenTelemetry; it
   observes but cannot grant custody or authority.

## What is concurrent

Pure reads, independent analysis, tests in separate clones, build/test shards,
and disjoint-path changes may run concurrently. Canonical integration, Git
index mutation in the Mini worktree, migrations, deployment, signing, chain
broadcast, clipboard/focus, and approval are serialized by their existing
custody resources.
