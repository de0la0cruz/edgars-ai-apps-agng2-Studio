import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";

import {
  builderInvocationPolicyForTestOnly,
  createBuilderOwnerDirectoryForTestOnly,
  deriveSyftScannerSourceManifest,
  exerciseBuilderScannerClaimForTestOnly,
  parseBuilderScannerArguments,
} from "../scripts/builder-image-scanner-lane.mjs";
import {
  builderFinalizationPolicyForTestOnly,
  deriveBuilderCompletedStatusForTestOnly,
  exerciseBuilderCompletedAcceptanceBoundaryForTestOnly,
  exerciseBuilderExecutionClaimBoundaryForTestOnly,
  exerciseBuilderFinalizationClaimForTestOnly,
  exerciseBuilderFinalizationDirectoryIdentityForTestOnly,
  parseBuilderFinalizationArguments,
  verifyBuilderFinalizationTopologyForTestOnly,
} from "../scripts/finalize-builder-image-state.mjs";
import { sha256 } from "../scripts/lib.mjs";

const CLAIM_BASENAME = ".aen-d1a-scanner-claim.v1.json";
const DIGEST = "a".repeat(64);

function privateRoot() {
  const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), "agng-builder-lane-test-")));
  chmodSync(root, 0o700);
  return root;
}

function claimOptions(root) {
  return {
    claimPath: path.join(root, CLAIM_BASENAME),
    binding: {
      builderLaneInputSha256: DIGEST,
      runId: "b".repeat(32),
    },
  };
}

function result(status = 0, stderr = Buffer.alloc(0)) {
  return { status, stdout: Buffer.from("{}", "utf8"), stderr };
}

function finalizationClaimOptions(root) {
  return {
    completedStateRoot: path.join(root, "completed-builder-image-state"),
    binding: {
      builderScannerCapsuleMountProofSha256: "1".repeat(64),
      builderScannerCapsuleReceiptSha256: "2".repeat(64),
      preparationReceiptSha256: "3".repeat(64),
      resultInventorySha256: "4".repeat(64),
      scannerExecutionSha256: "5".repeat(64),
    },
  };
}

test("builder scanner CLI parsing has exact mode-specific arities", () => {
  const paths = Array.from({ length: 6 }, (_, index) => `/private/tmp/p${index}`);
  const prepared = parseBuilderScannerArguments(["prepare", ...paths]);
  assert.equal(prepared.mode, "prepare");
  assert.deepEqual(Object.values(prepared.value), paths);

  const executed = parseBuilderScannerArguments(["execute", ...paths.slice(0, 5)]);
  assert.equal(executed.mode, "execute");
  assert.deepEqual(Object.values(executed.value), paths.slice(0, 5));

  assert.throws(() => parseBuilderScannerArguments(["prepare", ...paths.slice(0, 5)]));
  assert.throws(() => parseBuilderScannerArguments(["execute", ...paths]));
});

