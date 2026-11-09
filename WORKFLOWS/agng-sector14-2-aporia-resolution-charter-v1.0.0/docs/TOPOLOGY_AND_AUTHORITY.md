# Topology, identity, approval, and succession

## Root identity is not approval-root status

| Endpoint class | Stable identity | Exact counterpart | Compute/return | Approve | Durable write |
|---|---:|---:|---:|---:|---:|
| Mini roots | yes | yes | yes | yes, within admitted domain | G0 only |
| Air roots | yes | yes | yes | no | no |
| Mini children | live-role-map bound | yes | admitted tasks | no | no |
| Air children | live-role-map bound | yes | admitted tasks | no | no |

The exact child names are intentionally absent from this package. Both live
host role maps must prove the same six IDs. Until that happens, the reserved
child topology is not an activated identity binding.

## Replica and complement

Air is a `MIRROR_COMPLEMENT_STANDBY`:

- replica-like for task capsule schema, role naming, verification, recovery
  material, and same-name work resumption;
- complementary for custody, approval, hardware root, writer lease, canonical
  filesystem, and AEN root authority.

Parity is tested capability-by-capability. “Replica” never means capability
inheritance.

## Fenced succession

Air unavailability permits explicit reassignment to Mini; it is not implicit.
Mini unavailability causes Air to preserve and return work without promotion.

A canonical-host takeover requires:

1. a typed outage or compromise declaration;
2. exact last trusted AEN epoch, fence, ledger head, source binding, and
   outstanding external-effect quarantine;
3. Owner ratification of the successor physical host;
4. a strictly higher custody fence;
5. new host, signer, Secure Enclave/assurance, writer, endpoint, and runtime
   bindings;
6. proof that the old writer and approval path are fenced or quarantined;
7. A0 independent audit, C0 transition plan, and atomic G0 admission;
8. one non-value canary and recovery proof;
9. retirement or explicit standby state for the old host.

No Air root automatically becomes an approval root. A future host may receive
an approval office only through the full successor ceremony, never through
mirror parity.

## Independence classes

`MINI/A0`, `MINI/C0`, and `MINI/G0` provide
`ROLE_AND_RECUSAL_INDEPENDENCE`. They do not provide
`HOST_FAULT_DOMAIN_INDEPENDENCE`, `HARDWARE_INDEPENDENCE`, or automatically
`PROCESS_INDEPENDENCE`. Receipts must state the applicable independence class.

## Bounded delegation

| Class | Examples | Admission |
|---|---|---|
| A — local harmless | reads, validation, deterministic rebuild, tests | autonomous under current policy |
| B — local candidate | bounded generation, capsule creation, local metrics | finite task/wave permit; no promotion |
| C — effect-ready | public-safe publication proposal, canonical candidate batch | root-approved bounded batch; exact digests |
| D — constitutional | source successor, schema/authority/key change, takeover, M-GX canonization | exact Owner plus accountable roots |

No class creates ambient standing authority. Every permit has scope, purpose,
digest set, time/monotonic bounds, revocation state, maximum uses, and an
accountable return path.

