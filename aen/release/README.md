# AEN A2/D1A release-build lane

This directory specifies the first executable-build boundary for the repository-native,
CometBFT-only D1A bootstrap. It does not start a node, generate a validator key, open a socket,
activate `local_devnet`, or authorize any transaction, signing client, provider call, public
network, or external value.

The current contract state is `SPECIFIED_NOT_EXECUTED`. The frozen source candidate covers the
three-binary release, scanner, point-of-use A2, inherited-supervisor, provisioner, and process-probe
boundaries, but the complete candidate gate, clean release commit, authoritative build/scanner
execution, and runtime evidence remain pending. Everything remains prelaunch, non-activated, and
non-authoritative. No statement in this document says that either authoritative build, a production
scanner, runtime preparation, `aend`, or a live audit has run. Until all inputs and evidence below
exist and a higher-level A2 attestation verifies them, the only accurate release status is
evidence-pending and runtime-disabled.

## Host-correct composition

D1A is a native process on the owner Apple-silicon Mac. This is a security boundary, not a
packaging preference: a Linux container's `127.0.0.1` is the container namespace, while publishing
that listener to macOS would add a port-forwarding boundary and could weaken literal loopback
claims. A container uid would also conflict with the owner-only host runtime root.

The authoritative artifact set is therefore three native Darwin/arm64 Mach-O executables: the
`aend` node and the owner-local `aen-process-probe` and `aen-provision` lifecycle helpers:

- builder platform: `linux/arm64/v8` inside Docker Desktop;
- runtime platform: `darwin/arm64` on the owner Mac;
- builder: Go 1.25.12 on Alpine 3.24 at exact platform manifest
  `sha256:6779780b49fee40ea72c8f30bb17e6f35c410129940be57ca3cba0efb1c4c777`;
- BuildKit executor: linux/arm64 manifest
  `docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783`;
- Dockerfile frontend: `docker/dockerfile:1` at
  `sha256:87999aa3d42bdc6bea60565083ee17e86d1f3339802f543c0d03998580f9cb89`;
- entrypoint packages and binaries: `./cmd/aend` → `aend`, `./cmd/aen-process-probe` →
  `aen-process-probe`, and `./cmd/aen-provision` → `aen-provision`;
- compilation: `GOOS=darwin`, `GOARCH=arm64`, `CGO_ENABLED=0`, `GOTOOLCHAIN=local`.

There is no authoritative Linux runtime image, shell, package manager, CA bundle, container user,
or container state directory in this contract. The final `scratch` Dockerfile stage is only a
`type=local` artifact carrier. The later Cosmos SDK/EVM D1 target is a different CGO-enabled
composition and cannot reuse this evidence as proof of its closure.

The release source does not hardcode the Mac's current numeric uid. Runtime ownership policy is
`SAME_AS_EFFECTIVE_OWNER_AT_ACTIVATION`; the later activation lane must observe and bind the actual
effective owner and owner-only runtime-root permissions at its point of use.

The release facts above derive from the official Go image identity already pinned in A1 and the
official CometBFT v1.0.1 module selected by the node source. See:

- <https://go.dev/doc/devel/release>
- <https://github.com/docker-library/official-images>
- <https://github.com/cometbft/cometbft/releases/tag/v1.0.1>

These references do not themselves prove the local build, dependency reachability, license
closure, or absence of vulnerabilities.

## Fail-closed source gate

`Dockerfile.d1a` cannot reach dependency acquisition unless all three lock inputs exist:

- `aen/node/go.mod`;
- `aen/node/go.sum`;
- `aen/node/source-lock.v1.json`.

It cannot reach compilation unless the caller also supplies exact lowercase source commit, source
tree, and source-set SHA-256 build arguments. The compile stage validates their lengths/alphabet,
requires the exact `AEN_BUILDER_PLATFORM=linux/arm64/v8`, and requires the recognized BuildKit
`SOURCE_DATE_EPOCH=0` argument. The canonical context-archive SHA-256 is also a mandatory build
argument and compile-binding field. There are no source-binding fallback values. Before compiling
the copied stdlib-only source verifier, the dependency stage compares its bytes to the pinned
`RELEASE_VERIFIER_SHA256` argument with `sha256sum`.

