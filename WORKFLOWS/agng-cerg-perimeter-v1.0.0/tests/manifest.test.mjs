import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { verifyManifest } from "../src/manifest.mjs";
import { digest } from "../src/canonical.mjs";
test("manifest rejects drift, unlisted files, duplicate entries and symlinks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cerg-manifest-fixture-"));
  try {
    const file = path.join(dir, "a.txt"),
      manifest = path.join(dir, "MANIFEST.sha256"),
      line = digest("test") + "  a.txt\n";
    fs.writeFileSync(file, "test");
    fs.writeFileSync(manifest, line);
    assert.equal(verifyManifest(dir).files, 1);
    fs.writeFileSync(file, "changed");
    assert.throws(() => verifyManifest(dir), /REFERENCE_DRIFT/);
    fs.writeFileSync(file, "test");
    fs.writeFileSync(path.join(dir, "extra"), "extra");
    assert.throws(() => verifyManifest(dir), /UNMANIFESTED_FILE/);
    fs.unlinkSync(path.join(dir, "extra"));
    fs.writeFileSync(manifest, line + line);
    assert.throws(() => verifyManifest(dir), /MANIFEST_INVALID/);
    fs.writeFileSync(manifest, line);
    fs.symlinkSync(file, path.join(dir, "link"));
    assert.throws(() => verifyManifest(dir), /MANIFEST_SYMLINK/);
  } finally {
    fs.rmSync(dir, { recursive: true });
  }
});
