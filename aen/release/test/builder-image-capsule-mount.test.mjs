import assert from "node:assert/strict";
import { Buffer } from "node:buffer";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { sha256, sourceSetDigest } from "../scripts/lib.mjs";
import {
  deriveBuilderImageCapsuleHdiutilPlanForTestOnly,
  exerciseBuilderImageMountClaimForTestOnly,
  parseBuilderImageCapsuleMountCommand,
  sealProducedBuilderImageCapsuleForTestOnly,
  verifyBuilderCapsuleImageInventoryForTestOnly,
} from "../scripts/run-builder-image-capsule-mount.mjs";

function privateRoot(prefix = "agng-builder-image-mount-") {
  const root = realpathSync(mkdtempSync(path.join(tmpdir(), prefix)));
  chmodSync(root, 0o700);
  return root;
}

function commands() {
  const create = {
    schemaVersion: 1,
    kind: "agng.aen.d1a.builder-image-capsule-mount-command.v1",
    action: "create",
    options: {
      imagePath: "/private/tmp/agng-builder-capsule/capsule.dmg",
      preparationStateRoot: "/private/tmp/agng-builder-preparation",
    },
  };
  const mount = {
    ...create,
    action: "mount",
    options: {
      ...create.options,
      mountRoot: "/private/tmp/agng-builder-mount",
    },
  };
  return { create, mount, unmount: { ...mount, action: "unmount" } };
}

test("builder APFS capsule command is schema-exact and derives fixed hdiutil argv", () => {
  const { create, mount, unmount } = commands();
  assert.deepEqual(parseBuilderImageCapsuleMountCommand(create), create);
  assert.deepEqual(parseBuilderImageCapsuleMountCommand(mount), mount);
  assert.deepEqual(parseBuilderImageCapsuleMountCommand(unmount), unmount);

  assert.deepEqual(deriveBuilderImageCapsuleHdiutilPlanForTestOnly(create), {
    executable: "/usr/bin/hdiutil",
    argv: [
      [
        "create",
        "-quiet",
        "-srcfolder",
        "/private/tmp/agng-builder-preparation/capsule",
        "-format",
        "UDRO",
        "-fs",
        "APFS",
        "-volname",
        "AGNG-D1A-Builder-Image-Capsule",
        "/private/tmp/agng-builder-capsule/capsule.dmg",
      ],
    ],
    shell: false,
    inheritedEnvironment: false,
    evidenceAuthority: "NONE_TEST_ONLY_ARGV_DERIVATION",
    activationAuthority: "NONE",
  });
  assert.deepEqual(deriveBuilderImageCapsuleHdiutilPlanForTestOnly(mount).argv, [
    ["verify", "-quiet", "/private/tmp/agng-builder-capsule/capsule.dmg"],
    [
      "attach",
      "-quiet",
      "-readonly",
      "-nobrowse",
      "-noautoopen",
      "-owners",
      "on",
      "-mountpoint",
      "/private/tmp/agng-builder-mount",
      "/private/tmp/agng-builder-capsule/capsule.dmg",
    ],
  ]);
  assert.deepEqual(deriveBuilderImageCapsuleHdiutilPlanForTestOnly(unmount).argv, [
    ["detach", "-quiet", "/private/tmp/agng-builder-mount"],
  ]);

  for (const hostile of [
    { ...mount, action: "execute-command" },
    { ...mount, callback: "attacker" },
    { ...mount, options: { ...mount.options, imagePath: "relative.dmg" } },
    { ...mount, options: { ...mount.options, imagePath: "/private/tmp/capsule.img" } },
    { ...mount, options: { ...mount.options, secret: "forbidden" } },
    { ...create, options: { ...create.options, mountRoot: "/private/tmp/injected" } },
  ]) {
    assert.throws(
      () => parseBuilderImageCapsuleMountCommand(hostile),
      /AEN_(?:RELEASE_SCHEMA_INVALID|D1A_BUILDER_IMAGE_(?:COMMAND|PATH)_INVALID)/u,
    );
  }
});