The source lock inventories every regular file beneath `aen/node` except itself, in canonical path
order. Symlinks, hardlinks, special files, missing files, extra files, a non-native Go module, a
chain framework other than CometBFT v1.0.1 with its `cometbft/api` v1.0.0 split module, a direct
support module other than the exact peer-credential dependency `golang.org/x/sys` v0.46.0, a drift
from the reviewed indirect remediation selections (`golang.org/x/crypto` v0.53.0,
`golang.org/x/net` v0.55.0, and `google.golang.org/grpc` v1.79.3), or a reference to Cosmos SDK,
Cosmos EVM, either go-ethereum lineage, IBC, libp2p, Pion, or QUIC fails verification. Its source-set
digest is SHA-256 over UTF-8 `JSON.stringify(files)` with each object ordered as `path`, `bytes`,
`sha256` and no newline.

Run the read-only gates from the repository root:

```sh
node aen/release/scripts/verify-static.mjs
node aen/release/scripts/verify-source-lock.mjs "$PWD"
pnpm aen:release:test:portable
```

The source-lock command deliberately exits with code 2 and `AEN_A2_NODE_INPUT_MISSING` while the node or
source lock is absent. For a release candidate it also requires the complete `aen/node` and
`aen/release` trees to be clean, tracked, and committed, then emits a redacted source-binding JSON
object. It reads no credential and makes no network call.

The clean-source gate does not trust object names returned by Git. It hashes the raw commit, every
traversed tree, and every `aen/node`/`aen/release` blob with Git's native SHA-1 object framing,
parses tree entries independently, and requires the complete stage-0 index mode/blob/path mapping
to equal that verified HEAD closure. Replacement refs, grafts, non-stage-0 entries, index flags,
and worktree drift fail closed.

After a clean release commit exists, atomically generate its plan and materialize the two closed
contexts into one fresh owner-local path outside the repository and every synchronized folder:

```sh
umask 077
node aen/release/scripts/prepare-builds.mjs \
  "$PWD" /private/tmp/agng-aen-d1a-builds
```

`prepare-builds.mjs` accepts exactly the repository and fresh output roots. It derives the
canonical plan and immediately passes that in-memory object to the materializer; callers cannot
substitute a redirected or stale intermediate plan. Planning refuses repository/synchronized
output roots or any nonempty output directory and emits exact argument arrays for two separate
BuildKit builders. Materialization revalidates the entire canonical plan, source binding, release
policy, and output topology before and after copying. It creates only `context-a` and `context-b`,
each containing the closed `aen/node` inventory, the five allowlisted release inputs, and a
generated `Dockerfile.d1a.bound` whose bytes exactly equal the active Dockerfile. That binding copy
avoids depending on Docker's special treatment of the active Dockerfile while still proving the
exact Dockerfile digest inside the build. The repository root, `.git`, local environment files,
credentials, and unrelated source are never a Docker build context. The output root's canonical
`build-plan.v1.json` and `build-contexts.v1.json` bind the plan and relative context inventories;
they contain no credential value and grant no activation authority.

Treat every `builderPreflightArgv`, `nodePreflightArgv`, `createArgv`, `bootstrapArgv`,
`inventoryArgv`, `nodeInspectArgv`, `buildArgv`, and `removeArgv` as an argument array. An executor
must call the program directly with those arguments and the plan's exact Buildx metadata
environment; it must never join the array into a shell command. Buildx 0.35 bootstrap is exactly
`buildx inspect <builder> --bootstrap`; it does not use the unsupported `inspect --format` pairing.
The following `buildx ls --format '{{json .}}'` output is parsed as JSON lines. Identical repeated
target projections may be folded, but any stable disagreement fails closed. The closed projection
binds the `docker-container` driver, exact digest-pinned `DriverOpts.image`, node name and endpoint,
running status, BuildKit `v0.31.2`, the observed allowlisted and duplicate-free sorted platform set,
and exactly `--allow-insecure-entitlement=network.host`. The materializer does not execute Docker,
create a builder, compile, start a binary, or grant activation authority.

Only after the clean commit, plan, and context receipt are all independently reviewed, execute the
two builds with:

```sh
node aen/release/scripts/execute-builds.mjs \
  /private/tmp/agng-aen-d1a-builds/build-plan.v1.json "$PWD"
```

