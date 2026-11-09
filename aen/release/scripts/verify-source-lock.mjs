#!/usr/bin/env node

import { execFileSync } from "node:child_process";
import { Buffer } from "node:buffer";
import { existsSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { TextDecoder } from "node:util";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import {
  GIT_OBJECT_PATTERN,
  SHA256_PATTERN,
  assertExactKeys,
  assertPositiveInteger,
  assertString,
  canonicalContextArchive,
  fail,
  gitObjectSha1,
  inventoryRegularFilesWithBodies,
  parseJsonFile,
  printFailureAndExit,
  sha256,
  sourceSetDigest,
  validateRelativePath,
} from "./lib.mjs";
import { RELEASE_BINARY_PACKAGES } from "./release-binaries.mjs";

const SCRIPT_PATH = fileURLToPath(import.meta.url);
const GIT_CLI = "/usr/bin/git";
const DOCKERFILE_BINDING_COPY = "aen/release/contracts/Dockerfile.d1a.bound";
const REQUIRED_SOURCE_PATHS = [
  "cmd/aend/main.go",
  "cmd/aen-process-probe/main.go",
  "cmd/aen-provision/main.go",
  "go.mod",
  "go.sum",
];
const FORBIDDEN_MODULES = [
  "github.com/cosmos/cosmos-sdk",
  "github.com/cosmos/evm",
  "github.com/cosmos/go-ethereum",
  "github.com/ethereum/go-ethereum",
  "github.com/cosmos/ibc-go",
  "github.com/libp2p",
  "github.com/pion",
  "github.com/quic-go",
];
const REQUIRED_DIRECT_MODULES = new Map([
  ["github.com/cometbft/cometbft", "v1.0.1"],
  ["github.com/cometbft/cometbft/api", "v1.0.0"],
  ["golang.org/x/sys", "v0.46.0"],
]);
const REQUIRED_REMEDIATION_MODULES = new Map([
  ["golang.org/x/crypto", "v0.53.0"],
  ["golang.org/x/net", "v0.55.0"],
  ["google.golang.org/grpc", "v1.79.3"],
]);

function gitEnvironment() {
  return {
    PATH: "/usr/bin:/bin",
    HOME: "/nonexistent",
    XDG_CONFIG_HOME: "/nonexistent",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_CONFIG_SYSTEM: "/dev/null",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_NO_REPLACE_OBJECTS: "1",
    GIT_OPTIONAL_LOCKS: "0",
    GIT_TERMINAL_PROMPT: "0",
    LC_ALL: "C",
  };
}

function git(repoRoot, args) {
  try {
    return execFileSync(GIT_CLI, ["-C", repoRoot, ...args], {
      encoding: "utf8",
      env: gitEnvironment(),
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    fail("AEN_RELEASE_GIT_BINDING_FAILED", `git ${args[0]} failed without network access`);
  }
}

function gitBytes(repoRoot, args) {
  try {
    return execFileSync(GIT_CLI, ["-C", repoRoot, ...args], {
      env: gitEnvironment(),
      maxBuffer: 64 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    fail("AEN_RELEASE_GIT_BINDING_FAILED", `git ${args[0]} failed without network access`);
  }
}

function assertNoGitObjectOverlays(repoRoot) {
  const replacements = git(repoRoot, ["for-each-ref", "--format=%(refname)", "refs/replace"]);
  if (replacements.length !== 0) {
    fail("AEN_RELEASE_GIT_REPLACEMENT_FORBIDDEN", "Git replacement refs are forbidden");
  }
  const commonDirectory = git(repoRoot, [
    "rev-parse",
    "--path-format=absolute",
    "--git-common-dir",
  ]);
  const graftsPath = path.join(commonDirectory, "info/grafts");
  if (existsSync(graftsPath)) {
    fail("AEN_RELEASE_GIT_GRAFT_FORBIDDEN", "legacy Git grafts are forbidden");
  }
}

function verifiedGitObject(repoRoot, type, object) {
  assertString(object, GIT_OBJECT_PATTERN, `Git ${type} object`);
  const body = gitBytes(repoRoot, ["cat-file", type, object]);
  if (gitObjectSha1(type, body) !== object) {
    fail(
      "AEN_RELEASE_GIT_OBJECT_IDENTITY_MISMATCH",
      `Git ${type} body does not independently hash to ${object}`,
    );
  }
  return body;
}

function rawCommitTree(body) {
  const newline = body.indexOf(0x0a);
  const firstLine = body.subarray(0, newline < 0 ? body.length : newline).toString("ascii");
  const match = /^tree ([a-f0-9]{40})$/u.exec(firstLine);
  if (!match) {
    fail("AEN_RELEASE_GIT_BINDING_FAILED", "HEAD does not contain one canonical tree header");
  }
  return match[1];
}

export function parseGitTreeBody(body, label = "Git tree") {
  if (!Buffer.isBuffer(body)) {
    fail("AEN_RELEASE_GIT_OBJECT_INVALID", `${label} body must be a Buffer`);
  }
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const entries = [];
  let offset = 0;
  while (offset < body.byteLength) {
    const space = body.indexOf(0x20, offset);
    const nul = space < 0 ? -1 : body.indexOf(0x00, space + 1);
    if (space <= offset || nul <= space + 1 || nul + 21 > body.byteLength) {
      fail("AEN_RELEASE_GIT_OBJECT_INVALID", `${label} has a malformed binary entry`);
    }
    const mode = body.subarray(offset, space).toString("ascii");
    if (!/^(?:40000|100644|100755|120000|160000)$/u.test(mode)) {
      fail("AEN_RELEASE_GIT_OBJECT_INVALID", `${label} contains unsupported mode ${mode}`);
    }
    let name;
    try {
      name = decoder.decode(body.subarray(space + 1, nul));
    } catch {
      fail("AEN_RELEASE_GIT_OBJECT_INVALID", `${label} contains a non-UTF-8 path`);
    }
    if (name === "" || name === "." || name === ".." || name.includes("/") || name.includes("\0")) {
      fail("AEN_RELEASE_GIT_OBJECT_INVALID", `${label} contains a noncanonical path component`);
    }
    const object = body.subarray(nul + 1, nul + 21).toString("hex");
    entries.push({
      mode,
      name,
      object,
    });
    offset = nul + 21;
  }
  return entries;
}

function findCommittedSubtree(repoRoot, rootTree, relativeRoot) {
  if (relativeRoot === "") return rootTree;
  let tree = rootTree;
  let label = "HEAD";
  for (const component of relativeRoot.split("/")) {
    const entries = parseGitTreeBody(verifiedGitObject(repoRoot, "tree", tree), label);
    const selected = entries.find((entry) => entry.name === component);
    if (!selected || selected.mode !== "40000") {
      fail("AEN_A2_SOURCE_NOT_COMMITTED", `${relativeRoot} is not a committed directory`);
    }
    tree = selected.object;
    label = `${label}/${component}`;
  }
  return tree;
}

function committedTree(repoRoot, rootTree, relativeRoot) {
  const entries = [];
  function visit(tree, prefix) {
    const label = prefix ? `${relativeRoot}/${prefix}` : relativeRoot;
    for (const entry of parseGitTreeBody(verifiedGitObject(repoRoot, "tree", tree), label)) {
      const filePath = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.mode === "40000") {
        visit(entry.object, filePath);
        continue;
      }
      if (entry.mode !== "100644" && entry.mode !== "100755") {
        fail(
          "AEN_A2_SOURCE_NOT_COMMITTED",
          `${relativeRoot} must contain only committed regular files`,
        );
      }
      entries.push({
        path: filePath,
        mode: entry.mode,
        object: entry.object,
        body: verifiedGitObject(repoRoot, "blob", entry.object),
      });
    }
  }
  visit(findCommittedSubtree(repoRoot, rootTree, relativeRoot), "");
  return entries.sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
}

export function readVerifiedCommittedDirectory(repository, relativeRoot, expectedCommit) {
  const repoRoot = resolveRepository(repository);
  validateRelativePath(`${relativeRoot}/.directory-root`, "", "committed directory root");
  assertString(expectedCommit, GIT_OBJECT_PATTERN, "expected source commit");
  assertNoGitObjectOverlays(repoRoot);
  const headBefore = git(repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (headBefore !== expectedCommit) {
    fail("AEN_RELEASE_GIT_BINDING_FAILED", "HEAD differs from the expected source commit");
  }
  const commitBody = verifiedGitObject(repoRoot, "commit", expectedCommit);
  const tree = rawCommitTree(commitBody);
  const entries = committedTree(repoRoot, tree, relativeRoot).map((entry) =>
    Object.freeze({
      path: entry.path,
      mode: entry.mode,
      object: entry.object,
      body: Buffer.from(entry.body),
      bytes: entry.body.byteLength,
      sha256: sha256(entry.body),
    }),
  );
  const headAfter = git(repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  if (headAfter !== expectedCommit) {
    fail("AEN_RELEASE_GIT_BINDING_FAILED", "HEAD changed while committed bytes were captured");
  }
  return Object.freeze(entries);
}

function assertCommittedDirectory(relativeRoot, committed, captured) {
  if (
    JSON.stringify(committed.map((entry) => entry.path)) !==
    JSON.stringify(captured.map((entry) => entry.path))
  ) {
    fail(
      "AEN_A2_SOURCE_NOT_COMMITTED",
      `${relativeRoot} regular-file inventory differs from raw HEAD`,
    );
  }
  for (const [index, entry] of committed.entries()) {
    const actual = captured[index];
    const committedBody = entry.body;
    const committedExecutable = entry.mode === "100755";
    const actualExecutable = (actual.mode & 0o111n) !== 0n;
    if (
      committedExecutable !== actualExecutable ||
      !actual.body.equals(committedBody) ||
      actual.bytes !== committedBody.byteLength ||
      actual.sha256 !== sha256(committedBody)
    ) {
      fail(
        "AEN_A2_SOURCE_NOT_COMMITTED",
        `${relativeRoot}/${entry.path} bytes or executable mode differ from raw HEAD`,
      );
    }
  }
}

function decodeGitPath(body, label) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    fail("AEN_RELEASE_GIT_OBJECT_INVALID", `${label} contains a non-UTF-8 path`);
  }
}

function assertStageZeroIndexClosure(repoRoot, committed) {
  const raw = gitBytes(repoRoot, ["ls-files", "-v", "-z"]);
  const actualPaths = [];
  for (const recordBody of raw
    .subarray(0, raw.byteLength - (raw.at(-1) === 0 ? 1 : 0))
    .toString("binary")
    .split("\0")) {
    if (recordBody === "") continue;
    const record = Buffer.from(recordBody, "binary");
    const marker = record.subarray(0, 2).toString("ascii");
    if (marker !== "H ") {
      fail(
        "AEN_RELEASE_GIT_INDEX_FLAGS_FORBIDDEN",
        "skip-worktree, assume-unchanged, and noncanonical index states are forbidden",
      );
    }
    actualPaths.push(decodeGitPath(record.subarray(2), "Git index"));
  }
  const expected = committed
    .map((entry) => ({
      mode: entry.mode,
      object: entry.object,
      stage: 0,
      path: entry.path,
    }))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (JSON.stringify(actualPaths.sort()) !== JSON.stringify(expected.map((entry) => entry.path))) {
    fail("AEN_A2_SOURCE_NOT_COMMITTED", "Git index inventory differs from raw HEAD");
  }

  const stagedRaw = gitBytes(repoRoot, ["ls-files", "--stage", "-z"]);
  const staged = [];
  let offset = 0;
  while (offset < stagedRaw.byteLength) {
    const nul = stagedRaw.indexOf(0, offset);
    if (nul < 0) fail("AEN_RELEASE_GIT_INDEX_STAGE_FORBIDDEN", "Git index output is malformed");
    const record = stagedRaw.subarray(offset, nul);
    const tab = record.indexOf(0x09);
    const header = record.subarray(0, tab).toString("ascii");
    const match = /^(100644|100755) ([a-f0-9]{40}) ([0-3])$/u.exec(header);
    if (!match || tab < 0) {
      fail("AEN_RELEASE_GIT_INDEX_STAGE_FORBIDDEN", "Git index contains a noncanonical entry");
    }
    staged.push({
      mode: match[1],
      object: match[2],
      stage: Number(match[3]),
      path: decodeGitPath(record.subarray(tab + 1), "Git index"),
    });
    offset = nul + 1;
  }
  staged.sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
  if (
    staged.some((entry) => entry.stage !== 0) ||
    JSON.stringify(staged) !== JSON.stringify(expected)
  ) {
    fail(
      "AEN_RELEASE_GIT_INDEX_STAGE_FORBIDDEN",
      "stage-0 Git index closure differs from independently verified HEAD blobs",
    );
  }
}

function runPortableGo(args, { cwd, environment = {} } = {}) {
  try {
    return {
      output: execFileSync("go", args, {
        cwd,
        encoding: "utf8",
        env: {
          PATH: process.env.PATH ?? "/usr/bin:/bin",
          HOME: "/nonexistent",
          LANG: "C",
          LC_ALL: "C",
          GOENV: "off",
          ...environment,
        },
        stdio: ["ignore", "pipe", "pipe"],
      }),
    };
  } catch {
    fail("AEN_A2_GO_TOOLCHAIN_UNAVAILABLE", "portable Go 1.25.12 is unavailable");
  }
}

function inspectGoModule(goModBody) {
  let version;
  try {
    version = runPortableGo(["version"]).output.trim();
  } catch {
    fail("AEN_A2_GO_TOOLCHAIN_UNAVAILABLE", "Go 1.25.12 is unavailable for module inspection");
  }
  if (!/^go version go1\.25\.12 (?:darwin|linux)\/(?:amd64|arm64)$/u.test(version)) {
    fail("AEN_A2_GO_TOOLCHAIN_INVALID", `portable Go identity is ${version}`);
  }
  const directory = mkdtempSync(path.join(os.tmpdir(), "agng-aen-gomod-"));
  const modfile = path.join(directory, "go.mod");
  try {
    writeFileSync(modfile, goModBody, { flag: "wx", mode: 0o600 });
    const raw = runPortableGo(["mod", "edit", "-json"], {
      cwd: directory,
      environment: {
        GO111MODULE: "on",
        GOTOOLCHAIN: "local",
        GOWORK: "off",
        GOPROXY: "off",
        GOSUMDB: "off",
      },
    }).output;
    return JSON.parse(raw);
  } catch {
    fail("AEN_A2_GO_LOCK_INVALID", "trusted Go could not parse the captured go.mod");
  } finally {
    rmSync(directory, { force: true, recursive: true });
  }
}

function resolveRepository(candidate) {
  const root = git(path.resolve(candidate), ["rev-parse", "--show-toplevel"]);
  const realRoot = realpathSync(root);
  if (realRoot !== realpathSync(path.resolve(root))) {
    fail("AEN_RELEASE_GIT_BINDING_FAILED", "repository root resolution is unstable");
  }
  return realRoot;
}

export function verifySourceLock(repository = process.cwd(), { requireCommitted = true } = {}) {
  const repoRoot = resolveRepository(repository);
  const nodeRoot = path.join(repoRoot, "aen/node");
  const releaseRoot = path.join(repoRoot, "aen/release");
  const lockPath = path.join(nodeRoot, "source-lock.v1.json");
  if (!existsSync(nodeRoot) || !existsSync(lockPath)) {
    fail(
      "AEN_A2_NODE_INPUT_MISSING",
      "aen/node and its source-lock.v1.json do not yet exist; executable build remains blocked",
    );
  }

  const { value: lock, body: lockBody } = parseJsonFile(lockPath, "AEN_A2_SOURCE_LOCK_INVALID");
  assertExactKeys(
    lock,
    ["schemaVersion", "kind", "entrypointPackages", "sourceSetSha256", "files"],
    "source lock",
  );
  if (
    lock.schemaVersion !== 1 ||
    lock.kind !== "agng.aen.node.source-lock.v1" ||
    JSON.stringify(lock.entrypointPackages) !== JSON.stringify(RELEASE_BINARY_PACKAGES)
  ) {
    fail("AEN_A2_SOURCE_LOCK_INVALID", "source lock identity or entrypoint is invalid");
  }
  assertString(lock.sourceSetSha256, SHA256_PATTERN, "sourceSetSha256");
  if (!Array.isArray(lock.files) || lock.files.length < REQUIRED_SOURCE_PATHS.length) {
    fail("AEN_A2_SOURCE_LOCK_INVALID", "source lock file inventory is incomplete");
  }

  const locked = lock.files.map((entry, index) => {
    assertExactKeys(entry, ["path", "bytes", "sha256"], `source lock files[${index}]`);
    validateRelativePath(entry.path, "source-lock.v1.json", `source lock files[${index}].path`);
    assertPositiveInteger(entry.bytes, `source lock files[${index}].bytes`);
    assertString(entry.sha256, SHA256_PATTERN, `source lock files[${index}].sha256`);
    return { path: entry.path, bytes: entry.bytes, sha256: entry.sha256 };
  });
  const sorted = [...locked].sort((left, right) =>
    left.path < right.path ? -1 : left.path > right.path ? 1 : 0,
  );
  if (JSON.stringify(locked) !== JSON.stringify(sorted)) {
    fail("AEN_A2_SOURCE_LOCK_INVALID", "source lock entries must use canonical path order");
  }
  if (new Set(locked.map((entry) => entry.path)).size !== locked.length) {
    fail("AEN_A2_SOURCE_LOCK_INVALID", "source lock contains a duplicate path");
  }
  for (const required of REQUIRED_SOURCE_PATHS) {
    if (!locked.some((entry) => entry.path === required)) {
      fail("AEN_A2_SOURCE_LOCK_INVALID", `source lock omits ${required}`);
    }
  }

  const capturedNode = inventoryRegularFilesWithBodies(nodeRoot);
  const capturedRelease = inventoryRegularFilesWithBodies(releaseRoot);
  const actual = capturedNode
    .filter((entry) => entry.path !== "source-lock.v1.json")
    .map(({ path: filePath, bytes, sha256: digest }) => ({
      path: filePath,
      bytes,
      sha256: digest,
    }));
  if (JSON.stringify(actual) !== JSON.stringify(locked)) {
    fail(
      "AEN_A2_SOURCE_INVENTORY_MISMATCH",
      "aen/node must equal the source lock's complete regular-file inventory",
    );
  }
  const calculatedSourceSet = sourceSetDigest(actual);
  if (calculatedSourceSet !== lock.sourceSetSha256) {
    fail("AEN_A2_SOURCE_INVENTORY_MISMATCH", "sourceSetSha256 does not bind the inventory");
  }
  if (actual.some((entry) => entry.path === "vendor" || entry.path.startsWith("vendor/"))) {
    fail("AEN_A2_GO_LOCK_INVALID", "vendored module trees are forbidden in aen/node");
  }

  const capturedByPath = new Map(capturedNode.map((entry) => [entry.path, entry.body]));
  const goModBody = capturedByPath.get("go.mod");
  const goSumBody = capturedByPath.get("go.sum");
  const compiledSourceText = capturedNode
    .filter(
      (entry) => entry.path.endsWith(".go") || entry.path === "go.mod" || entry.path === "go.sum",
    )
    .map((entry) => entry.body.toString("utf8"))
    .join("\n");
  for (const forbidden of FORBIDDEN_MODULES) {
    if (compiledSourceText.includes(forbidden)) {
      fail("AEN_A2_FORBIDDEN_DEPENDENCY", `D1A source or lock references ${forbidden}`);
    }
  }

  assertNoGitObjectOverlays(repoRoot);
  const commit = git(repoRoot, ["rev-parse", "--verify", "HEAD^{commit}"]);
  assertString(commit, GIT_OBJECT_PATTERN, "repository commit");
  const commitBody = verifiedGitObject(repoRoot, "commit", commit);
  const tree = rawCommitTree(commitBody);
  assertString(tree, GIT_OBJECT_PATTERN, "repository tree");
  verifiedGitObject(repoRoot, "tree", tree);
  const releaseBodies = new Map(capturedRelease.map((entry) => [entry.path, entry.body]));
  const releaseInputs = [
    "aen/release/Dockerfile.d1a",
    "aen/release/Dockerfile.d1a.dockerignore",
    "aen/release/contracts/d1a-release-contract.v1.json",
    "aen/release/cmd/source-verify/main.go",
    "aen/release/contracts/scanner-policy.v1.json",
  ].map((relative) => ({
    relative,
    body: releaseBodies.get(relative.slice("aen/release/".length)),
  }));
  if (releaseInputs.some((entry) => !entry.body)) {
    fail("AEN_A2_SOURCE_NOT_COMMITTED", "mandatory release inputs are absent");
  }
  if (requireCommitted) {
    const committedNode = committedTree(repoRoot, tree, "aen/node");
    const committedRelease = committedTree(repoRoot, tree, "aen/release");
    const committedRepository = committedTree(repoRoot, tree, "");
    assertStageZeroIndexClosure(repoRoot, committedRepository);
    const status = git(repoRoot, ["status", "--porcelain=v1", "--untracked-files=all"]);
    if (status.length !== 0) {
      fail("AEN_A2_SOURCE_NOT_COMMITTED", "the complete repository must be clean and committed");
    }
    assertCommittedDirectory("aen/node", committedNode, capturedNode);
    assertCommittedDirectory("aen/release", committedRelease, capturedRelease);
  }

  const goModule = inspectGoModule(goModBody);
  const requirements = Array.isArray(goModule.Require) ? goModule.Require : [];
  const direct = requirements.filter((requirement) => requirement?.Indirect !== true);
  const directVersions = new Map(
    direct.map((requirement) => [requirement?.Path, requirement?.Version]),
  );
  const selectedVersions = new Map(
    requirements.map((requirement) => [requirement?.Path, requirement?.Version]),
  );
  if (
    goModule.Module?.Path !== "github.com/de0la0cruz/agng-corpus-architect/aen/node" ||
    goModule.Go !== "1.25.0" ||
    goModule.Toolchain !== "go1.25.12" ||
    direct.length !== REQUIRED_DIRECT_MODULES.size ||
    directVersions.size !== REQUIRED_DIRECT_MODULES.size ||
    requirements.length !== selectedVersions.size ||
    [...REQUIRED_DIRECT_MODULES].some(
      ([modulePath, version]) => directVersions.get(modulePath) !== version,
    ) ||
    [...REQUIRED_REMEDIATION_MODULES].some(
      ([modulePath, version]) => selectedVersions.get(modulePath) !== version,
    ) ||
    (Array.isArray(goModule.Replace) ? goModule.Replace.length !== 0 : goModule.Replace != null) ||
    (Array.isArray(goModule.Exclude) ? goModule.Exclude.length !== 0 : goModule.Exclude != null) ||
    (Array.isArray(goModule.Retract) ? goModule.Retract.length !== 0 : goModule.Retract != null) ||
    (Array.isArray(goModule.Tool) ? goModule.Tool.length !== 0 : goModule.Tool != null) ||
    (Array.isArray(goModule.Ignore) ? goModule.Ignore.length !== 0 : goModule.Ignore != null)
  ) {
    fail(
      "AEN_A2_GO_LOCK_INVALID",
      "go.mod must pin CometBFT v1.0.1, CometBFT API v1.0.0, and x/sys v0.46.0 as its only direct dependencies, with exact remediation selections x/crypto v0.53.0, x/net v0.55.0, and gRPC v1.79.3",
    );
  }
  if (goSumBody.toString("utf8").trim().length === 0) {
    fail("AEN_A2_GO_LOCK_INVALID", "go.sum must be nonempty");
  }

  const releaseByPath = new Map(releaseInputs.map((entry) => [entry.relative, entry.body]));
  const dockerfile = releaseByPath.get("aen/release/Dockerfile.d1a");
  const contract = releaseByPath.get("aen/release/contracts/d1a-release-contract.v1.json");
  const releaseVerifier = releaseByPath.get("aen/release/cmd/source-verify/main.go");
  const scannerPolicy = releaseByPath.get("aen/release/contracts/scanner-policy.v1.json");
  const contextArchiveSha256 = sha256(
    canonicalContextArchive([
      ...capturedNode.map((entry) => ({ path: `aen/node/${entry.path}`, body: entry.body })),
      ...releaseInputs.map((entry) => ({ path: entry.relative, body: entry.body })),
      { path: DOCKERFILE_BINDING_COPY, body: dockerfile },
    ]),
  );
  const repositoryHead = requireCommitted
    ? { sourceCommit: commit, sourceTree: tree }
    : { repositoryHeadCommit: commit, repositoryHeadTree: tree };
  return {
    schemaVersion: 1,
    kind: requireCommitted
      ? "agng.aen.d1a.source-binding.v1"
      : "agng.aen.d1a.source-binding-candidate.v1",
    status: requireCommitted ? "CLEAN_COMMITTED_SOURCE_BOUND" : "WORKTREE_SOURCE_BOUND_ONLY",
    ...repositoryHead,
    sourceSetSha256: calculatedSourceSet,
    sourceLockSha256: sha256(lockBody),
    contextArchiveSha256,
    dockerfileSha256: sha256(dockerfile),
    releaseContractSha256: sha256(contract),
    releaseVerifierSha256: sha256(releaseVerifier),
    scannerPolicySha256: sha256(scannerPolicy),
    goModSha256: actual.find((entry) => entry.path === "go.mod").sha256,
    goSumSha256: actual.find((entry) => entry.path === "go.sum").sha256,
    builderPlatform: "linux/arm64/v8",
    runtimePlatform: "darwin/arm64",
    cgoEnabled: false,
    activationAuthority: "NONE",
  };
}

if (process.argv[1] === SCRIPT_PATH) {
  try {
    const repository = process.argv[2] ?? process.cwd();
    process.stdout.write(`${JSON.stringify(verifySourceLock(repository), null, 2)}\n`);
  } catch (error) {
    printFailureAndExit(error);
  }
}
