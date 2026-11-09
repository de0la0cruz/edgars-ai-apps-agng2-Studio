import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import {
  chmodSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  rmSync,
  writeSync,
} from "node:fs";
import path from "node:path";
import process from "node:process";
import { clearTimeout, setTimeout } from "node:timers";
import { pathToFileURL } from "node:url";

import {
  SHA256_PATTERN,
  assertExactKeys,
  assertString,
  fail,
  readStableRegularFile,
  sha256,
  validateRelativePath,
} from "./lib.mjs";
import {
  D1A_LICENSE_INPUT_CONTRACT_BODY,
  deriveLicenseClosureEvidence,
  loadLicenseInputContract,
  materializeLicenseCapsule,
  verifyLicenseCapsule,
} from "./license-capsule.mjs";
import {
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
  OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
  OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
  deriveOsvAlpineCommittedPolicyAdoption,
  reviewOsvEcosystemArchiveCandidate,
  verifyScannerDatabaseCapsule,
} from "./scanner-database-capsule.mjs";
import { RESOLVED_SCANNER_POLICY_SHA256 } from "./verify-scanner-policy.mjs";
import { RELEASE_BINARY_NAMES } from "./release-binaries.mjs";

const OWNER_DIRECTORY_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;
const PRIVATE_EXECUTABLE_MODE = 0o700;
const CLAIM_BASENAME = ".aen-d1a-scanner-claim.v1.json";
const SAFE_PATH = "/usr/bin:/bin";
const SANDBOX_EXECUTABLE = "/usr/bin/sandbox-exec";
const LICENSE_CONTRACT_RELATIVE_PATH = "contracts/d1a-license-inputs.v1.json";
const LICENSE_RECEIPT_RELATIVE_PATH = "evidence/license-capsule.v1.json";
export const SCANNER_ORDER = Object.freeze(["syft", "osv", "govuln", "gitleaks"]);
export const STATUS_POLICY = Object.freeze({
  syft: Object.freeze([0]),
  osv: Object.freeze([0, 1]),
  govuln: Object.freeze([0, 3]),
  gitleaks: Object.freeze([0]),
});
export const SCANNER_EXECUTION_ORDER = Object.freeze([
  "syft",
  "syft-aen-process-probe",
  "syft-aen-provision",
  "osv",
  "govuln",
  "govuln-aen-process-probe",
  "govuln-aen-provision",
  "gitleaks",
]);
const EXECUTION_STATUS_POLICY = Object.freeze({
  ...STATUS_POLICY,
  "syft-aen-process-probe": STATUS_POLICY.syft,
  "syft-aen-provision": STATUS_POLICY.syft,
  "govuln-aen-process-probe": STATUS_POLICY.govuln,
  "govuln-aen-provision": STATUS_POLICY.govuln,
});

function scannerKind(name) {
  if (name === "syft" || name.startsWith("syft-")) return "syft";
  if (name === "govuln" || name.startsWith("govuln-")) return "govuln";
  if (name === "osv" || name === "gitleaks") return name;
  fail("AEN_D1A_SCANNER_ARGV_INVALID", `unknown scanner invocation ${name}`);
}
export const BUILDER_IMAGE_SCANNER_ORDER = Object.freeze([
  "builderImageSbom",
  "builderImageAdvisoryScan",
]);
export const BUILDER_IMAGE_STATUS_POLICY = Object.freeze({
  builderImageSbom: Object.freeze([0]),
  builderImageAdvisoryScan: Object.freeze([0, 1]),
});

export const OFFLINE_SANDBOX_PROFILE = `(version 1)
(allow default)
(deny network*)
`;

export const SCANNER_EXECUTOR_LIMITS = Object.freeze({
  stdoutBytes: 160 * 1024 * 1024,
  stderrBytes: 8 * 1024 * 1024,
  milliseconds: 15 * 60 * 1000,
});

export const PINNED_DATABASE_ARCHIVES = Object.freeze({
  osvGo: Object.freeze({
    kind: "OSV_GO_ALL_ZIP",
    url: "https://osv-vulnerabilities.storage.googleapis.com/Go/all.zip",
    relativePath: "databases/osv-root/osv-scanner/Go/all.zip",
    bytes: 10_940_978,
    sha256: "bb5942417f351850cbaaae97002a98014af362448c9109d1350826a26cc541ca",
  }),
  osvAlpine: Object.freeze({
    kind: "OSV_ALPINE_ALL_ZIP",
    url: "https://osv-vulnerabilities.storage.googleapis.com/Alpine/all.zip",
    relativePath: "databases/osv-root/osv-scanner/Alpine/all.zip",
    bytes: 3_992_825,
    sha256: "634f9a6e040ca2867dca6e6bf92a64a0f5840f7e48a02fe6aed7ea1cce6e8fb4",
    expandedTree: Object.freeze({
      fileCount: 4_415,
      totalBytes: 18_721_106,
      sourceSetSha256: "d49d966a235a03091ebfa17123f9a019dd9298d9ce46ed441e320febf254592c",
    }),
    ecosystem: "Alpine",
    requiredAffectedEcosystem: "Alpine:v3.24",
  }),
  goVulndb: Object.freeze({
    kind: "GO_VULNDB_ZIP",
    url: "https://vuln.go.dev/vulndb.zip",
    relativePath: "databases/govuln/vulndb.zip",
    bytes: 3_059_372,
    sha256: "3c14c85faa7dfec98bb68abb14e6916aa11e941a9ced92269d330b5cb1fc8c8c",
    expandedTree: Object.freeze({
      fileCount: 4_137,
      totalBytes: 6_155_130,
      sourceSetSha256: "d55c6bca3d10f2bac737d30d23cec3d0a5cd301cfcc5a299c621964e7d1a1138",
    }),
  }),
});

export const PINNED_DATABASE_ARCHIVE_ROLES = Object.freeze(["osvGo", "osvAlpine", "goVulndb"]);

export const PINNED_SCANNER_TOOLS = Object.freeze({
  syft: Object.freeze({
    name: "syft",
    version: "1.48.0",
    binaryPath: "/opt/homebrew/Cellar/syft/1.48.0/bin/syft",
    binaryBytes: 80_879_890,
    binarySha256: "8aa2a637690b66781f5a238f98871cfb1115c62a46ea9b8d8428d7a1801dd018",
    binaryMode: 0o555,
    receiptPath: "/opt/homebrew/Cellar/syft/1.48.0/INSTALL_RECEIPT.json",
    receiptBytes: 932,
    receiptSha256: "f43f7402e07b4bc3e0dc73c3a1d45f5fd4a880a9ba1a0815afec0b4a2a81dbd4",
    receiptMode: 0o644,
    bottleSha256: "f01a2d53b0a130cd8b949e196b075f416a75562dca2417a1f56b960fa23f3496",
  }),
  osv: Object.freeze({
    name: "osv-scanner",
    version: "2.4.0",
    binaryPath: "/opt/homebrew/Cellar/osv-scanner/2.4.0/bin/osv-scanner",
    binaryBytes: 52_915_506,
    binarySha256: "77e5286bd4f45bfe904389043f87958f30a0d1da62017a3323aadd064549fce1",
    binaryMode: 0o555,
    receiptPath: "/opt/homebrew/Cellar/osv-scanner/2.4.0/INSTALL_RECEIPT.json",
    receiptBytes: 930,
    receiptSha256: "503e8f0d08ca5e91da9bb0ae14869ffc60f134bdddf0cfeda384d9afa67e24ac",
    receiptMode: 0o644,
    bottleSha256: "b75b90725c65fe1349481753e799e337f261ee6258db26d8fe1ea31f17970654",
  }),
  govuln: Object.freeze({
    name: "govulncheck",
    version: "1.6.0",
    binaryPath: "/opt/homebrew/Cellar/govulncheck/1.6.0/bin/govulncheck",
    binaryBytes: 9_816_178,
    binarySha256: "425008240661b089ee6168dda0369269c24263bf389853e21a4be262d06258da",
    binaryMode: 0o555,
    receiptPath: "/opt/homebrew/Cellar/govulncheck/1.6.0/INSTALL_RECEIPT.json",
    receiptBytes: 930,
    receiptSha256: "27c7210d5da0037b76aee26836f9c62acd1212c5fa98eb29c029cef283c37428",
    receiptMode: 0o644,
    bottleSha256: "3ce3ef2c7ee9471bf980f13386092cb8654dc18a92ef496a4b09f56f276f152f",
  }),
  gitleaks: Object.freeze({
    name: "gitleaks",
    version: "8.30.1",
    binaryPath: "/opt/homebrew/Cellar/gitleaks/8.30.1/bin/gitleaks",
    binaryBytes: 15_301_234,
    binarySha256: "f414bc2fb952be6c9072b75cb411e3368614ef4b16d48dbd9ad238034afd2302",
    binaryMode: 0o555,
    receiptPath: "/opt/homebrew/Cellar/gitleaks/8.30.1/INSTALL_RECEIPT.json",
    receiptBytes: 936,
    receiptSha256: "0d879e7d4aeb6eac5ac671ef1f16da8d220adf19e68669706868408682bb25cf",
    receiptMode: 0o644,
    bottleSha256: "ea543daa28d39acc7af3aab4491ef53d62c0402b540d087008ff4dce7e2484b3",
  }),
});

function modeOf(stat) {
  return Number(stat.mode & 0o777n);
}

function currentUid() {
  if (typeof process.getuid !== "function") {
    fail("AEN_D1A_SCANNER_OWNER_INVALID", "scanner capsules require a POSIX owner identity");
  }
  return BigInt(process.getuid());
}

function assertAbsolutePath(value, label) {
  if (typeof value !== "string" || value.includes("\0") || !path.isAbsolute(value)) {
    fail("AEN_D1A_SCANNER_PATH_INVALID", `${label} must be an absolute path`);
  }
}

