import { lstat, realpath } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { assertRoot, SHA256_RE, TASK_ID_RE } from "./constants.mjs";
import { parseStrictJson } from "./security.mjs";

const execFileAsync = promisify(execFile);

export class AgentasticAdapter {
  constructor(hostConfig, options = {}) {
    this.config = hostConfig.agentastic;
    this.worktree = hostConfig.host.worktreeAbsPath;
    this.devPath = options.devPath ?? null;
    this.exec = options.exec ?? execFileAsync;
  }

  async resolveDev() {
    if (this.devPath) return this.devPath;
    for (const candidate of this.config.devCliCandidates) {
      try {
        const resolved = await realpath(candidate);
        const stat = await lstat(resolved);
        if (stat.isFile() && !stat.isSymbolicLink() && (stat.mode & 0o022) === 0) {
          this.devPath = resolved;
          return resolved;
        }
      } catch (error) { if (error?.code !== "ENOENT") throw error; }
    }
    throw new Error("AGENTASTIC_DEV_CLI_UNAVAILABLE");
  }

  scrubbedEnv() {
    const names = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL"];
    return {
      ...Object.fromEntries(names.filter((name) => process.env[name] !== undefined).map((name) => [name, process.env[name]])),
      PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin",
    };
  }

  async callJson(args, options = {}) {
    const dev = await this.resolveDev();
    const { stdout } = await this.exec(dev, ["--json", ...args], {
      cwd: this.worktree,
      env: this.scrubbedEnv(),
      timeout: options.timeout ?? 10_000,
      maxBuffer: 2_000_000,
      windowsHide: true,
    });
    return parseStrictJson(stdout, `Agentastic dev ${args.join(" ")} output`);
  }

  async listInstances() {
    const dev = await this.resolveDev();
    const { stdout } = await this.exec(dev, ["--json", "instances"], {
      cwd: this.worktree,
      env: this.scrubbedEnv(),
      timeout: 10_000,
      maxBuffer: 2_000_000,
      windowsHide: true,
    });
    try {
      const parsed = parseStrictJson(stdout, "Agentastic dev instances output");
      const instances = Array.isArray(parsed) ? parsed : parsed.instances;
      if (!Array.isArray(instances)) throw new Error("AGENTASTIC_INSTANCE_OUTPUT_INVALID");
      return instances;
    } catch (error) {
      if (!String(error?.message).includes("JSON")) throw error;
      return parseInstancesTable(stdout);
    }
  }

  async resolveBindings() {
    const instances = await this.listInstances();
    const responding = instances.filter((item) => item && (item.responding === true || item.alive === true || item.status === "running" || item.status === "RUNNING"));
    const candidates = responding.length ? responding : instances;
    const matches = [];
    for (const instance of candidates) {
      const instanceId = instance.pid ?? instance.instance_id ?? instance.id;
      if (instanceId === undefined) continue;
      try {
        const agentsRaw = await this.callJson(["--instance", String(instanceId), "agents"]);
        const agents = Array.isArray(agentsRaw) ? agentsRaw : agentsRaw.agents;
        if (!Array.isArray(agents)) continue;
        const bindings = {};
        let exact = true;
        for (const root of ["C0", "A0", "G0"]) {
          const expected = this.config.roots[root];
          const found = agents.find((agent) => (agent.terminal_id ?? agent.terminalId ?? agent.id) === expected.terminalId);
          const path = found && (found.worktree_path ?? found.worktreePath ?? found.cwd);
          if (!found || path !== this.worktree) { exact = false; break; }
          bindings[root] = { terminalId: expected.terminalId, waitingForInput: found.waiting_for_input ?? found.waitingForInput ?? null };
        }
        if (exact) matches.push({ instanceId: String(instanceId), bindings });
      } catch {
        // A stale instance record is not a match; selection remains fail-closed.
      }
    }
    if (matches.length === 1) return matches[0];
    const observed = matches.filter((item) => item.instanceId === String(this.config.observedProcessInstanceHint));
    if (observed.length === 1) return observed[0];
    if (matches.length === 0) throw new Error("AGENTASTIC_BINDING_STALE:NO_INSTANCE_CONTAINS_EXACT_TRIAD");
    throw new Error("AGENTASTIC_INSTANCE_AMBIGUOUS_EXACT_TRIAD_PRESENT_MORE_THAN_ONCE");
  }

  async readCapabilities(instanceId) {
    const value = await this.callJson(["--instance", String(instanceId), "capabilities"]);
    if (value === null || typeof value !== "object") throw new Error("AGENTASTIC_CAPABILITIES_OUTPUT_INVALID");
    return value;
  }

  async sendDirective(root, taskId, envelopeSha256) {
    assertRoot(root);
    if (!TASK_ID_RE.test(taskId) || !SHA256_RE.test(envelopeSha256)) throw new Error("AGENTASTIC_DIRECTIVE_IDENTIFIER_INVALID");
    const { instanceId, bindings } = await this.resolveBindings();
    const directive = `SECTOR9_TASK ${taskId} ${envelopeSha256}; run agng-sector9 consume --root ${root} --task ${taskId}`;
    const dev = await this.resolveDev();
    const { stdout, stderr } = await this.exec(dev, ["--instance", String(instanceId), "send", bindings[root].terminalId, directive], {
      cwd: this.worktree,
      env: this.scrubbedEnv(),
      timeout: 10_000,
      maxBuffer: 1_000_000,
      windowsHide: true,
    });
    return { instanceId: String(instanceId), terminalId: bindings[root].terminalId, directive, stdout, stderr };
  }

  async sendResultDirective(root, taskId, resultEnvelopeSha256) {
    assertRoot(root);
    if (!TASK_ID_RE.test(taskId) || !SHA256_RE.test(resultEnvelopeSha256)) throw new Error("AGENTASTIC_RESULT_DIRECTIVE_IDENTIFIER_INVALID");
    const { instanceId, bindings } = await this.resolveBindings();
    const directive = `SECTOR9_RESULT ${taskId} ${resultEnvelopeSha256}; run agng-sector9 consume-result --root ${root} --task ${taskId} --sha256 ${resultEnvelopeSha256}`;
    const dev = await this.resolveDev();
    const { stdout, stderr } = await this.exec(dev, ["--instance", String(instanceId), "send", bindings[root].terminalId, directive], {
      cwd: this.worktree,
      env: this.scrubbedEnv(),
      timeout: 10_000,
      maxBuffer: 1_000_000,
      windowsHide: true,
    });
    return { instanceId: String(instanceId), terminalId: bindings[root].terminalId, directive, stdout, stderr };
  }
}

export function parseInstancesTable(text) {
  const lines = String(text).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2 || !/^pid\s+/i.test(lines[0])) throw new Error("AGENTASTIC_INSTANCE_OUTPUT_INVALID");
  const instances = [];
  for (const line of lines.slice(1)) {
    const match = line.match(/^(\d+)\s+(\S+)\s+(.+?)\s+(\S+)\s+(\S+)$/);
    if (!match) throw new Error("AGENTASTIC_INSTANCE_TABLE_ROW_INVALID");
    instances.push({ pid: Number(match[1]), version: match[2], bundlePath: match[3].trim(), socketPath: match[4], startedAt: match[5], responding: true });
  }
  if (instances.length === 0) throw new Error("AGENTASTIC_INSTANCE_OUTPUT_INVALID");
  return instances;
}
