import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { AgentasticAdapter, parseInstancesTable } from "../src/agentastic.mjs";
import { Sector9Telemetry } from "../src/telemetry.mjs";
import { fixture } from "./helpers.mjs";

test("Agentastic adapter resolves exact terminals and emits only a fixed digest directive", async () => {
  const f = await fixture();
  const calls = [];
  const agents = Object.entries(f.configuration.host.agentastic.roots).map(([root, value]) => ({ terminal_id: value.terminalId, worktree_path: f.configuration.host.host.worktreeAbsPath, root }));
  const fakeExec = async (_path, args) => {
    calls.push(args);
    if (args.at(-1) === "instances") return { stdout: JSON.stringify({ instances: [{ pid: 123, responding: true }] }), stderr: "" };
    if (args.at(-1) === "agents") return { stdout: JSON.stringify({ agents }), stderr: "" };
    return { stdout: "sent", stderr: "" };
  };
  const adapter = new AgentasticAdapter(f.configuration.host, { devPath: "/usr/local/bin/dev", exec: fakeExec });
  const sent = await adapter.sendDirective("A0", "s9task_0123456789abcdef0123456789abcdef", "a".repeat(64));
  assert.equal(sent.directive, `SECTOR9_TASK s9task_0123456789abcdef0123456789abcdef ${"a".repeat(64)}; run agng-sector9 consume --root A0 --task s9task_0123456789abcdef0123456789abcdef`);
  assert.equal(calls.at(-1).includes("A0; rm -rf /"), false);
});

test("Agentastic result return uses the fixed consume-result directive", async () => {
  const f = await fixture();
  const calls = [];
  const agents = Object.entries(f.configuration.host.agentastic.roots).map(([root, value]) => ({ terminal_id: value.terminalId, worktree_path: f.configuration.host.host.worktreeAbsPath, root }));
  const adapter = new AgentasticAdapter(f.configuration.host, {
    devPath: "/usr/local/bin/dev",
    exec: async (binary, args) => {
      calls.push({ binary, args });
      if (args.includes("instances")) return { stdout: JSON.stringify([{ pid: 99, responding: true }]), stderr: "" };
      if (args.includes("agents")) return { stdout: JSON.stringify(agents), stderr: "" };
      return { stdout: "sent", stderr: "" };
    },
  });
  const taskId = "s9task_0123456789abcdef0123456789abcdef";
  const digest = "a".repeat(64);
  const sent = await adapter.sendResultDirective("C0", taskId, digest);
  assert.equal(sent.directive, `SECTOR9_RESULT ${taskId} ${digest}; run agng-sector9 consume-result --root C0 --task ${taskId} --sha256 ${digest}`);
  assert.ok(calls.at(-1).args.includes(f.configuration.host.agentastic.roots.C0.terminalId));
});

test("Agentastic discovery selects the only instance containing the exact three terminals and worktree", async () => {
  const f = await fixture();
  const exact = Object.values(f.configuration.host.agentastic.roots).map((value) => ({ terminal_id: value.terminalId, worktree_path: f.configuration.host.host.worktreeAbsPath }));
  const adapter = new AgentasticAdapter(f.configuration.host, {
    devPath: "/usr/local/bin/dev",
    exec: async (_binary, args) => {
      if (args.at(-1) === "instances") return { stdout: JSON.stringify([{ pid: 11, responding: true }, { pid: 22, responding: true }]), stderr: "" };
      if (args.at(-1) === "agents" && args.includes("11")) return { stdout: JSON.stringify([{ terminal_id: "wrong", worktree_path: "/tmp/wrong" }]), stderr: "" };
      if (args.at(-1) === "agents" && args.includes("22")) return { stdout: JSON.stringify(exact), stderr: "" };
      throw new Error("unexpected call");
    },
  });
  assert.equal((await adapter.resolveBindings()).instanceId, "22");
  assert.equal(adapter.scrubbedEnv().PATH, "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin");
});

test("Agentastic discovery accepts the live dev 0.8 instances table before JSON agent readback", async () => {
  const f = await fixture();
  const exact = Object.values(f.configuration.host.agentastic.roots).map((value) => ({ terminal_id: value.terminalId, worktree_path: f.configuration.host.host.worktreeAbsPath }));
  const table = "pid    version  bundle_path                       socket                                                          started_at\n38185  0.8.11   /Applications/Agentastic.dev.app  /Users/edgardelacruz/.agentastic/sockets/agentastic-38185.sock  2026-08-13T14:52:48Z\n";
  assert.equal(parseInstancesTable(table)[0].pid, 38185);
  const adapter = new AgentasticAdapter(f.configuration.host, {
    devPath: "/Users/edgardelacruz/.local/bin/dev",
    exec: async (_binary, args) => {
      if (args.at(-1) === "instances") return { stdout: table, stderr: "" };
      if (args.at(-1) === "agents" && args.includes("38185")) return { stdout: JSON.stringify({ agents: exact }), stderr: "" };
      throw new Error("unexpected call");
    },
  });
  assert.equal((await adapter.resolveBindings()).instanceId, "38185");
});

test("telemetry is passive, local, and contains no task or authority claim", async () => {
  const f = await fixture();
  const telemetry = new Sector9Telemetry(f.directory, "C0");
  const span = await telemetry.emit("test.delivery", { bytes: 42, outcome: "ok" });
  assert.equal(span.authorityGranted, false);
  assert.equal(span.taskTriggered, false);
  const line = await readFile(resolve(f.directory, "telemetry", "C0.spans.jsonl"), "utf8");
  assert.equal(JSON.parse(line).name, "test.delivery");
  await assert.rejects(telemetry.emit("bad", { secret: "x".repeat(300) }), /ATTRIBUTE/);
});
