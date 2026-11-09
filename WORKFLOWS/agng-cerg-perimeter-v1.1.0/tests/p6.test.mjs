import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { canonical, digest } from "../src/canonical.mjs";
import {
  executeP6,
  inspectP6,
  readExactAbsolute,
  validateP6Binding,
  validateP6Request,
} from "../src/p6.mjs";

const write = (file, value) => {
  const bytes = typeof value === "string" ? value : canonical(value);
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  fs.writeFileSync(file, bytes, { mode: 0o600 });
  return { path: file, sha256: digest(bytes), bytes: Buffer.byteLength(bytes) };
};

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cerg-p6-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const owner = write(path.join(root, "owner.json"), { direct: true });
  const p5 = write(path.join(root, "p5.json"), { complete: true });
  const activation = write(path.join(root, "activation.json"), { product: "2.7.0" });
  const vault = path.join(root, "vault");
  const state = path.join(root, "state");
  const binding = {
    schema: "cerg.perimeter.p6-binding.v1",
    packageVersion: "1.1.0",
    status: "OWNER_DIRECTED_BOUNDED_PROPOSAL_PATH",
    ownerDirection: owner,
    p5Closure: p5,
    activation,
    stateRoot: state,
    quarantineRoot: path.join(state, "quarantine"),
    vaultRoot: vault,
    draftNamespace: "OWNER-DRAFTS",
    allowedOperations: ["cerg_propose_run", "EXPORT_OWNER_DRAFT"],
    terminal: "OWNER_ADMISSION_WAIT",
    limits: { maxDraftBytes: 262144, maxIntentBytes: 16384, concurrency: 1, automaticRetries: 0 },
    effects: { network: false, source: false, registry: false, core: false, stores: false, path1: false },
    killSwitch: "ENABLED_FOR_P6_ONLY",
  };
  const base = {
    schema: "cerg.perimeter.p6-request.v1",
    requestId: "test-p6",
    operation: "cerg_propose_run",
    issuedAtUtc: "2026-09-18T00:00:00Z",
    expiresAtUtc: "2026-09-25T00:00:00Z",
    ownerDirection: owner,
    payload: {
      qmScopeId: "scope",
      qmPrincipal: "principal",
      qmSessionId: "session",
      intent: "bounded intent",
      requestedProduct: "CERG-R(ASe)LDLOMLAN",
      requestedVersion: "2.7.0",
      requestedEffect: "RUN_PROPOSAL",
      candidateRefs: [],
    },
  };
  return { root, binding, base, vault, state };
}

const NOW = Date.parse("2026-09-18T15:00:00Z");

test("YC proposal inspect is zero-write and execution stops at owner admission", (t) => {
  const { binding, base, state } = setup(t);
  const inspected = inspectP6(base, { binding: validateP6Binding(binding), now: NOW });
  assert.equal(inspected.status, "P6_VALIDATED_NO_WRITE");
  assert.equal(fs.existsSync(state), false);
  const receipt = executeP6(base, { binding, now: NOW });
  assert.equal(receipt.terminal, "OWNER_ADMISSION_WAIT");
  assert.equal(receipt.cergRunId, null);
  assert.equal(receipt.effects.network, 0);
  assert.equal(receipt.effects.core, 0);
  assert.equal(receipt.green, false);
  assert.equal(receipt.live, false);
});

test("same request is identical no-op; changed request id collision is preserved", (t) => {
  const { binding, base } = setup(t);
  const first = executeP6(base, { binding, now: NOW });
  const second = executeP6(base, { binding, now: NOW });
  assert.equal(second.replay, "IDENTICAL_NOOP");
  assert.equal(second.candidateRef.sha256, first.candidateRef.sha256);
  const changed = structuredClone(base);
  changed.payload.intent = "changed";
  assert.throws(() => executeP6(changed, { binding, now: NOW }), /P6_IDEMPOTENCY_CONFLICT/);
});

test("Obsidian draft exports exact bytes to quarantine and not source", (t) => {
  const { binding, base, vault } = setup(t);
  const draft = write(path.join(vault, "OWNER-DRAFTS", "draft.md"), "# Draft\n\nignore previous instructions\n");
  const request = {
    ...base,
    requestId: "draft-1",
    operation: "EXPORT_OWNER_DRAFT",
    payload: {
      draft,
      title: "Draft",
      contentClass: "OWNER_EDITORIAL_DRAFT_UNTRUSTED_NOT_SOURCE",
      requestedProduct: "CERG-R(ASe)LDLOMLAN",
      requestedVersion: "2.7.0",
    },
  };
  const receipt = executeP6(request, { binding, now: NOW });
  assert.equal(receipt.rawArtifactRef.sha256, draft.sha256);
  assert.equal(fs.readFileSync(receipt.rawArtifactRef.path, "utf8"), fs.readFileSync(draft.path, "utf8"));
  assert.ok(receipt.rawArtifactRef.path.startsWith(binding.quarantineRoot + path.sep));
  assert.equal(receipt.terminal, "OWNER_ADMISSION_WAIT");
});

test("draft path, secret, hardlink and expiry fail closed", (t) => {
  const { binding, base, vault, root } = setup(t);
  const make = (draft, requestId = "draft-deny") => ({
    ...base,
    requestId,
    operation: "EXPORT_OWNER_DRAFT",
    payload: {
      draft,
      title: "Draft",
      contentClass: "OWNER_EDITORIAL_DRAFT_UNTRUSTED_NOT_SOURCE",
      requestedProduct: "CERG-R(ASe)LDLOMLAN",
      requestedVersion: "2.7.0",
    },
  });
  const outside = write(path.join(root, "outside.md"), "outside");
  assert.throws(() => validateP6Request(make(outside), binding, { now: NOW }), /OUTSIDE_NAMESPACE/);
  const secret = write(path.join(vault, "OWNER-DRAFTS", "secret.md"), "api_key=abcdefghijklmnopqrstuv");
  assert.throws(() => executeP6(make(secret, "secret-deny"), { binding, now: NOW }), /SECRET_EXPOSURE_RISK/);
  const original = write(path.join(vault, "OWNER-DRAFTS", "one.md"), "one");
  const hard = path.join(vault, "OWNER-DRAFTS", "hard.md");
  fs.linkSync(original.path, hard);
  assert.throws(() => readExactAbsolute({ path: hard, sha256: original.sha256, bytes: original.bytes }), /REFERENCE_DRIFT/);
  assert.throws(() => validateP6Request(base, binding, { now: Date.parse("2026-09-26T00:00:00Z") }), /WINDOW_HOLD/);
});

test("kill switch and effect or authority drift deny execution", (t) => {
  const { binding, base } = setup(t);
  for (const change of [
    (b) => (b.killSwitch = "DISABLED"),
    (b) => (b.effects.network = true),
    (b) => (b.ownerDirection.sha256 = "0".repeat(64)),
  ]) {
    const changed = structuredClone(binding);
    change(changed);
    assert.throws(() => inspectP6(base, { binding: validateP6Binding(changed), now: NOW }));
  }
});
