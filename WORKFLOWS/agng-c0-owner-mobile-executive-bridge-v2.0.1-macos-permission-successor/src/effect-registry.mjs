import { existsSync, lstatSync, realpathSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, relative, resolve } from "node:path";
import { canonicalJson, sha256 } from "./canonical.mjs";
import { EFFECT_CLASSES, EXTERNAL_EFFECT_CLASSES, PROTOCOL_VERSION, SHA256_RE } from "./constants.mjs";
import { assertExactKeys, isIsoUtc, parseStrictJson } from "./security.mjs";

export async function loadEffectRegistry(configuration, options = {}) {
  if (configuration.effectRegistry) return configuration.effectRegistry;
  const path = configuration.trust?.effectRegistryPath || configuration.host.trustedExecutor.effectRegistryPath;
  if (!existsSync(path)) throw new Error("EFFECT_REGISTRY_UNAVAILABLE");
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || (!options.testMode && (stat.uid !== 0 || (stat.mode & 0o022) !== 0))) throw new Error("EFFECT_REGISTRY_TRUST_BOUNDARY_INVALID");
  const bytes = await readFile(path);
  if (bytes.length > 262144) throw new Error("EFFECT_REGISTRY_OVERSIZE");
  const digest = sha256(bytes);
  if (configuration.trust?.effectRegistrySha256 && digest !== configuration.trust.effectRegistrySha256) throw new Error("EFFECT_REGISTRY_DIGEST_MISMATCH");
  const registry = validateEffectRegistry(parseStrictJson(bytes.toString("utf8"), "Effect registry"), configuration);
  return { ...registry, path: realpathSync(path), sha256: digest };
}

export function validateEffectRegistry(registry, configuration) {
  assertExactKeys(registry, ["schemaVersion", "documentClass", "protocol", "state", "registryId", "entries", "sealedAtUtc"], [], "Effect registry");
  if (registry.schemaVersion !== "2.0" || registry.documentClass !== "OWNER_MOBILE_EFFECT_REGISTRY" || registry.protocol !== PROTOCOL_VERSION || registry.state !== "ACTIVE_OWNER_SEALED" || !/^registry_[0-9a-f]{32}$/.test(registry.registryId) || !isIsoUtc(registry.sealedAtUtc)) throw new Error("EFFECT_REGISTRY_IDENTITY_INVALID");
  if (!Array.isArray(registry.entries) || registry.entries.length === 0) throw new Error("EFFECT_REGISTRY_EMPTY");
  const ids = new Set();
  for (const entry of registry.entries) {
    assertExactKeys(entry, ["adapterId", "effectClass", "executorRoot", "command", "readback", "allowedEnvironmentKeys", "allowedCwdRoots", "maximumTimeoutSeconds", "enabled"], [], "Effect registry entry");
    if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(entry.adapterId) || ids.has(entry.adapterId) || !EFFECT_CLASSES.includes(entry.effectClass) || !EXTERNAL_EFFECT_CLASSES.has(entry.effectClass) || entry.executorRoot !== "G0" || entry.enabled !== true) throw new Error("EFFECT_REGISTRY_ENTRY_IDENTITY_INVALID");
    ids.add(entry.adapterId);
    validateExecutableBinding(entry.command, "effect registry command");
    validateExecutableBinding(entry.readback, "effect registry readback");
    if (!Array.isArray(entry.allowedEnvironmentKeys) || new Set(entry.allowedEnvironmentKeys).size !== entry.allowedEnvironmentKeys.length || entry.allowedEnvironmentKeys.some((key) => !/^[A-Z][A-Z0-9_]{1,63}$/.test(key))) throw new Error("EFFECT_REGISTRY_ENVIRONMENT_ALLOWLIST_INVALID");
    if (!Array.isArray(entry.allowedCwdRoots) || entry.allowedCwdRoots.length === 0 || entry.allowedCwdRoots.some((root) => typeof root !== "string" || !root.startsWith(configuration.host.worktreeAbsPath))) throw new Error("EFFECT_REGISTRY_CWD_ROOT_INVALID");
    if (!Number.isInteger(entry.maximumTimeoutSeconds) || entry.maximumTimeoutSeconds < 1 || entry.maximumTimeoutSeconds > 1800) throw new Error("EFFECT_REGISTRY_TIMEOUT_INVALID");
  }
  return registry;
}