function assertOwnerDirectory(directory, expectedMode = OWNER_DIRECTORY_MODE) {
  assertAbsolutePath(directory, "owner directory");
  let stat;
  try {
    stat = lstatSync(directory, { bigint: true });
  } catch (error) {
    fail(
      "AEN_D1A_SCANNER_DIRECTORY_INVALID",
      `${directory} is unavailable (${error.code ?? "unknown error"})`,
    );
  }
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.uid !== currentUid() ||
    modeOf(stat) !== expectedMode
  ) {
    fail(
      "AEN_D1A_SCANNER_DIRECTORY_INVALID",
      `${directory} must be an owner-owned non-symlink ${expectedMode.toString(8)} directory`,
    );
  }
  return stat;
}

function mkdirOwnerExclusive(directory) {
  assertOwnerDirectory(path.dirname(directory));
  try {
    mkdirSync(directory, { mode: OWNER_DIRECTORY_MODE });
    chmodSync(directory, OWNER_DIRECTORY_MODE);
  } catch (error) {
    fail(
      "AEN_D1A_SCANNER_CAPSULE_EXISTS",
      `${directory} could not be exclusively created (${error.code ?? "unknown error"})`,
    );
  }
  assertOwnerDirectory(directory);
}

function ensureContained(root, candidate, label) {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(candidate);
  const relative = path.relative(resolvedRoot, resolved);
  if (relative === "" || relative === ".." || relative.startsWith(`..${path.sep}`)) {
    fail("AEN_D1A_SCANNER_PATH_INVALID", `${label} must be beneath the scanner capsule`);
  }
  return resolved;
}

function assertDirectoryChain(root, directory) {
  const resolvedRoot = path.resolve(root);
  const resolvedDirectory = ensureContained(resolvedRoot, directory, "capsule directory");
  assertOwnerDirectory(resolvedRoot);
  const relative = path.relative(resolvedRoot, resolvedDirectory);
  let current = resolvedRoot;
  for (const part of relative.split(path.sep)) {
    current = path.join(current, part);
    assertOwnerDirectory(current);
  }
}

export function createCapsuleDirectoryChain(capsuleRoot, relativeDirectory) {
  assertOwnerDirectory(capsuleRoot);
  validateRelativePath(relativeDirectory, "", "capsule directory");
  let current = capsuleRoot;
  for (const part of relativeDirectory.split("/")) {
    current = ensureContained(capsuleRoot, path.join(current, part), "capsule directory");
    try {
      assertOwnerDirectory(current);
    } catch (error) {
      if (!String(error).includes("AEN_D1A_SCANNER_DIRECTORY_INVALID")) throw error;
      mkdirOwnerExclusive(current);
    }
  }
  assertDirectoryChain(capsuleRoot, current);
  return current;
}

function statProjection(stat) {
  return {
    dev: stat.dev.toString(),
    ino: stat.ino.toString(),
    mode: stat.mode.toString(),
    nlink: stat.nlink.toString(),
    size: stat.size.toString(),
    mtimeNs: stat.mtimeNs.toString(),
    ctimeNs: stat.ctimeNs.toString(),
  };
}

function exactFileSnapshot(filePath, expected, code = "AEN_D1A_SCANNER_INPUT_INVALID") {
  const { body, stat } = readStableRegularFile(filePath, code);
  const digest = sha256(body);
  const mode = modeOf(stat);
  if (body.byteLength !== expected.bytes || digest !== expected.sha256 || mode !== expected.mode) {
    fail(code, `${filePath} differs from its exact bytes, SHA-256, or mode identity`);
  }
  return { body, stat, bytes: body.byteLength, sha256: digest, mode };
}

