import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  acquireExecutionClaim,
  assertNoActiveBuildExecutionClaim,
  cleanupCompletedHostRuntime,
  deriveMandatoryBuildEvidence,
  releaseExecutionClaim,
  runWithFreshBuilder,
  verifyBuildxInspect,
  verifyBuilderNameAbsent,
} from "../scripts/execute-builds.mjs";
import { sha256 } from "../scripts/lib.mjs";
import { canonicalBuilderName, newBuilderRunId } from "../scripts/plan-builds.mjs";
import {
  RELEASE_BINARY_NAMES,
  RELEASE_LANE_SUBJECT_OUTPUTS,
} from "../scripts/release-binaries.mjs";

const SOURCE_COMMIT = "a".repeat(40);
const RUN_ID = "1".repeat(32);
const BUILDKIT_IMAGE =
  "docker.io/moby/buildkit@sha256:8393d8a4e7bd4fdc1851afcebe1a83baa7c28453bbcabd535fa7731da375f783";

function digest(character) {
  return character.repeat(64);
}

function mandatoryEvidenceFixture() {
  const source = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.source-binding.v1",
    status: "CLEAN_COMMITTED_SOURCE_BOUND",
    sourceCommit: "a".repeat(40),
    sourceTree: "b".repeat(40),
    sourceSetSha256: digest("1"),
    sourceLockSha256: digest("2"),
    contextArchiveSha256: digest("3"),
    dockerfileSha256: digest("4"),
    releaseContractSha256: digest("5"),
    releaseVerifierSha256: digest("6"),
    scannerPolicySha256: digest("7"),
    goModSha256: digest("8"),
    goSumSha256: digest("9"),
    builderPlatform: "linux/arm64/v8",
    runtimePlatform: "darwin/arm64",
    cgoEnabled: false,
    activationAuthority: "NONE",
  };
  const plan = {
    source,
    builds: [
      { lane: "A", builder: "builder-a" },
      { lane: "B", builder: "builder-b" },
    ],
  };
  const planSha256 = sha256(Buffer.from(`${JSON.stringify(plan, null, 2)}\n`, "utf8"));
  const contexts = {
    sourceCommit: source.sourceCommit,
    sourceTree: source.sourceTree,
    sourceSetSha256: source.sourceSetSha256,
    planSha256,
    contexts: ["A", "B"].map((lane) => ({
      lane,
      contextSetSha256: digest("c"),
      archiveSha256: source.contextArchiveSha256,
    })),
  };
  const fileDigests = new Map(
    [...RELEASE_LANE_SUBJECT_OUTPUTS, "provenance.json"].map((name, index) => [
      name,
      digest((index % 10).toString()),
    ]),
  );
  const lane = (id) => ({
    lane: id,
    builder: `builder-${id.toLowerCase()}`,
    files: [...fileDigests].map(([name, fileSha256]) => ({
      path: name,
      bytes: RELEASE_BINARY_NAMES.includes(name) ? 42_000_000 + name.length : 10,
      sha256: fileSha256,
    })),
    contextArchiveSha256: source.contextArchiveSha256,
    metadataSha256: digest(id === "A" ? "a" : "b"),
    provenanceSha256: digest(id === "A" ? "d" : "e"),
    provenanceSidecarSha256: fileDigests.get("provenance.json"),
    provenanceMaterialsSha256: digest("f"),
    provenanceSubjectsSha256: digest("1"),
    buildRef: `builder-${id.toLowerCase()}/builder-${id.toLowerCase()}0/${id.toLowerCase().repeat(25)}`,
    createArgvSha256: digest("2"),
    bootstrapArgvSha256: digest("3"),
    inventoryArgvSha256: digest("4"),
    nodeInspectArgvSha256: digest("5"),
    buildArgvSha256: digest("6"),
    removeArgvSha256: digest("7"),
    buildxInspectSha256: digest("8"),
    builderNodeSha256: digest("9"),
    outputSetSha256: digest("a"),
    outputSubjectSha256: digest("b"),
    builderNode: { configuredImage: BUILDKIT_IMAGE },
  });
  const execution = {
    sourceCommit: source.sourceCommit,
    sourceTree: source.sourceTree,
    sourceSetSha256: source.sourceSetSha256,
    planSha256,
    lanes: [lane("A"), lane("B")],
  };
  return { plan, contexts, execution };
}