The executor revalidates the canonical plan and contexts around each action, invokes Docker
directly without a shell, creates one fresh BuildKit container builder per lane, disables shared
cache, verifies the exact exported-file inventory, and removes each builder. It passes only an
allowlisted Docker environment; unrelated process environment variables are not forwarded. It
first records and later re-verifies the exact Docker 29.6.1 and Buildx 0.35.0-desktop.2 executable
hashes plus the digest-pinned BuildKit image. Every builder command explicitly selects the local
`desktop-linux` Docker context; `DOCKER_HOST`, `DOCKER_CONTEXT`, TLS, credential, and Buildx config
overrides are not forwarded. The Docker socket receipt includes device, inode, and change-time
identity. Before and after each planned invocation, the executor compares that socket identity,
the private client/plugin bytes and versions, and the closed local server projection. After create,
it bootstraps and records a closed Buildx node projection, then separately binds the builder
container's immutable image ID and exact configured BuildKit digest. Docker 29.6.1 does not accept
`--type` for `docker container inspect`, so the closed node-inspection argument array selects the
container subcommand and exact node name without that unsupported flag. Every post-create failure
enters cleanup, but removal occurs only after the complete builder projection and container identity
are independently re-proven; builder and container absence are then checked again. An incomplete
execution preserves the owner-private `host-runtime` directory for bounded diagnosis and recovery;
that directory is removed only after a complete two-build receipt. Preserving it grants no build or
activation authority. The executor does not execute `aend` and its result remains
`TWO_BUILDS_COMPLETED_EVIDENCE_NOT_YET_CLOSED` with `activationAuthority: NONE`.
The same deterministic result is written as `two-build-execution.v1.json` for the closed evidence
inventory; an interrupted or partial run cannot emit that completion receipt.
Only after both verified lanes complete, the executor also derives and exclusively writes
`source-binding.v1.json`, `build-a.v1.json`, `build-b.v1.json`, and
`binary-comparison.v1.json`. These records are computed from the canonical plan, exact context
receipt, and verified lane inventories; they accept no caller-supplied digest or status. A mismatch
in any comparison field prevents `BYTE_IDENTICAL`, leaves the execution claim fail-closed, and
grants no activation authority.
The executor fsyncs every generated receipt and the containing directories around claim removal.
It publishes `two-build-execution.v1.json` only after cleanup has succeeded and the execution claim
is durably absent. Scanner capture and evidence materialization independently reject any output root
that still has that claim, even if a stale or hostile completion receipt is present.

### Second exact build attempt: preserved fail-closed evidence

The second exact execution attempt used committed source
`55cc282d79c058d67886d4bdb21f099cfc05cb42`, builder run ID
`cf6144588a738d3a8ac83774175d2c4b`, and plan SHA-256
`ce7596eae97243d42abb07f1064f53e15b91e7ddbe504bba03fe81765b394b4f`. Bootstrap created one
temporary lane-A builder and its digest-pinned BuildKit container. The platform projection then
failed closed because the observed inventory included the legitimate `linux/arm/v7` and
`linux/arm/v6` capabilities while the code allowlist omitted them. The planned node-inspection step
was not reached, and no `buildx build`, compilation, binary, scanner, AEN node runtime, key,
genesis, or listener was created or started. Lane B was never created.

Manual containment re-established the exact planned lane-A identity and remaining container
identity. Container `e6df5098675eeb9df92f59b4de16d276d51670a078ebcff9511229b336211c8a`
and both its immutable image identity and configured image matched the pinned BuildKit contract.
The failure finalizer had already deleted the attempt-private Buildx record with `host-runtime`;
the exact remaining container was removed manually, and subsequent builder/container inventories
proved absence. Diagnosis also established that the planned `container inspect --type` form is
unsupported. The corrected contract therefore omits `--type` and retains `host-runtime` on
incomplete execution so an interrupted lane remains inspectable without broadening authority.

The failed output root and execution claim are non-authoritative failure evidence. They must not be
reused, repaired in place, or interpreted as a partial successful build. That failed root required
its subsequent retry to use a new committed source identity and a fresh owner-local output root.

### Third exact build attempt: preserved fail-closed provenance evidence

The third two-lane execution attempt used committed source
`cfb17fe1e7c15c6cceea93fb1cd9444dc410c716`, builder run ID
`0d389b22e7cf5a2c6186216a3701d76e`, and plan SHA-256
`54ed2c10090ef5d6fd16bd55631bee732ae9520cb31e71ad3fef7b5b4073f42c`. Lane A
bootstrapped successfully, passed its exact source/module checks, acquired its dependency closure,
and completed the network-disabled compile. Its local export contained the eight expected lane
outputs, including a 42,249,778-byte `aend`, plus a BuildKit-generated `provenance.json` sidecar.
The builder identity remained ownership-proven through cleanup; the builder was removed and its
absence was checked. Lane B never started.

