import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import {
  deriveScannerBinaryGraphForTestOnly,
  executeProductionScanners,
  executeScannerCoordinatorForTestOnly,
  finalizeScannerResultsForTestOnly,
  parseReadOnlyCapsuleMountForTestOnly,
  prepareProductionScannerCapsule,
  verifyPathNeutralScannerReceiptForTestOnly,
} from "../scripts/execute-scanners.mjs";
import {
  finalizeScannerState,
  parseFinalizeScannerStateArguments,
  verifyScannerPreparationState,
  verifyCompletedScannerState,
} from "../scripts/finalize-scanner-state.mjs";
import { inventoryRegularFiles, sha256, sourceSetDigest } from "../scripts/lib.mjs";
import { parseProductionScannerCommand } from "../scripts/run-production-scanners.mjs";
import {
  deriveScannerCapsuleHdiutilPlanForTestOnly,
  parseScannerCapsuleMountCommand,
  sealProducedImageForTestOnly,
} from "../scripts/run-scanner-capsule-mount.mjs";
import { materializePositiveEvidence } from "../scripts/materialize-evidence.mjs";

function fixture(suffix = "a") {
  return {
    repositoryRoot: "/private/tmp/repository",
    outputRoot: "/private/tmp/builds",
    sourceSha256: suffix.repeat(64),
    planSha256: "b".repeat(64),
    buildLineageSha256: "0".repeat(64),
    binary: { bytes: 10, sha256: "c".repeat(64) },
    goMod: { bytes: 20, sha256: "d".repeat(64) },
    sourceBundle: {
      bytes: 30,
      sha256: "e".repeat(64),
      sourceSetSha256: "f".repeat(64),
    },
    goModulesSha256: "1".repeat(64),
  };
}

test("test-only coordinator preserves prepare/run/closure order without evidence authority", async () => {
  const binding = fixture();
  const calls = [];
  const result = await executeScannerCoordinatorForTestOnly({
    binding,
    recapture: async () => {
      calls.push("capture");
      return fixture();
    },
    materialize: async () => {
      calls.push("materialize");
      return Object.freeze({ capsule: "test-only" });
    },
    run: async (prepared) => {
      calls.push("run");
      assert.equal(prepared.capsule, "test-only");
      return Object.freeze(["captured"]);
    },
    close: async ({ prepared, completed }) => {
      calls.push("close");
      assert.equal(prepared.capsule, "test-only");
      assert.deepEqual(completed, ["captured"]);
    },
  });
  assert.deepEqual(calls, ["capture", "materialize", "capture", "run", "close", "capture"]);
  assert.deepEqual(result, {
    status: "TEST_ONLY_COORDINATOR_EXERCISED_NO_EVIDENCE",
    evidenceAuthority: "NONE_TEST_ONLY_INJECTED_PRIMITIVES",
    activationAuthority: "NONE",
  });
  assert.equal(Object.isFrozen(result), true);
});

test("coordinator fails before materialization when the initial binding drifted", async () => {
  let materialized = false;
  await assert.rejects(
    executeScannerCoordinatorForTestOnly({
      binding: fixture(),
      recapture: async () => fixture("9"),
      materialize: async () => {
        materialized = true;
      },
      run: async () => {},
      close: async () => {},
    }),
    /AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT/u,
  );
  assert.equal(materialized, false);
});

test("coordinator fails before execution when materialization races a source change", async () => {
  let captures = 0;
  let ran = false;
  await assert.rejects(
    executeScannerCoordinatorForTestOnly({
      binding: fixture(),
      recapture: async () => {
        captures += 1;
        return captures === 1 ? fixture() : fixture("8");
      },
      materialize: async () => ({ capsule: "test-only" }),
      run: async () => {
        ran = true;
      },
      close: async () => {},
    }),
    /AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT/u,
  );
  assert.equal(ran, false);
});

test("coordinator rejects provenance-only build-lineage drift", async () => {
  const initial = fixture();
  await assert.rejects(
    executeScannerCoordinatorForTestOnly({
      binding: initial,
      recapture: async () => ({ ...initial, buildLineageSha256: "9".repeat(64) }),
      materialize: async () => ({ capsule: "test-only" }),
      run: async () => {},
      close: async () => {},
    }),
    /AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT/u,
  );
});

