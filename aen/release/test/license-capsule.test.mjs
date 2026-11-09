import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import {
  chmodSync,
  copyFileSync,
  linkSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  D1A_LICENSE_INPUT_CONTRACT_BODY,
  D1A_LICENSE_INPUT_PINS,
  createTestOnlyVerifiedLicenseContract,
  deriveLicenseClosureEvidence,
  loadLicenseInputContract,
  materializeLicenseCapsule,
  materializeLicenseCapsuleForTestOnly,
  verifyLicenseCapsuleForTestOnly,
  verifyLicenseClosureEvidence,
  verifyLicenseInputContract,
} from "../scripts/license-capsule.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const CONTRACT_PATH = path.join(HERE, "../contracts/d1a-license-inputs.v1.json");
const CONTRACT = JSON.parse(readFileSync(CONTRACT_PATH, "utf8"));
const SHA_A = "a".repeat(64);
const SHA_B = "b".repeat(64);

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function digest(body) {
  return createHash("sha256").update(body).digest("hex");
}

function compare(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

function identity(value) {
  return value.modulePath + "\0" + value.version;
}

function fixture() {
  const root = mkdtempSync(path.join(tmpdir(), "aen-license-capsule-test-"));
  chmodSync(root, 0o700);
  const capsuleRoot = path.join(root, "capsule");
  const moduleCacheRoot = path.join(root, "module-cache");
  const moduleRoot = path.join(moduleCacheRoot, "example.test/module@v1.2.3");
  const stdlibRoot = path.join(root, "stdlib");
  for (const directory of [capsuleRoot, moduleCacheRoot, stdlibRoot]) {
    mkdirSync(directory, { mode: 0o700 });
    chmodSync(directory, 0o700);
  }
  mkdirSync(moduleRoot, { recursive: true, mode: 0o700 });
  for (
    let current = moduleCacheRoot;
    current !== moduleRoot;
    current = path.join(current, path.relative(current, moduleRoot).split(path.sep)[0])
  ) {
    chmodSync(current, 0o700);
    if (current === moduleRoot) break;
  }
  chmodSync(moduleRoot, 0o700);

  const moduleLicensePath = path.join(moduleRoot, "LICENSE");
  const stdlibLicensePath = path.join(stdlibRoot, "LICENSE");
  const stdlibPatentsPath = path.join(stdlibRoot, "PATENTS");
  const bodies = {
    module: Buffer.from("test-only dependency license\n", "utf8"),
    stdlibLicense: Buffer.from("test-only stdlib license\n", "utf8"),
    stdlibPatents: Buffer.from("test-only stdlib patents\n", "utf8"),
  };
  for (const [filePath, body] of [
    [moduleLicensePath, bodies.module],
    [stdlibLicensePath, bodies.stdlibLicense],
    [stdlibPatentsPath, bodies.stdlibPatents],
  ]) {
    writeFileSync(filePath, body, { mode: 0o600 });
    chmodSync(filePath, 0o600);
  }
  const files = [
    {
      modulePath: "example.test/module",
      version: "v1.2.3",
      relativePath: "LICENSE",
      sourceKind: "GO_MODULE_CACHE",
      category: "LICENSE",
      bytes: bodies.module.byteLength,
      sha256: digest(bodies.module),
    },
    {
      modulePath: "stdlib",
      version: "go1.25.12",
      relativePath: "LICENSE",
      sourceKind: "GO_TOOLCHAIN",
      category: "LICENSE",
      bytes: bodies.stdlibLicense.byteLength,
      sha256: digest(bodies.stdlibLicense),
    },
    {
      modulePath: "stdlib",
      version: "go1.25.12",
      relativePath: "PATENTS",
      sourceKind: "GO_TOOLCHAIN",
      category: "PATENTS",
      bytes: bodies.stdlibPatents.byteLength,
      sha256: digest(bodies.stdlibPatents),
    },
  ].sort((left, right) =>
    compare(identity(left) + "\0" + left.relativePath, identity(right) + "\0" + right.relativePath),
  );
  return {
    root,
    capsuleRoot,
    moduleCacheRoot,
    moduleLicensePath,
    stdlibLicensePath,
    stdlibPatentsPath,
    files,
    cleanup() {
      rmSync(root, { recursive: true, force: true });
    },
  };
}

function materializeOptions(value, verifiedContract) {
  return {
    capsuleRoot: value.capsuleRoot,
    moduleCacheRoot: value.moduleCacheRoot,
    stdlibLicensePath: value.stdlibLicensePath,
    stdlibPatentsPath: value.stdlibPatentsPath,
    verifiedContract,
  };
}

function expectedSyftConcluded(contract, dependency) {
  const tokens = [...dependency.expectedObservedSpdxExpressions];
  const notice = contract.reviewedNonSpdxNotices.find(
    (entry) => identity(entry) === identity(dependency),
  );
  if (notice) tokens.push("LicenseRef-" + notice.sha256);
  return tokens.join(" AND ");
}

function syftProjection(contract, binarySha256 = SHA_A) {
  const packages = [];
  let nextId = 100;
  function add(name, version, licenseConcluded, licenseDeclared) {
    const entry = {
      spdxId: "SPDXRef-" + String(nextId).padStart(3, "0"),
      name,
      version,
      licenseConcluded,
      licenseDeclared,
      licenseInfoFromFiles: [],
    };
    nextId += 1;
    packages.push(entry);
    return entry;
  }
  add("aend", "sha256:" + binarySha256, "NOASSERTION", "NOASSERTION");
  for (const dependency of contract.binaryGraph.dependencies) {
    add(
      dependency.modulePath,
      dependency.version,
      expectedSyftConcluded(contract, dependency),
      "NOASSERTION",
    );
  }
  add(
    contract.binaryGraph.mainModule.modulePath,
    contract.binaryGraph.mainModule.version,
    "NOASSERTION",
    "NOASSERTION",
  );
  add("stdlib", "go1.25.12", "NOASSERTION", "BSD-3-Clause");
  packages.sort((left, right) => compare(left.spdxId, right.spdxId));
  const modules = packages
    .filter(
      (entry) =>
        entry.name === "stdlib" ||
        contract.binaryGraph.dependencies.some(
          (dependency) =>
            dependency.modulePath === entry.name && dependency.version === entry.version,
        ),
    )
    .map((entry) => ({
      name: entry.name,
      version: entry.version,
      spdxId: entry.spdxId,
      licenseConcluded: entry.licenseConcluded,
      licenseDeclared: entry.licenseDeclared,
      licenseInfoFromFiles: [],
    }))
    .sort((left, right) =>
      compare(left.name + "\0" + left.version, right.name + "\0" + right.version),
    );
  const extractedLicenses = contract.reviewedNonSpdxNotices
    .map((notice) => ({
      licenseId: "LicenseRef-" + notice.sha256,
      textBytes: notice.bytes,
      textSha256: notice.sha256,
      seeAlsos: [
        "file://$GOPATH/pkg/mod/" +
          notice.modulePath +
          "@" +
          notice.version +
          "/" +
          notice.relativePath,
      ],
    }))
    .sort((left, right) => compare(left.licenseId, right.licenseId));
  return {
    scanner: "syft",
    format: "spdx-json@2.3",
    packageCount: packages.length,
    moduleCount: modules.length,
    packages,
    modules,
    extractedLicenses,
  };
}

test("the production contract is exact, immutable, and body-pinned", () => {
  const body = readFileSync(CONTRACT_PATH);
  assert.equal(body.byteLength, D1A_LICENSE_INPUT_CONTRACT_BODY.bytes);
  assert.equal(digest(body), D1A_LICENSE_INPUT_CONTRACT_BODY.sha256);
  const verified = loadLicenseInputContract(CONTRACT_PATH);
  assert.deepEqual(verified.summary, {
    identityCount: 56,
    dependencyCount: 54,
    fileCount: 84,
    dependencyFileCount: 82,
    stdlibFileCount: 2,
    licenseFileCount: 70,
    noticeFileCount: 6,
    patentsFileCount: 8,
    totalBytes: 327196,
    uniqueContentSha256Count: 50,
    identitySetSha256: D1A_LICENSE_INPUT_PINS.identitySetSha256,
    fileSetSha256: D1A_LICENSE_INPUT_PINS.fileSetSha256,
    semanticSha256: D1A_LICENSE_INPUT_PINS.semanticSha256,
  });
  assert.equal(Object.isFrozen(verified), true);
  assert.equal(Object.isFrozen(verified.files), true);

  const root = mkdtempSync(path.join(tmpdir(), "aen-license-contract-body-"));
  try {
    const drifted = path.join(root, "drifted.json");
    copyFileSync(CONTRACT_PATH, drifted);
    writeFileSync(drifted, Buffer.concat([body, Buffer.from(" ")]));
    assert.throws(
      () => loadLicenseInputContract(drifted),
      /body differs from its exact reviewed identity/u,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("the production contract fails closed on semantic, identity, file, and authority drift", () => {
  const mutations = [
    (value) => {
      value.scope.distributionAuthorized = true;
    },
    (value) => {
      value.scope.publicReleaseAllowed = true;
    },
    (value) => {
      value.scope.legalConclusion = true;
    },
    (value) => {
      value.scope.thirdPartyNoAssertionAllowed = true;
    },
    (value) => {
      value.activationAuthority = "DEVNET";
    },
    (value) => {
      value.binaryGraph.dependencies[0].h1Digest = "h1:" + "A".repeat(43) + "=";
    },
    (value) => {
      value.binaryGraph.dependencies[0].expectedObservedSpdxExpressions = [];
    },
    (value) => {
      value.binaryGraph.dependencies[5].expectedObservedSpdxExpressions.reverse();
    },
    (value) => {
      value.binaryGraph.dependencies.reverse();
    },
    (value) => {
      value.binaryGraph.dependencies[0] = clone(value.binaryGraph.dependencies[1]);
    },
    (value) => {
      value.files[0].sha256 = SHA_A;
    },
    (value) => {
      value.files[0].bytes += 1;
    },
    (value) => {
      value.files[0].category = "NOTICE";
    },
    (value) => {
      value.files[0].sourceKind = "GO_TOOLCHAIN";
    },
    (value) => {
      value.files[0].relativePath = "../LICENSE";
    },
    (value) => {
      value.files.reverse();
    },
    (value) => {
      value.files.pop();
    },
    (value) => {
      value.reviewedNonSpdxNotices[0].syftLicenseRef = "sha256:" + SHA_A;
    },
    (value) => {
      value.scannerFalsePositiveExclusions[0].reason = "SOURCE_FILE";
    },
    (value) => {
      value.scannerFalsePositiveExclusions[0].relativePath = "LICENSE";
    },
    (value) => {
      value.firstPartyNoAssertion.publicReleaseAllowed = true;
    },
    (value) => {
      value.summary.fileSetSha256 = SHA_A;
    },
    (value) => {
      value.unreviewed = true;
    },
  ];
  for (const mutate of mutations) {
    const candidate = clone(CONTRACT);
    mutate(candidate);
    assert.throws(() => verifyLicenseInputContract(candidate));
  }
});

test("the exact scanner projection derives a non-legal, owner-local engineering closure", () => {
  const contract = verifyLicenseInputContract(clone(CONTRACT));
  const projection = syftProjection(contract);
  const result = deriveLicenseClosureEvidence({
    verifiedContract: contract,
    syftProjection: projection,
    expectedBinarySha256: SHA_A,
    goModulesSha256: SHA_B,
  });
  assert.equal(result.status, "COMPLETE_ENGINEERING_INVENTORY_NO_UNKNOWN_THIRD_PARTY_OBSERVATIONS");
  assert.equal(result.legalAdvice, false);
  assert.equal(result.legalConclusion, false);
  assert.equal(result.legalConjunctionInferred, false);
  assert.equal(result.distributionAuthorized, false);
  assert.equal(result.publicReleaseAllowed, false);
  assert.equal(result.unknownThirdPartyObservationCount, 0);
  assert.equal(result.reviewedNonSpdxNoticeCount, 3);
  assert.equal(result.firstPartyNoAssertionCount, 1);
  assert.ok(result.observedThirdPartySpdxExpressions.includes("MPL-2.0"));
  assert.equal(result.binarySha256, SHA_A);
  assert.equal(result.goModulesSha256, SHA_B);
  assert.deepEqual(
    verifyLicenseClosureEvidence(clone(result), {
      verifiedContract: contract,
      syftProjection: projection,
      expectedBinarySha256: SHA_A,
      goModulesSha256: SHA_B,
    }),
    result,
  );
});

test("license closure rejects unknown, missing, widened, and misclassified Syft observations", () => {
  const contract = verifyLicenseInputContract(clone(CONTRACT));
  const cases = [
    (projection) => {
      projection.packages.find((entry) => entry.name === "github.com/beorn7/perks").version =
        "v9.9.9";
    },
    (projection) => {
      projection.packages.find(
        (entry) => entry.name === "github.com/beorn7/perks",
      ).licenseConcluded = "NOASSERTION";
    },
    (projection) => {
      projection.packages.find(
        (entry) => entry.name === "github.com/hashicorp/golang-lru/v2",
      ).licenseConcluded = "BSD-3-Clause";
    },
    (projection) => {
      projection.packages.find(
        (entry) => entry.name === "github.com/beorn7/perks",
      ).licenseConcluded = "MIT OR Apache-2.0";
    },
    (projection) => {
      projection.packages.find((entry) => entry.name === "stdlib").licenseDeclared = "NOASSERTION";
    },
    (projection) => {
      projection.packages.find((entry) => entry.name === "aend").name = "aend-other";
    },
    (projection) => {
      projection.modules[0].licenseConcluded = "Apache-2.0";
    },
    (projection) => {
      projection.extractedLicenses[0].textSha256 = SHA_A;
    },
    (projection) => {
      projection.extractedLicenses.reverse();
    },
  ];
  for (const mutate of cases) {
    const projection = syftProjection(contract);
    mutate(projection);
    assert.throws(
      () =>
        deriveLicenseClosureEvidence({
          verifiedContract: contract,
          syftProjection: projection,
          expectedBinarySha256: SHA_A,
          goModulesSha256: SHA_B,
        }),
      /AEN_D1A_LICENSE_CLOSURE_INVALID/u,
    );
  }

  const projection = syftProjection(contract);
  const closure = deriveLicenseClosureEvidence({
    verifiedContract: contract,
    syftProjection: projection,
    expectedBinarySha256: SHA_A,
    goModulesSha256: SHA_B,
  });
  const widened = clone(closure);
  widened.distributionAuthorized = true;
  assert.throws(
    () =>
      verifyLicenseClosureEvidence(widened, {
        verifiedContract: contract,
        syftProjection: projection,
        expectedBinarySha256: SHA_A,
        goModulesSha256: SHA_B,
      }),
    /license closure evidence is not exact/u,
  );
});

test("test-only materialization is exact and separates runtime paths from sanitized evidence", () => {
  const value = fixture();
  try {
    const contract = createTestOnlyVerifiedLicenseContract(value.files);
    const first = materializeLicenseCapsuleForTestOnly(materializeOptions(value, contract));
    const verified = verifyLicenseCapsuleForTestOnly({
      capsuleRoot: value.capsuleRoot,
      verifiedContract: contract,
    });
    assert.equal(first.evidence.status, "TEST_ONLY_MATERIALIZED_NO_EVIDENCE_AUTHORITY");
    assert.equal(first.evidence.activationAuthority, "NONE");
    assert.equal(first.evidence.networkAuthority, "NONE");
    assert.equal(first.evidence.distributionAuthorized, false);
    assert.equal(first.evidence.publicReleaseAllowed, false);
    assert.equal(first.evidence.legalConclusion, false);
    assert.equal(first.evidence.entries.length, 3);
    assert.deepEqual(verified.evidence, first.evidence);
    assert.ok(first.runtime.moduleCacheRoot.startsWith(value.capsuleRoot + path.sep));
    assert.equal(first.runtime.entries.length, 3);
    assert.equal(JSON.stringify(first.evidence).includes(value.root), false);
    assert.equal(JSON.stringify(first.evidence).includes("absolutePath"), false);
    assert.equal(first.evidence.contract.bodySha256, "NONE_TEST_ONLY");
  } finally {
    value.cleanup();
  }
});

test("production materialization cannot be reached through a forged or test-only token", () => {
  const value = fixture();
  try {
    const testContract = createTestOnlyVerifiedLicenseContract(value.files);
    assert.throws(
      () => materializeLicenseCapsule(materializeOptions(value, testContract)),
      /production contract returned by verifyLicenseInputContract/u,
    );
    assert.throws(
      () => materializeLicenseCapsule(materializeOptions(value, clone(CONTRACT))),
      /production contract returned by verifyLicenseInputContract/u,
    );
  } finally {
    value.cleanup();
  }
});

test("materialization rejects unsafe source roots, symlinks, hard links, writable files, and drift", () => {
  const cases = [
    (value) => {
      chmodSync(value.moduleCacheRoot, 0o777);
    },
    (value) => {
      chmodSync(value.moduleLicensePath, 0o666);
    },
    (value) => {
      rmSync(value.moduleLicensePath);
      symlinkSync(value.stdlibLicensePath, value.moduleLicensePath);
    },
    (value) => {
      linkSync(value.moduleLicensePath, value.moduleLicensePath + ".hardlink");
    },
    (value) => {
      writeFileSync(value.moduleLicensePath, "drifted\n");
      chmodSync(value.moduleLicensePath, 0o600);
    },
    (value) => {
      rmSync(value.moduleLicensePath);
    },
  ];
  for (const mutate of cases) {
    const value = fixture();
    try {
      const contract = createTestOnlyVerifiedLicenseContract(value.files);
      mutate(value);
      assert.throws(
        () => materializeLicenseCapsuleForTestOnly(materializeOptions(value, contract)),
        /AEN_D1A_LICENSE_/u,
      );
    } finally {
      value.cleanup();
    }
  }
});

test("materialization is exclusive and verification rejects missing, extra, linked, or drifted outputs", () => {
  {
    const value = fixture();
    try {
      const contract = createTestOnlyVerifiedLicenseContract(value.files);
      mkdirSync(path.join(value.capsuleRoot, "license-inputs"), { mode: 0o700 });
      assert.throws(
        () => materializeLicenseCapsuleForTestOnly(materializeOptions(value, contract)),
        /AEN_D1A_LICENSE_CAPSULE_EXISTS/u,
      );
    } finally {
      value.cleanup();
    }
  }

  const cases = [
    (receipt) => {
      const target = receipt.runtime.entries[0].absolutePath;
      writeFileSync(target, "drifted\n");
      chmodSync(target, 0o600);
    },
    (receipt) => {
      rmSync(receipt.runtime.entries[0].absolutePath);
    },
    (receipt) => {
      const extra = path.join(receipt.runtime.root, "extra");
      writeFileSync(extra, "extra\n", { mode: 0o600 });
      chmodSync(extra, 0o600);
    },
    (receipt) => {
      symlinkSync(receipt.runtime.entries[0].absolutePath, path.join(receipt.runtime.root, "link"));
    },
    (receipt) => {
      linkSync(
        receipt.runtime.entries[0].absolutePath,
        path.join(receipt.runtime.root, "hardlink"),
      );
    },
  ];
  for (const mutate of cases) {
    const value = fixture();
    try {
      const contract = createTestOnlyVerifiedLicenseContract(value.files);
      const receipt = materializeLicenseCapsuleForTestOnly(materializeOptions(value, contract));
      mutate(receipt);
      assert.throws(
        () =>
          verifyLicenseCapsuleForTestOnly({
            capsuleRoot: value.capsuleRoot,
            verifiedContract: contract,
          }),
        /AEN_D1A_LICENSE_COPY_INVALID/u,
      );
    } finally {
      value.cleanup();
    }
  }
});

test("the two lib/pq source-code false positives never enter the sparse cache inventory", () => {
  const contract = verifyLicenseInputContract(clone(CONTRACT));
  assert.deepEqual(
    contract.scannerFalsePositiveExclusions.map((entry) => entry.relativePath),
    ["notice.go", "notice_test.go"],
  );
  const paths = contract.files.map((entry) => entry.relativePath);
  assert.equal(paths.includes("notice.go"), false);
  assert.equal(paths.includes("notice_test.go"), false);
});
