import test from "node:test";
import assert from "node:assert/strict";
import { attest, simpleWorkPackage, testMesh } from "./helpers.js";

test("owner approval, fenced custody, conflict, PEACH quorum, and successor claim", () => {
  const mesh = testMesh();
  try {
    for (const [root, service] of Object.entries(mesh.services)) attest(service, root);
    const proposed = mesh.services.C0.submitWorkPackage(JSON.stringify(simpleWorkPackage()));
    assert.equal(proposed.state, "OWNER_APPROVAL_REQUIRED");
    const approved = mesh.owner.ownerDecide(proposed.owner_request_id, "APPROVE", {
      reason: "test",
    });
    assert.equal(approved.state, "APPROVED");

    const taskOne = mesh.ledger.row("SELECT * FROM tasks WHERE client_task_key = 'task-one'");
    const taskTwo = mesh.ledger.row("SELECT * FROM tasks WHERE client_task_key = 'task-two'");
    assert.equal(taskOne.status, "READY");
    assert.equal(taskTwo.status, "READY");

    const offer = mesh.services.C0.claimTask(taskOne.task_id);
    assert.equal(offer.state, "CUSTODY_OFFERED");
    assert.equal(offer.tokens.length, 1);
    mesh.services.C0.acceptCustody(
      offer.tokens.map((token) => token.token_id),
      "subject:test/task-one",
    );
    mesh.services.C0.taskSignal(taskOne.task_id, "START", "begin");

    const conflict = mesh.services.A0.claimTask(taskTwo.task_id);
    assert.equal(conflict.state, "CUSTODY_CONFLICT");
    assert.equal(conflict.conflicts[0].held_by.holder_root, "C0");

    const publication = mesh.services.C0.publish(
      taskOne.task_id,
      JSON.stringify({ summary: "done", validation: ["pass"] }),
    );
    assert.equal(publication.semanticOutcomeEstablished, false);
    assert.equal(publication.custodyTransferred, false);
    for (const root of ["A0", "G0"]) {
      mesh.services[root].peachReceive(publication.publication_id, publication.payload_digest);
      const verified = mesh.services[root].peachVerify(
        publication.publication_id,
        publication.payload_bytes,
      );
      assert.equal(verified.semanticOutcomeEstablished, false);
      assert.equal(verified.custodyTransferred, false);
    }
    assert.equal(
      mesh.ledger.row("SELECT status FROM tasks WHERE task_id = ?", taskOne.task_id).status,
      "SUCCEEDED",
    );
    assert.equal(
      mesh.ledger.row(
        "SELECT state FROM custody_tokens WHERE token_id = ?",
        offer.tokens[0].token_id,
      ).state,
      "CONSUMED",
    );
    const secondOffer = mesh.services.A0.claimTask(taskTwo.task_id);
    assert.equal(secondOffer.state, "CUSTODY_OFFERED");
    assert.ok(secondOffer.tokens[0].fence > offer.tokens[0].fence);
    assert.equal(mesh.ledger.verifyChain().valid, true);
  } finally {
    mesh.cleanup();
  }
});

test("high-risk custody requires a signed owner receipt", () => {
  const mesh = testMesh();
  try {
    for (const [root, service] of Object.entries(mesh.services)) attest(service, root);
    const proposed = mesh.services.C0.submitWorkPackage(
      JSON.stringify(simpleWorkPackage({ risk: "LOCAL_HIGH" })),
    );
    mesh.owner.ownerDecide(proposed.owner_request_id, "APPROVE", { reason: "approve package" });
    const task = mesh.ledger.row("SELECT * FROM tasks WHERE client_task_key = 'task-one'");
    const requested = mesh.services.C0.claimTask(task.task_id);
    assert.equal(requested.state, "OWNER_APPROVAL_REQUIRED");
    const auth = mesh.owner.ownerDecide(requested.owner_request_id, "APPROVE", {
      reason: "approve high risk",
    });
    assert.match(auth.authorization_digest, /^[a-f0-9]{64}$/);
    const row = mesh.ledger.row(
      "SELECT * FROM owner_authorizations WHERE authorization_id = ?",
      auth.authorization_id,
    );
    assert.ok(row.signature_b64.length > 40);
    const wrongRoot = mesh.services.A0.claimTask(task.task_id);
    assert.equal(wrongRoot.state, "OWNER_APPROVAL_REQUIRED");
    assert.notEqual(wrongRoot.owner_request_id, requested.owner_request_id);
    const offer = mesh.services.C0.claimTask(task.task_id);
    assert.equal(offer.state, "CUSTODY_OFFERED");
  } finally {
    mesh.cleanup();
  }
});

