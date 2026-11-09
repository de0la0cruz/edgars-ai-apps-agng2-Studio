import { chmod, link, mkdir, rename, symlink, writeFile } from "node:fs/promises";
import path from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import {
  AenOperatorError,
  NODE_PATHNAME_RACE_NONCLAIM,
  assertSecureRootSessionStable,
  assertSecureDirectory,
  assertSecureRuntimeRoot,
  ensureSecureSubdirectory,
  openSecureRootSession,
  readSensitiveFile,
} from "../src/index.js";
import { createRuntimeFixture, type RuntimeFixture } from "./helpers.js";

let fixture: RuntimeFixture | undefined;

afterEach(async () => {
  await fixture?.cleanup();
  fixture = undefined;
});

function expectCode(code: string) {
  return (error: unknown): boolean => error instanceof AenOperatorError && error.code === code;
}

describe("secure AEN runtime filesystem boundary", () => {
  it("accepts an owner-only root and owner-only runtime directories", async () => {
    fixture = await createRuntimeFixture();
    await expect(assertSecureRuntimeRoot(fixture.policy)).resolves.toMatchObject({ mode: 0o700 });
    await ensureSecureSubdirectory(fixture.policy, "state/blocks");
    await expect(assertSecureDirectory(fixture.policy, "state/blocks")).resolves.toMatchObject({
      mode: 0o700,
    });
  });

  it("rejects relative, repository-local, and synchronized roots", async () => {
    fixture = await createRuntimeFixture();
    await expect(
      assertSecureRuntimeRoot({ ...fixture.policy, unexpected: true } as never),
    ).rejects.toSatisfy(expectCode("AEN_OPERATOR_SCHEMA_INVALID"));
    await expect(
      assertSecureRuntimeRoot({ ...fixture.policy, runtimeRoot: "relative/runtime" }),
    ).rejects.toSatisfy(expectCode("AEN_RUNTIME_ROOT_NOT_ABSOLUTE"));

    const repositoryRuntime = path.join(fixture.policy.repositoryRoot, "runtime");
    await mkdir(repositoryRuntime, { mode: 0o700 });
    await expect(
      assertSecureRuntimeRoot({ ...fixture.policy, runtimeRoot: repositoryRuntime }),
    ).rejects.toSatisfy(expectCode("AEN_RUNTIME_ROOT_IN_REPOSITORY"));

    const synchronized = path.join(fixture.container, "CloudStorage", "aen");
    await mkdir(synchronized, { mode: 0o700, recursive: true });
    await expect(
      assertSecureRuntimeRoot({ ...fixture.policy, runtimeRoot: synchronized }),
    ).rejects.toSatisfy(expectCode("AEN_RUNTIME_ROOT_SYNCHRONIZED"));

    const nestedSynchronized = path.join(fixture.policy.runtimeRoot, "future-sync-root");
    await expect(
      assertSecureRuntimeRoot({
        ...fixture.policy,
        synchronizedRoots: [nestedSynchronized],
      }),
    ).rejects.toSatisfy(expectCode("AEN_RUNTIME_ROOT_SYNCHRONIZED"));
  });

  it("rejects symbolic-link components", async () => {
    fixture = await createRuntimeFixture();
    const realRoot = path.join(fixture.container, "real-runtime");
    const linkedRoot = path.join(fixture.container, "linked-runtime");
    await mkdir(realRoot, { mode: 0o700 });
    await symlink(realRoot, linkedRoot);
    await expect(
      assertSecureRuntimeRoot({ ...fixture.policy, runtimeRoot: linkedRoot }),
    ).rejects.toSatisfy(expectCode("AEN_RUNTIME_PATH_SYMLINK"));
  });

  it("rejects root and subdirectory permission drift", async () => {
    fixture = await createRuntimeFixture();
    await chmod(fixture.policy.runtimeRoot, 0o755);
    await expect(assertSecureRuntimeRoot(fixture.policy)).rejects.toSatisfy(
      expectCode("AEN_RUNTIME_DIRECTORY_MODE_INVALID"),
    );

    await chmod(fixture.policy.runtimeRoot, 0o700);
    const unsafeDirectory = path.join(fixture.policy.runtimeRoot, "unsafe");
    await mkdir(unsafeDirectory, { mode: 0o755 });
    // mkdir's mode is filtered through the process umask. Pin the adversarial
    // fixture after creation so hardened 0077 test hosts still exercise the
    // intended permission-drift rejection rather than accidentally creating a
    // secure 0700 directory.
    await chmod(unsafeDirectory, 0o755);
    await expect(assertSecureDirectory(fixture.policy, "unsafe")).rejects.toSatisfy(
      expectCode("AEN_RUNTIME_DIRECTORY_MODE_INVALID"),
    );
  });

  it("reads only stable 0600 regular files with one hard link", async () => {
    fixture = await createRuntimeFixture();
    const keyPath = path.join(fixture.policy.runtimeRoot, "key.enc");
    await writeFile(keyPath, "ciphertext", { mode: 0o600 });
    await expect(readSensitiveFile(fixture.policy, "key.enc")).resolves.toEqual(
      Buffer.from("ciphertext"),
    );

    await chmod(keyPath, 0o644);
    await expect(readSensitiveFile(fixture.policy, "key.enc")).rejects.toSatisfy(
      expectCode("AEN_RUNTIME_FILE_MODE_INVALID"),
    );

    await chmod(keyPath, 0o600);
    await link(keyPath, path.join(fixture.policy.runtimeRoot, "key-copy.enc"));
    await expect(readSensitiveFile(fixture.policy, "key.enc")).rejects.toSatisfy(
      expectCode("AEN_RUNTIME_FILE_HARDLINKED"),
    );
  });

  it("rejects a symlink in place of a sensitive file", async () => {
    fixture = await createRuntimeFixture();
    const target = path.join(fixture.container, "outside-key.enc");
    await writeFile(target, "ciphertext", { mode: 0o600 });
    await symlink(target, path.join(fixture.policy.runtimeRoot, "key.enc"));
    await expect(readSensitiveFile(fixture.policy, "key.enc")).rejects.toSatisfy(
      expectCode("AEN_RUNTIME_PATH_SYMLINK"),
    );
  });

  it("detects a deterministic root path move and replacement while retaining the original fd", async () => {
    fixture = await createRuntimeFixture();
    const session = await openSecureRootSession(fixture.policy);
    const moved = path.join(fixture.container, "moved-runtime");
    await rename(fixture.policy.runtimeRoot, moved);
    await mkdir(fixture.policy.runtimeRoot, { mode: 0o700 });
    await expect(assertSecureRootSessionStable(session)).rejects.toSatisfy(
      expectCode("AEN_RUNTIME_PATH_LINEAGE_CHANGED"),
    );
    await session.handle.close();
    expect(NODE_PATHNAME_RACE_NONCLAIM).toContain("no portable openat/renameat API");
  });

  it("uses an immutable parsed policy after the first asynchronous boundary", async () => {
    fixture = await createRuntimeFixture();
    const mutable = { ...fixture.policy, synchronizedRoots: [] as string[] };
    const validation = assertSecureRuntimeRoot(mutable);
    mutable.runtimeRoot = path.join(fixture.container, "nonexistent-replacement");
    mutable.synchronizedRoots.push(fixture.policy.runtimeRoot);
    await expect(validation).resolves.toMatchObject({ mode: 0o700 });
  });
});