function writeExclusive(filePath, body, mode) {
  let descriptor;
  try {
    descriptor = openSync(
      filePath,
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
      mode,
    );
    fchmodSync(descriptor, mode);
    let offset = 0;
    while (offset < body.byteLength) {
      offset += writeSync(descriptor, body, offset, body.byteLength - offset);
    }
    fsyncSync(descriptor);
    const stat = fstatSync(descriptor, { bigint: true });
    if (
      !stat.isFile() ||
      stat.nlink !== 1n ||
      stat.size !== BigInt(body.byteLength) ||
      modeOf(stat) !== mode
    ) {
      fail("AEN_D1A_SCANNER_COPY_INVALID", `${filePath} was not written with its exact identity`);
    }
  } catch (error) {
    if (error?.code === "EEXIST") {
      fail("AEN_D1A_SCANNER_COPY_EXISTS", `${filePath} already exists`);
    }
    throw error;
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

function stableJsonValue(value, label = "receipt") {
  if (value === null || typeof value === "boolean" || typeof value === "string") return value;
  if (Number.isSafeInteger(value)) return value;
  if (Array.isArray(value)) return value.map((entry) => stableJsonValue(entry, label));
  if (!value || typeof value !== "object" || Object.getPrototypeOf(value) !== Object.prototype) {
    fail("AEN_D1A_SCANNER_RECEIPT_INVALID", `${label} must contain plain JSON values`);
  }
  const entries = [];
  for (const key of Object.keys(value).sort()) {
    if (
      !/^[A-Za-z][A-Za-z0-9._-]{0,127}$/u.test(key) ||
      ["__proto__", "prototype", "constructor"].includes(key)
    ) {
      fail("AEN_D1A_SCANNER_RECEIPT_INVALID", `${label} contains an unsafe key`);
    }
    if (/secret|password|credential|authorization|refresh.?token|access.?token/iu.test(key)) {
      fail("AEN_D1A_SCANNER_RECEIPT_INVALID", `${label} contains a sensitive key`);
    }
    entries.push([key, stableJsonValue(value[key], label)]);
  }
  return Object.fromEntries(entries);
}

export function canonicalReceipt(value) {
  const projected = stableJsonValue(value);
  const body = Buffer.from(`${JSON.stringify(projected)}\n`, "utf8");
  return { value: projected, body, bytes: body.byteLength, sha256: sha256(body) };
}

export function createScannerCapsuleLayout(capsuleRoot) {
  assertAbsolutePath(capsuleRoot, "scanner capsule root");
  mkdirOwnerExclusive(capsuleRoot);
  const directories = [
    "subjects",
    "subjects/aen",
    "subjects/aen/node",
    "contracts",
    "tools",
    "tools/receipts",
    "databases",
    "databases/osv-root",
    "databases/osv-root/osv-scanner",
    "databases/osv-root/osv-scanner/Go",
    "databases/osv-root/osv-scanner/Alpine",
    "databases/govuln",
    "databases/govuln/db",
    "evidence",
    "home",
    "home/syft",
    "home/osv",
    "home/govuln",
    "home/gitleaks",
    "tmp",
    "tmp/syft",
    "tmp/osv",
    "tmp/govuln",
    "tmp/gitleaks",
  ];
  for (const relative of directories) {
    const directory = path.join(capsuleRoot, relative);
    mkdirOwnerExclusive(directory);
  }
  return Object.freeze({
    root: capsuleRoot,
    subjects: path.join(capsuleRoot, "subjects"),
    tools: path.join(capsuleRoot, "tools"),
    osvRoot: path.join(capsuleRoot, "databases/osv-root"),
    govulnArchive: path.join(capsuleRoot, PINNED_DATABASE_ARCHIVES.goVulndb.relativePath),
    govulnDbRoot: path.join(capsuleRoot, "databases/govuln/db"),
    home: path.join(capsuleRoot, "home"),
    tmp: path.join(capsuleRoot, "tmp"),
    evidence: path.join(capsuleRoot, "evidence"),
  });
}

export function copyExactCapsuleFile({
  capsuleRoot,
  sourcePath,
  relativePath,
  bytes,
  sha256: expectedSha256,
  sourceMode,
  executable = false,
}) {
  assertOwnerDirectory(capsuleRoot);
  assertAbsolutePath(sourcePath, "scanner source file");
  validateRelativePath(relativePath, "", "scanner capsule file");
  if (!Number.isSafeInteger(bytes) || bytes < 0) {
    fail("AEN_D1A_SCANNER_INPUT_INVALID", "scanner input bytes must be nonnegative");
  }
  assertString(expectedSha256, SHA256_PATTERN, "scanner input SHA-256");
  if (!Number.isSafeInteger(sourceMode) || sourceMode < 0 || sourceMode > 0o777) {
    fail("AEN_D1A_SCANNER_INPUT_INVALID", "scanner input mode is invalid");
  }
  const destinationMode = executable ? PRIVATE_EXECUTABLE_MODE : PRIVATE_FILE_MODE;
  const expected = { bytes, sha256: expectedSha256, mode: sourceMode };
  const before = exactFileSnapshot(sourcePath, expected);
  const destination = ensureContained(
    capsuleRoot,
    path.join(capsuleRoot, relativePath),
    "scanner capsule file",
  );
  assertDirectoryChain(capsuleRoot, path.dirname(destination));
  writeExclusive(destination, before.body, destinationMode);

  const after = exactFileSnapshot(sourcePath, expected);
  if (JSON.stringify(statProjection(before.stat)) !== JSON.stringify(statProjection(after.stat))) {
    fail("AEN_D1A_SCANNER_INPUT_DRIFT", `${sourcePath} changed while it was copied`);
  }
  const copied = exactFileSnapshot(destination, {
    bytes,
    sha256: expectedSha256,
    mode: destinationMode,
  });
  return Object.freeze({
    absolutePath: destination,
    relativePath,
    bytes: copied.bytes,
    sha256: copied.sha256,
    sourceMode,
    destinationMode,
  });
}

export function verifyCopiedCapsuleFile(capsuleRoot, identity) {
  assertOwnerDirectory(capsuleRoot);
  const absolutePath = ensureContained(capsuleRoot, identity.absolutePath, "tracked scanner file");
  if (absolutePath !== identity.absolutePath) {
    fail("AEN_D1A_SCANNER_COPY_INVALID", "tracked scanner file path is not canonical");
  }
  const snapshot = exactFileSnapshot(
    absolutePath,
    {
      bytes: identity.bytes,
      sha256: identity.sha256,
      mode: identity.destinationMode,
    },
    "AEN_D1A_SCANNER_COPY_INVALID",
  );
  return snapshot.body;
}

function pinnedToolCopies(capsuleRoot) {
  const entries = [];
  const tools = {};
  for (const [role, tool] of Object.entries(PINNED_SCANNER_TOOLS)) {
    const binary = copyExactCapsuleFile({
      capsuleRoot,
      sourcePath: tool.binaryPath,
      relativePath: `tools/${tool.name}`,
      bytes: tool.binaryBytes,
      sha256: tool.binarySha256,
      sourceMode: tool.binaryMode,
      executable: true,
    });
    const receipt = copyExactCapsuleFile({
      capsuleRoot,
      sourcePath: tool.receiptPath,
      relativePath: `tools/receipts/${tool.name}.INSTALL_RECEIPT.json`,
      bytes: tool.receiptBytes,
      sha256: tool.receiptSha256,
      sourceMode: tool.receiptMode,
    });
    tools[role] = Object.freeze({
      binary,
      receipt,
      bottleSha256: tool.bottleSha256,
      sourceIdentity: tool,
    });
    entries.push(binary, receipt);
  }
  return { tools: Object.freeze(tools), entries };
}

export function materializePinnedScannerCapsule({
  capsuleRoot,
  osvGoArchivePath,
  osvGoArchiveMode,
  osvAlpineArchivePath,
  osvAlpineArchiveMode,
  goVulndbArchivePath,
  goVulndbArchiveMode,
  goVulndbPrepared,
  osvAlpineCommittedPolicyBinding,
  licenseInputs,
  subjects = [],
}) {
  const osvAlpineReview = reviewOsvEcosystemArchiveCandidate({
    archivePath: osvAlpineArchivePath,
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    ecosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.ecosystem,
    requiredAffectedEcosystem: PINNED_DATABASE_ARCHIVES.osvAlpine.requiredAffectedEcosystem,
  });
  const layout = createScannerCapsuleLayout(capsuleRoot);
  const pinned = pinnedToolCopies(capsuleRoot);
  const entries = [...pinned.entries];
  const databases = {};
  const databaseSources = {
    osvGo: [osvGoArchivePath, osvGoArchiveMode],
    osvAlpine: [osvAlpineArchivePath, osvAlpineArchiveMode],
    goVulndb: [goVulndbArchivePath, goVulndbArchiveMode],
  };
  for (const role of PINNED_DATABASE_ARCHIVE_ROLES) {
    const [sourcePath, sourceMode] = databaseSources[role];
    const expected = PINNED_DATABASE_ARCHIVES[role];
    const copied = copyExactCapsuleFile({
      capsuleRoot,
      sourcePath,
      relativePath: expected.relativePath,
      bytes: expected.bytes,
      sha256: expected.sha256,
      sourceMode,
    });
    databases[role] = copied;
    entries.push(copied);
  }
  if (
    !goVulndbPrepared ||
    typeof goVulndbPrepared !== "object" ||
    typeof goVulndbPrepared.directory !== "string" ||
    !goVulndbPrepared.receipt ||
    !canonicalReceipt(goVulndbPrepared.receipt).body.equals(
      canonicalReceipt({
        activationAuthority: "NONE",
        archive: {
          bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
          sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
        },
        extractionImplementation: "NODE_ZLIB_BOUNDED_ZIP_V1",
        kind: "agng.aen.d1a.scanner-database-capsule.v1",
        networkAuthority: "NONE",
        schemaVersion: 1,
        status: "PINNED_OFFLINE_DATABASE_PREPARED",
        tree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
      }).body,
    )
  ) {
    fail(
      "AEN_D1A_SCANNER_DATABASE_INVALID",
      "the prepared Go vulnerability database receipt is not exact",
    );
  }
  const verifiedDatabase = verifyScannerDatabaseCapsule({
    directory: goVulndbPrepared.directory,
    expectedTree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
  });
  const databaseFiles = verifiedDatabase.files.map((entry) => {
    const relativePath = `databases/govuln/db/${entry.path}`;
    createCapsuleDirectoryChain(capsuleRoot, path.posix.dirname(relativePath));
    return copyExactCapsuleFile({
      capsuleRoot,
      sourcePath: path.join(goVulndbPrepared.directory, ...entry.path.split("/")),
      relativePath,
      bytes: entry.bytes,
      sha256: entry.sha256,
      sourceMode: PRIVATE_FILE_MODE,
    });
  });
  entries.push(...databaseFiles);
  const databaseReceipt = canonicalReceipt(goVulndbPrepared.receipt);
  const databaseReceiptEntry = copyBufferIntoCapsule(
    capsuleRoot,
    "evidence/scanner-database-capsule.v1.json",
    databaseReceipt.body,
  );
  entries.push(databaseReceiptEntry);
  const osvAlpineReviewReceipt = canonicalReceipt(osvAlpineReview);
  const osvAlpineReviewReceiptEntry = copyBufferIntoCapsule(
    capsuleRoot,
    "evidence/osv-alpine-archive-review.v1.json",
    osvAlpineReviewReceipt.body,
  );
  entries.push(osvAlpineReviewReceiptEntry);
  assertExactKeys(
    osvAlpineCommittedPolicyBinding,
    ["scannerPolicySha256", "sourceCommit", "sourceTree", "sourceSetSha256"],
    "Alpine OSV committed-policy binding",
  );
  if (osvAlpineCommittedPolicyBinding.scannerPolicySha256 !== RESOLVED_SCANNER_POLICY_SHA256) {
    fail(
      "AEN_D1A_OSV_ALPINE_POLICY_ADOPTION_INVALID",
      "Alpine OSV adoption does not bind the exact active scanner-policy bytes",
    );
  }
  const osvAlpineCommittedPolicyAdoption = deriveOsvAlpineCommittedPolicyAdoption({
    candidateReview: osvAlpineReview,
    candidateReviewReceipt: {
      bytes: osvAlpineReviewReceipt.bytes,
      sha256: osvAlpineReviewReceipt.sha256,
    },
    expectedArchive: {
      bytes: PINNED_DATABASE_ARCHIVES.osvAlpine.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvAlpine.sha256,
    },
    expectedTree: PINNED_DATABASE_ARCHIVES.osvAlpine.expandedTree,
    scannerPolicySha256: osvAlpineCommittedPolicyBinding.scannerPolicySha256,
    sourceCommit: osvAlpineCommittedPolicyBinding.sourceCommit,
    sourceTree: osvAlpineCommittedPolicyBinding.sourceTree,
    sourceSetSha256: osvAlpineCommittedPolicyBinding.sourceSetSha256,
  });
  const osvAlpineCommittedPolicyAdoptionReceipt = canonicalReceipt(
    osvAlpineCommittedPolicyAdoption,
  );
  const osvAlpineCommittedPolicyAdoptionReceiptEntry = copyBufferIntoCapsule(
    capsuleRoot,
    OSV_ALPINE_COMMITTED_POLICY_ADOPTION_RELATIVE_PATH,
    osvAlpineCommittedPolicyAdoptionReceipt.body,
  );
  entries.push(osvAlpineCommittedPolicyAdoptionReceiptEntry);
  const copiedSubjects = [];
  for (const subject of subjects) {
    const copied = copyExactCapsuleFile({
      ...subject,
      capsuleRoot,
      relativePath: `subjects/${subject.name}`,
    });
    copiedSubjects.push(copied);
    entries.push(copied);
  }
  assertExactKeys(
    licenseInputs,
    ["contractPath", "moduleCacheRoot", "stdlibLicensePath", "stdlibPatentsPath"],
    "D1A scanner license inputs",
  );
  const verifiedContract = loadLicenseInputContract(licenseInputs.contractPath);
  const contractSnapshot = readStableRegularFile(
    licenseInputs.contractPath,
    "AEN_D1A_LICENSE_CONTRACT_INVALID",
  );
  const contractEntry = copyExactCapsuleFile({
    capsuleRoot,
    sourcePath: licenseInputs.contractPath,
    relativePath: LICENSE_CONTRACT_RELATIVE_PATH,
    bytes: D1A_LICENSE_INPUT_CONTRACT_BODY.bytes,
    sha256: D1A_LICENSE_INPUT_CONTRACT_BODY.sha256,
    sourceMode: modeOf(contractSnapshot.stat),
  });
  const materializedLicense = materializeLicenseCapsule({
    capsuleRoot,
    moduleCacheRoot: licenseInputs.moduleCacheRoot,
    stdlibLicensePath: licenseInputs.stdlibLicensePath,
    stdlibPatentsPath: licenseInputs.stdlibPatentsPath,
    verifiedContract,
  });
  const verifiedLicense = verifyLicenseCapsule({ capsuleRoot, verifiedContract });
  if (JSON.stringify(materializedLicense.evidence) !== JSON.stringify(verifiedLicense.evidence)) {
    fail(
      "AEN_D1A_SCANNER_LICENSE_CAPSULE_INVALID",
      "the independently verified license capsule differs from its materialized evidence",
    );
  }
  const licenseEntries = Object.freeze(
    verifiedLicense.runtime.entries.map((identity) =>
      Object.freeze({
        absolutePath: identity.absolutePath,
        relativePath: identity.relativePath,
        bytes: identity.bytes,
        sha256: identity.sha256,
        sourceMode: identity.sourceMode,
        destinationMode: identity.destinationMode,
      }),
    ),
  );
  const licenseReceipt = canonicalReceipt(verifiedLicense.evidence);
  const licenseReceiptEntry = copyBufferIntoCapsule(
    capsuleRoot,
    LICENSE_RECEIPT_RELATIVE_PATH,
    licenseReceipt.body,
  );
  entries.push(contractEntry, ...licenseEntries, licenseReceiptEntry);
  const license = Object.freeze({
    verifiedContract,
    runtime: verifiedLicense.runtime,
    evidence: verifiedLicense.evidence,
    entries: licenseEntries,
    contractEntry,
    receipt: licenseReceipt,
    receiptEntry: licenseReceiptEntry,
    deriveClosure: (options) => deriveLicenseClosureEvidence({ ...options, verifiedContract }),
  });
  const receipt = canonicalReceipt({
    activationAuthority: "NONE",
    adoptedDatabaseSnapshots: {
      osvAlpine: {
        receipt: {
          bytes: osvAlpineCommittedPolicyAdoptionReceiptEntry.bytes,
          relativePath: osvAlpineCommittedPolicyAdoptionReceiptEntry.relativePath,
          sha256: osvAlpineCommittedPolicyAdoptionReceiptEntry.sha256,
        },
        status: OSV_ALPINE_COMMITTED_POLICY_ADOPTION_STATUS,
        purpose: OSV_ALPINE_D1A_SNAPSHOT_SCAN_PURPOSE,
        eligibleForBoundedD1aSnapshotScan: true,
        globalZeroAdvisoryClaim: false,
        activationAuthority: "NONE",
      },
    },
    databases: Object.fromEntries(
      Object.entries(databases).map(([role, entry]) => [
        role,
        {
          bytes: entry.bytes,
          relativePath: entry.relativePath,
          sha256: entry.sha256,
          source: PINNED_DATABASE_ARCHIVES[role].url,
        },
      ]),
    ),
    expandedDatabases: {
      goVulndb: {
        receipt: {
          bytes: databaseReceipt.bytes,
          relativePath: databaseReceiptEntry.relativePath,
          sha256: databaseReceipt.sha256,
        },
        tree: PINNED_DATABASE_ARCHIVES.goVulndb.expandedTree,
      },
    },
    reviewedDatabaseCandidates: {
      osvAlpine: {
        receipt: {
          bytes: osvAlpineReviewReceiptEntry.bytes,
          relativePath: osvAlpineReviewReceiptEntry.relativePath,
          sha256: osvAlpineReviewReceiptEntry.sha256,
        },
        status: osvAlpineReview.status,
        trustedProductionPin: false,
      },
    },
    kind: "agng.aen.d1a.scanner-capsule.v1",
    license: {
      contract: {
        bytes: contractEntry.bytes,
        relativePath: contractEntry.relativePath,
        sha256: contractEntry.sha256,
      },
      inputs: verifiedLicense.evidence.summary,
      receipt: {
        bytes: licenseReceiptEntry.bytes,
        relativePath: licenseReceiptEntry.relativePath,
        sha256: licenseReceiptEntry.sha256,
      },
      legalConclusion: false,
      distributionAuthorized: false,
      publicReleaseAllowed: false,
    },
    sealedFiles: entries
      .map(trackedIdentityProjection)
      .sort((left, right) =>
        left.relativePath < right.relativePath
          ? -1
          : left.relativePath > right.relativePath
            ? 1
            : 0,
      ),
    schemaVersion: 1,
    status: "PINNED_SCANNER_CAPSULE_MATERIALIZED_NOT_RUN",
    subjects: copiedSubjects.map(({ relativePath, bytes, sha256: digest }) => ({
      relativePath,
      bytes,
      sha256: digest,
    })),
    tools: Object.fromEntries(
      Object.entries(pinned.tools).map(([role, value]) => [
        role,
        {
          binary: {
            bytes: value.sourceIdentity.binaryBytes,
            mode: value.sourceIdentity.binaryMode,
            sha256: value.sourceIdentity.binarySha256,
            sourceIdentity: `homebrew:${value.sourceIdentity.name}@${value.sourceIdentity.version}:binary`,
          },
          bottleSha256: value.bottleSha256,
          name: value.sourceIdentity.name,
          receipt: {
            bytes: value.sourceIdentity.receiptBytes,
            mode: value.sourceIdentity.receiptMode,
            sha256: value.sourceIdentity.receiptSha256,
            sourceIdentity: `homebrew:${value.sourceIdentity.name}@${value.sourceIdentity.version}:install-receipt`,
          },
          version: value.sourceIdentity.version,
        },
      ]),
    ),
  });
  const receiptEntry = copyBufferIntoCapsule(
    capsuleRoot,
    "evidence/scanner-capsule.v1.json",
    receipt.body,
  );
  entries.push(receiptEntry);
  return Object.freeze({
    layout,
    tools: pinned.tools,
    databases: Object.freeze(databases),
    databaseFiles: Object.freeze(databaseFiles),
    databaseReceipt,
    databaseReceiptEntry,
    osvAlpineReview,
    osvAlpineReviewReceipt,
    osvAlpineReviewReceiptEntry,
    osvAlpineCommittedPolicyAdoption,
    osvAlpineCommittedPolicyAdoptionReceipt,
    osvAlpineCommittedPolicyAdoptionReceiptEntry,
    subjects: Object.freeze(copiedSubjects),
    license,
    entries: Object.freeze(entries),
    receipt,
    receiptEntry,
  });
}

function copyBufferIntoCapsule(capsuleRoot, relativePath, body, executable = false) {
  validateRelativePath(relativePath, "", "scanner generated file");
  const destination = ensureContained(
    capsuleRoot,
    path.join(capsuleRoot, relativePath),
    "scanner generated file",
  );
  assertDirectoryChain(capsuleRoot, path.dirname(destination));
  const mode = executable ? PRIVATE_EXECUTABLE_MODE : PRIVATE_FILE_MODE;
  writeExclusive(destination, body, mode);
  const digest = sha256(body);
  exactFileSnapshot(destination, { bytes: body.byteLength, sha256: digest, mode });
  return Object.freeze({
    absolutePath: destination,
    relativePath,
    bytes: body.byteLength,
    sha256: digest,
    sourceMode: null,
    destinationMode: mode,
  });
}

const INHERITED_ENVIRONMENT_DENY = [
  /^(?:HOME|PATH|USERPROFILE|HOMEDRIVE|HOMEPATH)$/iu,
  /(?:^|_)PROXY$/iu,
  /^(?:OPENAI|DROPBOX|NETLIFY|SUPABASE|AWS|AZURE|GOOGLE|GCP|VERCEL|CLOUDFLARE)_/iu,
  /^(?:DATABASE_URL|REDIS_URL|GH_TOKEN|GITHUB_TOKEN|NPM_TOKEN)$/iu,
  /(?:^|_)(?:API_?KEY|TOKEN|SECRET|PASSWORD|CREDENTIALS?|AUTHORIZATION)$/iu,
  /KEYCHAIN|SECURITYSESSION|SSH_AUTH_SOCK|GPG_AGENT_INFO/iu,
  /^(?:DYLD_|LD_|NODE_OPTIONS|BASH_ENV|ENV|ZDOTDIR|GIT_CONFIG)/iu,
];

export function rejectInheritedScannerEnvironment(environment) {
  if (!environment || typeof environment !== "object" || Array.isArray(environment)) {
    fail("AEN_D1A_SCANNER_ENV_INVALID", "inherited scanner environment must be an object");
  }
  for (const key of Object.keys(environment)) {
    if (INHERITED_ENVIRONMENT_DENY.some((pattern) => pattern.test(key))) {
      fail("AEN_D1A_SCANNER_ENV_INVALID", `scanner environment must not inherit ${key}`);
    }
  }
}

function assertScratchRoot(scratchRoot, capsuleRoot, tool) {
  assertAbsolutePath(scratchRoot, "scanner scratch root");
  if (path.resolve(scratchRoot) !== scratchRoot) {
    fail("AEN_D1A_SCANNER_SCRATCH_INVALID", "scanner scratch root must be canonical");
  }
  assertOwnerDirectory(scratchRoot);
  const relative = path.relative(capsuleRoot, scratchRoot);
  const reverse = path.relative(scratchRoot, capsuleRoot);
  if (
    relative === "" ||
    (!relative.startsWith("..") && !path.isAbsolute(relative)) ||
    (!reverse.startsWith("..") && !path.isAbsolute(reverse))
  ) {
    fail(
      "AEN_D1A_SCANNER_SCRATCH_INVALID",
      "writable scanner scratch must remain disjoint from the input capsule",
    );
  }
  for (const directory of [
    path.join(scratchRoot, "home", tool),
    path.join(scratchRoot, "tmp", tool),
  ]) {
    assertOwnerDirectory(directory);
  }
  return scratchRoot;
}

export function scannerEnvironment(tool, capsuleRoot, scratchRoot, inheritedEnvironment = {}) {
  rejectInheritedScannerEnvironment(inheritedEnvironment);
  assertOwnerDirectory(capsuleRoot);
  const scratch = assertScratchRoot(scratchRoot, capsuleRoot, tool);
  const base = {
    HOME: path.join(scratch, "home", tool),
    LANG: "C",
    LC_ALL: "C",
    NO_COLOR: "1",
    PATH: SAFE_PATH,
    TERM: "dumb",
    TMPDIR: path.join(scratch, "tmp", tool),
    TZ: "UTC",
  };
  const kind = scannerKind(tool);
  if (kind === "osv") {
    return Object.freeze({
      ...base,
      OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY: path.join(capsuleRoot, "databases/osv-root"),
    });
  }
  if (kind === "govuln") {
    return Object.freeze({
      ...base,
      GOENV: "off",
      GOPROXY: "off",
      GOSUMDB: "off",
      GOTOOLCHAIN: "local",
      GOVCS: "*:off",
      GOWORK: "off",
    });
  }
  if (kind === "gitleaks") return Object.freeze(base);
  if (kind === "syft") {
    return Object.freeze({
      ...base,
      SYFT_CHECK_FOR_APP_UPDATE: "false",
      SYFT_CPP_VCPKG_ALLOW_GIT_CLONE: "false",
      SYFT_ENRICH: "",
      SYFT_GOLANG_LOCAL_MOD_CACHE_DIR: path.join(capsuleRoot, "license-inputs/go-mod-cache"),
      SYFT_GOLANG_SEARCH_LOCAL_MOD_CACHE_LICENSES: "true",
      SYFT_GOLANG_SEARCH_REMOTE_LICENSES: "false",
      SYFT_GOLANG_USE_PACKAGES_LIB: "false",
      SYFT_JAVA_USE_NETWORK: "false",
      SYFT_JAVASCRIPT_SEARCH_REMOTE_LICENSES: "false",
      SYFT_LICENSE_CONTENT: "all",
      SYFT_PYTHON_SEARCH_REMOTE_LICENSES: "false",
    });
  }
  fail("AEN_D1A_SCANNER_ENV_INVALID", `unknown scanner environment ${tool}`);
}

function trackedIdentityProjection(identity) {
  return {
    bytes: identity.bytes,
    destinationMode: identity.destinationMode,
    relativePath: identity.relativePath,
    sha256: identity.sha256,
  };
}

function assertTrackedIdentity(capsuleRoot, identity, label) {
  const expectedKeys = [
    "absolutePath",
    "relativePath",
    "bytes",
    "sha256",
    "sourceMode",
    "destinationMode",
  ].sort();
  if (
    !identity ||
    typeof identity !== "object" ||
    Array.isArray(identity) ||
    !Object.isFrozen(identity) ||
    JSON.stringify(Object.keys(identity).sort()) !== JSON.stringify(expectedKeys)
  ) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", `${label} must be an exact frozen file identity`);
  }
  validateRelativePath(identity.relativePath, "", label);
  const absolutePath = ensureContained(capsuleRoot, identity.absolutePath, label);
  if (
    absolutePath !== identity.absolutePath ||
    absolutePath !== path.join(capsuleRoot, identity.relativePath) ||
    !Number.isSafeInteger(identity.bytes) ||
    identity.bytes < 0 ||
    typeof identity.sha256 !== "string" ||
    !SHA256_PATTERN.test(identity.sha256) ||
    ![PRIVATE_FILE_MODE, PRIVATE_EXECUTABLE_MODE].includes(identity.destinationMode) ||
    (identity.sourceMode !== null &&
      (!Number.isSafeInteger(identity.sourceMode) ||
        identity.sourceMode < 0 ||
        identity.sourceMode > 0o777))
  ) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", `${label} has an invalid capsule identity`);
  }
  return identity;
}