The executor then failed closed before emitting an authoritative lane or two-build receipt because
`provenance.json` was not in the closed export-file allowlist. The exported bytes therefore are not
authoritative build evidence, were not executed, and cannot support a reproducibility, scanner,
runtime, or activation claim. No scanner ran, and no AEN node runtime, validator key, genesis,
listener, finalized block, or activation authority was created. The failed output root, execution
claim, lane-A output, and host-runtime evidence remain owner-private, non-authoritative, and
non-reusable.

Diagnosis established a real Buildx 0.35 provenance split rather than an ignorable extra file: the
local-export sidecar is an in-toto Statement v1 carrying a SLSA v1 predicate, while the separately
captured BuildKit metadata carries a SLSA v0.2 predicate. The corrected contract below parses and
cross-binds both representations to the same lane, invocation, materials, and exported subjects;
it does not delete, ignore, or weaken either provenance surface. A retry requires a clean commit
containing that correction and a fresh owner-local output root.

## Two independent builds

Builds A and B must use distinct BuildKit container builders and distinct fresh local output
directories. They must not import, export, or share cache. Both builds use the same verified source
binding and exactly:

```text
--platform linux/arm64/v8
--build-arg AEN_BUILDER_PLATFORM=linux/arm64/v8
--build-arg SOURCE_DATE_EPOCH=0
--build-arg SOURCE_COMMIT=<verified 40-hex commit>
--build-arg SOURCE_TREE=<verified 40-hex tree>
--build-arg SOURCE_SET_SHA256=<verified 64-hex source-set digest>
--build-arg CONTEXT_ARCHIVE_SHA256=<verified canonical context-archive digest>
--provenance=mode=max,version=v1
--target artifact
--output type=local,dest=<fresh lane directory>
```

The dependency-acquisition stage is the only network-enabled `RUN`; module verification,
package-closure enumeration, and compilation execute under BuildKit `--network=none`, with
`GOPROXY=off`. Compilation uses `-buildmode=exe -buildvcs=false -trimpath -ldflags=-buildid=`. The
recognized `SOURCE_DATE_EPOCH` build argument and deterministic Go flags remove known sources of
drift. They do not establish reproducibility.

Each lane's local export contains exactly 19 files: 18 reproducible payloads plus BuildKit's
required `provenance.json` sidecar. The payloads are the three binaries, one SHA-256 file, one empty
Go build-ID file, one package graph, and one Go version record for each binary, plus the shared
`compile-binding.v1.json`, `go-mod-edit.json`, and `go-modules.json`. The verifier confirms that all
three executables are 64-bit arm64 Mach-O files, every embedded Go build ID is empty, their
metadata says `CGO_ENABLED=0`, `GOARCH=arm64`, and `GOOS=darwin`, and every actual
dependency/package graph has the expected entrypoint and contains only the reviewed module closure
without the forbidden SDK/EVM/geth/IBC/libp2p/Pion/QUIC families.

The metadata-file surface is the pinned BuildKit SLSA v0.2 predicate; the local-export sidecar is
an in-toto Statement v1 carrying SLSA provenance v1. The verifier cross-binds the two complete
representations to the same request, context/session identity, builder, invocation, timestamps,
build graph, and exact five-material multiset: two Dockerfile references, two Go-builder
references, and one canonical context archive. The sidecar's subjects must bijectively name and
hash the eight payload files and must not self-attest. Each raw metadata file and sidecar remains
lane-bound by SHA-256, but their volatile invocation details are excluded from the deterministic
output-set digest and A/B byte comparison. A digest-only material set, deduplicated material list,
unbound sidecar, or unbound output directory is insufficient.

The SHA-256 values, byte lengths, build-ID digests, module graph, package graphs, and Go version
metadata for the exact three-binary set must match before the receipt may say `BYTE_IDENTICAL`. A
missing, extra, or substituted helper, direct build, mutable tag, shared builder/cache, unbound
argument, Linux output, or one successful build is non-authoritative. Do not set
`AGNG_AEN_PROFILE` from these results.

## Scanner preparation and execution

