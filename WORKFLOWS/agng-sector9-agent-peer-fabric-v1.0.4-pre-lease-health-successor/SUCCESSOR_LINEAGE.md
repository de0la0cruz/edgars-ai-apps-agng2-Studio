# Sector 9 v1.0.4 pre-lease-health successor lineage

- Immutable source predecessor: `agng-sector9-agent-peer-fabric-v1.0.3-live-aen-cli-readback-successor`
- Installed runtime predecessor: package version `1.0.2`
- Installed predecessor manifest SHA-256: `2b23470ddb207eb589a0ad7596cad92e44e4a89fa771a3d04a6b8171526297f8`
- Installed predecessor receipt SHA-256: `1de882d0dbe9515771124e22d181ba6c7f4a63ac9c724723968dd5b7ca1af9b6`
- Canonical runtime root: `/Users/edgardelacruz/.agng/s9`
- Successor package path: `WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.4-pre-lease-health-successor`

V1.0.4 preserves every v1.0.3 byte in its predecessor directory. It replaces
the current-ledger fence-1706 test with a hermetic synthetic SQLite fixture,
binds lease installation to a fresh pre-lease health receipt, and corrects the
machine work package so no lease task can become ready before the installed
successor and its exact AEN/Agentastic/runtime health have two sibling receipts.

The live predecessor remains authoritative until a separately admitted G0
replacement task proves all four predecessor LaunchAgents inactive. A future
install must digest-match the v1.0.2 receipt and all four plist bytes, stage the
successor beside the canonical root, preserve the predecessor tree at a
digest-named rollback path, replace only those exact bytes, and restore the
predecessor on a known failed replacement. An ambiguous replacement is a
typed reconciliation terminal and cannot be retried automatically.

This candidate grants no runtime lease, automatic provider wake, validator
start, signing, broadcast, database mutation, deployment, E-gate promotion,
semantic outcome, or custody transfer. Its protocol remains
`AGNG-SECTOR9-PEER-FABRIC/1.0.0`; package version is `1.0.4`.
