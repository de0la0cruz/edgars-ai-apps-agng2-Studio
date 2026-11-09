import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import test from "node:test";

import {
  BUILDER_IMAGE_SCANNER_ORDER,
  BUILDER_IMAGE_STATUS_POLICY,
  OFFLINE_SANDBOX_PROFILE,
  PINNED_DATABASE_ARCHIVE_ROLES,
  PINNED_DATABASE_ARCHIVES,
  PINNED_SCANNER_TOOLS,
  SCANNER_EXECUTOR_LIMITS,
  canonicalReceipt,
  copyExactCapsuleFile,
  createCapsuleDirectoryChain,
  createScannerCapsuleLayout,
  gitleaksInvocation,
  govulnInvocation,
  invocationReceipt,
  offlineSandboxExecutionSpec,
  osvInvocation,
  rejectInheritedScannerEnvironment,
  runClaimedScannerPlan,
  runClaimedScannerPlanForTestOnly,
  scannerEnvironment,
  syftInvocation,
} from "../scripts/scanner-capsule.mjs";

const MODULE_URL = pathToFileURL(path.resolve("aen/release/scripts/scanner-capsule.mjs")).href;
const CLAIM = ".aen-d1a-scanner-claim.v1.json";

function digest(body) {
  return createHash("sha256").update(body).digest("hex");
}

function ownerRoot(t, prefix = "agng-scanner-test-") {
  const root = mkdtempSync(path.join(os.tmpdir(), prefix));
  chmodSync(root, 0o700);
  t.after(() => rmSync(root, { force: true, recursive: true }));
  return root;
}

function writeSource(root, name, body, mode = 0o600) {
  const file = path.join(root, name);
  const bytes = Buffer.from(body);
  writeFileSync(file, bytes, { mode });
  chmodSync(file, mode);
  return {
    file,
    body: bytes,
    bytes: bytes.byteLength,
    sha256: digest(bytes),
    sourceMode: mode,
  };
}

function copyFixture(parent, capsuleRoot, sourceName, relativePath, body, executable = false) {
  const source = writeSource(parent, sourceName, body, executable ? 0o700 : 0o600);
  return copyExactCapsuleFile({
    capsuleRoot,
    sourcePath: source.file,
    relativePath,
    bytes: source.bytes,
    sha256: source.sha256,
    sourceMode: source.sourceMode,
    executable,
  });
}

