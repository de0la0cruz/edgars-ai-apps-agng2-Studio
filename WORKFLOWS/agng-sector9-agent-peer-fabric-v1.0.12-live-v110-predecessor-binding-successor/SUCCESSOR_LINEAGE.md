# Sector 9 v1.0.12 live-v1.0.10 predecessor-binding successor lineage

This successor preserves the v1.0.11 atomic activation seam and changes only
the host predecessor binding to the observed stopped v1.0.10 tuple. A bootstrap
failure still rolls back exactly the labels started by that invocation, in
reverse order, before the failure is returned. It binds the observed live
v1.0.10 predecessor:

- package version `1.0.10`, manifest
  `3b09021f786ec5da2f4448f7df683826d9051328209a90490474a284d8cb66c3`,
  and receipt
  `5758b0aae812c621cbc2491f6bfe8dd40457b7e1281fdb84f32b47b2aabe8a93`.
- the four observed inactive LaunchAgent digest bytes recorded by G0 in
  `pub_60d41aed8c4d47ad9ff1404ea97f33a3`.

The A0 v1.0.6 verdict `pub_58ab6de9043f42609cfda1e9abb89e10`
is a predecessor verdict, not an audit to repeat. Source fixture execution is
explicitly `SOURCE_CANDIDATE_ONLY_NOT_B3_EVIDENCE`.

- Immutable source predecessor: `agng-sector9-agent-peer-fabric-v1.0.11-atomic-activation-rollback-successor`
- Source predecessor manifest SHA-256: `c9d616cb5ee638f0c3dba851b75e50e6a3a6bbd4b87a6a63f02e5134121f99bf`
- Installed runtime predecessor: package version `1.0.10`
- Installed predecessor manifest SHA-256: `3b09021f786ec5da2f4448f7df683826d9051328209a90490474a284d8cb66c3`
- Installed predecessor receipt SHA-256: `5758b0aae812c621cbc2491f6bfe8dd40457b7e1281fdb84f32b47b2aabe8a93`
- Canonical runtime root: `/Users/edgardelacruz/.agng/s9`
- Successor package path: `WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.12-live-v110-predecessor-binding-successor`

V1.0.12 preserves every v1.0.11 byte outside the declared predecessor binding,
version, and successor-path changes. The injected-collision test remains the
decisive proof that no partial launchd set is retained when a later label
bootstrap fails.

The live predecessor remains authoritative until a separately admitted G0
replacement task proves all four predecessor LaunchAgents inactive. A future
install must digest-match the v1.0.10 receipt and all four plist bytes, stage the
successor beside the canonical root, preserve the predecessor tree at a
digest-named rollback path, replace only those exact bytes, and restore the
predecessor on a known failed replacement. An ambiguous replacement is a
typed reconciliation terminal and cannot be retried automatically.

This candidate grants no runtime lease, automatic provider wake, validator
start, signing, broadcast, database mutation, deployment, E-gate promotion,
semantic outcome, or custody transfer. Its protocol remains
`AGNG-SECTOR9-PEER-FABRIC/1.0.0`; package version is `1.0.12`.