function jsonLines(values) {
  return Buffer.from(values.length === 0 ? "" : `${values.map(JSON.stringify).join("\n")}\n`);
}

function buildFixture() {
  const builder = canonicalBuilderName(SOURCE_COMMIT, "a", RUN_ID);
  return {
    lane: "A",
    builder,
    builderPreflightArgv: ["verified-docker", "builder-preflight"],
    inventoryArgv: ["verified-docker", "builder-inventory"],
    nodePreflightArgv: ["verified-docker", "node-preflight"],
    createArgv: ["verified-docker", "create"],
    bootstrapArgv: ["verified-docker", "bootstrap"],
    nodeInspectArgv: ["verified-docker", "node-inspect"],
    removeArgv: ["verified-docker", "remove"],
  };
}

function buildxRow(build, overrides = {}) {
  return {
    Current: overrides.current ?? false,
    Driver: overrides.driver ?? "docker-container",
    Dynamic: overrides.dynamic ?? false,
    LastActivity: overrides.lastActivity ?? "2026-07-20T00:00:00Z",
    Name: overrides.name ?? build.builder,
    Nodes: overrides.nodes ?? [
      {
        DriverOpts: overrides.driverOpts ?? { image: BUILDKIT_IMAGE },
        Endpoint: overrides.endpoint ?? "desktop-linux",
        Flags: overrides.flags ?? ["--allow-insecure-entitlement=network.host"],
        GCPolicy: overrides.gcPolicy ?? [],
        IDs: overrides.ids ?? ["worker-a"],
        Labels: overrides.labels ?? { "org.mobyproject.buildkit.worker.executor": "oci" },
        Name: overrides.nodeName ?? `${build.builder}0`,
        Platforms: overrides.platforms ?? ["linux/arm64/v8"],
        Status: overrides.status ?? "running",
        Version: overrides.buildkit ?? "v0.31.2",
      },
    ],
  };
}

function buildxOutput(build, overrides = {}) {
  return jsonLines(overrides.rows ?? [buildxRow(build, overrides)]);
}

function defaultBuildxRow(name = "default") {
  return {
    Current: name === "default",
    Driver: "docker",
    Dynamic: false,
    LastActivity: "2026-07-20T00:00:00Z",
    Name: name,
    Nodes: [
      {
        Endpoint: name,
        GCPolicy: [],
        IDs: ["default-worker"],
        Labels: { "org.mobyproject.buildkit.worker.executor": "oci" },
        Name: name,
        Platforms: ["linux/arm64"],
        Status: "running",
        Version: "v0.31.2",
      },
    ],
  };
}

function nodeIdentity(build, containerId = "5".repeat(64)) {
  return {
    name: `/buildx_buildkit_${build.builder}0`,
    containerId,
    imageId: BUILDKIT_IMAGE.replace("docker.io/moby/buildkit@", ""),
    configuredImage: BUILDKIT_IMAGE,
  };
}

function nodeOutput(build, containerId) {
  return Buffer.from(JSON.stringify(nodeIdentity(build, containerId)));
}

