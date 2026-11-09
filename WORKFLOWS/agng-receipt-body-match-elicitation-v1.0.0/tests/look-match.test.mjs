import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const look = resolve(root, "scripts/look-match.mjs");

function run(claim) {
  const result = spawnSync(process.execPath, [look, resolve(root, "examples", claim)], {
    encoding: "utf8"
  });
  const obj = JSON.parse(result.stdout);
  return { obj, status: result.status, stderr: result.stderr };
}

test("lineage SUCCESSOR does not elicit", () => {
  const { obj, status } = run("claim-lineage-only.json");
  assert.equal(status, 0);
  assert.equal(obj.outcomeTag, "REFUSE_LINEAGE_ONLY");
  assert.equal(obj.body_match, false);
  assert.equal(obj.green, false);
  assert.equal(obj.actuator, false);
});

test("BODY_MATCH_REQUIRED without pins STOPs", () => {
  const { obj } = run("claim-no-pin.json");
  assert.equal(obj.outcomeTag, "STOP_NO_PIN");
  assert.ok(obj.refuse.includes("NO_PIN"));
});

test("self CORRESPONDS is refused", () => {
  const { obj } = run("claim-self-corresponds.json");
  assert.equal(obj.outcomeTag, "STOP_SELF_CORRESPONDS");
  assert.equal(obj.body_match, false);
});

test("incoming plane is wrong plane", () => {
  const { obj } = run("claim-incoming-plane.json");
  assert.equal(obj.outcomeTag, "MISMATCH_WRONG_PLANE");
});

test("mail capsule is not an asset", () => {
  const { obj } = run("claim-mail-capsule.json");
  assert.equal(obj.outcomeTag, "STOP_MAIL_NOT_ASSET");
});

test("matching pin corresponds without GREEN", () => {
  const { obj } = run("claim-corresponds.json");
  assert.equal(obj.outcomeTag, "CORRESPONDS");
  assert.equal(obj.body_match, true);
  assert.equal(obj.green, false);
  assert.equal(obj.next, "LOOK_ONLY");
  assert.match(obj.bodyDigest, /^[0-9a-f]{64}$/);
  assert.equal(obj.bodyDigest, obj.claimedManifestSha256);
});

test("wrong digest is MISMATCH_MISTAKE", () => {
  const { obj } = run("claim-mismatch-pin.json");
  assert.equal(obj.outcomeTag, "MISMATCH_MISTAKE");
  assert.equal(obj.body_match, false);
  assert.equal(obj.next, "OWNER_WRITE_CLASS");
});

test("hollow parent is PARENT_ABSENT", () => {
  const { obj } = run("claim-parent-absent.json");
  assert.equal(obj.outcomeTag, "MISMATCH_PARENT_ABSENT");
  assert.ok(obj.refuse.includes("CITE_HASH_NOT_OPEN_BODY"));
  assert.equal(obj.openBody, "CITE_HASH_NOT_OPEN_BODY");
});

test("funnel is played: look not self, may-act documented, never unpark", () => {
  const { obj } = run("claim-corresponds.json");
  assert.equal(obj.funnel.elicitation, "FIRED");
  assert.equal(obj.funnel.lookMatch, "ISSUED_NOT_SELF");
  assert.equal(obj.funnel.body_match, true);
  assert.equal(obj.funnel.writeClassSeat, "NAMED");
  assert.equal(obj.funnel.mayAct, "DOCUMENTED_ONLY");
  assert.equal(obj.funnel.autoUnpark, false);
  assert.equal(obj.mayAct, "DOCUMENTED_ONLY");
  assert.equal(obj.autoUnpark, false);
  assert.equal(obj.openBody, "REUSED_CITE_TO_BYTES");
  assert.equal(obj.inventSecondOpener, false);
  assert.equal(obj.measureDigestKind, "PACKAGE_LOOK");
  assert.match(obj.measureDigest, /^[0-9a-f]{64}$/);
});

test("lineage funnel does not name a seat", () => {
  const { obj } = run("claim-lineage-only.json");
  assert.equal(obj.funnel.elicitation, "REFUSED_LINEAGE");
  assert.equal(obj.funnel.writeClassSeat, "NOT_REACHED");
  assert.equal(obj.autoUnpark, false);
});

test("open-body cite without bytes is CITE_HASH_NOT_OPEN_BODY", () => {
  const open = resolve(root, "scripts/open-body.mjs");
  const result = spawnSync(
    process.execPath,
    [open, "WORKFLOWS/agng-sector13-does-not-exist/machine/installation-plan.json"],
    { encoding: "utf8" }
  );
  const obj = JSON.parse(result.stdout);
  assert.equal(result.status, 0);
  assert.equal(obj.status, "CITE_HASH_NOT_OPEN_BODY");
  assert.equal(obj.inventSecondOpener, false);
  assert.equal(obj.green, false);
});
