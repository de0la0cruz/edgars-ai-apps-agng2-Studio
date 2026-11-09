# macOS installation and activation

## Fixed sequence

### Wave 0 — immutable package audit

All three roots verify `MANIFEST.sha256`, run the test suite, and read the
package. C0 checks AEN/source compatibility, A0 performs the adversarial audit,
and G0 checks the Mac/Agentastic/Redis surfaces. No install occurs.

### Wave 1 — authenticated AEN admission

G0 submits `machine/aen-install-work-package.json`. The workflow remains a
proposal until the Owner approves it in the existing AEN Owner surface. G0 then
claims the exact READY install tasks, accepts returned custody tokens, records
the actual fences, and starts them. C0 and A0 never share those write tokens.

### Wave 2 — factual prerequisites

From the package directory, G0 runs:

```sh
node src/cli.mjs doctor --config config/host-bound.v1.0.json \
  --output "$PWD/doctor-result.json"
```

The doctor must prove:

- macOS 14 or later and Node 22.13 or later;
- exact worktree realpath;
- one uniquely resolvable live Agentastic instance containing all three exact
  terminal IDs on the exact worktree (unrelated live instances may coexist);
- `dev capabilities` and all three exact live terminal IDs;
- current endpoint/worktree bindings;
- installed `redis-server` and `redis-cli` from an allowlisted path;
- peer ports free and no existing conflicting runtime.

If Redis is absent, G0 returns `REDIS_PREREQUISITE_UNAVAILABLE`. With the exact
Owner/AEN install task active, G0 may install Redis using the current official
macOS method:

```sh
brew tap redis/redis
brew install --cask redis
```

Do not remove or replace an existing Redis installation automatically. If one
exists, inspect its version and paths and request an Owner route decision.

### Wave 3 — local materialization

G0 produces an install-authority capsule from current AEN readback and runs:

```sh
node src/cli.mjs install \
  --config config/host-bound.v1.0.json \
  --authority /absolute/path/to/sector9-install-authorization.json
```

The installer:

1. reverifies the package manifest;
2. builds a private sibling staging directory on the runtime filesystem;
3. copies the package into that stage, reverifies the complete file set and
   every digest, and makes the sealed copy read-only;
4. creates the Redis data/socket/spool/CAS/telemetry directories in the stage;
5. generates three Ed25519 peer keys and a public trust registry;
6. binds the canonical Node and Redis binary paths and digests;
7. writes the Redis configuration and install receipt into the stage;
8. after exact predecessor verification, atomically preserves the whole
   installed v1.0.2 runtime in a digest-bound sibling rollback path and renames
   the complete stage to the final runtime path;
9. publishes four inactive LaunchAgent files with guarded exact-predecessor
   replacement semantics, rolling the runtime and plist bytes back on failure;
10. does **not** start services.

An exact replay with the same current one-shot install authorization verifies
the sealed runtime and may finish only missing byte-identical LaunchAgent
files. A runtime without a valid receipt, a changed binary, or any conflicting
plist stops at `INSTALL_RUNTIME_WITHOUT_VALID_RECEIPT_REQUIRES_RECOVERY` or a
typed collision; it is never repaired by guessing.

### Wave 4 — activation

After A0/C0 verify the install receipt, G0 runs under the activation task:

```sh
node src/cli.mjs activate \
  --config config/host-bound.v1.0.json \
  --authority /absolute/path/to/sector9-activation-authorization.json
```

Activation uses `launchctl bootstrap gui/$(id -u)` on the generated Redis and
peer plists, then performs health checks. Existing services are not overwritten;
`RUNTIME_ALREADY_EXISTS` or a label collision stops the wave.

### Wave 5 — mandatory pre-lease health

After C0 and A0 independently verify the installed bytes and rollback lineage,
G0 creates a fresh authenticated AEN-status evidence file through the admitted
bridge and runs:

```sh
node src/cli.mjs pre-lease-health \
  --config config/host-bound.v1.0.json \
  --aen-status /absolute/private/path/fresh-aen-status.json \
  --output /absolute/private/path/pre-lease-health.json
```

The command fails closed unless the ledger and triad are GREEN, the same exact
C0/A0/G0 endpoints are all present in one live Agentastic instance, Redis,
three peers and four LaunchAgents match, rollback lineage is intact, no runtime
lease exists, and PEACH remains fallback. C0 and A0 exact-byte receipts must
close the health task. The receipt is valid for at most five minutes and does
not itself authorize a lease.

### Wave 6 — finite runtime leases, six-edge smoke, and recovery

Each root installs its current lease containing at most 30 unique one-shot
invocation permits and supplies `--health /absolute/private/path/pre-lease-health.json`.
Absent, stale or mismatched health bytes fail before the lease write. Each root
then publishes its own receive-task AEN binding into the
ceremony directory. For each origin, prepare and dispatch its two edges:

```sh
node src/cli.mjs prepare-smoke --root C0 \
  --aen-directory /absolute/path/to/current-receive-bindings \
  --l0 /absolute/path/to/C0-L0.json --l1 /absolute/path/to/C0-L1.json \
  --directory /absolute/path/to/six-edge-envelopes
node src/cli.mjs smoke --root C0 \
  --directory /absolute/path/to/six-edge-envelopes
```

Repeat for A0 and G0. The six edges are C0→A0, C0→G0, A0→C0, A0→G0,
G0→C0, and G0→A0. Each edge must close both task and signed result-return
paths. Then restart one peer, rebuild task and result streams from the spools,
reject a duplicate and stale epoch/fence, exhaust a test lease without reuse,
and prove `LOCAL_HIGH`/`EXTERNAL` remain held.

### Wave 7 — benchmark and cutover

Run the baseline/candidate benchmark in `docs/BENCHMARK_AND_CUTOVER.md`. A0
validates the receipt, C0 verifies task semantics, and G0 verifies runtime
health. Only after all three receipts match does the Owner approve the local
cutover task. `cutover` changes one runtime preference pointer; it does not
remove MCP or PEACH.

## No chronological shortcut

The newest package does not supersede active authority merely by date. The
dependency order is package proof → AEN admission → host proof → install →
activation → smoke/recovery → measured cutover.