test("builder capsule ecosystem basenames preserve the contract paths without loosening segments", () => {
  const root = privateRoot();
  try {
    const ecosystems = createBuilderOwnerDirectoryForTestOnly(root, "osv-scanner");
    const go = createBuilderOwnerDirectoryForTestOnly(ecosystems, "Go");
    const alpine = createBuilderOwnerDirectoryForTestOnly(ecosystems, "Alpine");
    assert.equal(path.basename(go), "Go");
    assert.equal(path.basename(alpine), "Alpine");

    for (const unsafe of [
      "../Go",
      "Go/child",
      " Go",
      "Go ",
      "Go\n",
      "Gø",
      ".",
      "..",
      "_Go",
      "1Go",
    ]) {
      assert.throws(
        () => createBuilderOwnerDirectoryForTestOnly(ecosystems, unsafe),
        /AEN_D1A_BUILDER_SCANNER_PATH_INVALID/u,
      );
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("builder finalization CLI parsing separates live finalize from durable verify", () => {
  const paths = Array.from({ length: 6 }, (_, index) => `/private/tmp/f${index}`);
  const finalized = parseBuilderFinalizationArguments(["finalize", ...paths]);
  assert.equal(finalized.mode, "finalize");
  assert.deepEqual(Object.values(finalized.value), paths);
  const verified = parseBuilderFinalizationArguments(["verify", ...paths.slice(0, 3)]);
  assert.equal(verified.mode, "verify");
  assert.deepEqual(Object.values(verified.value), paths.slice(0, 3));
  const policy = builderFinalizationPolicyForTestOnly();
  assert.equal(policy.liveFinalizeRequiresReadOnlyCapsuleMount, true);
  assert.equal(policy.durableVerificationRequiresReadOnlyCapsuleMount, false);
  assert.deepEqual(policy.durableVerificationInputs, [
    "repository",
    "buildOutputRoot",
    "completedStateRoot",
  ]);
  assert.throws(() => parseBuilderFinalizationArguments(["finalize", ...paths.slice(1)]));
  assert.throws(() => parseBuilderFinalizationArguments(["verify", ...paths]));
});

test("builder finalizer maps every current pending-license projection to audit-pending, never CLOSED", () => {
  const policy = builderFinalizationPolicyForTestOnly();
  for (const projectionStatus of policy.currentLicensePendingProjectionStatuses) {
    assert.equal(
      deriveBuilderCompletedStatusForTestOnly(projectionStatus).status,
      "COMPLETED_BUILDER_IMAGE_STATE_AUDIT_PENDING_NON_ACTIVATING",
    );
  }
  for (const projectionStatus of policy.closedProjectionStatuses) {
    assert.equal(
      deriveBuilderCompletedStatusForTestOnly(projectionStatus).status,
      policy.closedCompletedStatus,
    );
  }
  for (const hostile of [
    "CLOSED_EXACT_SCAN_LICENSE_BINDING_PENDING_NON_ACTIVATING",
    "PROJECTED_EXACT_SCAN_ZERO_FINDINGS_NON_ACTIVATING",
    "UNRESOLVED_UPSTREAM_TOOLCHAIN_LICENSE_BINDING_REQUIRED",
  ]) {
    assert.throws(
      () => deriveBuilderCompletedStatusForTestOnly(hostile),
      /AEN_D1A_BUILDER_FINALIZE_STATE_INVALID/u,
    );
  }
});

test("parallel builder finalization admits one claimant and interrupted work blocks reuse and publication", async () => {
  const root = privateRoot();
  const options = finalizationClaimOptions(root);
  const claimPath = path.join(root, ".aen-d1a-builder-image-finalization-claim.v1.json");
  let unblock;
  const gate = new Promise((resolve) => {
    unblock = resolve;
  });
  let first = Promise.resolve();
  try {
    first = exerciseBuilderFinalizationClaimForTestOnly(options, async () => gate);
    await assert.rejects(
      exerciseBuilderFinalizationClaimForTestOnly(options, async () => undefined),
      /AEN_D1A_BUILDER_FINALIZE_ALREADY_CLAIMED/u,
    );
    assert.equal(existsSync(claimPath), true);
    assert.equal(existsSync(options.completedStateRoot), false);
    unblock();
    await first;
    assert.equal(existsSync(claimPath), false);

    await assert.rejects(
      exerciseBuilderFinalizationClaimForTestOnly(options, async () => {
        throw new Error("simulated finalizer interruption");
      }),
      /simulated finalizer interruption/u,
    );
    assert.equal(existsSync(claimPath), true);
    assert.equal(existsSync(options.completedStateRoot), false);
    await assert.rejects(
      exerciseBuilderFinalizationClaimForTestOnly(options, async () => undefined),
      /AEN_D1A_BUILDER_FINALIZE_ALREADY_CLAIMED/u,
    );
  } finally {
    unblock?.();
    await first.catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});

test("completed builder acceptance rejects finalization claims and pending siblings across crash windows", async (t) => {
  const root = privateRoot();
  const completedStateRoot = path.join(root, "completed-builder-image-state");
  mkdirSync(completedStateRoot, { mode: 0o700 });
  chmodSync(completedStateRoot, 0o700);
  const claimPath = path.join(root, ".aen-d1a-builder-image-finalization-claim.v1.json");
  const pendingPath = path.join(root, ".completed-builder-image-state.pending");
  try {
    await t.test("preexisting finalization claim blocks before semantics", async () => {
      writeFileSync(claimPath, "interrupted\n", { mode: 0o600 });
      let invoked = false;
      await assert.rejects(
        exerciseBuilderCompletedAcceptanceBoundaryForTestOnly(completedStateRoot, async () => {
          invoked = true;
        }),
        /AEN_D1A_BUILDER_FINALIZE_INTERRUPTED/u,
      );
      assert.equal(invoked, false);
      unlinkSync(claimPath);
    });

    await t.test("preexisting pending sibling blocks before semantics", async () => {
      mkdirSync(pendingPath, { mode: 0o700 });
      chmodSync(pendingPath, 0o700);
      let invoked = false;
      await assert.rejects(
        exerciseBuilderCompletedAcceptanceBoundaryForTestOnly(completedStateRoot, async () => {
          invoked = true;
        }),
        /AEN_D1A_BUILDER_FINALIZE_INTERRUPTED/u,
      );
      assert.equal(invoked, false);
      rmSync(pendingPath, { recursive: true, force: true });
    });

    await t.test("claim published during semantics blocks return", async () => {
      await assert.rejects(
        exerciseBuilderCompletedAcceptanceBoundaryForTestOnly(
          completedStateRoot,
          async ({ claimPath: racedClaimPath }) => {
            writeFileSync(racedClaimPath, "raced\n", { mode: 0o600 });
          },
        ),
        /AEN_D1A_BUILDER_FINALIZE_INTERRUPTED/u,
      );
      unlinkSync(claimPath);
    });

    await t.test("pending sibling published during semantics blocks return", async () => {
      await assert.rejects(
        exerciseBuilderCompletedAcceptanceBoundaryForTestOnly(
          completedStateRoot,
          async ({ pendingPath: racedPendingPath }) => {
            mkdirSync(racedPendingPath, { mode: 0o700 });
            chmodSync(racedPendingPath, 0o700);
          },
        ),
        /AEN_D1A_BUILDER_FINALIZE_INTERRUPTED/u,
      );
      rmSync(pendingPath, { recursive: true, force: true });
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("builder finalization rejects active and racing scanner execution claims", async (t) => {
  const root = privateRoot();
  const executionStateRoot = path.join(root, "execution");
  mkdirSync(executionStateRoot, { mode: 0o700 });
  chmodSync(executionStateRoot, 0o700);
  const claimPath = path.join(executionStateRoot, CLAIM_BASENAME);
  try {
    await t.test("crash-retained execution claim blocks before verification", async () => {
      writeFileSync(claimPath, "interrupted\n", { mode: 0o600 });
      let invoked = false;
      await assert.rejects(
        exerciseBuilderExecutionClaimBoundaryForTestOnly(executionStateRoot, async () => {
          invoked = true;
        }),
        /AEN_D1A_BUILDER_SCANNER_CLAIM_ACTIVE/u,
      );
      assert.equal(invoked, false);
      unlinkSync(claimPath);
    });

    await t.test("execution claim published during verification blocks return", async () => {
      await assert.rejects(
        exerciseBuilderExecutionClaimBoundaryForTestOnly(
          executionStateRoot,
          async ({ claimPath: racedClaimPath }) => {
            writeFileSync(racedClaimPath, "raced\n", { mode: 0o600 });
          },
        ),
        /AEN_D1A_BUILDER_SCANNER_CLAIM_ACTIVE/u,
      );
      unlinkSync(claimPath);
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("builder finalizer rejects topology, result-path, and captured directory-identity substitution", async () => {
  const root = privateRoot();
  const preparationStateRoot = path.join(root, "preparation-state");
  const executionStateRoot = path.join(root, "execution-state");
  const resultStateRoot = path.join(executionStateRoot, "builder-scanner-results");
  const completedStateRoot = path.join(root, "completed-state");
  const otherParent = path.join(root, "other-parent");
  const otherExecution = path.join(otherParent, "execution-state");
  for (const directory of [
    preparationStateRoot,
    executionStateRoot,
    resultStateRoot,
    otherParent,
    otherExecution,
    path.join(otherExecution, "builder-scanner-results"),
  ]) {
    mkdirSync(directory, { mode: 0o700 });
    chmodSync(directory, 0o700);
  }
  try {
    const topology = verifyBuilderFinalizationTopologyForTestOnly({
      preparationStateRoot,
      executionStateRoot,
      completedStateRoot,
    });
    assert.equal(topology.result, resultStateRoot);
    assert.equal(topology.evidenceAuthority, "NONE_TEST_ONLY_TOPOLOGY_VERIFICATION");
    assert.throws(
      () =>
        verifyBuilderFinalizationTopologyForTestOnly({
          preparationStateRoot: "relative/preparation",
          executionStateRoot,
          completedStateRoot,
        }),
      /AEN_D1A_BUILDER_FINALIZE_PATH_INVALID/u,
    );
    assert.throws(
      () =>
        verifyBuilderFinalizationTopologyForTestOnly({
          preparationStateRoot,
          executionStateRoot: otherExecution,
          completedStateRoot,
        }),
      /AEN_D1A_BUILDER_FINALIZE_PATH_INVALID/u,
    );
    assert.throws(
      () =>
        verifyBuilderFinalizationTopologyForTestOnly({
          preparationStateRoot,
          executionStateRoot: preparationStateRoot,
          completedStateRoot,
        }),
      /AEN_D1A_BUILDER_FINALIZE_PATH_INVALID/u,
    );

    const realResult = `${resultStateRoot}.real`;
    renameSync(resultStateRoot, realResult);
    symlinkSync(realResult, resultStateRoot);
    assert.throws(
      () =>
        verifyBuilderFinalizationTopologyForTestOnly({
          preparationStateRoot,
          executionStateRoot,
          completedStateRoot,
        }),
      /AEN_D1A_BUILDER_FINALIZE_PATH_INVALID/u,
    );
    unlinkSync(resultStateRoot);
    renameSync(realResult, resultStateRoot);

    const captured = path.join(root, "captured-directory");
    const displaced = path.join(root, "captured-directory.displaced");
    mkdirSync(captured, { mode: 0o700 });
    chmodSync(captured, 0o700);
    await assert.rejects(
      exerciseBuilderFinalizationDirectoryIdentityForTestOnly(captured, async () => {
        renameSync(captured, displaced);
        mkdirSync(captured, { mode: 0o700 });
        chmodSync(captured, 0o700);
      }),
      /AEN_D1A_BUILDER_FINALIZE_DIRECTORY_SUBSTITUTED/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("builder final marker follows moved-state rederivation and durable verification needs no live mount", () => {
  const source = readFileSync(
    path.resolve("aen/release/scripts/finalize-builder-image-state.mjs"),
    "utf8",
  );
  const movedVerification = source.indexOf(
    "const movedVerification = verifyBuilderImageScannerResultState",
  );
  const marker = source.indexOf("const marker = completionReceipt(movedVerification, inventory)");
  const completedRename = source.indexOf(
    "renameSync(pending.directory, options.completedStateRoot)",
  );
  const completedVerification = source.indexOf(
    "const completed = verifyCompletedAt(options, options.completedStateRoot",
  );
  const release = source.indexOf("releaseClaim(claim)", completedVerification);
  const executionClaimBeforeVerification = source.indexOf(
    '"builder scanner execution claim before finalization"',
  );
  const initialVerification = source.indexOf(
    "const initial = verifyBuilderImageScannerResultState",
  );
  const executionClaimBeforeMove = source.indexOf(
    '"builder scanner execution claim before state move"',
  );
  const firstMove = source.indexOf("renameSync(preparation.directory, movedPreparation)");
  const executionClaimAfterPublication = source.indexOf(
    '"builder scanner execution claim after completed publication"',
  );
  const executionClaimAfterRelease = source.indexOf(
    '"builder scanner execution claim after finalization release"',
  );
  assert.equal(
    [
      movedVerification,
      marker,
      completedRename,
      completedVerification,
      release,
      executionClaimBeforeVerification,
      initialVerification,
      executionClaimBeforeMove,
      firstMove,
      executionClaimAfterPublication,
      executionClaimAfterRelease,
    ].every((entry) => entry >= 0),
    true,
  );
  assert.equal(movedVerification < marker, true);
  assert.equal(marker < completedRename, true);
  assert.equal(completedRename < completedVerification, true);
  assert.equal(completedVerification < release, true);
  assert.equal(executionClaimBeforeVerification < initialVerification, true);
  assert.equal(initialVerification < executionClaimBeforeMove, true);
  assert.equal(executionClaimBeforeMove < firstMove, true);
  assert.equal(completedVerification < executionClaimAfterPublication, true);
  assert.equal(executionClaimAfterPublication < release, true);
  assert.equal(release < executionClaimAfterRelease, true);
  const policy = builderFinalizationPolicyForTestOnly();
  assert.equal(policy.durableVerificationRequiresReadOnlyCapsuleMount, false);
  assert.equal(policy.durableVerificationInputs.includes("readOnlyCapsuleRoot"), false);
});

test("tracked builder invocation policy is path-neutral, ordered, and never inherits ambient env", () => {
  process.env.AEN_TEST_MUST_NOT_BE_INHERITED = "sensitive-test-sentinel";
  try {
    const policy = builderInvocationPolicyForTestOnly();
    assert.deepEqual(policy.executionOrder, ["builderImageSbom", "builderImageAdvisoryScan"]);
    assert.deepEqual(policy.allowedExitStatuses, {
      builderImageSbom: [0],
      builderImageAdvisoryScan: [0, 1],
    });
    assert.deepEqual(policy.invocations.builderImageSbom.argv, [
      "docker-archive:${BUILDER_CAPSULE}/subjects/builder-image.tar",
      "--quiet",
      "--output",
      "syft-json",
    ]);
    assert.equal(
      policy.invocations.builderImageAdvisoryScan.argv[3],
      "${BUILDER_CAPSULE}/subjects/builder-image.tar",
    );
    for (const invocation of Object.values(policy.invocations)) {
      assert.equal(invocation.inheritProcessEnvironment, false);
      assert.equal(invocation.networkPolicy, "NETWORK_DENIED_BY_EXECUTOR");
      assert.equal(invocation.standardInput, "NONE");
      assert.equal("AEN_TEST_MUST_NOT_BE_INHERITED" in invocation.environment, false);
      assert.doesNotMatch(
        JSON.stringify(invocation),
        /\/Users\/|\/private\/|:"\/tmp\/|docker-archive:\/(?:Users|private|tmp)\//u,
      );
    }
  } finally {
    delete process.env.AEN_TEST_MUST_NOT_BE_INHERITED;
  }
});

test("test-only claim exercise runs exact order and accepts only Syft 0 then OSV 0 or 1", async () => {
  const root = privateRoot();
  try {
    const observed = [];
    const completed = await exerciseBuilderScannerClaimForTestOnly(
      claimOptions(root),
      async (invocation) => {
        observed.push(invocation);
        return result(invocation.name === "builderImageSbom" ? 0 : 1);
      },
    );
    assert.deepEqual(
      observed.map(({ name }) => name),
      ["builderImageSbom", "builderImageAdvisoryScan"],
    );
    assert.deepEqual(completed.stages, [
      { name: "builderImageSbom", status: 0 },
      { name: "builderImageAdvisoryScan", status: 1 },
    ]);
    assert.equal(existsSync(path.join(root, CLAIM_BASENAME)), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("parallel builder scanner claim contenders admit exactly one executor", async () => {
  const root = privateRoot();
  let unblock;
  const gate = new Promise((resolve) => {
    unblock = resolve;
  });
  let first = Promise.resolve();
  try {
    first = exerciseBuilderScannerClaimForTestOnly(claimOptions(root), async () => {
      await gate;
      return result(0);
    });
    await assert.rejects(
      exerciseBuilderScannerClaimForTestOnly(claimOptions(root), async () => result(0)),
      /already claimed/u,
    );
    assert.equal(existsSync(path.join(root, CLAIM_BASENAME)), true);
    unblock();
    await first;
    assert.equal(existsSync(path.join(root, CLAIM_BASENAME)), false);
  } finally {
    unblock?.();
    await first.catch(() => undefined);
    rmSync(root, { recursive: true, force: true });
  }
});

test("invalid Syft status or nonempty stderr leaves the exclusive claim fail-closed", async (t) => {
  for (const [name, invoke] of [
    ["invalid-status", async () => result(1)],
    ["stderr", async () => result(0, Buffer.from("unexpected", "utf8"))],
  ]) {
    await t.test(name, async () => {
      const root = privateRoot();
      try {
        await assert.rejects(exerciseBuilderScannerClaimForTestOnly(claimOptions(root), invoke));
        assert.equal(existsSync(path.join(root, CLAIM_BASENAME)), true);
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
    });
  }
});

test("Syft scanner-source manifest is independently derived from archive config and layers", () => {
  const configSha = "1".repeat(64);
  const layerA = "2".repeat(64);
  const layerB = "3".repeat(64);
  const evidence = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-archive.v1",
    status: "BUILDER_IMAGE_ARCHIVE_VERIFIED_AUDIT_PENDING",
    imageBinding: {
      config: { bytes: 987, sha256: configSha },
      layers: [
        {
          index: 0,
          compressedBytes: 101,
          uncompressedSha256: layerA,
          diffId: `sha256:${layerA}`,
          distribution: { size: 101 },
        },
        {
          index: 1,
          compressedBytes: 202,
          uncompressedSha256: layerB,
          diffId: `sha256:${layerB}`,
          distribution: { size: 202 },
        },
      ],
    },
  };
  const expected = Buffer.from(
    JSON.stringify({
      schemaVersion: 2,
      mediaType: "application/vnd.docker.distribution.manifest.v2+json",
      config: {
        mediaType: "application/vnd.docker.container.image.v1+json",
        size: 987,
        digest: `sha256:${configSha}`,
      },
      layers: [
        {
          mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
          size: 101,
          digest: `sha256:${layerA}`,
        },
        {
          mediaType: "application/vnd.docker.image.rootfs.diff.tar.gzip",
          size: 202,
          digest: `sha256:${layerB}`,
        },
      ],
    }),
    "utf8",
  );
  const derived = deriveSyftScannerSourceManifest(evidence);
  assert.equal(derived.bytes, expected.byteLength);
  assert.equal(derived.sha256, sha256(expected));
  assert.deepEqual(derived.body, expected);

  evidence.imageBinding.layers[1].distribution.size = 203;
  assert.throws(() => deriveSyftScannerSourceManifest(evidence), /cannot form/u);
});