test("coordinator rejects a source change during semantic closure", async () => {
  let captures = 0;
  let closed = false;
  await assert.rejects(
    executeScannerCoordinatorForTestOnly({
      binding: fixture(),
      recapture: async () => {
        captures += 1;
        return captures < 3 ? fixture() : fixture("7");
      },
      materialize: async () => ({ capsule: "test-only" }),
      run: async () => ["captured"],
      close: async () => {
        closed = true;
      },
    }),
    /AEN_D1A_SCANNER_COORDINATOR_INPUT_DRIFT/u,
  );
  assert.equal(closed, true);
});

test("production API rejects callback, executor, subject-byte, and path override injection", async () => {
  const base = {
    repository: "/private/tmp/repository",
    buildOutputRoot: "/private/tmp/builds",
    scannerStateRoot: "/private/tmp/state",
    readOnlyCapsuleRoot: "/private/tmp/read-only-capsule",
  };
  for (const [key, value] of [
    ["prepare", async () => {}],
    ["closure", async () => {}],
    ["executor", async () => {}],
    ["testOnlyInvoke", async () => {}],
    ["subjectBytes", Buffer.from("untrusted")],
    ["claimPath", "/private/tmp/attacker-claim"],
    ["capsuleRoot", "/private/tmp/attacker-capsule"],
  ]) {
    await assert.rejects(
      executeProductionScanners({ ...base, [key]: value }),
      /production scanner execution options keys/u,
    );
  }
});

test("production CLI contract is schema-exact, path-only, and accepts no secret or callback field", () => {
  const execute = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.production-scanner-command.v1",
    action: "execute",
    options: {
      repository: "/private/tmp/repository",
      buildOutputRoot: "/private/tmp/builds",
      scannerStateRoot: "/private/tmp/state",
      readOnlyCapsuleRoot: "/Volumes/agng-d1a-scanner-capsule",
    },
  };
  assert.deepEqual(parseProductionScannerCommand(execute), execute);
  const prepare = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.production-scanner-command.v1",
    action: "prepare",
    options: {
      repository: "/private/tmp/repository",
      buildOutputRoot: "/private/tmp/builds",
      scannerStateRoot: "/private/tmp/preparation-state",
      osvGoArchivePath: "/private/tmp/osv-go-all.zip",
      osvAlpineArchivePath: "/private/tmp/osv-alpine-all.zip",
      goVulndbArchivePath: "/private/tmp/go-vulndb.zip",
      goVulndbStoreRoot: "/private/tmp/go-vulndb-store",
      licenseModuleCacheRoot: "/private/tmp/go-module-cache",
      stdlibLicensePath: "/private/tmp/go/LICENSE",
      stdlibPatentsPath: "/private/tmp/go/PATENTS",
    },
  };
  assert.deepEqual(parseProductionScannerCommand(prepare), prepare);
  for (const hostile of [
    { ...execute, callback: "attacker" },
    { ...execute, options: { ...execute.options, OPENAI_API_KEY: "forbidden" } },
    { ...execute, options: { ...execute.options, repository: "relative/repository" } },
    { ...execute, action: "run-arbitrary-command" },
  ]) {
    assert.throws(
      () => parseProductionScannerCommand(hostile),
      /AEN_(?:RELEASE_SCHEMA|D1A_SCANNER_COMMAND)_INVALID/u,
    );
  }
});

