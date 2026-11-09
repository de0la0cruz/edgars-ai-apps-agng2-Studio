import { execFile } from "node:child_process";
import { lstat, realpath } from "node:fs/promises";
import { promisify } from "node:util";
import { sha256 } from "./canonical.mjs";
import { parseEndpoint, sessionFor, validateTopology } from "./contract.mjs";
import { parseStrictJson } from "./security.mjs";

const execFileAsync = promisify(execFile);

export class AgentasticAdapter {
  constructor(topology, hostRole, options = {}) {
    validateTopology(topology);
    if (!['MINI', 'AIR'].includes(hostRole)) throw new Error("AGENTASTIC_HOST_ROLE_INVALID");
    this.topology = topology;
    this.hostRole = hostRole;
    this.worktree = topology.hosts[hostRole].worktreeAbsPath;
    this.devPath = options.devPath ?? process.env.AGNG_AGENTASTIC_DEV ?? null;
    this.exec = options.exec ?? execFileAsync;
  }

  async resolveDev() {
    const candidates = [this.devPath, "/usr/local/bin/dev", "/opt/homebrew/bin/dev", `${process.env.HOME ?? ""}/.local/bin/dev`, `${process.env.HOME ?? ""}/.agentastic/bin/dev`].filter(Boolean);
    for (const candidate of candidates) {
      try {
        const resolved = await realpath(candidate);
        const file = await lstat(resolved);
        if (file.isFile() && !file.isSymbolicLink() && (file.mode & 0o022) === 0) return resolved;
      } catch (error) { if (error?.code !== "ENOENT") throw error; }
    }
    throw new Error("AGENTASTIC_DEV_CLI_UNAVAILABLE");
  }

  scrubbedEnv() {
    return { HOME: process.env.HOME ?? "", USER: process.env.USER ?? "", LOGNAME: process.env.LOGNAME ?? "", LANG: process.env.LANG ?? "en_US.UTF-8", PATH: "/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/bin:/opt/homebrew/bin" };
  }

  async callJson(args) {
    const dev = await this.resolveDev();
    const { stdout } = await this.exec(dev, ["--json", ...args], { cwd: this.worktree, env: this.scrubbedEnv(), timeout: 10_000, maxBuffer: 2_000_000, windowsHide: true });
    return parseStrictJson(stdout, `Agentastic dev ${args.join(" ")} output`);
  }

  async resolveLiveInstance() {
    const raw = await this.callJson(["instances"]);
    const instances = Array.isArray(raw) ? raw : raw.instances;
    if (!Array.isArray(instances)) throw new Error("AGENTASTIC_INSTANCE_OUTPUT_INVALID");
    const expectedSessions = this.topology.hosts[this.hostRole].sessions;
    const matches = [];
    for (const instance of instances) {
      const instanceId = instance.pid ?? instance.instance_id ?? instance.id;
      if (instanceId === undefined) continue;
      try {
        const agentsRaw = await this.callJson(["--instance", String(instanceId), "agents"]);
        const agents = Array.isArray(agentsRaw) ? agentsRaw : agentsRaw.agents;
        if (!Array.isArray(agents)) continue;
        const exact = expectedSessions.every((session) => agents.some((agent) => (agent.terminal_id ?? agent.terminalId ?? agent.id) === session.terminalId && (agent.worktree_path ?? agent.worktreePath ?? agent.cwd) === this.worktree));
        if (exact) matches.push(String(instanceId));
      } catch { /* stale instance is not a match */ }
    }
    if (matches.length !== 1) throw new Error(matches.length === 0 ? "AGENTASTIC_EXACT_NINE_SESSION_BINDING_NOT_LIVE" : "AGENTASTIC_INSTANCE_AMBIGUOUS");
    return matches[0];
  }

  async sendFixedDirective(endpoint, messageId, envelopeSha256, kind) {
    const { host } = parseEndpoint(endpoint);
    if (host !== this.hostRole || !/^s11msg_[0-9a-f]{32}$/.test(messageId) || !/^[0-9a-f]{64}$/.test(envelopeSha256) || !/^[A-Z_]+$/.test(kind)) throw new Error("AGENTASTIC_DIRECTIVE_BINDING_INVALID");
    const session = sessionFor(this.topology, endpoint);
    const instanceId = await this.resolveLiveInstance();
    const directive = `SECTOR11_PENDING ${messageId} ${envelopeSha256} ${kind}; inspect only with agng-sector11 consume --endpoint ${endpoint} --message ${messageId} --sha256 ${envelopeSha256}`;
    const dev = await this.resolveDev();
    const { stdout, stderr } = await this.exec(dev, ["--instance", instanceId, "send", session.terminalId, directive], { cwd: this.worktree, env: this.scrubbedEnv(), timeout: 10_000, maxBuffer: 1_000_000, windowsHide: true });
    return { instanceId, terminalId: session.terminalId, directiveSha256: sha256(directive), stdoutSha256: sha256(stdout ?? ""), stderrSha256: sha256(stderr ?? "") };
  }
}
