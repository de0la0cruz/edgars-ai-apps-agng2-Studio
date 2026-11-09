# macOS installation and cutover

No command in this document authorizes production effects. G0 operates the
installation, C0 leads source/canonical execution, and A0 independently audits.
The existing AEN ceremony must admit the package, topology, keys, and activation.

## Phase 0 — place and verify

Place this directory at:

`WORKFLOWS/agng-sector11-dual-host-mirror-fabric-v1.0.0`

Run on the Mini canonical worktree and on the Air replica:

```sh
cd WORKFLOWS/agng-sector11-dual-host-mirror-fabric-v1.0.0
npm test
npm run verify
```

Do not copy `MANIFEST.sha256` from an unpacked or modified directory without
rerunning the package verifier and the AEN admission process.

## Phase 1 — prove both hosts

On each Mac capture, without secrets:

```sh
scutil --get ComputerName
id -un
sw_vers
shasum -a 256 .agentastic/role-map.v5-triad.json
dev --json instances
dev --json --instance ACTUAL_INSTANCE agents
```

Create one `SECTOR11_HOST_BINDING` per host from
`config/host-binding.template.json`. The Mini mode is `CANONICAL`; the Air mode
is `DISPOSABLE_REPLICA`. Each binding must contain exactly nine live sessions.
Do not copy terminal UUIDs from an older computer or from this package.

Bind on Mini:

```sh
node src/cli.mjs validate-host mini-binding.json
node src/cli.mjs validate-host air-binding.json
node src/cli.mjs bind mini-binding.json air-binding.json --output bound-topology.json
```

The binder stops unless the exact same six child logical IDs occur on both.

## Phase 2 — private link and constrained SSH

Preferred path:

1. Connect Thunderbolt and configure IP over Thunderbolt, or use a private wired
   LAN. Confirm the chosen peer address and SSH host key out of band.
2. Enable macOS Remote Login only for a dedicated non-admin relay account.
3. Install a dedicated Ed25519 SSH key with an `authorized_keys` forced command,
   `restrict`, no PTY, no forwarding, and no agent forwarding.
4. Render a fixed-path receiver with `scripts/render-forced-command.mjs`; install
   that exact path as the per-key forced command. It permits only the literal
   remote command `agng-sector11-receive`. `bin/agng-sector11-forced-command.sh`
   is the environment-driven reference version, not the preferred installed form.
5. Use Tailscale only as fallback; grants should allow the two relay identities
   to reach only TCP/22. Verify `tailscale status`/`tailscale ping` reports a
   direct link when performance matters.

Do not expose Redis, an AEN database, Agentastic sockets, or a general shell.
Do not weaken SIP or install DTrace/EndpointSecurity hooks for this sector.

## Phase 3 — endpoint keys and trust

Generate only the six root-pair keys first—three Mini and three Air:

```sh
node src/cli.mjs keygen MINI/A0 --topology bound-topology.json --runtime "$AGNG_SECTOR11_RUNTIME"
```

Repeat for Mini/A0,C0,G0 and Air/A0,C0,G0 on their owning hosts. Exchange only
`public.json`; never transfer `private.pem`. Assemble the same root trust
registry on both hosts:

```sh
node src/cli.mjs trust-build --topology bound-topology.json --runtime "$AGNG_SECTOR11_RUNTIME" --output trust-roots.json
```

The Air public records must be staged into the Mini runtime (and vice versa)
under their endpoint directories before building. Protect the runtime as
`0700`; private keys as `0600`.

Publish and approve the exact draft trust-registry digest through the existing
AEN, then materialize the proof-bound registry:

```sh
node src/cli.mjs trust-admit trust-roots.draft.json --topology bound-topology.json \
  --publication-id ACTUAL_AEN_PUBLICATION_ID \
  --publication-sha256 ACTUAL_AEN_PUBLICATION_SHA256 \
  --output trust-roots.admitted.json
```

## Phase 4 — canonical AEN adoption

C0 publishes the exact package manifest, bound topology digest, root trust
registry digest, Owner authorization digest, and activation plan. A0 audits all
authority negatives and host proofs. G0 verifies install paths, SSH restrictions,
launchd definitions, and rollback. Each Mini root signs the same activation
record only after the existing AEN reports current epoch/fence and adoption.

Use `activation-init` to freeze the AEN publication and Owner authorization
digests, have `MINI/A0`, `MINI/C0`, and `MINI/G0` each run `activation-sign`
against the same unsigned digest, then use `activation-assemble`. The assembler
requires all three admitted endpoint keys and rejects any mixed unsigned digest.

The relay signature is not the AEN signature. The activation record must point
to the real AEN publication and be verified locally by each root.

## Phase 5 — roots-first PEACH launch

1. Install launchd watchers on both hosts with `ROOTS_ONLY` activation.
2. Send the signed adoption capsule to `AIR/A0`, `AIR/C0`, and `AIR/G0` through
   their exact Mini counterparts.
3. Keep existing Agentastic sessions; inject the fixed pointer once.
4. Require each Air root mirror to return its host-qualified identity, role-map
   digest, terminal UUID, package manifest digest, and no-authority assertions.
5. Complete the local Mini PEACH receipt and round-trip it to Air.
6. Run the three-domain round-trip and outage tests in
   `docs/REAL_WORLD_ACCEPTANCE.md`.

## Phase 6 — children

Only after the root phase is GREEN:

1. adopt the six exact children and their candidate-publication boundary in AEN;
2. generate and exchange the remaining twelve endpoint public keys;
3. build an all-18 trust registry with `trust-build --all`;
4. issue an `ALL_ENDPOINTS` activation record;
5. activate pairs one at a time, then run all-lane concurrency tests.

If the current AEN does not support child publication, child compute may still
run, but publishing remains parked at the exact Mini counterpart until the
successor contract is adopted.
