# Sector 9 v1.0.7 A4/B3 installed-closure successor lineage

This successor preserves the v1.0.5 pre-lease freshness controls and changes
the install tuple in two bounded ways:

- A4: `install-receipt.v1.json` contains `peerRegistrySha256`, computed from
  exact canonical registry bytes before receipt construction and rechecked
  from regular single-link files after receipt write and after installation.
- B3: the sealed package carries one fixed installed-path regression runner
  for missing-lineage, digest-mismatch, and exact-byte-pass cases. It rejects
  a `--root` different from its own package realpath and has no case-selection
  surface.

The A0 v1.0.6 verdict `pub_58ab6de9043f42609cfda1e9abb89e10`
is a predecessor verdict, not an audit to repeat. Source fixture execution is
explicitly `SOURCE_CANDIDATE_ONLY_NOT_B3_EVIDENCE`.

- Immutable source predecessor: `agng-sector9-agent-peer-fabric-v1.0.4-pre-lease-health-successor`
- Immutable source predecessor manifest SHA-256: `6076d751a81eb0248385af1346adf5bc0a90b01c4b58c850d259fe140191d727`
- Installed runtime predecessor: package version `1.0.2`
- Installed predecessor manifest SHA-256: `2b23470ddb207eb589a0ad7596cad92e44e4a89fa771a3d04a6b8171526297f8`
- Installed predecessor receipt SHA-256: `1de882d0dbe9515771124e22d181ba6c7f4a63ac9c724723968dd5b7ca1af9b6`
- Canonical runtime root: `/Users/edgardelacruz/.agng/s9`
- Successor package path: `WORKFLOWS/agng-sector9-agent-peer-fabric-v1.0.9-verifier-consistent-current-binding-successor`

V1.0.5 preserves every v1.0.4 byte in its predecessor directory. Its sole
executable behavior repair freshly reads the configured rollback-lineage file
during pre-lease health, requires an exact regular single-link file, and binds
its SHA-256 to the installed receipt. Regression coverage is hermetic. The
embedded two-wave work package grants only C0 implementation/source-freeze and
dependent A0 independent audit; it contains no install or runtime task.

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
`AGNG-SECTOR9-PEER-FABRIC/1.0.0`; package version is `1.0.7`.