function validateExecutableBinding(binding, label) {
  assertExactKeys(binding, ["executablePath", "executableSha256", "argvPrefix", "outputContract"], [], label);
  if (typeof binding.executablePath !== "string" || !binding.executablePath.startsWith("/") || binding.executablePath.includes("..") || !SHA256_RE.test(binding.executableSha256)) throw new Error(`${label} executable is invalid.`);
  if (!Array.isArray(binding.argvPrefix) || binding.argvPrefix.some((arg) => typeof arg !== "string" || /[\0\r\n]/.test(arg))) throw new Error(`${label} argvPrefix is invalid.`);
  if (!["EFFECT_COMMAND_V1", "EFFECT_READBACK_V1"].includes(binding.outputContract)) throw new Error(`${label} output contract is invalid.`);
}

export function assertPlanAgainstRegistry(plan, registry) {
  const entry = registry.entries.find((candidate) => candidate.adapterId === plan.adapterId && candidate.effectClass === plan.effectClass && candidate.enabled === true);
  if (!entry) throw new Error("EXECUTION_PLAN_ADAPTER_NOT_OWNER_SEALED");
  if (entry.executorRoot !== plan.executorRoot) throw new Error("EXECUTION_PLAN_EXECUTOR_REGISTRY_MISMATCH");
  assertCommandAgainstBinding(plan.command, entry.command, entry, "effect");
  assertCommandAgainstBinding(plan.readback, entry.readback, entry, "readback");
  return entry;
}

function assertCommandAgainstBinding(command, binding, entry, label) {
  if (command.executablePath !== binding.executablePath || command.executableSha256 !== binding.executableSha256 || command.outputContract !== binding.outputContract) throw new Error(`EXECUTION_PLAN_${label.toUpperCase()}_BINDING_MISMATCH`);
  if (canonicalJson(command.argv.slice(0, binding.argvPrefix.length)) !== canonicalJson(binding.argvPrefix)) throw new Error(`EXECUTION_PLAN_${label.toUpperCase()}_PREFIX_MISMATCH`);
  if (!entry.allowedCwdRoots.some((root) => command.cwd === root || command.cwd.startsWith(`${root}/`))) throw new Error(`EXECUTION_PLAN_${label.toUpperCase()}_CWD_FORBIDDEN`);
  if (command.environmentKeys.some((key) => !entry.allowedEnvironmentKeys.includes(key))) throw new Error(`EXECUTION_PLAN_${label.toUpperCase()}_ENVIRONMENT_FORBIDDEN`);
  if (command.timeoutSeconds > entry.maximumTimeoutSeconds) throw new Error(`EXECUTION_PLAN_${label.toUpperCase()}_TIMEOUT_FORBIDDEN`);
}

export async function verifyExecutableBytes(command, configuration) {
  const stat = lstatSync(command.executablePath);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.uid !== 0 || (stat.mode & 0o022) !== 0) throw new Error("EXECUTION_BINARY_TRUST_BOUNDARY_INVALID");
  const bytes = await readFile(command.executablePath);
  if (sha256(bytes) !== command.executableSha256) throw new Error("EXECUTION_BINARY_DIGEST_MISMATCH");
  const executableName = basename(command.executablePath).toLowerCase();
  if (executableName === "env") throw new Error("EXECUTION_ENV_INTERPRETER_FORBIDDEN");
  if (/^(?:node(?:js)?|python(?:\d+(?:\.\d+)?)?|ruby|perl|sh|bash|zsh)$/.test(executableName)) {
    const script = command.argv[0];
    const installedRoot = configuration?.trust?.installedSourceRoot;
    if (typeof script !== "string" || !script.startsWith("/") || !installedRoot) throw new Error("INTERPRETED_ADAPTER_REQUIRES_MANIFESTED_ROOT_SCRIPT");
    const canonicalRoot = realpathSync(installedRoot);
    const canonicalScript = realpathSync(script);
    if (canonicalScript === canonicalRoot || !canonicalScript.startsWith(`${canonicalRoot}/`)) throw new Error("INTERPRETED_ADAPTER_REQUIRES_MANIFESTED_ROOT_SCRIPT");
    const rel = relative(canonicalRoot, canonicalScript).split("\\").join("/");
    const manifest = await readFile(resolve(canonicalRoot, "MANIFEST.sha256"), "utf8");
    const match = manifest.split("\n").find((line) => line.endsWith(`  ${rel}`));
    if (!match || !/^[0-9a-f]{64}  /.test(match)) throw new Error("INTERPRETED_ADAPTER_SCRIPT_NOT_IN_SEALED_MANIFEST");
    const scriptStat = lstatSync(canonicalScript);
    const scriptBytes = await readFile(canonicalScript);
    if (!scriptStat.isFile() || scriptStat.isSymbolicLink() || scriptStat.nlink !== 1 || scriptStat.uid !== 0 || (scriptStat.mode & 0o022) !== 0 || sha256(scriptBytes) !== match.slice(0, 64)) throw new Error("INTERPRETED_ADAPTER_SCRIPT_DIGEST_MISMATCH");
  }
  return true;
}