test("APFS capsule image CLI is schema-exact, path-only, and action-closed", () => {
  const create = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-capsule-mount-command.v1",
    action: "create",
    options: {
      preparationStateRoot: "/private/tmp/scanner/preparation",
      imagePath: "/private/tmp/scanner-image/capsule.dmg",
    },
  };
  const mount = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.scanner-capsule-mount-command.v1",
    action: "mount",
    options: {
      ...create.options,
      mountRoot: "/private/tmp/scanner-mount",
    },
  };
  assert.deepEqual(parseScannerCapsuleMountCommand(create), create);
  assert.deepEqual(parseScannerCapsuleMountCommand(mount), mount);
  assert.deepEqual(parseScannerCapsuleMountCommand({ ...mount, action: "unmount" }), {
    ...mount,
    action: "unmount",
  });
  assert.deepEqual(deriveScannerCapsuleHdiutilPlanForTestOnly(create), {
    executable: "/usr/bin/hdiutil",
    argv: [
      [
        "create",
        "-quiet",
        "-srcfolder",
        "/private/tmp/scanner/preparation/capsule",
        "-format",
        "UDRO",
        "-fs",
        "APFS",
        "-volname",
        "AGNG-D1A-Scanner-Capsule",
        "/private/tmp/scanner-image/capsule.dmg",
      ],
    ],
    evidenceAuthority: "NONE_TEST_ONLY_ARGV_DERIVATION",
    activationAuthority: "NONE",
  });
  assert.deepEqual(deriveScannerCapsuleHdiutilPlanForTestOnly(mount).argv, [
    ["verify", "-quiet", "/private/tmp/scanner-image/capsule.dmg"],
    [
      "attach",
      "-quiet",
      "-readonly",
      "-nobrowse",
      "-noautoopen",
      "-owners",
      "on",
      "-mountpoint",
      "/private/tmp/scanner-mount",
      "/private/tmp/scanner-image/capsule.dmg",
    ],
  ]);
  assert.deepEqual(
    deriveScannerCapsuleHdiutilPlanForTestOnly({ ...mount, action: "unmount" }).argv,
    [["detach", "-quiet", "/private/tmp/scanner-mount"]],
  );
  for (const hostile of [
    { ...mount, action: "execute-command" },
    { ...mount, callback: "attacker" },
    { ...mount, options: { ...mount.options, imagePath: "relative.dmg" } },
    { ...mount, options: { ...mount.options, imagePath: "/private/tmp/capsule.img" } },
    { ...mount, options: { ...mount.options, secret: "forbidden" } },
  ]) {
    assert.throws(
      () => parseScannerCapsuleMountCommand(hostile),
      /AEN_(?:RELEASE_SCHEMA_INVALID|D1A_SCANNER_IMAGE_(?:COMMAND|PATH)_INVALID)/u,
    );
  }
  const source = readFileSync(
    path.resolve("aen/release/scripts/run-scanner-capsule-mount.mjs"),
    "utf8",
  );
  assert.match(source, /const HDIUTIL = "\/usr\/bin\/hdiutil"/u);
  assert.match(source, /shell: false/u);
  assert.doesNotMatch(source, /exec(?:File)?Sync|shell: true/u);
  assert.doesNotMatch(source, /"-mountOptions"/u);
});

test("APFS image sealing chmods only the no-follow opened inode", (t) => {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), "agng-scanner-image-seal-")));
  chmodSync(root, 0o700);
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const image = path.join(root, "capsule.dmg");
  writeFileSync(image, "image-bytes\n", { mode: 0o644 });
  const sealed = sealProducedImageForTestOnly(image);
  assert.equal(Number(statSync(image, { bigint: true }).mode & 0o777n), 0o600);
  assert.equal(sealed.identity.bytes, Buffer.byteLength("image-bytes\n"));
  assert.equal(sealed.evidenceAuthority, "NONE_TEST_ONLY_IMAGE_SEAL");

  const target = path.join(root, "unrelated");
  const hostile = path.join(root, "hostile.dmg");
  writeFileSync(target, "do-not-chmod\n", { mode: 0o644 });
  symlinkSync(target, hostile);
  assert.throws(() => sealProducedImageForTestOnly(hostile), /AEN_D1A_SCANNER_IMAGE_FILE_INVALID/u);
  assert.equal(Number(statSync(target, { bigint: true }).mode & 0o777n), 0o644);
});

