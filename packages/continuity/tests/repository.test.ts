import { execFile } from "node:child_process";
import { chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, describe, expect, it } from "vitest";

import {
  assertLocalPhysicalInventory,
  isSynchronizedLogicalPath,
  resolveRepositorySnapshot,
} from "../src/repository.js";
import { GitObjectSchema } from "../src/schemas.js";

const execFileAsync = promisify(execFile);
const temporaryRoots: string[] = [];
const PROJECT_ID = "9c42bab6-b819-4451-b18a-4a066f59333c";
const GIT_ENV = Object.freeze({
  HOME: "/var/empty",
  PATH: "/usr/bin:/bin",
  XDG_CONFIG_HOME: "/var/empty",
  GIT_AUTHOR_DATE: "2026-07-21T00:00:00Z",
  GIT_COMMITTER_DATE: "2026-07-21T00:00:00Z",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_SYSTEM: "/dev/null",
  GIT_OPTIONAL_LOCKS: "0",
  GIT_TERMINAL_PROMPT: "0",
  LANG: "C",
  LC_ALL: "C",
  TZ: "UTC",
});

interface GitFixture {
  readonly container: string;
  readonly root: string;
}

afterEach(async () => {
  await Promise.all(
    temporaryRoots.splice(0).map((root) => rm(root, { force: true, recursive: true })),
  );
});

async function runFixtureGit(root: string, arguments_: readonly string[]): Promise<string> {
  const { stdout } = await execFileAsync(
    "/usr/bin/git",
    [
      "--no-optional-locks",
      "-c",
      "core.autocrlf=false",
      "-c",
      "core.filemode=true",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "commit.gpgSign=false",
      "-c",
      "user.email=continuity-tests@agng.local",
      "-c",
      "user.name=AGNG Continuity Tests",
      "-C",
      root,
      ...arguments_,
    ],
    {
      encoding: "utf8",
      env: GIT_ENV,
      maxBuffer: 4 * 1024 * 1024,
      timeout: 15_000,
      windowsHide: true,
    },
  );
  return stdout;
}

