import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { digest } from "../src/canonical.mjs";
import { readBounded, contained, safeRelative } from "../src/refs.mjs";
import { binding, knownBudget, denyLiveEffect } from "../src/policy.mjs";
import { requestExternal } from "../src/egress.mjs";
test("safe reference byte/digest checks and bounded file reads", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cerg-perimeter-refs-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, "a"), "abc", { mode: 0o600 });
  assert.equal(readBounded(dir, "a", { sha256: digest("abc"), bytes: 3 }).toString(), "abc");
  assert.throws(() => readBounded(dir, "a", { bytes: 4 }), /REFERENCE_DRIFT/);
  assert.throws(() => readBounded(dir, "a", { sha256: "0".repeat(64) }), /REFERENCE_DRIFT/);
  assert.throws(() => readBounded(dir, "a", { maxBytes: 2 }), /BYTE_BUDGET/);
  fs.symlinkSync(path.join(dir, "a"), path.join(dir, "alias"));
  assert.throws(() => readBounded(dir, "alias"), /PATH_SYMLINK/);
  fs.mkdirSync(path.join(dir, "nested"));
  fs.symlinkSync(path.join(dir, "nested"), path.join(dir, "link"));
  assert.throws(() => contained(dir, "link/x"), /PATH_SYMLINK/);
  fs.linkSync(path.join(dir, "a"), path.join(dir, "hard"));
  assert.throws(() => readBounded(dir, "hard"), /NOT_SINGLE_REGULAR_FILE/);
});
test("unsafe path encodings refused", () => {
  for (const rel of ["../a", "/a", "a/../b", "a//b", "a\\b", "./a", "a\nb"])
    assert.throws(() => safeRelative(rel));
});
test("replacement of the named file during read is detected", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cerg-path-swap-fixture-"));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const p = path.join(dir, "a");
  fs.writeFileSync(p, "abc");
  const original = fs.readSync;
  let swapped = false;
  t.mock.method(fs, "readSync", (...args) => {
    const n = original(...args);
    if (!swapped) {
      swapped = true;
      fs.renameSync(p, path.join(dir, "prior"));
      fs.writeFileSync(p, "abc");
    }
    return n;
  });
  assert.throws(() => readBounded(dir, "a"), /REFERENCE_DRIFT/);
});
test("offline binding is deny-only", () => {
  const b = binding();
  assert.equal(b.external_budget_usd, 0);
  assert.equal(b.external_requests, 0);
  assert.throws(denyLiveEffect, /HELD/);
  assert.throws(requestExternal, /EGRESS_DISABLED/);
});
test("unknown and stale telemetry are not zero budget", () => {
  for (const v of [
    null,
    {},
    { measured: false, stale: false, remaining: 0 },
    { measured: true, stale: true, remaining: 100 },
    { measured: true, stale: false, remaining: null },
  ])
    assert.throws(() => knownBudget(v), /BUDGET_UNKNOWN/);
  knownBudget({ measured: true, stale: false, remaining: 0 });
});
