# Sector 9 v1.0.11 atomic-activation rollback successor lineage

This successor preserves the staged v1.0.10 executable candidate and changes
only the activation seam: a bootstrap failure rolls back exactly the labels
started by that invocation, in reverse order, before the failure is returned.
It retains the observed live v1.0.7 predecessor binding:

- package version `1.0.7`, manifest
  `a6968031df20b6300c1de921b3424cb071803afee91fcee6c4941d0840eba1e8`,
  and receipt
  `128392ee390b625880029e087e0dff8125a00eaf9f1288a50a745b81594e5b02`;
- the four observed inactive LaunchAgent digest bytes recorded by G0 in
  `pub_60d41aed8c4d47ad9ff1404ea97f33a3`.

The A0 v1.0.6 verdict `pub_58ab6de9043f42609cfda1e9abb89e10`
is a predecessor verdict, not an audit to repeat. Source fixture execution is
explicitly `SOURCE_CANDIDATE_ONLY_NOT_B3_EVIDENCE`.

- Immutable source predecessor: `agng-sector9-agent-peer-fabric-v1.0.10-live-v107-predecessor-binding-successor`
- Source predecessor manifest SHA-256: `3b09021f786ec5da2f4448f7df683826d9051328209a90490474a284d8cb66c3`
- Installed runtime predecessor: package version `1.0.7`
- Installed predecessor manifest SHA-256: `a6968031df20b6300c1de921b3424cb071803afee91fcee6c4941d0840eba1e8`
- Installed predecessor receipt SHA-256: `128392ee390b625880029e087e0dff8125a00eaf9f1288a50a745b81594e5b02`
- Canonical runtime root: `/Users/edgardelacruz/.agng/s9`
- Successor package path: `WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.11-atomic-activation-rollback-successor`

V1.0.11 preserves every v1.0.10 byte outside the declared activation rollback,
version, and successor-path changes. The injected-collision test is the
decisive proof that no partial launchd set is retained when a later label
bootstrap fails.

The live predecessor remains authoritative until a separately admitted G0
replacement task proves all four predecessor LaunchAgents inactive. A future
install must digest-match the v1.0.7 receipt and all four plist bytes, stage the
successor beside the canonical root, preserve the predecessor tree at a
digest-named rollback path, replace only those exact bytes, and restore the
predecessor on a known failed replacement. An ambiguous replacement is a
typed reconciliation terminal and cannot be retried automatically.

This candidate grants no runtime lease, automatic provider wake, validator
start, signing, broadcast, database mutation, deployment, E-gate promotion,
semantic outcome, or custody transfer. Its protocol remains
`AGNG-SECTOR9-PEER-FABRIC/1.0.0`; package version is `1.0.11`.