function fakeCapsule(t, suffix = "one") {
  const parent = ownerRoot(t, `agng-scanner-${suffix}-`);
  const capsuleRoot = path.join(parent, "capsule");
  createScannerCapsuleLayout(capsuleRoot);
  const scratchRoot = path.join(parent, "scratch");
  mkdirSync(scratchRoot, { mode: 0o700 });
  for (const directory of ["home", "tmp"]) {
    mkdirSync(path.join(scratchRoot, directory), { mode: 0o700 });
    for (const tool of ["syft", "osv", "govuln", "gitleaks"]) {
      mkdirSync(path.join(scratchRoot, directory, tool), { mode: 0o700 });
    }
  }
  const tools = {
    syft: copyFixture(parent, capsuleRoot, "syft", "tools/syft", "fake syft\n", true),
    osv: copyFixture(parent, capsuleRoot, "osv-scanner", "tools/osv-scanner", "fake osv\n", true),
    govuln: copyFixture(
      parent,
      capsuleRoot,
      "govulncheck",
      "tools/govulncheck",
      "fake govuln\n",
      true,
    ),
    gitleaks: copyFixture(
      parent,
      capsuleRoot,
      "gitleaks",
      "tools/gitleaks",
      "fake gitleaks\n",
      true,
    ),
  };
  const toolReceipts = Object.fromEntries(
    Object.entries(tools).map(([role, tool]) => [
      role,
      copyFixture(
        parent,
        capsuleRoot,
        `${role}-INSTALL_RECEIPT.json`,
        `tools/receipts/${path.basename(tool.absolutePath)}.INSTALL_RECEIPT.json`,
        `{"tool":"${role}","testOnly":true}\n`,
      ),
    ]),
  );
  const binary = copyFixture(
    parent,
    capsuleRoot,
    "aend",
    "subjects/aend",
    `fake aend ${suffix}\n`,
    true,
  );
  const goMod = copyFixture(
    parent,
    capsuleRoot,
    "go.mod",
    "subjects/aen/node/go.mod",
    "module github.com/de0la0cruz/agng-corpus-architect/aen/node\n",
  );
  const osvDatabase = copyFixture(
    parent,
    capsuleRoot,
    "osv-all.zip",
    PINNED_DATABASE_ARCHIVES.osvGo.relativePath,
    "fake osv database\n",
  );
  const govulnArchive = copyFixture(
    parent,
    capsuleRoot,
    "vulndb.zip",
    PINNED_DATABASE_ARCHIVES.goVulndb.relativePath,
    "fake govuln archive\n",
  );
  const govulnDatabaseFile = copyFixture(
    parent,
    capsuleRoot,
    "index.json",
    "databases/govuln/db/index.json",
    "{}\n",
  );
  const govulnDatabaseReceipt = copyFixture(
    parent,
    capsuleRoot,
    "scanner-database-capsule.v1.json",
    "evidence/scanner-database-capsule.v1.json",
    '{"kind":"test-only-database-receipt"}\n',
  );
  const sourceBundle = copyFixture(
    parent,
    capsuleRoot,
    "source-bundle",
    "subjects/canonical-source-text-bundle.tar",
    "canonical source bundle\n",
  );
  createCapsuleDirectoryChain(
    capsuleRoot,
    "license-inputs/go-mod-cache/example.test/module@v1.0.0",
  );
  const licenseInput = copyFixture(
    parent,
    capsuleRoot,
    "LICENSE",
    "license-inputs/go-mod-cache/example.test/module@v1.0.0/LICENSE",
    "test-only license text\n",
  );
  const licenseContract = copyFixture(
    parent,
    capsuleRoot,
    "d1a-license-inputs.v1.json",
    "contracts/d1a-license-inputs.v1.json",
    '{"kind":"test-only-license-contract"}\n',
  );
  const licenseReceipt = copyFixture(
    parent,
    capsuleRoot,
    "license-capsule.v1.json",
    "evidence/license-capsule.v1.json",
    '{"kind":"test-only-license-receipt"}\n',
  );
  const license = Object.freeze({
    entries: Object.freeze([licenseInput]),
    contractEntry: licenseContract,
    receiptEntry: licenseReceipt,
  });
  const receiptBody = canonicalReceipt({
    activationAuthority: "NONE",
    kind: "agng.aen.d1a.test-only-scanner-capsule.v1",
    suffix,
  }).body;
  const capsuleReceipt = copyFixture(
    parent,
    capsuleRoot,
    "scanner-capsule.v1.json",
    "evidence/scanner-capsule.v1.json",
    receiptBody,
  );
  const invocations = Object.freeze([
    syftInvocation({
      capsuleRoot,
      scratchRoot,
      tool: tools.syft,
      toolReceipt: toolReceipts.syft,
      binary,
      capsuleReceipt,
      license,
    }),
    osvInvocation({
      capsuleRoot,
      scratchRoot,
      tool: tools.osv,
      toolReceipt: toolReceipts.osv,
      goMod,
      databaseArchive: osvDatabase,
      capsuleReceipt,
    }),
    govulnInvocation({
      capsuleRoot,
      scratchRoot,
      tool: tools.govuln,
      toolReceipt: toolReceipts.govuln,
      binary,
      databaseArchive: govulnArchive,
      databaseFiles: Object.freeze([govulnDatabaseFile]),
      databaseReceipt: govulnDatabaseReceipt,
      capsuleReceipt,
    }),
    gitleaksInvocation({
      capsuleRoot,
      scratchRoot,
      tool: tools.gitleaks,
      toolReceipt: toolReceipts.gitleaks,
      sourceBundle,
      capsuleReceipt,
    }),
  ]);
  return {
    parent,
    capsuleRoot,
    scratchRoot,
    tools,
    toolReceipts,
    binary,
    goMod,
    osvDatabase,
    govulnArchive,
    govulnDatabaseFile,
    govulnDatabaseReceipt,
    sourceBundle,
    license,
    capsuleReceipt,
    invocations,
  };
}

