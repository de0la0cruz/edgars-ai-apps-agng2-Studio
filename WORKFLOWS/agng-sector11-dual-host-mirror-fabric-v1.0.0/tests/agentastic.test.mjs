import test from "node:test";
import assert from "node:assert/strict";
import { AgentasticAdapter } from "../src/agentastic.mjs";
import { topology } from "./helpers.mjs";

test("Agentastic wake resolves one exact nine-session host instance and sends only a pointer", async () => {
  const bound = topology();
  const sessions = bound.hosts.AIR.sessions;
  const calls = [];
  const fakeExec = async (_path, args) => {
    calls.push(args);
    if (args.at(-1) === "instances") return { stdout: JSON.stringify([{ id: "air-live" }]) };
    if (args.at(-1) === "agents") return { stdout: JSON.stringify(sessions.map((session) => ({ terminal_id: session.terminalId, worktree_path: bound.hosts.AIR.worktreeAbsPath }))) };
    if (args.includes("send")) return { stdout: "sent", stderr: "" };
    throw new Error("UNEXPECTED_FAKE_AGENTASTIC_CALL");
  };
  const adapter = new AgentasticAdapter(bound, "AIR", { devPath: "/usr/bin/true", exec: fakeExec });
  const receipt = await adapter.sendFixedDirective("AIR/A0", "s11msg_" + "1".repeat(32), "2".repeat(64), "TASK_PROPOSAL");
  assert.equal(receipt.instanceId, "air-live");
  assert.equal(receipt.terminalId, sessions.find((item) => item.logicalId === "A0").terminalId);
  const send = calls.find((args) => args.includes("send"));
  assert.match(send.at(-1), /^SECTOR11_PENDING s11msg_/);
  assert.doesNotMatch(send.at(-1), /small exact task payload/);
  await assert.rejects(adapter.sendFixedDirective("MINI/A0", "s11msg_" + "1".repeat(32), "2".repeat(64), "TASK_PROPOSAL"), /DIRECTIVE_BINDING/);
});