Scanner preparation is a non-executing phase. It must create a fresh owner-only state root, copy
the exact two-build subjects and pinned tool/database/license inputs into a sealed read-only
capsule, construct path-neutral invocation receipts, and then revoke write permission on the
capsule before returning. Preparation does not invoke Syft, OSV, govulncheck, or Gitleaks and does
not produce release evidence.

Execution is a separate claimed phase. It must reverify the source, both build lanes, the capsule,
database trees, tool binaries, invocation receipts, and owner-private scratch topology before and
after each direct, shell-free invocation. Production executes eight exact scanner invocations:
Syft and govulncheck once for each of the three binaries, OSV against the module closure, and
Gitleaks against the source bundle. All eight raw stdout byte streams remain only beneath the
owner-private scanner state; exact local capsule and scratch paths are private execution facts.
Committed evidence may contain only the raw status/byte-count/SHA-256 identities, path-neutral
receipts, the canonical node-binary SBOM, the nonactivating helper SBOM/advisory composite, reviewed
license closure, security projection, and aggregate closed-scanner projection. The evidence
verifier reloads the private raw bytes and rederives those public projections rather than trusting
exported JSON. No preparation or execution described here has occurred for the current release
candidate.

The production scanner wrapper accepts one closed JSON command file whose values are canonical
absolute paths only. Preparation and execution use separately reviewed command files:

`prepare-command.v1.json` is exactly:

```json
{
  "schemaVersion": 1,
  "kind": "agng.aen.d1a.production-scanner-command.v1",
  "action": "prepare",
  "options": {
    "repository": "/absolute/path/to/exact-clean-release-checkout",
    "buildOutputRoot": "/private/tmp/agng-aen-d1a-builds",
    "scannerStateRoot": "/private/tmp/agng-aen-scanner-parent/preparation",
    "osvGoArchivePath": "/private/tmp/agng-aen-inputs/osv-go-all.zip",
    "osvAlpineArchivePath": "/private/tmp/agng-aen-inputs/osv-alpine-all.zip",
    "goVulndbArchivePath": "/private/tmp/agng-aen-inputs/go-vulndb.zip",
    "goVulndbStoreRoot": "/private/tmp/agng-aen-inputs/go-vulndb-store",
    "licenseModuleCacheRoot": "/private/tmp/agng-aen-inputs/go-module-cache",
    "stdlibLicensePath": "/private/tmp/agng-aen-inputs/go/LICENSE",
    "stdlibPatentsPath": "/private/tmp/agng-aen-inputs/go/PATENTS"
  }
}
```

`execute-command.v1.json` is exactly:

```json
{
  "schemaVersion": 1,
  "kind": "agng.aen.d1a.production-scanner-command.v1",
  "action": "execute",
  "options": {
    "repository": "/absolute/path/to/exact-clean-release-checkout",
    "buildOutputRoot": "/private/tmp/agng-aen-d1a-builds",
    "scannerStateRoot": "/private/tmp/agng-aen-scanner-parent/execution",
    "readOnlyCapsuleRoot": "/private/tmp/agng-aen-scanner-mount"
  }
}
```

Preparation and execution state roots must be distinct owner-owned `0700` siblings. Preparation
does not authorize mounting its mutable directory directly. Create a sealed UDRO APFS image from
the prepared capsule and mount that image through the path-only wrapper. The three command files
have these exact bodies (the create action has two options; mount and unmount each have three):

```json
{
  "schemaVersion": 1,
  "kind": "agng.aen.d1a.scanner-capsule-mount-command.v1",
  "action": "create",
  "options": {
    "preparationStateRoot": "/private/tmp/agng-aen-scanner-parent/preparation",
    "imagePath": "/private/tmp/agng-aen-scanner-image-parent/capsule.dmg"
  }
}
```

```json
{
  "schemaVersion": 1,
  "kind": "agng.aen.d1a.scanner-capsule-mount-command.v1",
  "action": "mount",
  "options": {
    "preparationStateRoot": "/private/tmp/agng-aen-scanner-parent/preparation",
    "imagePath": "/private/tmp/agng-aen-scanner-image-parent/capsule.dmg",
    "mountRoot": "/private/tmp/agng-aen-scanner-mount"
  }
}
```

```json
{
  "schemaVersion": 1,
  "kind": "agng.aen.d1a.scanner-capsule-mount-command.v1",
  "action": "unmount",
  "options": {
    "preparationStateRoot": "/private/tmp/agng-aen-scanner-parent/preparation",
    "imagePath": "/private/tmp/agng-aen-scanner-image-parent/capsule.dmg",
    "mountRoot": "/private/tmp/agng-aen-scanner-mount"
  }
}
```

