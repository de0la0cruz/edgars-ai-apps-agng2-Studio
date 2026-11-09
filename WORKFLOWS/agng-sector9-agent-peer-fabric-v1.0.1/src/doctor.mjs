import os from "node:os";
import net from "node:net";
import { lstat, readFile } from "node:fs/promises";
import { realpath } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { resolve } from "node:path";
import { sha256 } from "./canonical.mjs";
import { AgentasticAdapter } from "./agentastic.mjs";
import { publicError } from "./security.mjs";

const execFileAsync = promisify(execFile);

export async function runDoctor(configuration, options = {}) {
  const checks = [];
  const add = (name, state, details = {}) => checks.push({ name, state, ...details });
  const platform = options.platform ?? process.platform;
  add("platform", platform === "darwin" ? "PASS" : "UNAVAILABLE", { observed: platform, required: "darwin" });
  const nodeReady = versionAtLeast(process.versions.node, configuration.host.host.minimumNode);
  add("node", nodeReady ? "PASS" : "UNAVAILABLE", { observed: process.version, required: `>=${configuration.host.host.minimumNode}` });
  if (platform === "darwin") {
    try {
      const productVersion = (await runFixed("/usr/bin/sw_vers", ["-productVersion"])).trim();
      add("macos-version", Number(productVersion.split(".")[0]) >= configuration.host.host.minimumMacosMajor ? "PASS" : "UNAVAILABLE", { observed: productVersion, requiredMajor: configuration.host.host.minimumMacosMajor });
    } catch (error) { add("macos-version", "UNAVAILABLE", { error: publicError(error) }); }
    try {
      const kernelHostName = options.hostname ?? os.hostname();
      const localHostName = (await runFixed("/usr/sbin/scutil", ["--get", "LocalHostName"])).trim();
      const matched = hostNameMatches(configuration.host.host.computerName, kernelHostName, localHostName);
      add("host-name", matched ? "PASS" : "MISMATCH", { observedKernelHostName: kernelHostName, observedLocalHostName: localHostName, expected: configuration.host.host.computerName });
    } catch (error) { add("host-name", "UNAVAILABLE", { error: publicError(error) }); }
  }
  try {
    const actual = await realpath(configuration.host.host.worktreeAbsPath);
    add("worktree", actual === configuration.host.host.worktreeAbsPath ? "PASS" : "MISMATCH", { observed: actual });
  } catch (error) { add("worktree", "UNAVAILABLE", { error: publicError(error) }); }
  try {
    const actualPackage = await realpath(configuration.packageRoot);
    const expectedPackage = resolve(configuration.host.host.worktreeAbsPath, configuration.host.host.packageRelativePath);
    add("package-path", actualPackage === expectedPackage ? "PASS" : "MISMATCH", { observed: actualPackage, expected: expectedPackage });
  } catch (error) { add("package-path", "UNAVAILABLE", { error: publicError(error) }); }
  const redisServer = await findSafeBinary(configuration.host.redis.serverCandidates);
  const redisCli = await findSafeBinary(configuration.host.redis.cliCandidates);
  if (redisServer) redisServer.versionOutput = (await runFixed(redisServer.path, ["--version"]).catch((error) => `UNAVAILABLE:${publicError(error)}`)).trim().slice(0, 300);
  if (redisCli) redisCli.versionOutput = (await runFixed(redisCli.path, ["--version"]).catch((error) => `UNAVAILABLE:${publicError(error)}`)).trim().slice(0, 300);
  add("redis-server", redisServer && !redisServer.versionOutput.startsWith("UNAVAILABLE:") ? "PASS" : "UNAVAILABLE", redisServer ?? {});
  add("redis-cli", redisCli && !redisCli.versionOutput.startsWith("UNAVAILABLE:") ? "PASS" : "UNAVAILABLE", redisCli ?? {});
  let agentastic = null;
  try {
    const adapter = options.agentastic ?? new AgentasticAdapter(configuration.host, options.agentasticOptions);
    agentastic = await adapter.resolveBindings();
    const capabilities = await adapter.readCapabilities(agentastic.instanceId);
    agentastic.capabilitiesSha256 = sha256(JSON.stringify(capabilities));
    add("agentastic", "PASS", { instanceId: String(agentastic.instanceId), terminals: Object.keys(agentastic.bindings), capabilitiesSha256: agentastic.capabilitiesSha256 });
  } catch (error) { add("agentastic", "UNAVAILABLE", { error: publicError(error) }); }
  for (const [root, peer] of Object.entries(configuration.host.agentastic.roots)) {
    const free = await portIsFree(peer.peerPort);
    add(`peer-port-${root}`, free ? "PASS" : "OCCUPIED", { port: peer.peerPort });
  }
  try { await lstat(configuration.runtimeRoot); add("runtime-root", "OCCUPIED", { path: configuration.runtimeRoot }); }
  catch (error) { add("runtime-root", error?.code === "ENOENT" ? "PASS" : "UNAVAILABLE", error?.code === "ENOENT" ? { path: configuration.runtimeRoot } : { error: publicError(error) }); }
  for (const label of ["local.agng.sector9.redis", "local.agng.sector9.c0", "local.agng.sector9.a0", "local.agng.sector9.g0"]) {
    const path = resolve(configuration.host.host.launchAgentsAbsPath, `${label}.plist`);
    try { await lstat(path); add(`launchagent-${label}`, "OCCUPIED", { path }); }
    catch (error) { add(`launchagent-${label}`, error?.code === "ENOENT" ? "PASS" : "UNAVAILABLE", error?.code === "ENOENT" ? { path } : { error: publicError(error) }); }
  }
  const ready = checks.every((check) => check.state === "PASS");
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_HOST_DOCTOR_RESULT",
    observedAtUtc: new Date().toISOString(),
    host: os.hostname(),
    ready,
    terminal: ready ? "SECTOR9_HOST_FACTS_READY_FOR_AEN_INSTALL_TASK" : "FACTUAL_PREREQUISITE_UNAVAILABLE",
    redisServer,
    redisCli,
    agentastic,
    checks,
    aenAuthorityEstablishedByDoctor: false,
    externalSurfaceEffectsAuthorized: false,
  };
}