function assertIdentityPath(capsuleRoot, identity, relativePath, label) {
  assertTrackedIdentity(capsuleRoot, identity, label);
  if (identity.relativePath !== relativePath) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", `${label} is not ${relativePath}`);
  }
  return identity;
}

function frozenTrackedSet(capsuleRoot, identities) {
  if (!Array.isArray(identities) || identities.length === 0) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", "scanner tracked identities must be nonempty");
  }
  const seen = new Set();
  for (const [index, identity] of identities.entries()) {
    assertTrackedIdentity(capsuleRoot, identity, `tracked identity[${index}]`);
    if (seen.has(identity.absolutePath)) {
      fail("AEN_D1A_SCANNER_TRACKING_INVALID", `${identity.relativePath} is tracked twice`);
    }
    seen.add(identity.absolutePath);
  }
  return Object.freeze([...identities]);
}

function invocationBase({
  name,
  capsuleRoot,
  scratchRoot,
  argv,
  trackedFiles,
  capsuleReceipt,
  input = null,
}) {
  const cwd = path.resolve(capsuleRoot);
  const scratch = assertScratchRoot(scratchRoot, cwd, name);
  assertIdentityPath(
    cwd,
    capsuleReceipt,
    "evidence/scanner-capsule.v1.json",
    "scanner capsule receipt",
  );
  const frozenTracked = frozenTrackedSet(cwd, trackedFiles);
  if (!frozenTracked.includes(capsuleReceipt)) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", "capsule receipt must be tracked by identity");
  }
  return Object.freeze({
    name,
    capsuleRoot: cwd,
    scratchRoot: scratch,
    argv: Object.freeze([...argv]),
    environment: scannerEnvironment(name, cwd, scratch),
    cwd,
    input,
    trackedFiles: frozenTracked,
    capsuleReceipt,
  });
}