Run the shared-capsule sequence in binary prepare → create → mount → binary execute → builder
prepare → binary unmount order. Builder preparation must copy and verify its inputs while the
source scanner capsule is still mounted:

```sh
node aen/release/scripts/run-production-scanners.mjs \
  /private/tmp/agng-aen-scanner-parent/prepare-command.v1.json
node aen/release/scripts/run-scanner-capsule-mount.mjs \
  /private/tmp/agng-aen-scanner-parent/create-image-command.v1.json
node aen/release/scripts/run-scanner-capsule-mount.mjs \
  /private/tmp/agng-aen-scanner-parent/mount-image-command.v1.json
node aen/release/scripts/run-production-scanners.mjs \
  /private/tmp/agng-aen-scanner-parent/execute-command.v1.json
node aen/release/scripts/builder-image-scanner-lane.mjs prepare \
  /absolute/path/to/exact-clean-release-checkout \
  /private/tmp/agng-aen-d1a-builds \
  /private/tmp/agng-aen-builder-scanner-parent/preparation \
  /private/tmp/agng-aen-scanner-mount \
  /private/tmp/agng-aen-inputs/builder-image.tar \
  /private/tmp/agng-aen-inputs/builder-image-raw-manifest.json
node aen/release/scripts/run-scanner-capsule-mount.mjs \
  /private/tmp/agng-aen-scanner-parent/unmount-image-command.v1.json
```

The image wrapper invokes only `/usr/bin/hdiutil` with fixed argument arrays and `shell: false`.
Image creation writes an exclusive fail-closed claim, creates an APFS UDRO image, fsyncs and hashes
the image, binds it to the preparation receipt and complete capsule inventory, fsyncs the receipt
and parent directory, and only then removes the claim. Mode normalization, fsync, and hashing use
the same no-follow image descriptor, so a pathname substitution cannot redirect `chmod`. Mounting
requests `-readonly`, owners
enabled, and a dedicated owner-only empty mount point. Because `hdiutil attach` has no supported
`-mountOptions` flag, the wrapper never pretends to set one: it accepts the mount only if the actual
mount table independently reports `read-only`, `nodev`, and `nosuid`. The complete mounted inventory
and capsule receipt must also match preparation. The scanner coordinator repeats that mount and
inventory proof during execution.
A failed verification is detached; a power interruption can leave a harmless read-only mount or an
image-creation claim, but neither grants scanner or activation authority. Never delete an
interrupted claim merely to reuse its image; inspect it and create a fresh image path.

After read-only capsule execution succeeds, archive the original preparation tree and the exact
private scanner results into one fresh completed state root on that same filesystem:

```sh
node aen/release/scripts/finalize-scanner-state.mjs \
  /private/tmp/agng-aen-scanner-parent/preparation \
  /private/tmp/agng-aen-scanner-parent/execution \
  /private/tmp/agng-aen-scanner-parent/completed
```

This operation uses an exclusive claim and same-filesystem renames, never copies. It binds the
preparation receipt and sealed capsule inventory to `scanner-execution.v1.json`, moves
`scanner-results` beneath the completed root, verifies both open directory identities before and
after publication, and emits `completed-scanner-state.v1.json`. An interruption leaves the claim
and pending state fail-closed for manual inspection; it never grants evidence or activation
authority. File and directory fsync barriers make the claim, both rename transitions, completion
receipt, final publication, and claim removal durable in their required order.

## Builder-image scanner preparation and execution

The pinned Go builder is a second security subject; the `aend` binary scan cannot stand in for it.
Builder preparation consumes the completed two-build binding, the exact Linux/arm64 Docker archive
and raw registry-manifest bytes for the provenance-bound builder subject, and the already mounted
read-only production-scanner capsule. It verifies the Docker 29 archive graph, ordered compressed
and uncompressed layers, Go 1.25.12 identity, Alpine 3.24 policy adoption, and the exact
final-filesystem engineering inventory of 35 Go distribution license inputs (67,124 bytes; set
SHA-256 `ae22947fda273c9c469a6b33ffbb68f234f1fc4100595b9b9c8dad5119f42f42`). That
inventory is not a per-binary SPDX expression, legal conclusion, or distribution authorization.

