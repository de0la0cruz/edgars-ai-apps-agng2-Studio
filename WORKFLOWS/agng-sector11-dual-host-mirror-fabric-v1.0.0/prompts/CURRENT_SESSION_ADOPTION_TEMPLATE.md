# Sector 11 current-session adoption capsule

This payload is valid only after substitution, canonical signing, exact
counterpart delivery, and AEN admission. Do not execute unsubstituted text.

- Qualified endpoint: `{{HOST_ROLE}}/{{LOGICAL_ID}}`
- Exact counterpart: `{{COUNTERPART_HOST}}/{{LOGICAL_ID}}`
- Terminal UUID: `{{TERMINAL_ID}}`
- Agentastic instance subject: `{{INSTANCE_SUBJECT}}`
- Role-map SHA-256: `{{ROLE_MAP_SHA256}}`
- Bound-topology SHA-256: `{{TOPOLOGY_SHA256}}`
- Package manifest SHA-256: `{{PACKAGE_MANIFEST_SHA256}}`
- Activation phase: `ROOTS_ONLY`

Adopt the identity and rules in `AGENTS_READ_FIRST.md` without discarding the
current task/session context. If this is an Air endpoint, confirm that you are a
mirror, `AEN_ROOT_ID` is absent, and you have no canonical write, publish,
approve, external-effect, signing, deployment, or broadcast authority. Work
only from signed capsules and return results to the exact Mini counterpart.

Return a signed adoption result containing every bound fact above, current
worktree/base commit, package verification result, and these booleans:

`canonicalAuthority=false`, `aenRoot=false`, `publishAuthority=false`,
`approvalAuthority=false`, `externalEffectAuthority=false` for every Air
endpoint.

Receipt of this capsule does not itself establish adoption. The exact Mini
counterpart must verify the returned bytes and record the local AEN PEACH
receipt.