function harness(build, overrides = {}) {
  const calls = [];
  const callOptions = [];
  let lifecyclePhase = "preflight";
  let removed = false;
  const invoke = (argv, options = {}) => {
    calls.push(argv);
    callOptions.push({ argv, options });
    if (argv === build.builderPreflightArgv) {
      return jsonLines(
        removed ? (overrides.postRemoveBuilderNames ?? []) : (overrides.builderNames ?? []),
      );
    }
    if (argv === build.inventoryArgv) {
      if (lifecyclePhase === "initial-projection") {
        lifecyclePhase = "after-initial-projection";
        return overrides.initialBuildx ?? buildxOutput(build);
      }
      lifecyclePhase = "cleanup";
      return overrides.cleanupBuildx ?? buildxOutput(build);
    }
    if (argv === build.nodePreflightArgv) {
      return jsonLines(
        removed ? (overrides.postRemoveContainers ?? []) : (overrides.containers ?? []),
      );
    }
    if (argv === build.createArgv) {
      if (overrides.createError) throw overrides.createError;
      lifecyclePhase = "bootstrap";
      return Buffer.alloc(0);
    }
    if (argv === build.bootstrapArgv) {
      if (overrides.bootstrapError) {
        lifecyclePhase = "cleanup";
        throw overrides.bootstrapError;
      }
      lifecyclePhase = "initial-projection";
      return Buffer.alloc(0);
    }
    if (argv === build.nodeInspectArgv) {
      if (lifecyclePhase === "after-initial-projection") {
        lifecyclePhase = "after-initial-node";
        if (overrides.initialNodeError) throw overrides.initialNodeError;
        return overrides.initialNode ?? nodeOutput(build);
      }
      lifecyclePhase = "cleanup";
      if (overrides.cleanupNodeError) throw overrides.cleanupNodeError;
      return overrides.cleanupNode ?? nodeOutput(build);
    }
    if (argv === build.removeArgv) {
      if (overrides.removeError) throw overrides.removeError;
      removed = true;
      return Buffer.alloc(0);
    }
    throw new Error(`unexpected mock invocation: ${JSON.stringify(argv)}`);
  };
  return { callOptions, calls, invoke };
}

function called(calls, argv) {
  return calls.some((candidate) => candidate === argv);
}

test("builder run IDs are unique while names remain canonical and plan-bindable", () => {
  const first = newBuilderRunId();
  const second = newBuilderRunId();
  assert.match(first, /^[a-f0-9]{32}$/u);
  assert.match(second, /^[a-f0-9]{32}$/u);
  assert.notEqual(first, second);
  assert.equal(
    canonicalBuilderName(SOURCE_COMMIT, "a", first),
    `agng-aen-d1a-a-${SOURCE_COMMIT.slice(0, 12)}-${first}`,
  );
  assert.notEqual(
    canonicalBuilderName(SOURCE_COMMIT, "a", first),
    canonicalBuilderName(SOURCE_COMMIT, "a", second),
  );
  assert.throws(
    () => canonicalBuilderName(SOURCE_COMMIT, "a", "predictable"),
    /AEN_D1A_BUILD_PLAN_INVALID/u,
  );
});

test("one atomic execution claim serializes mutable host preparation", (t) => {
  const outputRoot = mkdtempSync(path.join(os.tmpdir(), "agng-aen-execution-claim-"));
  t.after(() => rmSync(outputRoot, { force: true, recursive: true }));
  const plan = {
    outputRoot,
    builderRunId: RUN_ID,
    source: {
      sourceCommit: SOURCE_COMMIT,
      sourceTree: "b".repeat(40),
      sourceSetSha256: "c".repeat(64),
    },
  };
  const materializedPlan = Buffer.from("bound plan bytes\n", "utf8");
  const claim = acquireExecutionClaim(plan, materializedPlan);
  assert.equal(existsSync(claim.path), true);
  assert.throws(
    () => assertNoActiveBuildExecutionClaim(outputRoot, "test downstream"),
    /AEN_D1A_BUILD_EXECUTION_ACTIVE/u,
  );
  writeFileSync(path.join(outputRoot, "two-build-execution.v1.json"), "{}\n", { mode: 0o600 });
  assert.throws(
    () => assertNoActiveBuildExecutionClaim(outputRoot, "hostile completion marker"),
    /AEN_D1A_BUILD_EXECUTION_ACTIVE/u,
  );
  assert.throws(
    () => acquireExecutionClaim(plan, materializedPlan),
    /AEN_D1A_EXECUTION_ALREADY_CLAIMED/u,
  );
  releaseExecutionClaim(claim);
  assert.equal(existsSync(claim.path), false);
  assert.doesNotThrow(() => assertNoActiveBuildExecutionClaim(outputRoot, "test downstream"));
  symlinkSync(path.join(outputRoot, "missing-claim-target"), claim.path);
  assert.throws(
    () => assertNoActiveBuildExecutionClaim(outputRoot, "dangling-claim downstream"),
    /AEN_D1A_BUILD_EXECUTION_ACTIVE/u,
  );
});