The builder preparation command in the preceding shared-capsule sequence must complete before the
production-scanner capsule is unmounted and its state is finalized. The resulting builder
preparation is self-contained; later builder execution never remounts or depends on the moved
binary-scanner preparation tree.

The builder capsule uses its own APFS UDRO image. Its create command has exactly
`preparationStateRoot` and `imagePath`; mount and unmount add exactly `mountRoot`. Each JSON command
has `schemaVersion: 1`, kind `agng.aen.d1a.builder-image-capsule-mount-command.v1`, the applicable
`create`, `mount`, or `unmount` action, and canonical absolute option paths. Run the live sequence
in this exact order:

```sh
node aen/release/scripts/run-builder-image-capsule-mount.mjs \
  /private/tmp/agng-aen-builder-scanner-parent/create-image-command.v1.json
node aen/release/scripts/run-builder-image-capsule-mount.mjs \
  /private/tmp/agng-aen-builder-scanner-parent/mount-image-command.v1.json
node aen/release/scripts/builder-image-scanner-lane.mjs execute \
  /absolute/path/to/exact-clean-release-checkout \
  /private/tmp/agng-aen-d1a-builds \
  /private/tmp/agng-aen-builder-scanner-parent/preparation \
  /private/tmp/agng-aen-builder-scanner-parent/execution \
  /private/tmp/agng-aen-builder-scanner-mount
node aen/release/scripts/finalize-builder-image-state.mjs finalize \
  /absolute/path/to/exact-clean-release-checkout \
  /private/tmp/agng-aen-d1a-builds \
  /private/tmp/agng-aen-builder-scanner-parent/preparation \
  /private/tmp/agng-aen-builder-scanner-parent/execution \
  /private/tmp/agng-aen-builder-scanner-parent/completed \
  /private/tmp/agng-aen-builder-scanner-mount
node aen/release/scripts/run-builder-image-capsule-mount.mjs \
  /private/tmp/agng-aen-builder-scanner-parent/unmount-image-command.v1.json
node aen/release/scripts/finalize-builder-image-state.mjs verify \
  /absolute/path/to/exact-clean-release-checkout \
  /private/tmp/agng-aen-d1a-builds \
  /private/tmp/agng-aen-builder-scanner-parent/completed
```

Finalization occurs while the verified mount is present; the last command proves the completed
state again after unmount from only its contained capsule and raw bytes. Syft and OSV execute with
network denied, no ambient environment, exact pinned tools/databases, bounded output, and empty
stderr. Their two raw outputs remain private. Only the nine reviewed builder acquisition, SBOM,
engineering-license, advisory, invocation, capsule, execution, and aggregate projections may
enter release evidence. The final status remains nonactivating and makes no global zero-advisory
claim.

## Required evidence

The closed inventory is defined by
[`contracts/d1a-release-contract.v1.json`](contracts/d1a-release-contract.v1.json). It requires:

1. clean commit/tree/source-set, source-lock, Dockerfile, release-contract, `go.mod`, and `go.sum`
   bindings;
2. exact A/B closed-context inventories plus separate builder identities, 18 reproducible
   payloads, and the cross-bound v0.2 metadata/v1 sidecar for each lane;
3. byte-identical three-binary-set comparison evidence;
4. the canonical node-binary SPDX 2.3 SBOM and the nonactivating helper-binary SBOM/advisory
   composite, each rederived from its exact owner-private scanner output;
5. the owner-local engineering license inventory and its explicit non-legal, non-distribution
   boundary;
6. the pinned advisory and compiled-reachability projection, including the selected-module advisory
   and the exact absence of its affected packages from the compiled graph;
7. the zero-finding secret-scan projection over the exact committed source bundle;
8. path-neutral binary-scanner capsule, invocation, database, license, execution, and
   closed-evidence receipts that bind the private raw-output identities without exporting the raw
   bytes;
9. the exact builder-image acquisition, archive-derived SBOM, 35-input engineering license
   inventory, bounded Alpine/Go advisory closure, capsule, invocations, execution, and closed
   evidence, all rederived from its separate private state;
10. one cross-domain release-security closure that binds the binary and builder subjects, policies,
    databases, positive projections, and nonclaim boundaries; and
11. one canonically sorted manifest covering every other regular file in the evidence directory.