test("production API rejects overlapping source, build, state, and database roots before capture", async () => {
  const root = mkdtempSync(path.join(tmpdir(), "agng-scanner-coordinator-roots-"));
  chmodSync(root, 0o700);
  const repository = path.join(root, "repository");
  const buildOutputRoot = path.join(root, "builds");
  const independentState = path.join(root, "state");
  const independentDatabase = path.join(root, "database");
  for (const directory of [repository, buildOutputRoot, independentState, independentDatabase]) {
    mkdirSync(directory, { mode: 0o700 });
  }
  const stateInRepository = path.join(repository, "state");
  const databaseInRepository = path.join(repository, "database");
  mkdirSync(stateInRepository, { mode: 0o700 });
  mkdirSync(databaseInRepository, { mode: 0o700 });
  const base = {
    repository,
    buildOutputRoot,
    scannerStateRoot: independentState,
    osvGoArchivePath: path.join(root, "osv.zip"),
    osvAlpineArchivePath: path.join(root, "osv-alpine.zip"),
    goVulndbArchivePath: path.join(root, "vulndb.zip"),
    goVulndbStoreRoot: independentDatabase,
    licenseModuleCacheRoot: path.join(root, "go-mod-cache"),
    stdlibLicensePath: path.join(root, "go-LICENSE"),
    stdlibPatentsPath: path.join(root, "go-PATENTS"),
  };
  try {
    for (const override of [
      { scannerStateRoot: stateInRepository },
      { goVulndbStoreRoot: databaseInRepository },
      { goVulndbStoreRoot: buildOutputRoot },
      { goVulndbStoreRoot: independentState },
    ]) {
      assert.throws(
        () => prepareProductionScannerCapsule({ ...base, ...override }),
        /AEN_D1A_SCANNER_COORDINATOR_PATH_INVALID/u,
      );
    }
  } finally {
    rmSync(root, { force: true, recursive: true });
  }
});

test("read-only mount proof accepts only one executable local APFS device mount", () => {
  const root = "/Volumes/agng-d1a-scanner-capsule";
  const body = Buffer.from(
    "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)\n" +
      `/dev/disk9s1 on ${root} (apfs, local, nodev, nosuid, read-only, journaled)\n`,
  );
  const result = parseReadOnlyCapsuleMountForTestOnly(body, root);
  assert.equal(result.mount.source, "/dev/disk9s1");
  assert.equal(result.mount.options.includes("read-only"), true);
  assert.equal(result.evidenceAuthority, "NONE_TEST_ONLY_MOUNT_PARSER");
  const capsuleLine = `/dev/disk9s1 on ${root} (apfs, local, nodev, nosuid, read-only, journaled)`;
  for (const hostile of [
    body.toString("utf8").replace(capsuleLine, capsuleLine.replace("read-only", "read-write")),
    body.toString("utf8").replace(capsuleLine, capsuleLine.replace(")", ", read-write)")),
    body.toString("utf8").replace(capsuleLine, capsuleLine.replace(")", ", dev)")),
    body.toString("utf8").replace(capsuleLine, capsuleLine.replace(")", ", suid)")),
    body.toString("utf8").replace(capsuleLine, capsuleLine.replace("journaled", "noexec")),
    `${body.toString("utf8")}/dev/disk10s1 on ${root} (apfs, local, read-only)\n`,
    `attacker on ${root} (apfs, local, read-only)\n`,
  ]) {
    assert.throws(
      () => parseReadOnlyCapsuleMountForTestOnly(Buffer.from(hostile), root),
      /AEN_D1A_SCANNER_READ_ONLY_MOUNT_INVALID/u,
    );
  }
});