test("a changed execution claim remains fail-closed for manual recovery", (t) => {
  const outputRoot = mkdtempSync(path.join(os.tmpdir(), "agng-aen-execution-claim-drift-"));
  t.after(() => rmSync(outputRoot, { force: true, recursive: true }));
  const plan = {
    outputRoot,
    builderRunId: RUN_ID,
    source: {
      sourceCommit: SOURCE_COMMIT,
      sourceTree: "b".repeat(40),
      sourceSetSha256: "c".repeat(64),
    },
  };
  const claim = acquireExecutionClaim(plan, Buffer.from("bound plan bytes\n", "utf8"));
  writeFileSync(claim.path, "tampered\n", { mode: 0o600 });
  assert.throws(() => releaseExecutionClaim(claim), /AEN_D1A_EXECUTION_CLAIM_INVALID/u);
  assert.equal(existsSync(claim.path), true);
});

test("private host runtime survives incomplete execution and is removed only after completion", (t) => {
  const outputRoot = mkdtempSync(path.join(os.tmpdir(), "agng-aen-host-runtime-lifecycle-"));
  t.after(() => rmSync(outputRoot, { force: true, recursive: true }));
  const runtimeRoot = path.join(outputRoot, "host-runtime");
  mkdirSync(runtimeRoot);
  writeFileSync(path.join(runtimeRoot, "private-builder-state"), "recovery evidence\n", {
    mode: 0o600,
  });
  const prepared = { paths: { root: runtimeRoot } };

  cleanupCompletedHostRuntime(prepared, false);
  assert.equal(existsSync(runtimeRoot), true);
  assert.equal(existsSync(path.join(runtimeRoot, "private-builder-state")), true);

  cleanupCompletedHostRuntime(prepared, true);
  assert.equal(existsSync(runtimeRoot), false);
});

test("stale builder and container names fail preflight without mutation", async (t) => {
  await t.test("default Docker rows may omit custom-builder options and flags", () => {
    const build = buildFixture();
    const defaultRow = defaultBuildxRow();
    const desktopRow = defaultBuildxRow("desktop-linux");
    const { calls, invoke } = harness(build, {
      builderNames: ["default", "desktop-linux"],
      initialBuildx: jsonLines([
        defaultRow,
        defaultRow,
        desktopRow,
        desktopRow,
        buildxRow(build),
        buildxRow(build),
      ]),
    });
    const result = runWithFreshBuilder(build, invoke, () => "built");
    assert.equal(result.value, "built");
    assert.equal(calls.filter((argv) => argv === build.removeArgv).length, 1);
  });

  await t.test("private Buildx inventory collision", () => {
    const build = buildFixture();
    const { calls, invoke } = harness(build, { builderNames: [build.builder] });
    assert.throws(
      () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
      /AEN_D1A_BUILDER_ALREADY_EXISTS/u,
    );
    assert.equal(called(calls, build.createArgv), false);
    assert.equal(called(calls, build.removeArgv), false);
  });

  await t.test("daemon container-name collision", () => {
    const build = buildFixture();
    const stale = {
      name: `buildx_buildkit_${build.builder}0`,
      containerId: "9".repeat(64),
    };
    const { calls, invoke } = harness(build, { containers: [stale] });
    assert.throws(
      () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
      /AEN_D1A_BUILDER_ALREADY_EXISTS/u,
    );
    assert.equal(called(calls, build.createArgv), false);
    assert.equal(called(calls, build.removeArgv), false);
  });
});

test("create failure never grants cleanup authority", () => {
  const build = buildFixture();
  const createError = new Error("hostile create failure");
  const { calls, invoke } = harness(build, { createError });
  assert.throws(
    () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
    createError,
  );
  assert.equal(called(calls, build.bootstrapArgv), false);
  assert.equal(called(calls, build.nodeInspectArgv), false);
  assert.equal(called(calls, build.removeArgv), false);
});