Run it with the exact clean release checkout, authoritative build root, completed owner-private
binary-scanner state, and completed owner-private builder-scanner state. The evidence verifier
independently recomputes the source binding, reloads both sets of private raw scanner bytes,
rederives every exportable projection and their cross-domain closure, and rejects symlinks,
hardlinks, special files, extra or missing files, digest drift, mixed runs, shared builders, a
non-executable or non-Darwin/arm64 Mach-O, a nonempty Go build ID, forbidden compiled families,
unreviewed license observations, compiled affected packages, scanner/database drift, and secret
findings:

Materialize and verify the exact positive-only inventory into a fresh owner-private destination
whose parent is `0700` and outside synchronized storage:

```sh
node aen/release/scripts/materialize-evidence.mjs \
  /absolute/path/to/exact-clean-release-checkout \
  /private/tmp/agng-aen-d1a-builds \
  /private/tmp/agng-aen-scanner-parent/completed \
  /private/tmp/agng-aen-builder-scanner-parent/completed \
  /private/tmp/agng-aen-evidence-parent/d1a-release-evidence
```

The materializer reads the mandatory contract allowlist, keeps source descriptors open while it
copies only reviewed scanner projections and exact build artifacts, excludes all eight raw binary
scanner outputs, creates the canonically sorted self-excluding manifest, and checks that exact pending
inventory before atomic publication. It then fsyncs the files and directory transitions, proves the
build and scanner claims are absent, removes and fsyncs its own publication claim, and only then
runs the full `verify-evidence.mjs` semantic verifier. The verifier itself rejects a pending path or
any sibling publication/finalization claim before and after its checks. The production CLI accepts
paths only and exposes no callback, shell, scanner, provider, runtime, or activation surface. The
original published-directory descriptor remains open through semantic verification; full directory
stat and the verifier-captured complete inventory digest must still match before success returns.

For a later independent recheck, run:

```sh
node aen/release/scripts/verify-evidence.mjs \
  /absolute/path/to/d1a-release-evidence \
  /absolute/path/to/exact-clean-release-checkout \
  /private/tmp/agng-aen-d1a-builds \
  /absolute/path/to/completed-owner-private-binary-scanner-state \
  /absolute/path/to/completed-owner-private-builder-scanner-state
```

Raw per-binary Syft and govulncheck output, raw module-level OSV output, raw source-level Gitleaks
output, and raw builder Syft and OSV output remain only in their respective owner-private scanner
states. They must never be copied into committed evidence because raw scanner output can contain
exact local paths. The committed execution receipts record only each raw file's status, byte
length, and SHA-256; the verifier requires the private bytes and recomputes the canonical node
SBOM, helper SBOM/advisory composite, license, security, and closed-scanner documents before
accepting those identities. This remains a bounded claim over the pinned tools, databases, and
subjects, never a claim of zero risk, legal advice, or distribution authorization.

Portable release checks run in Ubuntu CI and `pnpm test:all` through
`pnpm aen:release:test:portable`. The pinned Docker Desktop/Homebrew paths, owner socket, and
clean-checkout integration are deliberately separate and explicit:

```sh
pnpm aen:release:test:owner-mac
```

That integration command is for the reviewed Apple-silicon owner station only; CI never treats its
absence as portable release evidence.

Even a fully closed release-evidence directory has `activationAuthority: NONE`. The higher-level A2
attestation must separately bind resolved genesis, exact transaction-rejection behavior, literal
numeric loopback socket inventory, owner-only host runtime-root protections, validator/recovery
evidence, and runtime secret scan before D1A can be labeled deployed. Full transactional D1
requires its own fee/burn, SDK/EVM/CGO, wallet, and state-transition evidence.

At activation, the capsule's runtime root must be a real canonical absolute owner-only path outside
the repository and synchronized storage. For runtime root `<R>`, the mutable CometBFT locations are
exactly `<R>/data`, `<R>/config/addrbook.json`, and `<R>/data/cs.wal/wal`; the genesis, node-key,
validator-key, and signing-state files are fixed at their standard absolute `<R>/config/...` and
`<R>/data/priv_validator_state.json` locations. Startup verifies the retained root/subdirectory
identities and immutable input bytes; after start a 100 ms monitor repeats those checks and stops
the node on drift. The mutable signing-state body is excluded from the immutable set because it is
atomically replaced by the signer. Effective-uid equality for the private directories, inherited
descriptors, and Unix peer is an honest same-owner trust boundary, not isolation from another
process already running as that owner.