test("post-rename finalizer rejects a hostile mutation and grants no evidence authority", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "agng-scanner-finalize-"));
  chmodSync(root, 0o700);
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const pending = path.join(root, "scanner-results-pending");
  const finalRoot = path.join(root, "scanner-results");
  mkdirSync(pending, { mode: 0o700 });
  writeFileSync(path.join(pending, "evidence.json"), "{}\n", { mode: 0o600 });
  await assert.rejects(
    finalizeScannerResultsForTestOnly({
      pendingRoot: pending,
      finalRoot,
      afterRename: async (published) => {
        writeFileSync(path.join(published, "evidence.json"), '{"mutated":true}\n', {
          mode: 0o600,
        });
      },
    }),
    /AEN_D1A_SCANNER_COORDINATOR_RESULT_DRIFT/u,
  );

  const secondPending = path.join(root, "scanner-results-second-pending");
  const secondFinal = path.join(root, "scanner-results-second");
  mkdirSync(secondPending, { mode: 0o700 });
  writeFileSync(path.join(secondPending, "evidence.json"), "{}\n", { mode: 0o600 });
  const result = await finalizeScannerResultsForTestOnly({
    pendingRoot: secondPending,
    finalRoot: secondFinal,
    afterRename: async () => {},
  });
  assert.equal(result.evidenceAuthority, "NONE_TEST_ONLY_RESULT_FINALIZER");
  assert.equal(result.activationAuthority, "NONE");
});

test("test-only API requires all primitives and cannot be mistaken for evidence", async () => {
  await assert.rejects(
    executeScannerCoordinatorForTestOnly({
      binding: fixture(),
      recapture: async () => fixture(),
      materialize: null,
      run: async () => {},
      close: async () => {},
    }),
    /AEN_D1A_SCANNER_COORDINATOR_TEST_INVALID/u,
  );
});