test("bootstrap failure after create probes ownership but preserves for manual recovery", () => {
  const build = buildFixture();
  const bootstrapError = new Error("hostile bootstrap failure after container creation");
  const { calls, invoke } = harness(build, { bootstrapError });
  assert.throws(
    () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
    /AEN_D1A_BUILDER_OWNERSHIP_DRIFT/u,
  );
  assert.equal(calls.filter((argv) => argv === build.inventoryArgv).length, 1);
  assert.equal(called(calls, build.nodeInspectArgv), true);
  assert.equal(called(calls, build.removeArgv), false);
});

test("bootstrap failure never removes an unverified replacement", () => {
  const build = buildFixture();
  const { calls, invoke } = harness(build, {
    bootstrapError: new Error("hostile bootstrap failure"),
    cleanupBuildx: buildxOutput(build, { name: `${build.builder}-replacement` }),
  });
  assert.throws(
    () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
    /AEN_D1A_BUILDER_BOOTSTRAP_INVALID/u,
  );
  assert.equal(called(calls, build.removeArgv), false);
});

test("post-create projection failure probes ownership but preserves for manual recovery", () => {
  const build = buildFixture();
  const { calls, invoke } = harness(build, {
    initialBuildx: buildxOutput(build, { name: `${build.builder}-hostile` }),
  });
  assert.throws(
    () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
    /AEN_D1A_BUILDER_OWNERSHIP_DRIFT/u,
  );
  assert.equal(calls.filter((argv) => argv === build.nodeInspectArgv).length, 1);
  assert.equal(called(calls, build.removeArgv), false);
});

test("post-create node inspection failure probes ownership but preserves for manual recovery", () => {
  const build = buildFixture();
  const nodeError = new Error("hostile initial node inspection failure");
  const { calls, invoke } = harness(build, { initialNodeError: nodeError });
  assert.throws(
    () => runWithFreshBuilder(build, invoke, () => assert.fail("action must not run")),
    /AEN_D1A_BUILDER_OWNERSHIP_DRIFT/u,
  );
  assert.equal(calls.filter((argv) => argv === build.nodeInspectArgv).length, 2);
  assert.equal(called(calls, build.removeArgv), false);
});

test("cleanup fails closed when the owned container identity drifts", () => {
  const build = buildFixture();
  const { calls, invoke } = harness(build, {
    cleanupNode: nodeOutput(build, "7".repeat(64)),
  });
  let actionRan = false;
  assert.throws(
    () =>
      runWithFreshBuilder(build, invoke, () => {
        actionRan = true;
        return "built";
      }),
    /AEN_D1A_BUILDER_OWNERSHIP_DRIFT/u,
  );
  assert.equal(actionRan, true);
  assert.equal(called(calls, build.removeArgv), false);
});

test("cleanup removes only the still-identical builder owned by this lifecycle", () => {
  const build = buildFixture();
  const { callOptions, calls, invoke } = harness(build);
  const result = runWithFreshBuilder(build, invoke, () => "built");
  assert.equal(result.value, "built");
  assert.deepEqual(result.builderNode, nodeIdentity(build));
  assert.equal(calls.filter((argv) => argv === build.removeArgv).length, 1);
  assert.ok(calls.lastIndexOf(build.inventoryArgv) < calls.indexOf(build.removeArgv));
  assert.ok(calls.lastIndexOf(build.nodeInspectArgv) < calls.indexOf(build.removeArgv));
  assert.equal(
    callOptions.every(({ options }) => options.timeoutMs === 120_000),
    true,
  );
});

test("remove failure surfaces without claiming post-removal absence", () => {
  const build = buildFixture();
  const removeError = new Error("hostile remove failure");
  const { calls, invoke } = harness(build, { removeError });
  assert.throws(() => runWithFreshBuilder(build, invoke, () => "built"), removeError);
  assert.equal(calls.filter((argv) => argv === build.removeArgv).length, 1);
  assert.equal(calls.filter((argv) => argv === build.builderPreflightArgv).length, 1);
  assert.equal(calls.filter((argv) => argv === build.nodePreflightArgv).length, 1);
});