test("owner control can pause/open/dead workflows and tasks with custody revocation", () => {
  const mesh = testMesh();
  try {
    for (const [root, service] of Object.entries(mesh.services)) attest(service, root);
    const proposed = mesh.services.C0.submitWorkPackage(JSON.stringify(simpleWorkPackage()));
    mesh.owner.ownerDecide(proposed.owner_request_id, "APPROVE", { reason: "approve package" });
    const workflowId = proposed.workflow_id;
    const task = mesh.ledger.row("SELECT * FROM tasks WHERE client_task_key = 'task-one'");

    assert.equal(mesh.owner.setWorkflowState(workflowId, "PAUSED", "owner hold").state, "PAUSED");
    assert.throws(() => mesh.services.C0.claimTask(task.task_id), /not READY|parked|not active/);
    assert.equal(mesh.owner.setWorkflowState(workflowId, "OPEN", "continue").state, "ACTIVE");

    const offer = mesh.services.C0.claimTask(task.task_id);
    mesh.services.C0.acceptCustody(
      offer.tokens.map((token) => token.token_id),
      "subject:test/owner-control",
    );
    assert.equal(mesh.owner.setTaskState(task.task_id, "PAUSED", "inspect").state, "PAUSED");
    assert.throws(() => mesh.services.C0.taskSignal(task.task_id, "RESUME"), /owner hold/);
    assert.equal(mesh.owner.setTaskState(task.task_id, "OPEN", "resume").state, "CLAIMED");
    mesh.services.C0.taskSignal(task.task_id, "START");
    assert.equal(mesh.owner.setWorkflowState(workflowId, "DEAD", "owner terminated").state, "DEAD");
    assert.equal(
      mesh.ledger.row("SELECT status FROM tasks WHERE task_id = ?", task.task_id).status,
      "DEAD",
    );
    assert.equal(
      mesh.ledger.row(
        "SELECT state FROM custody_tokens WHERE token_id = ?",
        offer.tokens[0].token_id,
      ).state,
      "REVOKED",
    );
    assert.equal(mesh.ledger.verifyChain().valid, true);
  } finally {
    mesh.cleanup();
  }
});

test("independent work orders in one workflow activate concurrently", () => {
  const mesh = testMesh();
  try {
    for (const [root, service] of Object.entries(mesh.services)) attest(service, root);
    const first = simpleWorkPackage();
    const secondWaves = structuredClone(first.waves);
    secondWaves[0].tasks[0].key = "parallel-one";
    secondWaves[0].tasks[0].scopes = [{ resource: "fs:/parallel/one", mode: "READ" }];
    secondWaves[0].tasks[1].key = "parallel-two";
    secondWaves[0].tasks[1].scopes = [{ resource: "fs:/parallel/two", mode: "READ" }];
    const packageInput = {
      workflow: { title: "Multi-order", intent: "Run two safe work orders concurrently" },
      work_orders: [
        { key: "primary", ...first.work_order, waves: first.waves },
        {
          key: "parallel",
          title: "Parallel order",
          allocation_mode: "AUTO_SAFE",
          receipt_quorum: 2,
          waves: secondWaves,
        },
      ],
    };
    const proposed = mesh.services.C0.submitWorkPackage(JSON.stringify(packageInput));
    assert.equal(proposed.work_order_ids.length, 2);
    mesh.owner.ownerDecide(proposed.owner_request_id, "APPROVE", {
      reason: "approve parallel work",
    });
    assert.equal(
      mesh.ledger.row("SELECT COUNT(*) AS count FROM waves WHERE status = 'ACTIVE'").count,
      2,
    );
    assert.equal(
      mesh.ledger.row("SELECT COUNT(*) AS count FROM tasks WHERE status = 'READY'").count,
      4,
    );
  } finally {
    mesh.cleanup();
  }
});