test("builder APFS capsule runner fixes the owner-Mac executable and rejects shell expansion", () => {
  const source = readFileSync(
    path.resolve("aen/release/scripts/run-builder-image-capsule-mount.mjs"),
    "utf8",
  );
  assert.match(source, /const HDIUTIL = "\/usr\/bin\/hdiutil"/u);
  assert.match(source, /process\.platform !== "darwin"/u);
  assert.match(source, /spawnSync\(HDIUTIL, argv/u);
  assert.match(source, /shell: false/u);
  assert.match(source, /env: \{ LANG: "C", LC_ALL: "C", PATH: "\/usr\/bin:\/bin:\/sbin" \}/u);
  assert.doesNotMatch(source, /exec(?:File)?Sync|shell: true|"-mountOptions"/u);
  assert.match(
    source,
    /readImageReceipt\(options, \{ requirePreparation: false \}\)/u,
    "unmount must remain possible after finalization moves preparation state",
  );
});

test("builder image sealing chmods only the no-follow opened regular inode", (t) => {
  const root = privateRoot("agng-builder-image-seal-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const image = path.join(root, "capsule.dmg");
  writeFileSync(image, "builder-image-bytes\n", { mode: 0o644 });
  const sealed = sealProducedBuilderImageCapsuleForTestOnly(image);
  assert.equal(Number(statSync(image, { bigint: true }).mode & 0o777n), 0o600);
  assert.equal(sealed.identity.bytes, Buffer.byteLength("builder-image-bytes\n"));
  assert.equal(sealed.evidenceAuthority, "NONE_TEST_ONLY_IMAGE_SEAL");

  const target = path.join(root, "unrelated");
  const hostile = path.join(root, "hostile.dmg");
  writeFileSync(target, "do-not-chmod\n", { mode: 0o644 });
  symlinkSync(target, hostile);
  assert.throws(
    () => sealProducedBuilderImageCapsuleForTestOnly(hostile),
    /AEN_D1A_BUILDER_IMAGE_FILE_INVALID/u,
  );
  assert.equal(Number(statSync(target, { bigint: true }).mode & 0o777n), 0o644);
});

test("receipt inventory is exact, ordered, path-neutral, and digest-bound", () => {
  const files = [
    { path: "evidence/capsule.json", bytes: 3, sha256: sha256(Buffer.from("one")) },
    { path: "subjects/builder-image.tar", bytes: 3, sha256: sha256(Buffer.from("two")) },
  ];
  const inventory = {
    fileCount: files.length,
    totalBytes: 6,
    sourceSetSha256: sourceSetDigest(files),
    files,
  };
  const verified = verifyBuilderCapsuleImageInventoryForTestOnly(inventory);
  assert.deepEqual(verified.files, files);
  assert.equal(verified.evidenceAuthority, "NONE_TEST_ONLY_INVENTORY_VERIFICATION");

  for (const hostile of [
    { ...inventory, sourceSetSha256: "0".repeat(64) },
    { ...inventory, totalBytes: 7 },
    { ...inventory, fileCount: 1 },
    { ...inventory, files: [...files].reverse() },
    { ...inventory, files: [{ ...files[0], path: "../escape" }, files[1]] },
    { ...inventory, files: [{ ...files[0], extra: true }, files[1]] },
  ]) {
    assert.throws(
      () => verifyBuilderCapsuleImageInventoryForTestOnly(hostile),
      /AEN_(?:RELEASE_SCHEMA_INVALID|D1A_BUILDER_IMAGE_STATE_INVALID)/u,
    );
  }
});

test("builder mount operation claim admits one process and removes only a successful claim", async () => {
  const root = privateRoot("agng-builder-image-claim-");
  const claimPath = path.join(root, "operation-claim.json");
  let unblock;
  const gate = new Promise((resolve) => {
    unblock = resolve;
  });
  let first = Promise.resolve();
  try {
    first = exerciseBuilderImageMountClaimForTestOnly(
      { claimPath, binding: { receiptSha256: "a".repeat(64) } },
      async () => gate,
    );
    await assert.rejects(
      exerciseBuilderImageMountClaimForTestOnly(
        { claimPath, binding: { receiptSha256: "a".repeat(64) } },
        async () => undefined,
      ),
      /AEN_D1A_BUILDER_IMAGE_ALREADY_CLAIMED/u,
    );
    assert.equal(existsSync(claimPath), true);
    unblock();
    await first;
    assert.equal(existsSync(claimPath), false);

    await assert.rejects(
      exerciseBuilderImageMountClaimForTestOnly(
        { claimPath, binding: { receiptSha256: "b".repeat(64) } },
        async () => {
          throw new Error("simulated interruption");
        },
      ),
      /simulated interruption/u,
    );
    assert.equal(existsSync(claimPath), true);
  } finally {
    unblock?.();
    await first.catch(() => undefined);
    rmSync(root, { force: true, recursive: true });
  }
});

test("claim substitution is detected and remains fail-closed", async (t) => {
  const root = privateRoot("agng-builder-image-claim-substitution-");
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const claimPath = path.join(root, "operation-claim.json");
  await assert.rejects(
    exerciseBuilderImageMountClaimForTestOnly(
      { claimPath, binding: { receiptSha256: "c".repeat(64) } },
      async () => {
        writeFileSync(claimPath, '{"substituted":true}\n');
      },
    ),
    /AEN_D1A_BUILDER_IMAGE_CLAIM_INVALID/u,
  );
  assert.equal(existsSync(claimPath), true);
});