test("cleanup proves both builder and container names are absent after removal", async (t) => {
  await t.test("builder remains", () => {
    const build = buildFixture();
    const { calls, invoke } = harness(build, { postRemoveBuilderNames: [build.builder] });
    assert.throws(
      () => runWithFreshBuilder(build, invoke, () => "built"),
      /AEN_D1A_BUILDER_ALREADY_EXISTS/u,
    );
    assert.equal(calls.filter((argv) => argv === build.removeArgv).length, 1);
  });

  await t.test("container remains", () => {
    const build = buildFixture();
    const { calls, invoke } = harness(build, {
      postRemoveContainers: [
        { name: `buildx_buildkit_${build.builder}0`, containerId: "8".repeat(64) },
      ],
    });
    assert.throws(
      () => runWithFreshBuilder(build, invoke, () => "built"),
      /AEN_D1A_BUILDER_ALREADY_EXISTS/u,
    );
    assert.equal(calls.filter((argv) => argv === build.removeArgv).length, 1);
  });
});

test("Buildx JSON-lines inventory folds only duplicate-identical target projections", () => {
  const build = buildFixture();
  const identical = buildxRow(build);
  const sameStableProjection = buildxRow(build, {
    current: true,
    lastActivity: "2026-07-20T01:02:03Z",
  });
  const projection = verifyBuildxInspect(jsonLines([identical, sameStableProjection]), build);
  assert.equal(projection.name, build.builder);
  assert.deepEqual(projection.nodes[0].driverOpts, { image: BUILDKIT_IMAGE });
  assert.deepEqual(projection.nodes[0].flags, ["--allow-insecure-entitlement=network.host"]);

  assert.throws(
    () =>
      verifyBuildxInspect(jsonLines([identical, buildxRow(build, { status: "stopped" })]), build),
    /AEN_D1A_BUILDER_BOOTSTRAP_INVALID/u,
  );
});

test("cleanup permits Current/LastActivity drift but rejects stable projection drift", async (t) => {
  await t.test("dynamic display fields drift", () => {
    const build = buildFixture();
    const { calls, invoke } = harness(build, {
      initialBuildx: buildxOutput(build, {
        current: false,
        lastActivity: "2026-07-20T00:00:00Z",
      }),
      cleanupBuildx: buildxOutput(build, {
        current: true,
        lastActivity: "2026-07-20T01:02:03Z",
      }),
    });
    assert.equal(runWithFreshBuilder(build, invoke, () => "built").value, "built");
    assert.equal(calls.filter((argv) => argv === build.removeArgv).length, 1);
  });

  await t.test("stable status drift", () => {
    const build = buildFixture();
    const { calls, invoke } = harness(build, {
      cleanupBuildx: buildxOutput(build, { status: "stopped" }),
    });
    assert.throws(
      () => runWithFreshBuilder(build, invoke, () => "built"),
      /AEN_D1A_BUILDER_BOOTSTRAP_INVALID/u,
    );
    assert.equal(called(calls, build.removeArgv), false);
  });
});

test("sparse unrelated rows do not mask a target, while any reported row error fails closed", () => {
  const build = buildFixture();
  const target = buildxRow(build);
  assert.equal(
    verifyBuildxInspect(jsonLines([{ Name: "unrelated-sparse-row" }, target]), build).name,
    build.builder,
  );
  assert.equal(verifyBuildxInspect(jsonLines([{ ...target, Err: "" }]), build).name, build.builder);
  assert.throws(
    () =>
      verifyBuildxInspect(
        jsonLines([{ Name: "unrelated-sparse-row", Err: "daemon status unavailable" }, target]),
        build,
      ),
    /AEN_D1A_BUILDER_PREFLIGHT_INVALID/u,
  );
});

