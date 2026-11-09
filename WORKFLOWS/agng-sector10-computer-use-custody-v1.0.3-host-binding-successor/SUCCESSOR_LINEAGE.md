# Sector 10 v1.0.3 host-binding successor

This successor descends byte-for-byte from the v1.0.2 W6 realpath successor
except for the explicitly manifested host-binding, package-identity,
documentation, test, and machine-work-package changes.

The v1.0.2 W0 host inventory publication
`pub_56df97566fd643a889f25661a87134b7` (payload digest
`23282c2f38552f8743eb499072b27f89ad883196ca97aa1e0eb39f24f46abdac`)
established that the packaged A0 terminal UUID was absent while the live
Agentastic A0 pane was
`7816818C-CC4A-4BDB-A505-D4BEF16B8E34`. The authoring-time AEN readback still
identified A0 by the predecessor endpoint, so this package does not infer that
the new live pane is already an authenticated AEN root endpoint.

W1 is blocked until the exact repair/join tasks establish a fresh AEN A0
attestation at the candidate endpoint and all three roots independently close
the current host-binding comparison with mismatch count zero. The only W1
operation present in this package is materialization of inactive shadow bytes;
starting the shadow is outside this successor.

This package is a non-active successor candidate to
`agng-sector10-computer-use-custody-v1.0.1-macos-path-permission-successor`.
The predecessor manifest digest is
`27c2b58cde22f36be301f13d599cf252d807d2b3563278dbb5b53d03ec90a8dd`.

The protocol remains `AGNG-SECTOR10-COMPUTER-USE-CUSTODY/1.0.0`. Package
version `1.0.2` preserves the v1.0.1 path/permission repairs and adds the
independently reproduced W6 runner correction:

- scratch test roots resolve to their real paths before security-sensitive
  path assertions;
- W1 private Sector 10 target directories require current-UID ownership and
  exact mode `0700`, including rejection of an existing mode-`0755` target;
- the sealed-artifact negative fixture temporarily restores owner write
  permission, mutates its fixture bytes, and reseals the fixture to mode
  `0500` before production validation runs.
- the W6 host-proof runner resolves its own `mkdtemp` result through
  `realpath` before the unchanged fail-closed no-symlink assertion, so the
  macOS `/var` alias cannot create a false failure.

Production symlink and canonical-path checks remain fail closed. This package
does not install or start a runtime, alter live host permissions, establish
custody, authorize an external effect, or activate itself.

`packageStatus=CANDIDATE_NOT_ACTIVE`

`externalEffectsAuthorized=false`

`custodyTransferred=false`

`semanticOutcomeEstablished=false`
