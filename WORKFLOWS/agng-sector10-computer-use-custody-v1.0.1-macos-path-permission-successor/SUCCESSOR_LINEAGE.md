# Sector 10 v1.0.1 macOS path/permission successor

This package is a non-active successor candidate to
`agng-sector10-computer-use-custody-v1.0.0`. The predecessor manifest digest
is `bd6b63950531e5a4452574dafe94d24d8f0223a746df8280d54477d5fd59f03e`.

The protocol remains `AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0`. Package
version `1.0.1` changes only the macOS path/permission facticity boundary:

- scratch test roots resolve to their real paths before security-sensitive
  path assertions;
- W1 private Sector 10 target directories require current-UID ownership and
  exact mode `0700`, including rejection of an existing mode-`0755` target;
- the sealed-artifact negative fixture temporarily restores owner write
  permission, mutates its fixture bytes, and reseals the fixture to mode
  `0500` before production validation runs.

Production symlink and canonical-path checks remain fail closed. This package
does not install or start a runtime, alter live host permissions, establish
custody, authorize an external effect, or activate itself.

`packageStatus=CANDIDATE_NOT_ACTIVE`

`externalEffectsAuthorized=false`

`custodyTransferred=false`

`semanticOutcomeEstablished=false`
