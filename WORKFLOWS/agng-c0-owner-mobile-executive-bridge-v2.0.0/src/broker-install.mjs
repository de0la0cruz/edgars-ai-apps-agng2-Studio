import { existsSync } from "node:fs";
import { mkdir, readFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { canonicalJson, publishNoClobber, sha256 } from "./canonical.mjs";
import { AenExecutiveLedger } from "./aen-executive.mjs";

export async function installExecutiveBrokerLaunchAgent(configuration, options = {}) {
  const trust = configuration.trust;
  if (!trust) throw new Error("GATEWAY_TRUST_BOUNDARY_UNAVAILABLE");
  const uid = process.geteuid?.();
  if (uid !== trust.c0Uid || uid === trust.gatewayUid || uid === 0) throw new Error("C0_OS_PRINCIPAL_REQUIRED_FOR_BROKER_INSTALL");
  const aen = options.aenLedger || new AenExecutiveLedger(configuration);
  const ownsAen = !options.aenLedger;
  let delegation;
  try { delegation = aen.delegationStatus(); } finally { if (ownsAen) aen.close(); }
  const label = configuration.host.trustedExecutor.launchAgentLabel;
  const target = `/Users/${configuration.host.host.osUser}/Library/LaunchAgents/${label}.plist`;
  const receiptPath = resolve(configuration.paths.runtimeRoot, "executive-broker-install-receipt.v2.json");
  const plist = renderLaunchAgent(configuration, label);
  const plistSha256 = sha256(Buffer.from(plist));
  if (existsSync(target)) {
    const existing = await readFile(target);
    if (sha256(existing) !== plistSha256) throw new Error("EXECUTIVE_BROKER_LAUNCH_AGENT_CONFLICT");
  } else {
    await mkdir(resolve(target, ".."), { recursive: true, mode: 0o700 });
    await publishNoClobber(target, plist, 0o600);
  }
  if (!options.noBootstrap) {
    const result = spawnSync("/bin/launchctl", ["bootstrap", `gui/${uid}`, target], {
      encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin", HOME: `/Users/${configuration.host.host.osUser}`, USER: configuration.host.host.osUser }, timeout: 15000,
    });
    const alreadyLoaded = result.status !== 0 && /already|service is loaded|Bootstrap failed: 5/i.test(`${result.stdout}\n${result.stderr}`);
    if (result.status !== 0 && !alreadyLoaded) throw new Error(`EXECUTIVE_BROKER_LAUNCHCTL_BOOTSTRAP_FAILED:${safe(result.stderr)}`);
    const kick = spawnSync("/bin/launchctl", ["kickstart", `gui/${uid}/${label}`], { encoding: "utf8", env: { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" }, timeout: 15000 });
    if (kick.status !== 0) throw new Error(`EXECUTIVE_BROKER_LAUNCHCTL_KICKSTART_FAILED:${safe(kick.stderr)}`);
  }
  const receipt = {
    schemaVersion: "2.0",
    documentClass: "OWNER_MOBILE_EXECUTIVE_BROKER_INSTALL_RECEIPT",
    terminal: options.noBootstrap ? "EXECUTIVE_BROKER_PLIST_STAGED_NOT_LOADED" : "EXECUTIVE_BROKER_AUTOMATIC_DISPATCH_ACTIVE",
    label,
    target,
    plistSha256,
    installedSourceRoot: trust.installedSourceRoot,
    nodeExecutableSha256: trust.nodeExecutableSha256,
    rootTrustSha256: trust.sha256,
    delegationId: delegation.delegationId,
    effectRegistrySha256: delegation.effectRegistrySha256,
    ambientExternalEffectsAuthorized: false,
    requestScopedMobileExecutionEnabled: true,
    perEffectDesktopApprovalRequired: false,
    installedAtUtc: new Date().toISOString(),
  };
  if (!existsSync(receiptPath)) await publishNoClobber(receiptPath, canonicalJson(receipt), 0o600);
  else {
    const existing = JSON.parse(await readFile(receiptPath, "utf8"));
    if (existing.plistSha256 !== plistSha256 || existing.rootTrustSha256 !== trust.sha256 || existing.delegationId !== delegation.delegationId || existing.effectRegistrySha256 !== delegation.effectRegistrySha256 || existing.requestScopedMobileExecutionEnabled !== true || existing.ambientExternalEffectsAuthorized !== false) throw new Error("EXECUTIVE_BROKER_INSTALL_RECEIPT_CONFLICT");
    return { ...existing, idempotentReplay: true };
  }
  return receipt;
}

export function renderLaunchAgent(configuration, label = configuration.host.trustedExecutor.launchAgentLabel) {
  const node = resolve(configuration.trust.installedSourceRoot, "runtime/node");
  const cli = resolve(configuration.trust.installedSourceRoot, "src/cli.mjs");
  const stdout = resolve(configuration.paths.runtimeRoot, "executive-broker.stdout.log");
  const stderr = resolve(configuration.paths.runtimeRoot, "executive-broker.stderr.log");
  const values = [label, node, cli, configuration.host.worktreeAbsPath, stdout, stderr];
  if (values.some((value) => typeof value !== "string" || /[\0\r\n]/.test(value))) throw new Error("EXECUTIVE_BROKER_PLIST_VALUE_INVALID");
  const e = (value) => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n  <key>Label</key><string>${e(label)}</string>\n  <key>ProgramArguments</key><array><string>${e(node)}</string><string>${e(cli)}</string><string>broker-daemon</string></array>\n  <key>WorkingDirectory</key><string>${e(configuration.host.worktreeAbsPath)}</string>\n  <key>RunAtLoad</key><true/>\n  <key>KeepAlive</key><true/>\n  <key>ThrottleInterval</key><integer>5</integer>\n  <key>ProcessType</key><string>Background</string>\n  <key>StandardOutPath</key><string>${e(stdout)}</string>\n  <key>StandardErrorPath</key><string>${e(stderr)}</string>\n</dict>\n</plist>\n`;
}

function safe(value) { return String(value || "").replace(/[^A-Za-z0-9_:. -]/g, "_").slice(0, 200); }