export function hostNameMatches(expected, kernelHostName, localHostName) {
  return [kernelHostName, localHostName].some((value) => typeof value === "string" && value === expected);
}

async function runFixed(binary, args) {
  const { stdout } = await execFileAsync(binary, args, { timeout: 5_000, maxBuffer: 200_000, env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", LANG: "C" } });
  return stdout;
}

export function versionAtLeast(observed, required) {
  const left = String(observed).replace(/^v/, "").split(".").map(Number);
  const right = String(required).replace(/^v/, "").split(".").map(Number);
  if (left.some((value) => !Number.isInteger(value)) || right.some((value) => !Number.isInteger(value))) return false;
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const a = left[index] ?? 0;
    const b = right[index] ?? 0;
    if (a !== b) return a > b;
  }
  return true;
}

export async function findSafeBinary(candidates) {
  for (const candidatePath of candidates) {
    try {
      const path = await realpath(candidatePath);
      const stat = await lstat(path);
      if (!stat.isFile() || stat.isSymbolicLink() || (stat.mode & 0o022) !== 0) continue;
      const bytes = await readFile(path);
      return { path, candidatePath, sha256: sha256(bytes), mode: stat.mode & 0o777, size: stat.size };
    } catch (error) { if (error?.code !== "ENOENT") throw error; }
  }
  return null;
}

export function portIsFree(port) {
  return new Promise((resolvePromise) => {
    const server = net.createServer();
    server.once("error", () => resolvePromise(false));
    server.listen(port, "127.0.0.1", () => server.close(() => resolvePromise(true)));
  });
}
