import { existsSync, readFileSync, lstatSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { parseStrictJson, parseTailscaleIpv4, publicError } from "./security.mjs";
import { assertRuntimePathSafety, hostIdentitySnapshot, resolvePackageInstallPath } from "./config.mjs";
import { validateOperationContext } from "./policy.mjs";
import { sha256 } from "./canonical.mjs";

export async function doctor(configuration, options = {}) {
  const checks = [];
  const add = (id, pass, observed, required = true) => checks.push({ id, pass: Boolean(pass), required, observed });
  const nodePass = compareVersions(process.versions.node, configuration.host.runtime.minimumNode) >= 0;
  add("NODE_VERSION", nodePass, process.versions.node);
  add("PLATFORM_MACOS", process.platform === "darwin", process.platform);
  const identity = hostIdentitySnapshot(configuration);
  add("HOST_NAME", identity.hostMatches, identity.observedHostname);
  add("OS_USER", identity.userMatches, identity.observedUser);
  try {
    const paths = assertRuntimePathSafety(configuration, { requireExistingRoot: false });
    add("WORKTREE_REALPATH", true, paths.realWorktree);
  } catch (error) { add("WORKTREE_REALPATH", false, publicError(error)); }
  try {
    const install = resolvePackageInstallPath(configuration);
    if (configuration.trust) {
      add("ROOT_SEALED_PACKAGE_PATH", install.current === configuration.trust.installedSourceRoot, install.current);
    } else {
      add("PACKAGE_UNDER_WORKFLOWS", install.underExpectedParent, install.current);
    }
  } catch (error) { add("PACKAGE_UNDER_WORKFLOWS", false, publicError(error)); }

  const roleMap = resolve(configuration.paths.worktree, configuration.host.aen.roleMapRelativePath);
  if (!existsSync(roleMap)) add("ROLE_MAP_V5", false, "ABSENT");
  else {
    try {
      const bytes = readFileSync(roleMap);
      const parsed = parseStrictJson(bytes.toString("utf8"), "role-map.v5-triad");
      const roots = parsed.canonicalRoots || parsed.canonical_roots || parsed.roots?.map?.((root) => root.root_id || root.rootId) || [];
      const exactRoots = ["A0", "C0", "G0"].every((root) => roots.includes(root)) && roots.length === 3;
      const text = JSON.stringify(parsed);
      const terminalsPresent = ["C0", "A0", "G0"].every((root) => text.includes(configuration.host.agentastic.terminals[root]));
      add("ROLE_MAP_V5", exactRoots, { sha256: sha256(bytes), exactRoots });
      add("ROLE_MAP_TERMINAL_IDS", terminalsPresent, terminalsPresent ? "PRESENT" : "LIVE_ENDPOINT_ATTESTATION_REQUIRED", false);
    } catch (error) { add("ROLE_MAP_V5", false, publicError(error)); }
  }
  const stalePointer = resolve(configuration.paths.worktree, configuration.host.aen.stalePointerRelativePath);
  add("STALE_LATEST_POINTER_NOT_CONSUMED", true, existsSync(stalePointer) ? "PRESENT_BUT_IGNORED_BY_DESIGN" : "ABSENT", false);

  const tailscale = fixedExecutable(["/Applications/Tailscale.app/Contents/MacOS/Tailscale", "/usr/local/bin/tailscale", "/opt/homebrew/bin/tailscale"]);
  add("TAILSCALE_CLI", Boolean(tailscale), tailscale || "ABSENT");
  if (tailscale) {
    const ip = run(tailscale, ["ip", "-4"]);
    const expectedIp = configuration.trust?.tailscaleIpv4 || process.env.AGNG_BRIDGE_TAILSCALE_IPV4 || "";
    const ips = ip.stdout.trim().split(/\s+/).filter(Boolean);
    let validExpectedIp = false;
    try { parseTailscaleIpv4(expectedIp); validExpectedIp = true; } catch { /* false */ }
    add("TAILSCALE_IPV4_CONFIRMED", validExpectedIp && ips.includes(expectedIp), { expectedConfigured: Boolean(expectedIp), observedCount: ips.length });
    const status = run(tailscale, ["status", "--json"]);
    let nodeIdentity = false;
    try {
      const parsed = JSON.parse(status.stdout);
      const self = parsed.Self || parsed.self || {};
      const host = self.HostName || self.Hostname || self.DNSName?.split(".")[0];
      const selfIps = self.TailscaleIPs || self.TailscaleIPs || [];
      const backend = parsed.BackendState || parsed.backendState;
      const tailnet = parsed.CurrentTailnet?.Name || parsed.currentTailnet?.name;
      const expectedTailnet = configuration.trust?.expectedTailnetName || process.env.AGNG_BRIDGE_EXPECTED_TAILNET || "";
      nodeIdentity = host === configuration.host.host.computerName && selfIps.includes(expectedIp) && self.Online !== false && backend === "Running" && Boolean(expectedTailnet) && tailnet === expectedTailnet;
    } catch { /* recorded as false */ }
    add("TAILSCALE_NODE_IDENTITY", nodeIdentity, status.exitCode === 0 ? "STATUS_READ" : "STATUS_FAILED");
    const prefs = run(tailscale, ["debug", "prefs"]);
    let runSsh;
    try {
      const parsed = JSON.parse(prefs.stdout);
      runSsh = parsed.RunSSH ?? parsed.runSSH ?? parsed.SSH ?? parsed.ssh;
    } catch { /* best-effort observation; Owner checklist remains authoritative */ }
    add("TAILSCALE_SSH_INTERCEPTION_DISABLED", runSsh === false, runSsh === undefined ? "UNDETERMINED_OWNER_ATTESTATION_REQUIRED" : String(runSsh), false);
  }
  add("TRANSPORT_MODE", configuration.host.host.transport === "OPENSSH_OVER_TAILSCALE", configuration.host.host.transport);

  const remoteLogin = run("/usr/sbin/systemsetup", ["-getremotelogin"]);
  add("MACOS_REMOTE_LOGIN", /Remote Login:\s*On/i.test(`${remoteLogin.stdout}\n${remoteLogin.stderr}`), remoteLogin.exitCode === 0 ? remoteLogin.stdout.trim() : "PRIVILEGED_OWNER_ATTESTATION_AND_PROBE_REQUIRED", false);

  const sshKeygen = fixedExecutable(["/usr/bin/ssh-keygen"]);
  const hostKey = "/etc/ssh/ssh_host_ed25519_key.pub";
  const expectedFingerprint = configuration.trust?.sshHostKeySha256 || process.env.AGNG_BRIDGE_SSH_HOSTKEY_SHA256 || "";
  let observedFingerprint = "";
  if (sshKeygen && existsSync(hostKey)) {
    const result = run(sshKeygen, ["-lf", hostKey, "-E", "sha256"]);
    observedFingerprint = /SHA256:[A-Za-z0-9+/=]+/.exec(result.stdout)?.[0] || "";
  }
  add("SSH_HOSTKEY_PIN", Boolean(expectedFingerprint) && observedFingerprint === expectedFingerprint, { expectedConfigured: Boolean(expectedFingerprint), observed: observedFingerprint || "UNAVAILABLE" });
  const iphoneIp = configuration.trust?.iphoneTailscaleIpv4 || process.env.AGNG_BRIDGE_IPHONE_TAILSCALE_IPV4 || "";
  let validIphoneIp = false;
  try { parseTailscaleIpv4(iphoneIp); validIphoneIp = true; } catch { /* false */ }
  add("IPHONE_TAILSCALE_SOURCE", validIphoneIp, validIphoneIp ? "CONFIGURED" : "UNAVAILABLE");

  add("PUSHOVER_TOKEN_PRESENT", /^[A-Za-z0-9]{30}$/.test(process.env.AGNG_PUSHOVER_TOKEN || ""), process.env.AGNG_PUSHOVER_TOKEN ? "PRESENT_REDACTED" : "ABSENT");
  add("PUSHOVER_USER_PRESENT", /^[A-Za-z0-9]{30}$/.test(process.env.AGNG_PUSHOVER_USER || ""), process.env.AGNG_PUSHOVER_USER ? "PRESENT_REDACTED" : "ABSENT");

  const runtimeRoot = configuration.paths.runtimeRoot;
  if (existsSync(runtimeRoot)) {
    const mode = statSync(runtimeRoot).mode & 0o777;
    add("RUNTIME_ROOT_MODE", !lstatSync(runtimeRoot).isSymbolicLink() && mode === 0o700, mode.toString(8));
  } else add("RUNTIME_ROOT_MODE", false, "NOT_STAGED", false);

  if (options.contextPath) {
    try {
      const bytes = await readFile(options.contextPath);
      const context = validateOperationContext(parseStrictJson(bytes.toString("utf8"), "C0 operation context"), configuration);
      add("FRESH_C0_OPERATION_CONTEXT", true, { sha256: sha256(bytes), taskId: context.taskId, aenStatusSha256: context.aenStatusSha256 });
    } catch (error) { add("FRESH_C0_OPERATION_CONTEXT", false, publicError(error)); }
  } else add("FRESH_C0_OPERATION_CONTEXT", false, "NOT_SUPPLIED", false);

  const requiredFailures = checks.filter((check) => check.required && !check.pass);
  return {
    schemaVersion: "2.0",
    documentClass: "C0_OWNER_MOBILE_HOST_DOCTOR",
    mode: "READ_ONLY",
    checkedAtUtc: new Date().toISOString(),
    state: requiredFailures.length === 0 ? "HOST_PREFLIGHT_GREEN" : "HOST_PREFLIGHT_BLOCKED",
    checks,
    requiredFailureIds: requiredFailures.map((check) => check.id),
    noAenDatabaseReadPerformed: true,
    noExternalEffectPerformed: true,
  };
}

function fixedExecutable(candidates) {
  return candidates.find((path) => existsSync(path) && !lstatSync(path).isDirectory()) || null;
}

function run(command, args) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 15000, env: { HOME: process.env.HOME || "/var/empty", PATH: "/usr/bin:/bin:/usr/sbin:/sbin", NO_COLOR: "1", LANG: "C" } });
  return { exitCode: result.status, stdout: result.stdout || "", stderr: result.stderr || "" };
}

function compareVersions(a, b) {
  const aa = a.split(".").map(Number);
  const bb = b.split(".").map(Number);
  for (let index = 0; index < Math.max(aa.length, bb.length); index += 1) {
    const delta = (aa[index] || 0) - (bb[index] || 0);
    if (delta) return delta;
  }
  return 0;
}