test("Buildx projection binds driver option, version, sorted platforms, and exact flags", () => {
  const build = buildFixture();
  const projection = verifyBuildxInspect(
    buildxOutput(build, { platforms: ["linux/arm64/v8", "linux/amd64"] }),
    build,
  );
  assert.deepEqual(projection.nodes[0].platforms, ["linux/amd64", "linux/arm64/v8"]);

  const ownerHostProjection = verifyBuildxInspect(
    buildxOutput(build, {
      platforms: [
        "linux/arm64",
        "linux/amd64",
        "linux/amd64/v2",
        "linux/riscv64",
        "linux/ppc64le",
        "linux/s390x",
        "linux/386",
        "linux/arm/v7",
        "linux/arm/v6",
      ],
    }),
    build,
  );
  assert.deepEqual(ownerHostProjection.nodes[0].platforms, [
    "linux/386",
    "linux/amd64",
    "linux/amd64/v2",
    "linux/arm/v6",
    "linux/arm/v7",
    "linux/arm64",
    "linux/ppc64le",
    "linux/riscv64",
    "linux/s390x",
  ]);

  for (const hostile of [
    { driver: "docker" },
    { dynamic: true },
    { driverOpts: { image: "moby/buildkit:latest" } },
    { buildkit: "v0.31.1" },
    { flags: [] },
    { flags: ["--allow-insecure-entitlement=security.insecure"] },
    { platforms: ["linux/arm64", "linux/arm64"] },
    { platforms: ["linux/arm64/v8-hostile"] },
    { platforms: ["linux/arm/v5", "linux/arm64"] },
    { platforms: ["linux/arm64", "linux/mips64"] },
  ]) {
    assert.throws(
      () => verifyBuildxInspect(buildxOutput(build, hostile), build),
      /AEN_D1A_BUILDER_BOOTSTRAP_INVALID/u,
    );
  }
});

test("preflight rejects malformed inventories instead of assuming absence", () => {
  const build = buildFixture();
  assert.throws(
    () => verifyBuilderNameAbsent(Buffer.from("not-json\n"), Buffer.alloc(0), build),
    /AEN_D1A_BUILDER_PREFLIGHT_INVALID/u,
  );
  assert.throws(
    () =>
      verifyBuilderNameAbsent(
        Buffer.alloc(0),
        jsonLines([{ name: `buildx_buildkit_${build.builder}0`, containerId: "short" }]),
        build,
      ),
    /AEN_D1A_BUILDER_PREFLIGHT_INVALID/u,
  );
});

test("successful two-lane output derives all mandatory build records without authority", () => {
  const fixture = mandatoryEvidenceFixture();
  const evidence = deriveMandatoryBuildEvidence(fixture.plan, fixture.contexts, fixture.execution);
  assert.deepEqual(evidence.sourceBinding, fixture.plan.source);
  assert.equal(evidence.buildA.kind, "agng.aen.d1a.build-record.v1");
  assert.equal(evidence.buildB.buildId, "B");
  assert.equal(evidence.comparison.status, "BYTE_IDENTICAL");
  assert.equal(evidence.comparison.binarySha256, evidence.buildA.binarySha256);
  assert.equal(evidence.comparison.activationAuthority, "NONE");
});

test("mandatory build-record derivation rejects a single-byte lane mismatch", () => {
  const fixture = mandatoryEvidenceFixture();
  fixture.execution.lanes[1].files = fixture.execution.lanes[1].files.map((entry) =>
    entry.path === "aend" ? { ...entry, sha256: digest("f") } : entry,
  );
  assert.throws(
    () => deriveMandatoryBuildEvidence(fixture.plan, fixture.contexts, fixture.execution),
    /AEN_D1A_BUILD_OUTPUT_MISMATCH/u,
  );
});

for (const hostile of [
  {
    name: "missing helper",
    mutate: (files) => files.filter((entry) => entry.path !== "aen-provision"),
    error: /AEN_D1A_BUILD_OUTPUT_INVALID/u,
  },
  {
    name: "extra helper output",
    mutate: (files) => [...files, { path: "aen-provision.backup", bytes: 1, sha256: digest("e") }],
    error: /AEN_D1A_BUILD_OUTPUT_INVALID/u,
  },
  {
    name: "substituted helper",
    mutate: (files) =>
      files.map((entry) =>
        entry.path === "aen-process-probe" ? { ...entry, sha256: digest("e") } : entry,
      ),
    error: /AEN_D1A_BUILD_OUTPUT_MISMATCH/u,
  },
]) {
  test(`mandatory build evidence rejects ${hostile.name}`, () => {
    const fixture = mandatoryEvidenceFixture();
    fixture.execution.lanes[1].files = hostile.mutate(fixture.execution.lanes[1].files);
    assert.throws(
      () => deriveMandatoryBuildEvidence(fixture.plan, fixture.contexts, fixture.execution),
      hostile.error,
    );
  });
}