function scannerArchiveFixture(t, { hostileCapsuleResult = false, synchronized = false } = {}) {
  const cleanupRoot = realpathSync(mkdtempSync(path.join(tmpdir(), "agng-scanner-archive-")));
  const parent = synchronized ? path.join(cleanupRoot, "Dropbox", "parent") : cleanupRoot;
  if (synchronized) mkdirSync(parent, { mode: 0o700, recursive: true });
  chmodSync(parent, 0o700);
  t.after(() => rmSync(cleanupRoot, { force: true, recursive: true }));
  const preparation = path.join(parent, "preparation");
  const execution = path.join(parent, "execution");
  const completed = path.join(parent, "completed");
  mkdirSync(path.join(preparation, "capsule/evidence"), { mode: 0o700, recursive: true });
  mkdirSync(path.join(preparation, "staging"), { mode: 0o700 });
  chmodSync(preparation, 0o700);
  chmodSync(path.join(preparation, "capsule"), 0o700);
  chmodSync(path.join(preparation, "capsule/evidence"), 0o700);
  const capsuleReceiptBody = Buffer.from('{"kind":"fixture-capsule"}\n', "utf8");
  writeFileSync(
    path.join(preparation, "capsule/evidence/scanner-capsule.v1.json"),
    capsuleReceiptBody,
    { mode: 0o600 },
  );
  const capsuleFiles = inventoryRegularFiles(path.join(preparation, "capsule"));
  const binarySha256 = "a".repeat(64);
  const sourceBindingSha256 = "b".repeat(64);
  writeFileSync(
    path.join(preparation, "scanner-capsule-preparation.v1.json"),
    `${JSON.stringify(
      {
        activationAuthority: "NONE",
        binarySha256,
        capsuleInventory: {
          fileCount: capsuleFiles.length,
          totalBytes: capsuleFiles.reduce((sum, entry) => sum + entry.bytes, 0),
          sourceSetSha256: sourceSetDigest(capsuleFiles),
          files: capsuleFiles,
        },
        capsuleReceiptSha256: sha256(capsuleReceiptBody),
        kind: "agng.aen.d1a.production-scanner-capsule-preparation.v1",
        schemaVersion: 1,
        sourceBindingSha256,
        status: "CAPSULE_PREPARED_EXECUTION_REQUIRES_VERIFIED_READ_ONLY_MOUNT",
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  const resultRoot = path.join(execution, "scanner-results");
  mkdirSync(resultRoot, { mode: 0o700, recursive: true });
  mkdirSync(path.join(execution, "scratch"), { mode: 0o700 });
  chmodSync(execution, 0o700);
  chmodSync(resultRoot, 0o700);
  const resultNames = [
    "binary.sbom.spdx.json",
    "closed-scanner-evidence.v1.json",
    "helper-binary-scanner-evidence.v1.json",
    "invocation-gitleaks.v1.json",
    "invocation-govuln.v1.json",
    "invocation-govuln-aen-process-probe.v1.json",
    "invocation-govuln-aen-provision.v1.json",
    "invocation-osv.v1.json",
    "invocation-syft.v1.json",
    "invocation-syft-aen-process-probe.v1.json",
    "invocation-syft-aen-provision.v1.json",
    "license-capsule.v1.json",
    "license-closure.v1.json",
    "osv-alpine-archive-review.v1.json",
    "raw-gitleaks.json",
    "raw-govuln.json",
    "raw-govuln-aen-process-probe.json",
    "raw-govuln-aen-provision.json",
    "raw-osv.json",
    "raw-syft-spdx.json",
    "raw-syft-aen-process-probe-spdx.json",
    "raw-syft-aen-provision-spdx.json",
    "scanner-capsule.v1.json",
    "scanner-database-capsule.v1.json",
    "scanner-execution.v1.json",
    "scanner-security-evidence.v1.json",
    "scanner-source-bundle.v1.json",
  ];
  for (const name of resultNames) {
    let body = Buffer.from("{}\n", "utf8");
    if (name === "scanner-capsule.v1.json") {
      body = hostileCapsuleResult ? Buffer.from("hostile\n", "utf8") : capsuleReceiptBody;
    } else if (name === "scanner-execution.v1.json") {
      body = Buffer.from(
        `${JSON.stringify({
          schemaVersion: 1,
          kind: "agng.aen.d1a.scanner-execution.v1",
          status: "SCANNERS_EXECUTED_SEMANTICALLY_CLOSED_NON_ACTIVATING",
          activationAuthority: "NONE",
          capsuleReceiptSha256: sha256(capsuleReceiptBody),
          binarySha256,
          sourceBindingSha256,
        })}\n`,
        "utf8",
      );
    }
    writeFileSync(path.join(resultRoot, name), body, { mode: 0o600 });
  }
  return { parent, preparation, execution, completed };
}

test("scanner-state finalizer moves sealed preparation and private results into one exact root", (t) => {
  const fixture = scannerArchiveFixture(t);
  const result = finalizeScannerState(fixture.preparation, fixture.execution, fixture.completed);
  assert.equal(result.status, "PREPARATION_AND_RESULTS_ARCHIVED_NON_ACTIVATING");
  assert.equal(result.activationAuthority, "NONE");
  assert.equal(inventoryRegularFiles(path.join(fixture.completed, "scanner-results")).length, 27);
  assert.equal(
    inventoryRegularFiles(fixture.completed).some(
      (entry) => entry.path === "completed-scanner-state.v1.json",
    ),
    true,
  );
  assert.equal(inventoryRegularFiles(fixture.execution).length, 0);
  assert.equal(
    verifyCompletedScannerState(fixture.completed).status,
    "PREPARATION_AND_RESULTS_ARCHIVED_NON_ACTIVATING",
  );
});

test("scanner-state finalizer rejects a substituted result before moving either source", (t) => {
  const fixture = scannerArchiveFixture(t, { hostileCapsuleResult: true });
  assert.throws(
    () => finalizeScannerState(fixture.preparation, fixture.execution, fixture.completed),
    /AEN_D1A_SCANNER_ARCHIVE_RESULT_INVALID/u,
  );
  assert.equal(inventoryRegularFiles(fixture.preparation).length > 0, true);
  assert.equal(inventoryRegularFiles(path.join(fixture.execution, "scanner-results")).length, 27);
});

test("scanner-state finalizer CLI is exact and path-only", () => {
  assert.deepEqual(
    parseFinalizeScannerStateArguments([
      "/private/tmp/prep",
      "/private/tmp/run",
      "/private/tmp/done",
    ]),
    {
      preparationStateRoot: "/private/tmp/prep",
      executionStateRoot: "/private/tmp/run",
      completedStateRoot: "/private/tmp/done",
    },
  );
  for (const hostile of [
    [],
    ["/private/tmp/prep", "/private/tmp/run"],
    ["/private/tmp/prep", "/private/tmp/run", "/private/tmp/done", "/private/tmp/extra"],
    ["relative", "/private/tmp/run", "/private/tmp/done"],
    ["/private/tmp/prep\0x", "/private/tmp/run", "/private/tmp/done"],
    [{ callback: true }, "/private/tmp/run", "/private/tmp/done"],
  ]) {
    assert.throws(
      () => parseFinalizeScannerStateArguments(hostile),
      /AEN_D1A_SCANNER_ARCHIVE_(?:ARGUMENTS|PATH)_INVALID/u,
    );
  }
});

test("completed scanner state rejects active claim, pending sibling, and archived digest drift", (t) => {
  const fixture = scannerArchiveFixture(t);
  finalizeScannerState(fixture.preparation, fixture.execution, fixture.completed);
  const claim = path.join(fixture.parent, ".completed.claim.v1.json");
  writeFileSync(claim, "{}\n", { mode: 0o600 });
  assert.throws(
    () => verifyCompletedScannerState(fixture.completed),
    /AEN_D1A_SCANNER_ARCHIVE_ACTIVE/u,
  );
  rmSync(claim);
  const pending = path.join(fixture.parent, ".completed.pending");
  mkdirSync(pending, { mode: 0o700 });
  assert.throws(
    () => verifyCompletedScannerState(fixture.completed),
    /AEN_D1A_SCANNER_ARCHIVE_ACTIVE/u,
  );
  rmSync(pending, { recursive: true });
  const receiptPath = path.join(fixture.completed, "completed-scanner-state.v1.json");
  const receipt = JSON.parse(readFileSync(receiptPath, "utf8"));
  writeFileSync(
    receiptPath,
    `${JSON.stringify({ ...receipt, preparationReceiptSha256: "f".repeat(64) }, null, 2)}\n`,
    { mode: 0o600 },
  );
  assert.throws(
    () => verifyCompletedScannerState(fixture.completed),
    /AEN_D1A_PRIVATE_SCANNER_STATE_INVALID/u,
  );
  writeFileSync(
    receiptPath,
    `${JSON.stringify({ ...receipt, capsuleInventorySha256: "e".repeat(64) }, null, 2)}\n`,
    { mode: 0o600 },
  );
  assert.throws(
    () => verifyCompletedScannerState(fixture.completed),
    /AEN_D1A_PRIVATE_SCANNER_STATE_INVALID/u,
  );
});

test("scanner finalization rejects synchronized preparation and completed roots", (t) => {
  const fixture = scannerArchiveFixture(t, { synchronized: true });
  assert.throws(
    () => verifyScannerPreparationState(fixture.preparation),
    /AEN_D1A_SCANNER_ARCHIVE_INVENTORY_INVALID/u,
  );
  assert.throws(
    () => finalizeScannerState(fixture.preparation, fixture.execution, fixture.completed),
    /AEN_D1A_SCANNER_ARCHIVE_PATH_INVALID/u,
  );
  assert.equal(inventoryRegularFiles(fixture.preparation).length > 0, true);
});

test("completed scanner acceptance and evidence materialization reject synchronized storage", (t) => {
  const fixture = scannerArchiveFixture(t);
  finalizeScannerState(fixture.preparation, fixture.execution, fixture.completed);
  const synchronizedParent = path.join(fixture.parent, "Dropbox", "private");
  mkdirSync(synchronizedParent, { mode: 0o700, recursive: true });
  chmodSync(path.join(fixture.parent, "Dropbox"), 0o700);
  chmodSync(synchronizedParent, 0o700);
  const synchronizedCompleted = path.join(synchronizedParent, "completed");
  renameSync(fixture.completed, synchronizedCompleted);
  assert.throws(
    () => verifyCompletedScannerState(synchronizedCompleted),
    /AEN_D1A_PRIVATE_SCANNER_STATE_INVALID/u,
  );
  const repository = path.join(fixture.parent, "repository");
  const buildOutputRoot = path.join(fixture.parent, "builds");
  const evidenceParent = path.join(fixture.parent, "evidence-parent");
  for (const directory of [repository, buildOutputRoot, evidenceParent]) {
    mkdirSync(directory, { mode: 0o700 });
  }
  assert.throws(
    () =>
      materializePositiveEvidence({
        repository,
        buildOutputRoot,
        scannerStateRoot: synchronizedCompleted,
        builderScannerStateRoot: path.join(fixture.parent, "builder-completed"),
        evidenceRoot: path.join(evidenceParent, "evidence"),
      }),
    /AEN_D1A_PRIVATE_SCANNER_STATE_INVALID/u,
  );
});

test("compiled graph derives only from go version metadata and package output", () => {
  const version = Buffer.from(
    "/out/aend: go1.25.12\n" +
      "\tpath\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend\n" +
      "\tmod\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node\t(devel)\n" +
      "\tdep\tgolang.org/x/crypto\tv0.53.0\th1:fixture\n" +
      "\tbuild\tCGO_ENABLED=0\n",
    "utf8",
  );
  const packages = Buffer.from(
    '{"ImportPath":"github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend"}\n' +
      '{"ImportPath":"golang.org/x/crypto/ed25519"}\n',
    "utf8",
  );
  const result = deriveScannerBinaryGraphForTestOnly(version, packages);
  assert.deepEqual(result.binaryGraph, {
    goVersion: "go1.25.12",
    modules: [
      {
        path: "github.com/de0la0cruz/agng-corpus-architect/aen/node",
        version: "(devel)",
      },
      { path: "golang.org/x/crypto", version: "v0.53.0" },
    ],
    roots: ["github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend"],
    packages: [
      "github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend",
      "golang.org/x/crypto/ed25519",
    ],
  });
  assert.equal(result.evidenceAuthority, "NONE_TEST_ONLY_PARSER_PROJECTION");
});

test("compiled graph rejects replacement, duplicate, wrong-version, and missing-root metadata", () => {
  const root =
    "\tpath\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend\n" +
    "\tmod\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node\t(devel)\n";
  const packages = Buffer.from(
    '{"ImportPath":"github.com/de0la0cruz/agng-corpus-architect/aen/node/cmd/aend"}\n',
  );
  for (const body of [
    `/out/aend: go1.25.11\n${root}`,
    `/out/aend: go1.25.12\n${root}\t=>\texample.invalid/fork\tv1.0.0\n`,
    `/out/aend: go1.25.12\n${root}\tdep\tgolang.org/x/crypto\tv0.53.0\n\tdep\tgolang.org/x/crypto\tv0.53.0\n`,
    "/out/aend: go1.25.12\n\tmod\tgithub.com/de0la0cruz/agng-corpus-architect/aen/node\t(devel)\n",
  ]) {
    assert.throws(
      () => deriveScannerBinaryGraphForTestOnly(Buffer.from(body), packages),
      /AEN_D1A_SCANNER_COORDINATOR_BUILD_INVALID/u,
    );
  }
});

test("durable receipt guard permits symbolic/remote locators and rejects host-local paths", () => {
  const result = verifyPathNeutralScannerReceiptForTestOnly({
    activationAuthority: "NONE",
    argv: ["${CAPSULE}/tools/syft", "file:subjects/aend"],
    notice: "file://$GOPATH/pkg/mod/example.test/module@v1.0.0/NOTICE",
    source: "https://vuln.go.dev/vulndb.zip",
    // Pinned scanner PATH is absolute but not a host-local subject path.
    environment: { PATH: "/usr/bin:/bin" },
  });
  assert.equal(result.evidenceAuthority, "NONE_TEST_ONLY_RECEIPT_CHECK");
  verifyPathNeutralScannerReceiptForTestOnly({
    environment: { PATH: "/usr/bin:/bin:/sbin" },
  });
  for (const locator of [
    "/Users/owner/private/input",
    "/opt/homebrew/Cellar/syft/1.48.0/bin/syft",
    "file:///private/tmp/agng/capsule",
    "prefix /var/folders/secret/capsule",
    "/usr/local/bin:/bin",
  ]) {
    assert.throws(
      () => verifyPathNeutralScannerReceiptForTestOnly({ locator }),
      /AEN_D1A_SCANNER_COORDINATOR_RECEIPT_INVALID/u,
    );
  }
});