function assertSyftLicenseBinding(capsuleRoot, license) {
  if (
    !license ||
    typeof license !== "object" ||
    !Array.isArray(license.entries) ||
    license.entries.length === 0
  ) {
    fail(
      "AEN_D1A_SCANNER_LICENSE_CAPSULE_INVALID",
      "Syft requires a nonempty exact sparse license capsule",
    );
  }
  for (const [index, identity] of license.entries.entries()) {
    assertTrackedIdentity(capsuleRoot, identity, `Syft license input[${index}]`);
    if (!identity.relativePath.startsWith("license-inputs/")) {
      fail(
        "AEN_D1A_SCANNER_LICENSE_CAPSULE_INVALID",
        "Syft license inputs must remain beneath license-inputs",
      );
    }
  }
  assertIdentityPath(
    capsuleRoot,
    license.contractEntry,
    LICENSE_CONTRACT_RELATIVE_PATH,
    "Syft license contract",
  );
  assertIdentityPath(
    capsuleRoot,
    license.receiptEntry,
    LICENSE_RECEIPT_RELATIVE_PATH,
    "Syft license capsule receipt",
  );
  return license;
}

export function syftInvocation({
  name = "syft",
  capsuleRoot,
  scratchRoot,
  tool,
  toolReceipt,
  binary,
  capsuleReceipt,
  license,
}) {
  assertIdentityPath(capsuleRoot, tool, "tools/syft", "Syft tool");
  assertIdentityPath(
    capsuleRoot,
    toolReceipt,
    "tools/receipts/syft.INSTALL_RECEIPT.json",
    "Syft install receipt",
  );
  const binaryName = binary?.relativePath?.replace(/^subjects\//u, "");
  if (scannerKind(name) !== "syft" || !RELEASE_BINARY_NAMES.includes(binaryName)) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", "Syft subject is not a release binary");
  }
  assertIdentityPath(capsuleRoot, binary, `subjects/${binaryName}`, "AEN release binary");
  const exactLicense = assertSyftLicenseBinding(capsuleRoot, license);
  return invocationBase({
    name,
    capsuleRoot,
    scratchRoot,
    argv: [tool.absolutePath, `file:${binary.relativePath}`, "--quiet", "--output", "spdx-json"],
    trackedFiles: [
      tool,
      toolReceipt,
      binary,
      ...exactLicense.entries,
      exactLicense.contractEntry,
      exactLicense.receiptEntry,
      capsuleReceipt,
    ],
    capsuleReceipt,
  });
}

export function osvInvocation({
  capsuleRoot,
  scratchRoot,
  tool,
  toolReceipt,
  goMod,
  databaseArchive,
  capsuleReceipt,
}) {
  assertIdentityPath(capsuleRoot, tool, "tools/osv-scanner", "OSV tool");
  assertIdentityPath(
    capsuleRoot,
    toolReceipt,
    "tools/receipts/osv-scanner.INSTALL_RECEIPT.json",
    "OSV install receipt",
  );
  assertIdentityPath(capsuleRoot, goMod, "subjects/aen/node/go.mod", "AEN Go module lockfile");
  assertIdentityPath(
    capsuleRoot,
    databaseArchive,
    PINNED_DATABASE_ARCHIVES.osvGo.relativePath,
    "OSV database archive",
  );
  const argv = [
    tool.absolutePath,
    "scan",
    "source",
    "--offline",
    "--offline-vulnerabilities",
    "--no-resolve",
    "--no-call-analysis=go",
    "--experimental-no-default-plugins",
    "--experimental-plugins=lockfile",
    "--config=/dev/null",
    "--format=json",
    "--all-packages",
    "--all-vulns",
    "--verbosity=error",
    "-L",
    goMod.relativePath,
  ];
  return invocationBase({
    name: "osv",
    capsuleRoot,
    scratchRoot,
    argv,
    trackedFiles: [tool, toolReceipt, goMod, databaseArchive, capsuleReceipt],
    capsuleReceipt,
  });
}

export function govulnInvocation({
  name = "govuln",
  capsuleRoot,
  scratchRoot,
  tool,
  toolReceipt,
  binary,
  databaseArchive,
  databaseFiles,
  databaseReceipt,
  capsuleReceipt,
}) {
  assertIdentityPath(capsuleRoot, tool, "tools/govulncheck", "govuln tool");
  assertIdentityPath(
    capsuleRoot,
    toolReceipt,
    "tools/receipts/govulncheck.INSTALL_RECEIPT.json",
    "govuln install receipt",
  );
  const binaryName = binary?.relativePath?.replace(/^subjects\//u, "");
  if (scannerKind(name) !== "govuln" || !RELEASE_BINARY_NAMES.includes(binaryName)) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", "govuln subject is not a release binary");
  }
  assertIdentityPath(capsuleRoot, binary, `subjects/${binaryName}`, "AEN release binary");
  assertIdentityPath(
    capsuleRoot,
    databaseArchive,
    PINNED_DATABASE_ARCHIVES.goVulndb.relativePath,
    "Go vulnerability database archive",
  );
  assertIdentityPath(
    capsuleRoot,
    databaseReceipt,
    "evidence/scanner-database-capsule.v1.json",
    "Go vulnerability database receipt",
  );
  if (!Array.isArray(databaseFiles) || databaseFiles.length === 0) {
    fail(
      "AEN_D1A_SCANNER_TRACKING_INVALID",
      "govuln requires a nonempty pre-extracted database identity set",
    );
  }
  for (const [index, identity] of databaseFiles.entries()) {
    assertTrackedIdentity(capsuleRoot, identity, `govuln database file[${index}]`);
    if (!identity.relativePath.startsWith("databases/govuln/db/")) {
      fail("AEN_D1A_SCANNER_TRACKING_INVALID", "govuln database file is outside its exact root");
    }
  }
  const dbRoot = path.join(capsuleRoot, "databases/govuln/db");
  return invocationBase({
    name,
    capsuleRoot,
    scratchRoot,
    argv: [
      tool.absolutePath,
      `-db=${pathToFileURL(dbRoot).href}`,
      "-mode=binary",
      "-scan=symbol",
      "-format=json",
      binary.relativePath,
    ],
    trackedFiles: [
      tool,
      toolReceipt,
      binary,
      databaseArchive,
      databaseReceipt,
      ...databaseFiles,
      capsuleReceipt,
    ],
    capsuleReceipt,
  });
}

