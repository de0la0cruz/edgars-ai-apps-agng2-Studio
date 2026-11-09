import { test } from "node:test";
import assert from "node:assert/strict";
import { MeshService } from "../src/service.js";
import { UNBOUND_ACTOR } from "../src/constants.js";
import { canonicalJson, sha256 } from "../src/util.js";
import { attest, testMesh } from "./helpers.js";

function sampleDelegation({ child = "G1", parent = "G0", effect = "WRITE_FORWARD" } = {}) {
  const future = new Date(Date.now() + 3600_000).toISOString();
  return {
    schemaVersion: "1.0.0",
    documentClass: "PEACH_CHILD_ENDPOINT_DELEGATION_RECEIPT",
    delegationId: "del_test_g1_live",
    accountableRootId: parent,
    accountableRootEpoch: "a".repeat(64),
    parentEndpointId: parent,
    childEndpointId: child,
    childEndpointEpoch: "b".repeat(64),
    delegationDepth: 1,
    parentHandshakeCustodyProofBundleSha256: "c".repeat(64),
    parentFenceSha256: "d".repeat(64),
    inheritedCounterpartyRoots: ["A0", "C0"],
    allowedWorkflowEffectClasses: [effect],
    inboxRelativePath: ".context/g1",
    inheritanceMode: "INHERIT_PARENT_ROOT_HANDSHAKE_AND_CUSTODY_NO_NEW_MINT",
    mayMintHandshakeOrCustody: false,
    mayExpandParentAuthority: false,
    issuedAtUtc: new Date().toISOString(),
    expiresAtUtc: future,
    secretMaterialIncluded: false,
  };
}

test("unset AEN_ROOT_ID is UNBOUND and reaches nothing owner-gated", () => {
  const previous = process.env.AEN_ROOT_ID;
  delete process.env.AEN_ROOT_ID;
  const mesh = testMesh();
  try {
    const unbound = new MeshService(mesh.ledger);
    assert.equal(unbound.actor, UNBOUND_ACTOR);
    assert.equal(unbound.ownerSigner, null);
    assert.throws(() => unbound.requireOwner(), /restricted to the owner/);
    assert.throws(() => unbound.claimTask("task_x"), /Invalid root/);
  } finally {
    if (previous === undefined) delete process.env.AEN_ROOT_ID;
    else process.env.AEN_ROOT_ID = previous;
    mesh.cleanup();
  }
});

test("child is refused on root primitives; second door write+parent approve works", () => {
  const mesh = testMesh();
  try {
    attest(mesh.services.G0, "G0");
    const child = new MeshService(mesh.ledger, "G1");
    assert.throws(() => child.claimTask("task_x"), /Invalid root/);
    assert.throws(() => child.attest({ endpoint_subject: "agentastic://test/G1" }), /Invalid root/);
    assert.throws(() => child.publish("task_x", "{}", "TASK_RESULT"), /Invalid root/);
    assert.throws(() => child.readinessAttest("W5_RECOVERY_RESTART", "{}"), /Invalid root/);
    assert.throws(() => child.proposeHandshake("A0", "agentastic://test/G1", "{}"), /Invalid root/);

    const delegation = sampleDelegation();
    const payload = { note: "g1 staged live", sha256: "e".repeat(64) };
    const written = child.childWriteForward({
      delegation_json: JSON.stringify(delegation),
      payload_json: JSON.stringify(payload),
      effect_class: "WRITE_FORWARD",
    });
    assert.equal(written.state, "PENDING_PARENT_APPROVAL");
    assert.equal(written.child, "G1");
    const expectedDigest = sha256(canonicalJson(payload));
    assert.equal(written.payload_digest, expectedDigest);

    assert.throws(
      () =>
        child.childUpdateApprove({
          child_event_id: written.event_id,
          payload_digest: expectedDigest,
        }),
      /Invalid root|not the parent|self-approval/,
    );

    const approved = mesh.services.G0.childUpdateApprove({
      child_event_id: written.event_id,
      payload_digest: expectedDigest,
    });
    assert.equal(approved.state, "CHILD_UPDATE_APPROVED");
    assert.equal(approved.parent_root, "G0");
  } finally {
    mesh.cleanup();
  }
});

test("silent four and self-approval and wrong parent are refused", () => {
  const mesh = testMesh();
  try {
    attest(mesh.services.G0, "G0");
    attest(mesh.services.A0, "A0");
    assert.throws(() => new MeshService(mesh.ledger, "G2"), /Invalid root 'G2'/);
    const g1 = new MeshService(mesh.ledger, "G1");
    const written = g1.childWriteForward({
      delegation_json: JSON.stringify(sampleDelegation()),
      payload_json: JSON.stringify({ k: 1 }),
      effect_class: "WRITE_FORWARD",
    });
    assert.throws(
      () =>
        mesh.services.A0.childUpdateApprove({
          child_event_id: written.event_id,
          payload_digest: written.payload_digest,
        }),
      /not the parent/,
    );
  } finally {
    mesh.cleanup();
  }
});
