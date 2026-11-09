import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import process from "node:process";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  inventoryRegularFiles,
  inventoryRegularFilesWithBodies,
  sourceSetDigest,
} from "../scripts/lib.mjs";
import { materializeContexts } from "../scripts/materialize-contexts.mjs";
import { assertBuildPlanCurrent, planBuilds } from "../scripts/plan-builds.mjs";
import { verifySourceLock } from "../scripts/verify-source-lock.mjs";

const RELEASE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function json(value) {
  return `${JSON.stringify(value, null, 2)}\n`;
}

function put(root, relative, body, mode = 0o600) {
  const target = path.join(root, relative);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, body, { mode });
}

function temporaryDirectory(t, prefix) {
  const directory = mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => rmSync(directory, { force: true, recursive: true }));
  return directory;
}

test("owner release integration runs only on the pinned Apple-silicon station", () => {
  assert.equal(process.platform, "darwin");
  assert.equal(process.arch, "arm64");
});

test("owner station binds the source lock, stage-0 index, plan, and contexts", (t) => {
  const root = temporaryDirectory(t, "agng-aen-source-");
  for (const entry of inventoryRegularFilesWithBodies(RELEASE_ROOT)) {
    put(root, `aen/release/${entry.path}`, entry.body, Number(entry.mode & 0o777n));
  }
  put(
    root,
    "aen/node/go.mod",
    [
      "module github.com/de0la0cruz/agng-corpus-architect/aen/node",
      "",
      "go 1.25.0",
      "",
      "toolchain go1.25.12",
      "",
      "require (",
      "\tgithub.com/cometbft/cometbft v1.0.1",
      "\tgithub.com/cometbft/cometbft/api v1.0.0",
      "\tgolang.org/x/sys v0.46.0",
      ")",
      "",
      "require (",
      "\tgolang.org/x/crypto v0.53.0 // indirect",
      "\tgolang.org/x/net v0.55.0 // indirect",
      "\tgoogle.golang.org/grpc v1.79.3 // indirect",
      ")",
      "",
    ].join("\n"),
  );
  put(
    root,
    "aen/node/go.sum",
    [
      "github.com/cometbft/cometbft v1.0.1 h1:fixture",
      "github.com/cometbft/cometbft/api v1.0.0 h1:fixture",
      "golang.org/x/crypto v0.53.0 h1:fixture",
      "golang.org/x/net v0.55.0 h1:fixture",
      "golang.org/x/sys v0.46.0 h1:fixture",
      "google.golang.org/grpc v1.79.3 h1:fixture",
      "",
    ].join("\n"),
  );
  put(root, "aen/node/cmd/aend/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-process-probe/main.go", "package main\n\nfunc main() {}\n");
  put(root, "aen/node/cmd/aen-provision/main.go", "package main\n\nfunc main() {}\n");

  const nodeRoot = path.join(root, "aen/node");
  const files = inventoryRegularFiles(nodeRoot);
  put(
    root,
    "aen/node/source-lock.v1.json",
    json({
      schemaVersion: 1,
      kind: "agng.aen.node.source-lock.v1",
      entrypointPackages: ["./cmd/aend", "./cmd/aen-process-probe", "./cmd/aen-provision"],
      sourceSetSha256: sourceSetDigest(files),
      files,
    }),
  );

  execFileSync("git", ["init", "--quiet", root]);
  execFileSync("git", ["-C", root, "config", "user.name", "AEN fixture"]);
  execFileSync("git", ["-C", root, "config", "user.email", "aen-fixture@invalid.local"]);
  execFileSync("git", ["-C", root, "add", "aen"]);
  execFileSync("git", ["-C", root, "commit", "--quiet", "-m", "fixture"]);

  const result = verifySourceLock(root, { requireCommitted: false });
  assert.equal(result.status, "WORKTREE_SOURCE_BOUND_ONLY");
  assert.equal(result.sourceSetSha256, sourceSetDigest(files));
  assert.match(result.contextArchiveSha256, /^[a-f0-9]{64}$/u);
  const committedResult = verifySourceLock(root);
  assert.equal(committedResult.status, "CLEAN_COMMITTED_SOURCE_BOUND");
  assert.equal(committedResult.contextArchiveSha256, result.contextArchiveSha256);

  put(root, "outside-release-inputs.txt", "whole-repository cleanliness is mandatory\n");
  assert.throws(() => verifySourceLock(root), /AEN_A2_SOURCE_NOT_COMMITTED/u);
  rmSync(path.join(root, "outside-release-inputs.txt"));

  const stagedClosurePath = path.join(root, "aen/release/README.md");
  const stagedClosureOriginal = readFileSync(stagedClosurePath);
  writeFileSync(
    stagedClosurePath,
    Buffer.concat([stagedClosureOriginal, Buffer.from("stage-0 drift\n", "utf8")]),
  );
  execFileSync("git", ["-C", root, "add", "aen/release/README.md"]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_INDEX_STAGE_FORBIDDEN/u);
  writeFileSync(stagedClosurePath, stagedClosureOriginal);
  execFileSync("git", ["-C", root, "add", "aen/release/README.md"]);

  const outputRoot = temporaryDirectory(t, "agng-aen-build-output-");
  const plan = planBuilds(root, outputRoot);
  assert.equal(plan.status, "PLAN_ONLY_NOT_EXECUTED");
  assert.equal(plan.builds.length, 2);
  assert.notEqual(plan.builds[0].builder, plan.builds[1].builder);
  assert.notEqual(plan.builds[0].output, plan.builds[1].output);
  assert.equal(plan.invariants.cacheSharingAllowed, false);
  assert.equal(plan.invariants.canonicalArchivePassedOnStdin, true);
  assert.equal(plan.invariants.ownerPrivateExecutorCopies, true);
  assert.equal(plan.invariants.dockerIdentityComparedBeforeAndAfterEveryInvocation, true);
  assert.equal(plan.invariants.closedBuildxBootstrapProjection, true);
  assert.equal(plan.invariants.builderNodeImageInspected, true);
  assert.equal(plan.invariants.activationAuthority, "NONE");
  assert.match(plan.invariants.buildkitImage, /^docker\.io\/moby\/buildkit@sha256:[a-f0-9]{64}$/u);
  for (const build of plan.builds) {
    for (const argv of [
      build.createArgv,
      build.bootstrapArgv,
      build.inventoryArgv,
      build.nodeInspectArgv,
      build.buildArgv,
      build.removeArgv,
    ]) {
      assert.deepEqual(argv.slice(1, 3), ["--context", "desktop-linux"]);
      assert.equal(argv[0], path.join(plan.outputRoot, "host-runtime/bin/docker"));
    }
    assert.equal(build.createArgv.includes(`image=${plan.invariants.buildkitImage}`), true);
    assert.deepEqual(build.bootstrapArgv.slice(-3), ["inspect", build.builder, "--bootstrap"]);
    assert.equal(build.bootstrapArgv.includes("--format"), false);
    assert.deepEqual(build.inventoryArgv.slice(-4), ["buildx", "ls", "--format", "{{json .}}"]);
    assert.deepEqual(build.nodeInspectArgv.slice(3, 5), ["container", "inspect"]);
    assert.equal(build.nodeInspectArgv.includes("--type"), false);
    assert.equal(build.nodeInspectArgv.includes(`buildx_buildkit_${build.builder}0`), true);
    assert.equal(build.buildArgv.includes("--provenance=mode=max,version=v1"), true);
    assert.equal(
      build.buildArgv.includes(`CONTEXT_ARCHIVE_SHA256=${result.contextArchiveSha256}`),
      true,
    );
    assert.equal(build.buildArgv.at(-1), "-");
    assert.equal(path.basename(build.archive), `context-${build.lane.toLowerCase()}.tar`);
  }

  const tampered = JSON.parse(JSON.stringify(plan));
  tampered.builds[0].buildArgv.splice(-1, 0, "--secret", "id=forbidden");
  assert.throws(() => assertBuildPlanCurrent(tampered, root), /AEN_D1A_BUILD_PLAN_TAMPERED/u);

  const unsupportedInspectFormat = JSON.parse(JSON.stringify(plan));
  unsupportedInspectFormat.builds[0].bootstrapArgv.push("--format", "{{json .}}");
  assert.throws(
    () => assertBuildPlanCurrent(unsupportedInspectFormat, root),
    /AEN_D1A_BUILD_PLAN_TAMPERED/u,
  );

  const weakenedInventory = JSON.parse(JSON.stringify(plan));
  weakenedInventory.builds[0].inventoryArgv[weakenedInventory.builds[0].inventoryArgv.length - 1] =
    "{{json .Name}}";
  assert.throws(
    () => assertBuildPlanCurrent(weakenedInventory, root),
    /AEN_D1A_BUILD_PLAN_TAMPERED/u,
  );

  const receipt = materializeContexts(plan, root);
  assert.equal(receipt.status, "TWO_CLOSED_CONTEXTS_MATERIALIZED_NOT_BUILT");
  assert.equal(receipt.contexts.length, 2);
  assert.equal(receipt.contexts[0].contextSetSha256, receipt.contexts[1].contextSetSha256);
  assert.equal(receipt.contexts[0].archiveSha256, result.contextArchiveSha256);
  assert.equal(receipt.contexts[0].archiveSha256, receipt.contexts[1].archiveSha256);
  assert.equal(receipt.contexts[0].archiveBytes, receipt.contexts[1].archiveBytes);
  assert.deepEqual(receipt.contexts[0].files, receipt.contexts[1].files);
  assert.equal(
    receipt.contexts.some((context) =>
      context.files.some(
        (entry) => entry.path === ".git" || entry.path === ".env" || entry.path.startsWith(".git/"),
      ),
    ),
    false,
  );

  const originalCommit = execFileSync("git", ["-C", root, "rev-parse", "HEAD"], {
    encoding: "utf8",
  }).trim();
  const originalTree = execFileSync("git", ["-C", root, "rev-parse", "HEAD^{tree}"], {
    encoding: "utf8",
  }).trim();
  const replacementCommit = execFileSync("git", ["-C", root, "commit-tree", originalTree], {
    encoding: "utf8",
    input: "replacement fixture\n",
  }).trim();
  execFileSync("git", ["-C", root, "replace", originalCommit, replacementCommit]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_REPLACEMENT_FORBIDDEN/u);
  execFileSync("git", ["-C", root, "replace", "-d", originalCommit]);

  put(root, ".git/info/grafts", `${originalCommit}\n`);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_GRAFT_FORBIDDEN/u);
  rmSync(path.join(root, ".git/info/grafts"));

  const stagedPath = path.join(root, "aen/release/README.md");
  const stagedOriginal = readFileSync(stagedPath);
  writeFileSync(stagedPath, Buffer.concat([stagedOriginal, Buffer.from("staged drift\n", "utf8")]));
  execFileSync("git", ["-C", root, "add", "aen/release/README.md"]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_INDEX_STAGE_FORBIDDEN/u);
  writeFileSync(stagedPath, stagedOriginal);
  execFileSync("git", ["-C", root, "add", "aen/release/README.md"]);

  const verifierPath = "aen/release/scripts/verify-source-lock.mjs";
  execFileSync("git", ["-C", root, "update-index", "--skip-worktree", verifierPath]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_INDEX_FLAGS_FORBIDDEN/u);
  execFileSync("git", ["-C", root, "update-index", "--no-skip-worktree", verifierPath]);
  execFileSync("git", ["-C", root, "update-index", "--assume-unchanged", verifierPath]);
  assert.throws(() => verifySourceLock(root), /AEN_RELEASE_GIT_INDEX_FLAGS_FORBIDDEN/u);
  execFileSync("git", ["-C", root, "update-index", "--no-assume-unchanged", verifierPath]);

  put(root, ".git/info/exclude", "aen/release/ignored-uncommitted.txt\n");
  put(root, "aen/release/ignored-uncommitted.txt", "must not escape the complete release gate\n");
  assert.throws(() => verifySourceLock(root), /AEN_A2_SOURCE_NOT_COMMITTED/u);
  rmSync(path.join(root, "aen/release/ignored-uncommitted.txt"));

  put(root, "aen/node/unlocked.go", "package aennode\n");
  assert.throws(
    () => verifySourceLock(root, { requireCommitted: false }),
    /AEN_A2_SOURCE_INVENTORY_MISMATCH/u,
  );
  assert.throws(() => assertBuildPlanCurrent(plan, root), /AEN_A2_SOURCE_INVENTORY_MISMATCH/u);
});