export function gitleaksInvocation({
  capsuleRoot,
  scratchRoot,
  tool,
  toolReceipt,
  sourceBundle,
  capsuleReceipt,
}) {
  assertIdentityPath(capsuleRoot, tool, "tools/gitleaks", "Gitleaks tool");
  assertIdentityPath(
    capsuleRoot,
    toolReceipt,
    "tools/receipts/gitleaks.INSTALL_RECEIPT.json",
    "Gitleaks install receipt",
  );
  assertTrackedIdentity(capsuleRoot, sourceBundle, "Gitleaks source bundle");
  if (!sourceBundle.relativePath.startsWith("subjects/")) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", "Gitleaks source bundle is outside subjects");
  }
  const argv = [
    tool.absolutePath,
    "stdin",
    "--redact=100",
    "--no-banner",
    "--no-color",
    "--log-level=error",
    "--report-format=json",
    "--report-path=-",
    "--exit-code=42",
    "--gitleaks-ignore-path=/dev/null",
    "--ignore-gitleaks-allow",
    "--max-decode-depth=5",
    "--max-archive-depth=1",
    "--timeout=600",
  ];
  return invocationBase({
    name: "gitleaks",
    capsuleRoot,
    scratchRoot,
    argv,
    trackedFiles: [tool, toolReceipt, sourceBundle, capsuleReceipt],
    capsuleReceipt,
    input: sourceBundle,
  });
}

function identityAt(invocation, absolutePath, label) {
  const matches = invocation.trackedFiles.filter(
    (identity) => identity.absolutePath === absolutePath,
  );
  if (matches.length !== 1) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", `${label} is not tracked exactly once`);
  }
  return matches[0];
}

function assertInvocationContract(invocation) {
  if (
    !invocation ||
    typeof invocation !== "object" ||
    !Object.isFrozen(invocation) ||
    typeof invocation.capsuleRoot !== "string" ||
    invocation.capsuleRoot.includes("\0") ||
    !path.isAbsolute(invocation.capsuleRoot) ||
    typeof invocation.scratchRoot !== "string" ||
    invocation.scratchRoot.includes("\0") ||
    !path.isAbsolute(invocation.scratchRoot) ||
    typeof invocation.cwd !== "string" ||
    !Array.isArray(invocation.argv) ||
    !Object.isFrozen(invocation.argv) ||
    invocation.argv.length === 0 ||
    invocation.argv.some((entry) => typeof entry !== "string" || entry.includes("\0")) ||
    !invocation.environment ||
    typeof invocation.environment !== "object" ||
    Array.isArray(invocation.environment) ||
    !Object.isFrozen(invocation.environment) ||
    Object.entries(invocation.environment).some(
      ([key, value]) => key.includes("\0") || typeof value !== "string" || value.includes("\0"),
    ) ||
    !Array.isArray(invocation.trackedFiles) ||
    !Object.isFrozen(invocation.trackedFiles) ||
    invocation.trackedFiles.length === 0
  ) {
    fail("AEN_D1A_SCANNER_ARGV_INVALID", "scanner invocation shape is invalid");
  }
  const root = invocation.capsuleRoot;
  const scratch = invocation.scratchRoot;
  if (
    path.resolve(root) !== root ||
    invocation.cwd !== root ||
    assertScratchRoot(scratch, root, invocation.name) !== scratch
  ) {
    fail(
      "AEN_D1A_SCANNER_ARGV_INVALID",
      "scanner capsule root and working directory are not exact",
    );
  }
  for (const [index, identity] of invocation.trackedFiles.entries()) {
    assertTrackedIdentity(root, identity, `tracked identity[${index}]`);
  }
  assertIdentityPath(
    root,
    invocation.capsuleReceipt,
    "evidence/scanner-capsule.v1.json",
    "scanner capsule receipt",
  );
  identityAt(invocation, invocation.capsuleReceipt.absolutePath, "scanner capsule receipt");

  const kind = scannerKind(invocation.name);
  const expectedTool = {
    syft: "tools/syft",
    osv: "tools/osv-scanner",
    govuln: "tools/govulncheck",
    gitleaks: "tools/gitleaks",
  }[kind];
  if (!expectedTool || invocation.argv[0] !== path.join(root, expectedTool)) {
    fail("AEN_D1A_SCANNER_ARGV_INVALID", "scanner executable is not the capsule-pinned tool");
  }
  const tool = identityAt(invocation, invocation.argv[0], `${invocation.name} tool`);
  const joined = invocation.argv.join("\0");
  if (
    /--download-offline-databases|--baseline-path|--serve|--licenses|--call-analysis(?:=|\0)/u.test(
      joined,
    )
  ) {
    fail("AEN_D1A_SCANNER_ARGV_INVALID", "scanner argv contains an online or suppressive flag");
  }

  let reconstructed;
  if (kind === "syft") {
    if (invocation.argv.length !== 5 || !invocation.argv[1].startsWith("file:")) {
      fail("AEN_D1A_SCANNER_ARGV_INVALID", "Syft argv shape is not exact");
    }
    reconstructed = syftInvocation({
      name: invocation.name,
      capsuleRoot: root,
      scratchRoot: scratch,
      tool,
      toolReceipt: identityAt(
        invocation,
        path.join(root, "tools/receipts/syft.INSTALL_RECEIPT.json"),
        "Syft install receipt",
      ),
      binary: identityByRelativePath(
        invocation,
        invocation.argv[1].slice(5),
        "Syft subject binary",
      ),
      license: Object.freeze({
        entries: Object.freeze(
          invocation.trackedFiles.filter((identity) =>
            identity.relativePath.startsWith("license-inputs/"),
          ),
        ),
        contractEntry: identityByRelativePath(
          invocation,
          LICENSE_CONTRACT_RELATIVE_PATH,
          "Syft license contract",
        ),
        receiptEntry: identityByRelativePath(
          invocation,
          LICENSE_RECEIPT_RELATIVE_PATH,
          "Syft license capsule receipt",
        ),
      }),
      capsuleReceipt: invocation.capsuleReceipt,
    });
  } else if (kind === "osv") {
    if (invocation.argv.length !== 16 || invocation.argv[14] !== "-L") {
      fail("AEN_D1A_SCANNER_ARGV_INVALID", "OSV argv shape is not exact");
    }
    reconstructed = osvInvocation({
      capsuleRoot: root,
      scratchRoot: scratch,
      tool,
      toolReceipt: identityAt(
        invocation,
        path.join(root, "tools/receipts/osv-scanner.INSTALL_RECEIPT.json"),
        "OSV install receipt",
      ),
      goMod: identityByRelativePath(invocation, invocation.argv[15], "OSV Go module lockfile"),
      databaseArchive: identityAt(
        invocation,
        path.join(root, PINNED_DATABASE_ARCHIVES.osvGo.relativePath),
        "OSV database archive",
      ),
      capsuleReceipt: invocation.capsuleReceipt,
    });
  } else if (kind === "govuln") {
    if (invocation.argv.length !== 6) {
      fail("AEN_D1A_SCANNER_ARGV_INVALID", "govuln argv shape is not exact");
    }
    const expectedDbRoot = path.join(root, "databases/govuln/db");
    if (invocation.argv[1] !== `-db=${pathToFileURL(expectedDbRoot).href}`) {
      fail("AEN_D1A_SCANNER_ARGV_INVALID", "govuln database root is not exact");
    }
    reconstructed = govulnInvocation({
      name: invocation.name,
      capsuleRoot: root,
      scratchRoot: scratch,
      tool,
      toolReceipt: identityAt(
        invocation,
        path.join(root, "tools/receipts/govulncheck.INSTALL_RECEIPT.json"),
        "govuln install receipt",
      ),
      binary: identityByRelativePath(invocation, invocation.argv[5], "govuln subject binary"),
      databaseArchive: identityAt(
        invocation,
        path.join(root, PINNED_DATABASE_ARCHIVES.goVulndb.relativePath),
        "Go vulnerability database archive",
      ),
      databaseReceipt: identityAt(
        invocation,
        path.join(root, "evidence/scanner-database-capsule.v1.json"),
        "Go vulnerability database receipt",
      ),
      databaseFiles: invocation.trackedFiles.filter((identity) =>
        identity.relativePath.startsWith("databases/govuln/db/"),
      ),
      capsuleReceipt: invocation.capsuleReceipt,
    });
  } else {
    if (invocation.input === null) {
      fail("AEN_D1A_SCANNER_ARGV_INVALID", "Gitleaks requires its exact source input");
    }
    reconstructed = gitleaksInvocation({
      capsuleRoot: root,
      scratchRoot: scratch,
      tool,
      toolReceipt: identityAt(
        invocation,
        path.join(root, "tools/receipts/gitleaks.INSTALL_RECEIPT.json"),
        "Gitleaks install receipt",
      ),
      sourceBundle: invocation.input,
      capsuleReceipt: invocation.capsuleReceipt,
    });
  }

  if (
    JSON.stringify(invocation.argv) !== JSON.stringify(reconstructed.argv) ||
    JSON.stringify(invocation.environment) !== JSON.stringify(reconstructed.environment) ||
    JSON.stringify(invocation.trackedFiles.map(trackedIdentityProjection)) !==
      JSON.stringify(reconstructed.trackedFiles.map(trackedIdentityProjection)) ||
    JSON.stringify(trackedIdentityProjection(invocation.capsuleReceipt)) !==
      JSON.stringify(trackedIdentityProjection(reconstructed.capsuleReceipt))
  ) {
    fail(
      "AEN_D1A_SCANNER_ARGV_INVALID",
      `${invocation.name} argv, environment, or tracked identities are not exact`,
    );
  }
}

function projectRuntimeString(value, capsuleRoot, scratchRoot) {
  return value.split(capsuleRoot).join("${CAPSULE}").split(scratchRoot).join("${SCRATCH}");
}