async function createGitFixture(): Promise<GitFixture> {
  const temporaryDirectory = await realpath(os.tmpdir());
  const container = await mkdtemp(path.join(temporaryDirectory, "agng-continuity-repository-"));
  temporaryRoots.push(container);
  await chmod(container, 0o700);
  const root = path.join(container, "repository");
  await mkdir(root, { mode: 0o700 });
  await runFixtureGit(root, ["init", "--initial-branch=main"]);
  await mkdir(path.join(root, ".agng"), { mode: 0o700 });
  await writeFile(
    path.join(root, ".agng", "project.v1.json"),
    `${JSON.stringify(
      {
        kind: "agng.project-identity.v1",
        projectId: PROJECT_ID,
        schemaVersion: 1,
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  await writeFile(
    path.join(root, ".agng", "public-inputs.v1.json"),
    `${JSON.stringify(
      {
        kind: "agng.continuity.public-input-manifest.v1",
        schemaVersion: 1,
        projectId: PROJECT_ID,
        entries: [
          { path: ".agng/project.v1.json", class: "CONTROL" },
          { path: ".agng/public-inputs.v1.json", class: "CONTROL" },
          { path: "README.md", class: "DOCUMENTATION" },
          { path: "pnpm-lock.yaml", class: "CONTROL" },
        ],
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  await writeFile(path.join(root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n", {
    mode: 0o600,
  });
  await writeFile(path.join(root, "README.md"), "baseline\n", { mode: 0o600 });
  await runFixtureGit(root, [
    "add",
    "--",
    ".agng/project.v1.json",
    ".agng/public-inputs.v1.json",
    "pnpm-lock.yaml",
    "README.md",
  ]);
  await runFixtureGit(root, ["commit", "--no-gpg-sign", "-m", "deterministic fixture"]);
  return { container, root };
}

function shellSingleQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

async function writeExecutable(container: string, name: string, source: string): Promise<string> {
  const executablePath = path.join(container, name);
  await writeFile(executablePath, source, { mode: 0o700 });
  await chmod(executablePath, 0o700);
  return executablePath;
}

describe("bounded continuity repository snapshots", () => {
  it("binds staged bytes even when the staged path and short status are unchanged", async () => {
    const fixture = await createGitFixture();
    const trackedPath = path.join(fixture.root, "README.md");

    await writeFile(trackedPath, "staged-one\n", { mode: 0o600 });
    await runFixtureGit(fixture.root, ["add", "--", "README.md"]);
    const firstStatus = await runFixtureGit(fixture.root, [
      "status",
      "--short",
      "--untracked-files=all",
    ]);
    const first = await resolveRepositorySnapshot({
      startDirectory: fixture.root,
      logicalPwd: fixture.root,
    });

    await writeFile(trackedPath, "staged-two\n", { mode: 0o600 });
    await runFixtureGit(fixture.root, ["add", "--", "README.md"]);
    const secondStatus = await runFixtureGit(fixture.root, [
      "status",
      "--short",
      "--untracked-files=all",
    ]);
    const second = await resolveRepositorySnapshot({
      startDirectory: fixture.root,
      logicalPwd: fixture.root,
    });

    expect(firstStatus).toBe("M  README.md\n");
    expect(secondStatus).toBe(firstStatus);
    expect(second.head).toBe(first.head);
    expect(second.tree).toBe(first.tree);
    expect(second.branch).toBe(first.branch);
    expect(second.dirtyStateSha256).not.toBe(first.dirtyStateSha256);
    expect(second.publicSourceStateSha256).not.toBe(first.publicSourceStateSha256);
    expect(second.sourceSnapshotSha256).not.toBe(first.sourceSnapshotSha256);
  });

  it("accepts only exact 40- or 64-character Git object identities", async () => {
    expect(GitObjectSchema.safeParse("a".repeat(40)).success).toBe(true);
    expect(GitObjectSchema.safeParse("b".repeat(64)).success).toBe(true);
    for (let length = 41; length <= 63; length += 1) {
      expect(GitObjectSchema.safeParse("c".repeat(length)).success, String(length)).toBe(false);
    }
  });

  it.each([41, 63])(
    "rejects a %i-character commit identity returned by the snapshot Git boundary",
    async (length) => {
      const fixture = await createGitFixture();
      const malformedObject = "d".repeat(length);
      const gitWrapper = await writeExecutable(
        fixture.container,
        `git-malformed-object-${length}`,
        `#!/bin/sh\nset -eu\nfor argument in "$@"; do\n  if [ "$argument" = 'HEAD^{commit}' ]; then\n    printf '%s\\n' ${shellSingleQuote(malformedObject)}\n    exit 0\n  fi\ndone\nexec /usr/bin/git "$@"\n`,
      );

      await expect(
        resolveRepositorySnapshot({
          startDirectory: fixture.root,
          logicalPwd: fixture.root,
          gitExecutable: gitWrapper,
        }),
      ).rejects.toThrow(/invalid object identity/u);
    },
  );

  it("does not reinterpret a second-pass symbolic-ref execution failure as detached HEAD", async () => {
    const fixture = await createGitFixture();
    const counterPath = path.join(fixture.container, "symbolic-ref-count");
    const gitWrapper = await writeExecutable(
      fixture.container,
      "git-second-symbolic-ref-failure",
      `#!/bin/sh\nset -eu\nfor argument in "$@"; do\n  if [ "$argument" = 'symbolic-ref' ]; then\n    if [ -e ${shellSingleQuote(counterPath)} ]; then\n      printf '%s\\n' 'injected second symbolic-ref failure' >&2\n      exit 2\n    fi\n    : > ${shellSingleQuote(counterPath)}\n  fi\ndone\nexec /usr/bin/git "$@"\n`,
    );

    await expect(
      resolveRepositorySnapshot({
        startDirectory: fixture.root,
        logicalPwd: fixture.root,
        gitExecutable: gitWrapper,
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { readonly code?: unknown }).code === 2,
    );
  });

  it.each([
    "/Users/owner/Dropbox (Personal)/agng",
    "/Users/owner/OneDrive - Org/agng",
    "/Users/owner/Library/CloudStorage/Dropbox-Personal/agng",
    "/Users/owner/Library/CloudStorage/OneDrive-Org/agng",
  ])("rejects synchronized logical-path variant %s", async (candidate) => {
    expect(isSynchronizedLogicalPath(candidate)).toBe(true);
    await expect(
      resolveRepositorySnapshot({ startDirectory: candidate, logicalPwd: candidate }),
    ).rejects.toThrow(/synchronized or archived execution boundary/u);
  });

  it("rejects a symbolic-link alias even when it resolves to the canonical repository", async () => {
    const fixture = await createGitFixture();
    const alias = path.join(fixture.container, "repository-alias");
    await symlink(fixture.root, alias, "dir");

    await expect(
      resolveRepositorySnapshot({ startDirectory: alias, logicalPwd: alias }),
    ).rejects.toThrow(/symbolic-link or alias boundary/u);
  });

  it.runIf(process.platform === "darwin")(
    "rejects an unrecognized repository-root extended attribute",
    async () => {
      const fixture = await createGitFixture();
      await execFileAsync("/usr/bin/xattr", [
        "-w",
        "com.agng.continuity-test",
        "provider",
        fixture.root,
      ]);

      await expect(
        resolveRepositorySnapshot({
          startDirectory: fixture.root,
          logicalPwd: fixture.root,
        }),
      ).rejects.toThrow(/nonlocal, dataless, or extended-provider metadata/u);
    },
  );

  it("rejects an unlisted untracked file even when its path and extension look public", async () => {
    const fixture = await createGitFixture();
    await mkdir(path.join(fixture.root, "packages", "continuity"), { recursive: true });
    await writeFile(
      path.join(fixture.root, "packages", "continuity", "surprise.ts"),
      "export {};\n",
      {
        mode: 0o600,
      },
    );

    await expect(
      resolveRepositorySnapshot({
        startDirectory: fixture.root,
        logicalPwd: fixture.root,
      }),
    ).rejects.toThrow(/does not equal the exact public-input manifest/u);
  });

  it("rejects a tracked nonmanifest path before requesting any binary patch bytes", async () => {
    const fixture = await createGitFixture();
    await writeFile(
      path.join(fixture.root, ".agng", "public-inputs.v1.json"),
      `${JSON.stringify(
        {
          kind: "agng.continuity.public-input-manifest.v1",
          schemaVersion: 1,
          projectId: PROJECT_ID,
          entries: [
            { path: ".agng/project.v1.json", class: "CONTROL" },
            { path: ".agng/public-inputs.v1.json", class: "CONTROL" },
            { path: "pnpm-lock.yaml", class: "CONTROL" },
          ],
        },
        null,
        2,
      )}\n`,
      { mode: 0o600 },
    );
    const gitWrapper = await writeExecutable(
      fixture.container,
      "git-forbid-patch-read",
      `#!/bin/sh\nset -eu\nfor argument in "$@"; do\n  if [ "$argument" = '--binary' ]; then\n    printf '%s\\n' 'binary patch bytes were requested' >&2\n    exit 91\n  fi\ndone\nexec /usr/bin/git "$@"\n`,
    );

    await expect(
      resolveRepositorySnapshot({
        startDirectory: fixture.root,
        logicalPwd: fixture.root,
        gitExecutable: gitWrapper,
      }),
    ).rejects.toThrow(/does not equal the exact public-input manifest/u);
  });

  it("rejects a credential-shaped value introduced into a classified tracked source", async () => {
    const fixture = await createGitFixture();
    const fakeCredential = `sk-${"a".repeat(32)}`;
    await writeFile(path.join(fixture.root, "README.md"), `${fakeCredential}\n`, { mode: 0o600 });

    await expect(
      resolveRepositorySnapshot({
        startDirectory: fixture.root,
        logicalPwd: fixture.root,
      }),
    ).rejects.toThrow(/prohibited sensitive-value shape/u);
  });

  it("rejects a missing tracked file hidden by skip-worktree rather than calling it hydrated", async () => {
    const fixture = await createGitFixture();
    await runFixtureGit(fixture.root, ["update-index", "--skip-worktree", "README.md"]);
    await rm(path.join(fixture.root, "README.md"));

    await expect(
      resolveRepositorySnapshot({
        startDirectory: fixture.root,
        logicalPwd: fixture.root,
      }),
    ).rejects.toSatisfy(
      (error: unknown) =>
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        (error as { readonly code?: unknown }).code === "ENOENT",
    );
  });

  it.runIf(process.platform === "darwin")(
    "rejects extended provider metadata before accepting a physical input",
    async () => {
      const fixture = await createGitFixture();
      const candidate = path.join(fixture.root, "README.md");
      await execFileAsync("/usr/bin/xattr", [
        "-w",
        "com.agng.continuity-test",
        "provider",
        candidate,
      ]);
      await expect(
        assertLocalPhysicalInventory([{ absolutePath: candidate, logicalId: "TEST_INPUT" }]),
      ).rejects.toThrow(/dataless, offline, or provider metadata/u);
    },
  );
});