function childClaim(claimPath, binding) {
  const program = `
    import { acquireScannerClaim } from ${JSON.stringify(MODULE_URL)};
    try {
      acquireScannerClaim(${JSON.stringify({ claimPath, binding })});
      process.stdout.write("WON\\n");
    } catch (error) {
      if (!String(error).includes("AEN_D1A_SCANNER_ALREADY_CLAIMED")) throw error;
      process.stdout.write("LOST\\n");
    }
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["--input-type=module", "-e", program], {
      env: { PATH: process.env.PATH ?? "/usr/bin:/bin" },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const stdout = [];
    const stderr = [];
    child.stdout.on("data", (chunk) => stdout.push(chunk));
    child.stderr.on("data", (chunk) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (status) => {
      if (status !== 0) {
        reject(new Error(Buffer.concat(stderr).toString("utf8")));
        return;
      }
      resolve(Buffer.concat(stdout).toString("utf8").trim());
    });
  });
}

function allowedStatus(name) {
  return { syft: 0, osv: 1, govuln: 3, gitleaks: 0 }[name];
}

async function testOnlyRun(fixture, overrides = {}) {
  const claimPath = path.join(fixture.parent, CLAIM);
  const invocations = overrides.invocations ?? fixture.invocations;
  return runClaimedScannerPlanForTestOnly({
    claimPath,
    binding: { sourceSha256: "3".repeat(64) },
    prepare:
      overrides.prepare ??
      (async () => ({
        capsuleRoot: fixture.capsuleRoot,
        scratchRoot: fixture.scratchRoot,
        invocations,
      })),
    testOnlyInvoke:
      overrides.testOnlyInvoke ??
      (async ({ name }) => ({
        status: allowedStatus(name),
        stdout: Buffer.from("[]\n"),
        stderr: Buffer.alloc(0),
      })),
    closure: overrides.closure ?? (async () => {}),
  });
}

test("official advisory archives and Cellar tools have exact immutable identities", () => {
  assert.deepEqual(PINNED_DATABASE_ARCHIVE_ROLES, ["osvGo", "osvAlpine", "goVulndb"]);
  assert.deepEqual(BUILDER_IMAGE_SCANNER_ORDER, ["builderImageSbom", "builderImageAdvisoryScan"]);
  assert.deepEqual(BUILDER_IMAGE_STATUS_POLICY, {
    builderImageSbom: [0],
    builderImageAdvisoryScan: [0, 1],
  });
  assert.deepEqual(PINNED_DATABASE_ARCHIVES.osvGo, {
    kind: "OSV_GO_ALL_ZIP",
    url: "https://osv-vulnerabilities.storage.googleapis.com/Go/all.zip",
    relativePath: "databases/osv-root/osv-scanner/Go/all.zip",
    bytes: 10_940_978,
    sha256: "bb5942417f351850cbaaae97002a98014af362448c9109d1350826a26cc541ca",
  });
  assert.deepEqual(PINNED_DATABASE_ARCHIVES.osvAlpine, {
    kind: "OSV_ALPINE_ALL_ZIP",
    url: "https://osv-vulnerabilities.storage.googleapis.com/Alpine/all.zip",
    relativePath: "databases/osv-root/osv-scanner/Alpine/all.zip",
    bytes: 3_992_825,
    sha256: "634f9a6e040ca2867dca6e6bf92a64a0f5840f7e48a02fe6aed7ea1cce6e8fb4",
    expandedTree: {
      fileCount: 4_415,
      totalBytes: 18_721_106,
      sourceSetSha256: "d49d966a235a03091ebfa17123f9a019dd9298d9ce46ed441e320febf254592c",
    },
    ecosystem: "Alpine",
    requiredAffectedEcosystem: "Alpine:v3.24",
  });
  assert.deepEqual(PINNED_DATABASE_ARCHIVES.goVulndb, {
    kind: "GO_VULNDB_ZIP",
    url: "https://vuln.go.dev/vulndb.zip",
    relativePath: "databases/govuln/vulndb.zip",
    bytes: 3_059_372,
    sha256: "3c14c85faa7dfec98bb68abb14e6916aa11e941a9ced92269d330b5cb1fc8c8c",
    expandedTree: {
      fileCount: 4_137,
      totalBytes: 6_155_130,
      sourceSetSha256: "d55c6bca3d10f2bac737d30d23cec3d0a5cd301cfcc5a299c621964e7d1a1138",
    },
  });
  for (const tool of Object.values(PINNED_SCANNER_TOOLS)) {
    assert.equal(tool.binaryPath.startsWith("/opt/homebrew/Cellar/"), true);
    assert.equal(tool.binaryPath.startsWith("/opt/homebrew/bin/"), false);
    assert.match(tool.binarySha256, /^[a-f0-9]{64}$/u);
    assert.match(tool.receiptSha256, /^[a-f0-9]{64}$/u);
    assert.match(tool.bottleSha256, /^[a-f0-9]{64}$/u);
  }
});

test("capsule and exact copies are owner-only, exclusive, and reject aliases", (t) => {
  const parent = ownerRoot(t);
  const capsuleRoot = path.join(parent, "capsule");
  const layout = createScannerCapsuleLayout(capsuleRoot);
  assert.equal(lstatSync(capsuleRoot).mode & 0o777, 0o700);
  assert.equal(lstatSync(layout.home).mode & 0o777, 0o700);
  assert.equal(
    lstatSync(path.join(capsuleRoot, "databases/osv-root/osv-scanner/Alpine")).mode & 0o777,
    0o700,
  );

  const source = writeSource(parent, "subject", "exact subject bytes\n", 0o640);
  const copied = copyExactCapsuleFile({
    capsuleRoot,
    sourcePath: source.file,
    relativePath: "subjects/subject",
    bytes: source.bytes,
    sha256: source.sha256,
    sourceMode: source.sourceMode,
  });
  assert.deepEqual(readFileSync(copied.absolutePath), source.body);
  assert.equal(lstatSync(copied.absolutePath).mode & 0o777, 0o600);
  assert.equal(lstatSync(copied.absolutePath).nlink, 1);
  assert.throws(
    () =>
      copyExactCapsuleFile({
        capsuleRoot,
        sourcePath: source.file,
        relativePath: "subjects/subject",
        bytes: source.bytes,
        sha256: source.sha256,
        sourceMode: source.sourceMode,
      }),
    /AEN_D1A_SCANNER_COPY_EXISTS/u,
  );

  const symlink = path.join(parent, "source-link");
  const hardlink = path.join(parent, "source-hardlink");
  symlinkSync(source.file, symlink);
  linkSync(source.file, hardlink);
  for (const [name, sourcePath] of [
    ["symlink", symlink],
    ["hardlink", hardlink],
  ]) {
    assert.throws(
      () =>
        copyExactCapsuleFile({
          capsuleRoot,
          sourcePath,
          relativePath: `subjects/${name}`,
          bytes: source.bytes,
          sha256: source.sha256,
          sourceMode: source.sourceMode,
        }),
      /AEN_D1A_SCANNER_INPUT_INVALID/u,
    );
    assert.equal(existsSync(path.join(capsuleRoot, `subjects/${name}`)), false);
  }
});

test("validated nested capsule directories are created owner-private without aliases", (t) => {
  const parent = ownerRoot(t, "agng-scanner-nested-");
  const capsuleRoot = path.join(parent, "capsule");
  createScannerCapsuleLayout(capsuleRoot);
  const nested = createCapsuleDirectoryChain(capsuleRoot, "databases/govuln/db/ID/GO-2026");
  assert.equal(nested, path.join(capsuleRoot, "databases/govuln/db/ID/GO-2026"));
  for (const directory of [path.join(capsuleRoot, "databases/govuln/db/ID"), nested]) {
    const stat = lstatSync(directory);
    assert.equal(stat.isDirectory(), true);
    assert.equal(stat.isSymbolicLink(), false);
    assert.equal(stat.mode & 0o777, 0o700);
  }
  assert.throws(
    () => createCapsuleDirectoryChain(capsuleRoot, "databases/govuln/db/../escape"),
    /AEN_RELEASE_PATH_INVALID/u,
  );
});

test("O_EXCL claim permits exactly one concurrent claimant", async (t) => {
  const root = ownerRoot(t, "agng-scanner-claim-race-");
  const claimPath = path.join(root, CLAIM);
  const binding = { runId: "1".repeat(32), sourceSha256: "2".repeat(64) };
  const outcomes = await Promise.all(
    Array.from({ length: 8 }, () => childClaim(claimPath, binding)),
  );
  assert.equal(outcomes.filter((value) => value === "WON").length, 1);
  assert.equal(outcomes.filter((value) => value === "LOST").length, 7);
  assert.equal(existsSync(claimPath), true);
  assert.equal(lstatSync(claimPath).mode & 0o777, 0o600);
});

test("production claim admits eight exact digests plus run ID and rejects any tenth field", async (t) => {
  const root = ownerRoot(t, "agng-scanner-production-claim-");
  const binding = {
    runId: "1".repeat(32),
    buildSubjectsSha256: "2".repeat(64),
    buildPlanSha256: "3".repeat(64),
    buildLineageSha256: "4".repeat(64),
    capsuleIdentitySha256: "5".repeat(64),
    goModSha256: "6".repeat(64),
    scannerPolicySha256: "7".repeat(64),
    sourceBindingSha256: "8".repeat(64),
    sourceBundleSha256: "9".repeat(64),
  };
  const acceptedRoot = path.join(root, "accepted");
  const rejectedRoot = path.join(root, "rejected");
  mkdirSync(acceptedRoot, { mode: 0o700 });
  mkdirSync(rejectedRoot, { mode: 0o700 });
  assert.equal(await childClaim(path.join(acceptedRoot, CLAIM), binding), "WON");
  await assert.rejects(
    childClaim(path.join(rejectedRoot, CLAIM), {
      ...binding,
      unexpectedSha256: "a".repeat(64),
    }),
    /AEN_D1A_SCANNER_CLAIM_INVALID/u,
  );
});

test("four invocation contracts are exact and receipts bind every tracked identity", (t) => {
  const fixture = fakeCapsule(t);
  assert.deepEqual(
    fixture.invocations.map((invocation) => invocation.name),
    ["syft", "osv", "govuln", "gitleaks"],
  );
  const [syft, osv, govuln, gitleaks] = fixture.invocations;
  assert.deepEqual(syft.argv.slice(1), [
    `file:${fixture.binary.relativePath}`,
    "--quiet",
    "--output",
    "spdx-json",
  ]);
  assert.equal(
    syft.environment.SYFT_GOLANG_LOCAL_MOD_CACHE_DIR,
    path.join(fixture.capsuleRoot, "license-inputs/go-mod-cache"),
  );
  assert.equal(syft.environment.SYFT_GOLANG_SEARCH_LOCAL_MOD_CACHE_LICENSES, "true");
  assert.equal(syft.environment.SYFT_GOLANG_SEARCH_REMOTE_LICENSES, "false");
  assert.equal(syft.environment.SYFT_LICENSE_CONTENT, "all");
  assert.ok(syft.trackedFiles.includes(fixture.license.entries[0]));
  assert.ok(syft.trackedFiles.includes(fixture.license.contractEntry));
  assert.ok(syft.trackedFiles.includes(fixture.license.receiptEntry));
  assert.equal(osv.argv.filter((argument) => argument === "-L").length, 1);
  assert.equal(osv.argv.at(-1), fixture.goMod.relativePath);
  assert.equal(
    osv.argv.some((argument) => argument.includes("pnpm")),
    false,
  );
  assert.ok(osv.argv.includes("--offline-vulnerabilities"));
  assert.ok(osv.argv.includes("--no-call-analysis=go"));
  assert.deepEqual(govuln.argv.slice(2, 5), ["-mode=binary", "-scan=symbol", "-format=json"]);
  assert.equal(gitleaks.argv[1], "stdin");
  assert.ok(gitleaks.argv.includes("--ignore-gitleaks-allow"));
  for (const invocation of fixture.invocations) {
    assert.equal(Object.isFrozen(invocation.trackedFiles), true);
    assert.equal(invocation.trackedFiles.length > 0, true);
    assert.equal(invocation.trackedFiles.every(Object.isFrozen), true);
    const receipt = invocationReceipt(invocation).value;
    assert.equal(receipt.scratchRoot, "${SCRATCH}");
    assert.equal(receipt.environment.HOME.startsWith("${SCRATCH}/home/"), true);
    assert.equal(JSON.stringify(receipt).includes(fixture.scratchRoot), false);
    assert.equal(receipt.trackedFiles.length, invocation.trackedFiles.length);
    assert.deepEqual(receipt.capsuleReceipt, {
      bytes: fixture.capsuleReceipt.bytes,
      destinationMode: 0o600,
      relativePath: "evidence/scanner-capsule.v1.json",
      sha256: fixture.capsuleReceipt.sha256,
    });
  }
  assert.throws(
    () =>
      syftInvocation({
        capsuleRoot: fixture.capsuleRoot,
        scratchRoot: fixture.scratchRoot,
        tool: fixture.tools.syft,
        toolReceipt: fixture.toolReceipts.syft,
        binary: fixture.binary,
        capsuleReceipt: fixture.capsuleReceipt,
      }),
    /AEN_D1A_SCANNER_LICENSE_CAPSULE_INVALID/u,
  );
  assert.throws(
    () =>
      syftInvocation({
        capsuleRoot: fixture.capsuleRoot,
        scratchRoot: fixture.capsuleRoot,
        tool: fixture.tools.syft,
        toolReceipt: fixture.toolReceipts.syft,
        binary: fixture.binary,
        capsuleReceipt: fixture.capsuleReceipt,
        license: fixture.license,
      }),
    /AEN_D1A_SCANNER_SCRATCH_INVALID/u,
  );
});

test("sandbox execution spec is exact, sanitized, network-denied, bounded, and shell-free", (t) => {
  const fixture = fakeCapsule(t);
  const spec = offlineSandboxExecutionSpec(fixture.invocations[0]);
  assert.equal(OFFLINE_SANDBOX_PROFILE, "(version 1)\n(allow default)\n(deny network*)\n");
  assert.equal(spec.executable, "/usr/bin/sandbox-exec");
  assert.deepEqual(spec.args.slice(0, 2), ["-p", OFFLINE_SANDBOX_PROFILE]);
  assert.deepEqual(spec.args.slice(2), fixture.invocations[0].argv);
  assert.equal(spec.options.shell, false);
  assert.deepEqual(spec.options.stdio, ["pipe", "pipe", "pipe"]);
  assert.equal(spec.options.env.PATH, "/usr/bin:/bin");
  assert.equal(Object.hasOwn(spec.options.env, "HOME"), true);
  assert.equal(Object.hasOwn(spec.options.env, "HTTPS_PROXY"), false);
  assert.deepEqual(SCANNER_EXECUTOR_LIMITS, {
    stdoutBytes: 160 * 1024 * 1024,
    stderrBytes: 8 * 1024 * 1024,
    milliseconds: 15 * 60 * 1000,
  });
});

test("runner rejects preloaded writable scratch before any scanner invocation", async (t) => {
  const fixture = fakeCapsule(t, "preloaded-scratch");
  writeFileSync(path.join(fixture.scratchRoot, "home/syft/config.yaml"), "hostile: true\n", {
    mode: 0o600,
  });
  let invoked = false;
  await assert.rejects(
    testOnlyRun(fixture, {
      testOnlyInvoke: async () => {
        invoked = true;
        return { status: 0, stdout: Buffer.from("[]\n"), stderr: Buffer.alloc(0) };
      },
    }),
    /AEN_D1A_SCANNER_SCRATCH_INVALID/u,
  );
  assert.equal(invoked, false);
  assert.equal(existsSync(path.join(fixture.parent, CLAIM)), true);
});

test("test-only runner preserves exact order and never represents evidence authority", async (t) => {
  const fixture = fakeCapsule(t);
  const observed = [];
  const result = await testOnlyRun(fixture, {
    testOnlyInvoke: async ({ name, input, argv }) => {
      observed.push(name);
      assert.equal(argv[0], fixture.tools[name].absolutePath);
      if (name === "gitleaks")
        assert.deepEqual(input, readFileSync(fixture.sourceBundle.absolutePath));
      else assert.equal(input, null);
      return {
        status: allowedStatus(name),
        stdout: Buffer.from("[]\n"),
        stderr: Buffer.alloc(0),
      };
    },
    closure: async ({ claim, completed, runnerAuthority }) => {
      assert.equal(existsSync(path.join(fixture.parent, CLAIM)), true);
      assert.equal(claim.executionMode, "TEST_ONLY_INJECTED_EXECUTOR_NO_EVIDENCE");
      assert.equal(runnerAuthority, "EXECUTION_ONLY_SEMANTIC_SCANNER_CLOSURE_NOT_CLAIMED");
      assert.equal(
        completed.every((entry) => entry.evidenceAuthority === "NONE_TEST_ONLY_INJECTED_EXECUTOR"),
        true,
      );
    },
  });
  assert.deepEqual(observed, ["syft", "osv", "govuln", "gitleaks"]);
  assert.equal(result.executionMode, "TEST_ONLY_INJECTED_EXECUTOR_NO_EVIDENCE");
  assert.equal(existsSync(path.join(fixture.parent, CLAIM)), false);
});

test("empty, reordered, cross-capsule, and under-tracked plans fail before invocation", async (t) => {
  for (const scenario of ["empty", "reordered", "cross-capsule", "under-tracked"]) {
    await t.test(scenario, async (t) => {
      const first = fakeCapsule(t, `${scenario}-first`);
      let invocations;
      if (scenario === "empty") invocations = Object.freeze([]);
      else if (scenario === "reordered") {
        invocations = Object.freeze([
          first.invocations[1],
          first.invocations[0],
          first.invocations[2],
          first.invocations[3],
        ]);
      } else if (scenario === "cross-capsule") {
        const second = fakeCapsule(t, `${scenario}-second`);
        invocations = Object.freeze([...first.invocations.slice(0, 3), second.invocations[3]]);
      } else {
        const gitleaks = first.invocations[3];
        const hostile = Object.freeze({
          ...gitleaks,
          trackedFiles: Object.freeze(
            gitleaks.trackedFiles.filter(
              (identity) => identity.absolutePath !== first.tools.gitleaks.absolutePath,
            ),
          ),
        });
        invocations = Object.freeze([...first.invocations.slice(0, 3), hostile]);
      }
      let called = false;
      await assert.rejects(
        testOnlyRun(first, {
          invocations,
          testOnlyInvoke: async () => {
            called = true;
            return { status: 0, stdout: Buffer.from("[]\n"), stderr: Buffer.alloc(0) };
          },
        }),
        /AEN_D1A_SCANNER_(?:PLAN|ARGV|TRACKING)_INVALID/u,
      );
      assert.equal(called, false);
      assert.equal(existsSync(path.join(first.parent, CLAIM)), true);
    });
  }
});

test("every scanner rejects statuses outside its exact policy and retains the claim", async (t) => {
  for (const [target, invalidStatus] of [
    ["syft", 1],
    ["osv", 2],
    ["govuln", 1],
    ["gitleaks", 42],
  ]) {
    await t.test(target, async (t) => {
      const fixture = fakeCapsule(t, `status-${target}`);
      await assert.rejects(
        testOnlyRun(fixture, {
          testOnlyInvoke: async ({ name }) => ({
            status: name === target ? invalidStatus : allowedStatus(name),
            stdout: Buffer.from("[]\n"),
            stderr: Buffer.alloc(0),
          }),
        }),
        /AEN_D1A_SCANNER_STATUS_INVALID/u,
      );
      assert.equal(existsSync(path.join(fixture.parent, CLAIM)), true);
    });
  }
});

test("prepare, invocation, mutation, and closure failures retain the claim", async (t) => {
  for (const scenario of ["prepare", "invoke", "mutation", "closure"]) {
    await t.test(scenario, async (t) => {
      const fixture = fakeCapsule(t, `failure-${scenario}`);
      const options = {};
      if (scenario === "prepare") {
        options.prepare = async () => {
          throw new Error("injected preparation failure");
        };
      } else if (scenario === "invoke") {
        options.testOnlyInvoke = async () => {
          throw new Error("injected scanner failure");
        };
      } else if (scenario === "mutation") {
        options.testOnlyInvoke = async ({ name }) => {
          if (name === "syft") {
            assert.throws(() => fixture.invocations[0].trackedFiles.pop(), TypeError);
            writeFileSync(fixture.tools.syft.absolutePath, "hostile replacement\n", {
              mode: 0o700,
            });
          }
          return {
            status: allowedStatus(name),
            stdout: Buffer.from("[]\n"),
            stderr: Buffer.alloc(0),
          };
        };
      } else {
        options.closure = async () => {
          throw new Error("injected closure failure");
        };
      }
      await assert.rejects(testOnlyRun(fixture, options));
      assert.equal(existsSync(path.join(fixture.parent, CLAIM)), true);
    });
  }
});

test("plan and tracked snapshots cannot be redirected during an awaited invocation", async (t) => {
  const fixture = fakeCapsule(t, "snapshot");
  const mutablePlan = [...fixture.invocations];
  const observed = [];
  await testOnlyRun(fixture, {
    invocations: mutablePlan,
    testOnlyInvoke: async ({ name }) => {
      observed.push(name);
      if (name === "syft") {
        mutablePlan.reverse();
        assert.equal(Object.isFrozen(fixture.invocations[0].trackedFiles), true);
      }
      return {
        status: allowedStatus(name),
        stdout: Buffer.from("[]\n"),
        stderr: Buffer.alloc(0),
      };
    },
  });
  assert.deepEqual(observed, ["syft", "osv", "govuln", "gitleaks"]);
});

test("semantic closure cannot mutate captured output without retaining the claim", async (t) => {
  const fixture = fakeCapsule(t, "closure-result-mutation");
  await assert.rejects(
    testOnlyRun(fixture, {
      closure: async ({ completed }) => {
        completed[0].result.stdout[0] ^= 0xff;
      },
    }),
    /AEN_D1A_SCANNER_RESULT_DRIFT/u,
  );
  assert.equal(existsSync(path.join(fixture.parent, CLAIM)), true);
});

test("production runner rejects injected executors and unpinned test fixtures", async (t) => {
  const fixture = fakeCapsule(t, "production-boundary");
  await assert.rejects(
    runClaimedScannerPlan({
      claimPath: path.join(fixture.parent, CLAIM),
      binding: { sourceSha256: "4".repeat(64) },
      prepare: async () => ({
        capsuleRoot: fixture.capsuleRoot,
        scratchRoot: fixture.scratchRoot,
        invocations: fixture.invocations,
      }),
      invoke: async () => ({ status: 0, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) }),
      closure: async () => {},
    }),
    /does not accept an injected invoker/u,
  );
  assert.equal(existsSync(path.join(fixture.parent, CLAIM)), false);

  await assert.rejects(
    runClaimedScannerPlan({
      claimPath: path.join(fixture.parent, CLAIM),
      binding: { sourceSha256: "4".repeat(64) },
      prepare: async () => ({
        capsuleRoot: fixture.capsuleRoot,
        scratchRoot: fixture.scratchRoot,
        invocations: fixture.invocations,
      }),
      closure: async () => assert.fail("closure must not run for unpinned tools"),
    }),
    /AEN_D1A_SCANNER_(?:PLAN|PIN)_INVALID/u,
  );
  assert.equal(existsSync(path.join(fixture.parent, CLAIM)), true);
});

test("environment projection rejects inherited homes, proxies, providers, and Keychain channels", (t) => {
  for (const key of [
    "HOME",
    "PATH",
    "HTTPS_PROXY",
    "OPENAI_API_KEY",
    "ANTHROPIC_API_KEY",
    "NETLIFY_AUTH_TOKEN",
    "DATABASE_URL",
    "SSH_AUTH_SOCK",
    "KEYCHAIN_PATH",
  ]) {
    assert.throws(
      () => rejectInheritedScannerEnvironment({ [key]: "host value" }),
      /AEN_D1A_SCANNER_ENV_INVALID/u,
    );
  }
  const fixture = fakeCapsule(t, "environment");
  const first = scannerEnvironment("osv", fixture.capsuleRoot, fixture.scratchRoot, {
    SHELL: "/bin/zsh",
  });
  const second = scannerEnvironment("osv", fixture.capsuleRoot, fixture.scratchRoot, {
    UNUSED: "ignored",
  });
  assert.deepEqual(first, second);
  assert.equal(first.PATH, "/usr/bin:/bin");
  assert.equal(first.HOME, path.join(fixture.scratchRoot, "home", "osv"));
  assert.equal(first.TMPDIR, path.join(fixture.scratchRoot, "tmp", "osv"));
  assert.notEqual(
    first.HOME,
    scannerEnvironment("syft", fixture.capsuleRoot, fixture.scratchRoot).HOME,
  );
  assert.equal(Object.hasOwn(first, "HTTPS_PROXY"), false);
});

test("canonical receipts are deterministic and reject secret fields", () => {
  const first = canonicalReceipt({ z: 1, nested: { b: 2, a: 1 }, a: "value" });
  const second = canonicalReceipt({ a: "value", nested: { a: 1, b: 2 }, z: 1 });
  assert.deepEqual(first.body, second.body);
  assert.equal(first.sha256, second.sha256);
  assert.throws(
    () => canonicalReceipt({ accessToken: "must-not-enter-evidence" }),
    /AEN_D1A_SCANNER_RECEIPT_INVALID/u,
  );
  for (const unsafe of ["__proto__", "prototype", "constructor"]) {
    assert.throws(
      () => canonicalReceipt(JSON.parse(`{"${unsafe}":{"run":"A"}}`)),
      /AEN_D1A_SCANNER_RECEIPT_INVALID/u,
    );
  }
});