export function invocationReceipt(invocation) {
  assertInvocationContract(invocation);
  const environment = Object.fromEntries(
    Object.entries(invocation.environment)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, value]) => [
        key,
        projectRuntimeString(value, invocation.capsuleRoot, invocation.scratchRoot),
      ]),
  );
  return canonicalReceipt({
    argv: invocation.argv.map((entry) =>
      projectRuntimeString(entry, invocation.capsuleRoot, invocation.scratchRoot),
    ),
    capsuleReceipt: trackedIdentityProjection(invocation.capsuleReceipt),
    cwd: "${CAPSULE}",
    environment,
    input: invocation.input === null ? null : trackedIdentityProjection(invocation.input),
    kind: "agng.aen.d1a.scanner-invocation.v1",
    name: invocation.name,
    schemaVersion: 1,
    scratchRoot: "${SCRATCH}",
    trackedFiles: invocation.trackedFiles.map(trackedIdentityProjection),
  });
}

function assertClaimParent(claimPath) {
  assertAbsolutePath(claimPath, "scanner claim path");
  if (path.basename(claimPath) !== CLAIM_BASENAME) {
    fail("AEN_D1A_SCANNER_CLAIM_INVALID", `scanner claim must be named ${CLAIM_BASENAME}`);
  }
  assertOwnerDirectory(path.dirname(claimPath));
}

export function acquireScannerClaim({
  claimPath,
  binding,
  executionMode = "DIRECT_CLAIM_NO_EXECUTION_AUTHORITY",
}) {
  assertClaimParent(claimPath);
  if (
    !binding ||
    typeof binding !== "object" ||
    Array.isArray(binding) ||
    Object.getPrototypeOf(binding) !== Object.prototype ||
    Object.keys(binding).length === 0 ||
    Object.keys(binding).length > 9 ||
    Object.entries(binding).some(([key, value]) =>
      key === "runId"
        ? typeof value !== "string" || !/^[a-f0-9]{32}$/u.test(value)
        : !/^[a-z][A-Za-z0-9]{0,54}Sha256$/u.test(key) ||
          typeof value !== "string" ||
          !SHA256_PATTERN.test(value),
    )
  ) {
    fail(
      "AEN_D1A_SCANNER_CLAIM_INVALID",
      "scanner claim binding must contain only bounded digest identities",
    );
  }
  if (
    ![
      "DIRECT_CLAIM_NO_EXECUTION_AUTHORITY",
      "PRODUCTION_SANDBOX_EXEC",
      "TEST_ONLY_INJECTED_EXECUTOR_NO_EVIDENCE",
    ].includes(executionMode)
  ) {
    fail("AEN_D1A_SCANNER_CLAIM_INVALID", "scanner claim execution mode is invalid");
  }
  const receipt = canonicalReceipt({
    activationAuthority: "NONE",
    binding,
    executionMode,
    kind: "agng.aen.d1a.scanner-claim.v1",
    schemaVersion: 1,
    status: "SCANNER_EXECUTION_CLAIMED_NOT_CLOSED",
  });
  try {
    let descriptor;
    try {
      descriptor = openSync(
        claimPath,
        constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0),
        PRIVATE_FILE_MODE,
      );
      fchmodSync(descriptor, PRIVATE_FILE_MODE);
      let offset = 0;
      while (offset < receipt.body.byteLength) {
        offset += writeSync(descriptor, receipt.body, offset, receipt.body.byteLength - offset);
      }
      fsyncSync(descriptor);
    } finally {
      if (descriptor !== undefined) closeSync(descriptor);
    }
  } catch (error) {
    if (error?.code === "EEXIST") {
      fail("AEN_D1A_SCANNER_ALREADY_CLAIMED", "scanner execution is already claimed");
    }
    throw error;
  }
  exactFileSnapshot(claimPath, {
    bytes: receipt.bytes,
    sha256: receipt.sha256,
    mode: PRIVATE_FILE_MODE,
  });
  return Object.freeze({
    path: claimPath,
    body: receipt.body,
    executionMode,
    sha256: receipt.sha256,
  });
}

function releaseScannerClaim(claim) {
  const observed = exactFileSnapshot(
    claim.path,
    { bytes: claim.body.byteLength, sha256: claim.sha256, mode: PRIVATE_FILE_MODE },
    "AEN_D1A_SCANNER_CLAIM_INVALID",
  );
  if (!observed.body.equals(claim.body)) {
    fail("AEN_D1A_SCANNER_CLAIM_INVALID", "scanner claim changed before closure");
  }
  rmSync(claim.path);
  if (existsSync(claim.path)) {
    fail("AEN_D1A_SCANNER_CLAIM_INVALID", "closed scanner claim remains present");
  }
}

function normalizeInvocationResult(value, name) {
  if (
    !value ||
    typeof value !== "object" ||
    !Number.isSafeInteger(value.status) ||
    value.status < 0 ||
    value.status > 255 ||
    !Buffer.isBuffer(value.stdout) ||
    !Buffer.isBuffer(value.stderr)
  ) {
    fail("AEN_D1A_SCANNER_RESULT_INVALID", `${name} returned an invalid captured result`);
  }
  return Object.freeze({
    status: value.status,
    stdout: Buffer.from(value.stdout),
    stderr: Buffer.from(value.stderr),
  });
}

function scannerError(code, message) {
  try {
    fail(code, message);
  } catch (error) {
    return error;
  }
}

export function offlineSandboxExecutionSpec(invocation) {
  assertInvocationContract(invocation);
  return Object.freeze({
    executable: SANDBOX_EXECUTABLE,
    args: Object.freeze(["-p", OFFLINE_SANDBOX_PROFILE, ...invocation.argv]),
    options: Object.freeze({
      cwd: invocation.cwd,
      env: Object.freeze({ ...invocation.environment }),
      shell: false,
      stdio: Object.freeze(["pipe", "pipe", "pipe"]),
      windowsHide: true,
    }),
  });
}

function executeOfflineScanner(invocation, input) {
  const spec = offlineSandboxExecutionSpec(invocation);
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(spec.executable, spec.args, spec.options);
    } catch (error) {
      reject(
        scannerError(
          "AEN_D1A_SCANNER_EXECUTOR_FAILED",
          `${invocation.name} sandbox executor could not start (${error.code ?? "unknown error"})`,
        ),
      );
      return;
    }

    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let executionError = null;
    let settled = false;

    const stop = (error) => {
      if (executionError === null) executionError = error;
      child.kill("SIGKILL");
    };
    const timer = setTimeout(() => {
      stop(
        scannerError(
          "AEN_D1A_SCANNER_EXECUTOR_TIMEOUT",
          `${invocation.name} exceeded ${SCANNER_EXECUTOR_LIMITS.milliseconds}ms`,
        ),
      );
    }, SCANNER_EXECUTOR_LIMITS.milliseconds);

    child.stdout.on("data", (chunk) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > SCANNER_EXECUTOR_LIMITS.stdoutBytes) {
        stop(
          scannerError(
            "AEN_D1A_SCANNER_EXECUTOR_OUTPUT_LIMIT",
            `${invocation.name} stdout exceeded its exact byte limit`,
          ),
        );
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes > SCANNER_EXECUTOR_LIMITS.stderrBytes) {
        stop(
          scannerError(
            "AEN_D1A_SCANNER_EXECUTOR_OUTPUT_LIMIT",
            `${invocation.name} stderr exceeded its exact byte limit`,
          ),
        );
        return;
      }
      stderr.push(chunk);
    });
    child.on("error", (error) => {
      stop(
        scannerError(
          "AEN_D1A_SCANNER_EXECUTOR_FAILED",
          `${invocation.name} sandbox executor failed (${error.code ?? "unknown error"})`,
        ),
      );
    });
    child.on("close", (status, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (executionError) {
        reject(executionError);
        return;
      }
      if (!Number.isSafeInteger(status) || signal !== null) {
        reject(
          scannerError(
            "AEN_D1A_SCANNER_EXECUTOR_FAILED",
            `${invocation.name} ended without an exact exit status`,
          ),
        );
        return;
      }
      resolve({
        status,
        stdout: Buffer.concat(stdout, stdoutBytes),
        stderr: Buffer.concat(stderr, stderrBytes),
      });
    });
    child.stdin.on("error", (error) => {
      if (error.code !== "EPIPE") {
        stop(
          scannerError(
            "AEN_D1A_SCANNER_EXECUTOR_FAILED",
            `${invocation.name} stdin failed (${error.code ?? "unknown error"})`,
          ),
        );
      }
    });
    child.stdin.end(input ?? undefined);
  });
}

function snapshotIdentity(identity) {
  return Object.freeze({ ...identity });
}

function identityByRelativePath(invocation, relativePath, label) {
  const matches = invocation.trackedFiles.filter(
    (identity) => identity.relativePath === relativePath,
  );
  if (matches.length !== 1) {
    fail("AEN_D1A_SCANNER_TRACKING_INVALID", `${label} is not tracked exactly once`);
  }
  return matches[0];
}

function sameTrackedIdentity(left, right) {
  return (
    JSON.stringify(trackedIdentityProjection(left)) ===
    JSON.stringify(trackedIdentityProjection(right))
  );
}

function assertPinnedIdentity(identity, expected, label) {
  if (
    identity.bytes !== expected.bytes ||
    identity.sha256 !== expected.sha256 ||
    identity.destinationMode !== expected.destinationMode
  ) {
    fail("AEN_D1A_SCANNER_PIN_INVALID", `${label} differs from its pinned capsule identity`);
  }
}

function assertProductionPins(invocations) {
  for (const invocation of invocations) {
    const pinRole = scannerKind(invocation.name);
    const tool = PINNED_SCANNER_TOOLS[pinRole];
    assertPinnedIdentity(
      identityByRelativePath(invocation, `tools/${tool.name}`, `${invocation.name} tool`),
      {
        bytes: tool.binaryBytes,
        sha256: tool.binarySha256,
        destinationMode: PRIVATE_EXECUTABLE_MODE,
      },
      `${invocation.name} tool`,
    );
    assertPinnedIdentity(
      identityByRelativePath(
        invocation,
        `tools/receipts/${tool.name}.INSTALL_RECEIPT.json`,
        `${invocation.name} install receipt`,
      ),
      {
        bytes: tool.receiptBytes,
        sha256: tool.receiptSha256,
        destinationMode: PRIVATE_FILE_MODE,
      },
      `${invocation.name} install receipt`,
    );
  }
  assertPinnedIdentity(
    identityByRelativePath(
      invocations.find((entry) => entry.name === "osv"),
      PINNED_DATABASE_ARCHIVES.osvGo.relativePath,
      "OSV database archive",
    ),
    {
      bytes: PINNED_DATABASE_ARCHIVES.osvGo.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.osvGo.sha256,
      destinationMode: PRIVATE_FILE_MODE,
    },
    "OSV database archive",
  );
  assertPinnedIdentity(
    identityByRelativePath(
      invocations.find((entry) => entry.name === "govuln"),
      PINNED_DATABASE_ARCHIVES.goVulndb.relativePath,
      "Go vulnerability database archive",
    ),
    {
      bytes: PINNED_DATABASE_ARCHIVES.goVulndb.bytes,
      sha256: PINNED_DATABASE_ARCHIVES.goVulndb.sha256,
      destinationMode: PRIVATE_FILE_MODE,
    },
    "Go vulnerability database archive",
  );
}

function snapshotExactPlan(prepared, production) {
  if (
    !prepared ||
    typeof prepared !== "object" ||
    !Array.isArray(prepared.invocations) ||
    typeof prepared.capsuleRoot !== "string" ||
    typeof prepared.scratchRoot !== "string"
  ) {
    fail("AEN_D1A_SCANNER_RUNNER_INVALID", "prepare returned an invalid scanner plan");
  }
  assertOwnerDirectory(prepared.capsuleRoot);
  assertOwnerDirectory(prepared.scratchRoot);
  const invocationNames = prepared.invocations.map((invocation) => invocation?.name);
  const expectedOrder =
    !production && prepared.invocations.length <= SCANNER_ORDER.length
      ? SCANNER_ORDER
      : SCANNER_EXECUTION_ORDER;
  const invocations = [...prepared.invocations];
  if (
    invocations.length !== expectedOrder.length ||
    JSON.stringify(invocationNames) !== JSON.stringify(expectedOrder)
  ) {
    fail(
      "AEN_D1A_SCANNER_PLAN_INVALID",
      `scanner plan order must be exactly ${expectedOrder.join("/")}`,
    );
  }
  for (const category of ["home", "tmp"]) {
    for (const tool of expectedOrder) {
      const scratchDirectory = path.join(prepared.scratchRoot, category, tool);
      assertOwnerDirectory(scratchDirectory);
      if (readdirSync(scratchDirectory).length !== 0) {
        fail(
          "AEN_D1A_SCANNER_SCRATCH_INVALID",
          "scanner scratch directories must be exact and empty before execution",
        );
      }
    }
  }
  for (const invocation of invocations) {
    assertInvocationContract(invocation);
    if (
      invocation.capsuleRoot !== prepared.capsuleRoot ||
      invocation.scratchRoot !== prepared.scratchRoot
    ) {
      fail("AEN_D1A_SCANNER_PLAN_INVALID", "scanner invocation crosses capsule or scratch roots");
    }
  }
  const capsuleReceipt = invocations[0].capsuleReceipt;
  for (const invocation of invocations.slice(1)) {
    if (!sameTrackedIdentity(capsuleReceipt, invocation.capsuleReceipt)) {
      fail("AEN_D1A_SCANNER_PLAN_INVALID", "scanner plan crosses capsule receipts");
    }
  }
  for (const binaryName of expectedOrder === SCANNER_ORDER ? ["aend"] : RELEASE_BINARY_NAMES) {
    const syftName = binaryName === "aend" ? "syft" : `syft-${binaryName}`;
    const govulnName = binaryName === "aend" ? "govuln" : `govuln-${binaryName}`;
    const syft = invocations.find((entry) => entry.name === syftName);
    const govuln = invocations.find((entry) => entry.name === govulnName);
    const syftBinary = identityByRelativePath(syft, `subjects/${binaryName}`, `${syftName} binary`);
    const govulnBinary = identityByRelativePath(
      govuln,
      `subjects/${binaryName}`,
      `${govulnName} binary`,
    );
    if (!sameTrackedIdentity(syftBinary, govulnBinary)) {
      fail(
        "AEN_D1A_SCANNER_PLAN_INVALID",
        `Syft and govuln do not bind the same ${binaryName} binary`,
      );
    }
  }
  if (production) assertProductionPins(invocations);

  return Object.freeze(
    invocations.map((invocation) =>
      Object.freeze({
        invocation,
        input: invocation.input === null ? null : snapshotIdentity(invocation.input),
        receipt: invocationReceipt(invocation),
        trackedFiles: Object.freeze(invocation.trackedFiles.map(snapshotIdentity)),
      }),
    ),
  );
}

function assertScannerStatus(name, status) {
  if (!EXECUTION_STATUS_POLICY[name]?.includes(status)) {
    fail(
      "AEN_D1A_SCANNER_STATUS_INVALID",
      `${name} returned ${status}; allowed statuses are ${EXECUTION_STATUS_POLICY[name]?.join(",") ?? "none"}`,
    );
  }
}

async function runScannerPlan({
  claimPath,
  binding,
  prepare,
  executor,
  closure,
  executionMode,
  production,
}) {
  if (![prepare, executor, closure].every((entry) => typeof entry === "function")) {
    fail("AEN_D1A_SCANNER_RUNNER_INVALID", "prepare, executor, and closure must be functions");
  }
  const claim = acquireScannerClaim({ claimPath, binding, executionMode });
  const prepared = await prepare(claim);
  const plan = snapshotExactPlan(prepared, production);
  const completed = [];
  for (const stage of plan) {
    for (const identity of stage.trackedFiles) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, identity);
    }
    if (stage.input !== null) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, stage.input);
    }
  }
  for (const stage of plan) {
    for (const identity of stage.trackedFiles) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, identity);
    }
    const input =
      stage.input === null ? null : verifyCopiedCapsuleFile(prepared.capsuleRoot, stage.input);
    const result = normalizeInvocationResult(
      await executor(stage.invocation, input),
      stage.invocation.name,
    );
    for (const identity of stage.trackedFiles) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, identity);
    }
    if (stage.input !== null) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, stage.input);
    }
    assertScannerStatus(stage.invocation.name, result.status);
    completed.push(
      Object.freeze({
        evidenceAuthority:
          executionMode === "PRODUCTION_SANDBOX_EXEC"
            ? "EXECUTION_CAPTURE_ONLY_SEMANTIC_CLOSURE_REQUIRED"
            : "NONE_TEST_ONLY_INJECTED_EXECUTOR",
        executionMode,
        invocation: stage.receipt,
        result,
        resultIdentity: Object.freeze({
          status: result.status,
          stderrBytes: result.stderr.byteLength,
          stderrSha256: sha256(result.stderr),
          stdoutBytes: result.stdout.byteLength,
          stdoutSha256: sha256(result.stdout),
        }),
      }),
    );
  }
  const frozenCompleted = Object.freeze(completed);
  await closure({
    claim,
    prepared,
    completed: frozenCompleted,
    runnerAuthority: "EXECUTION_ONLY_SEMANTIC_SCANNER_CLOSURE_NOT_CLAIMED",
  });
  for (const [index, stage] of plan.entries()) {
    for (const identity of stage.trackedFiles) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, identity);
    }
    if (stage.input !== null) {
      verifyCopiedCapsuleFile(prepared.capsuleRoot, stage.input);
    }
    const completedStage = frozenCompleted[index];
    const currentIdentity = {
      status: completedStage.result.status,
      stderrBytes: completedStage.result.stderr.byteLength,
      stderrSha256: sha256(completedStage.result.stderr),
      stdoutBytes: completedStage.result.stdout.byteLength,
      stdoutSha256: sha256(completedStage.result.stdout),
    };
    if (JSON.stringify(currentIdentity) !== JSON.stringify(completedStage.resultIdentity)) {
      fail(
        "AEN_D1A_SCANNER_RESULT_DRIFT",
        `${stage.invocation.name} output changed during semantic closure`,
      );
    }
  }
  releaseScannerClaim(claim);
  return Object.freeze({
    prepared,
    completed: frozenCompleted,
    executionMode,
    runnerAuthority: "EXECUTION_ONLY_SEMANTIC_SCANNER_CLOSURE_NOT_CLAIMED",
  });
}

export async function runClaimedScannerPlan(options) {
  const forbiddenInjectionKeys = [
    "invoke",
    "executor",
    "testOnlyInvoke",
    "executionMode",
    "production",
  ];
  if (
    !options ||
    typeof options !== "object" ||
    forbiddenInjectionKeys.some((key) => Object.hasOwn(options, key))
  ) {
    fail(
      "AEN_D1A_SCANNER_RUNNER_INVALID",
      "production scanner execution does not accept an injected invoker",
    );
  }
  return runScannerPlan({
    ...options,
    executor: executeOfflineScanner,
    executionMode: "PRODUCTION_SANDBOX_EXEC",
    production: true,
  });
}

export async function runClaimedScannerPlanForTestOnly({
  claimPath,
  binding,
  prepare,
  testOnlyInvoke,
  closure,
}) {
  if (typeof testOnlyInvoke !== "function") {
    fail(
      "AEN_D1A_SCANNER_RUNNER_INVALID",
      "test-only scanner execution requires an explicit testOnlyInvoke function",
    );
  }
  return runScannerPlan({
    claimPath,
    binding,
    prepare,
    executor: async (invocation, input) =>
      testOnlyInvoke({
        argv: [...invocation.argv],
        cwd: invocation.cwd,
        env: { ...invocation.environment },
        input,
        name: invocation.name,
      }),
    closure,
    executionMode: "TEST_ONLY_INJECTED_EXECUTOR_NO_EVIDENCE",
    production: false,
  });
}
