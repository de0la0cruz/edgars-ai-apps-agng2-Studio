#!/usr/bin/env node
import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { access, lstat, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATES = Object.freeze([
  {
    filename: "com.agng.sector14.coordinator.plist",
    source: join(PACKAGE_ROOT, "launchd", "com.agng.sector14.coordinator.plist.template")
  },
  {
    filename: "com.agng.sector14.watchdog.plist",
    source: join(PACKAGE_ROOT, "launchd", "com.agng.sector14.watchdog.plist.template")
  }
]);

function parseFlags(arguments_) {
  const allowed = new Set([
    "--node",
    "--cli",
    "--config",
    "--runtime-config",
    "--state-directory",
    "--workdir",
    "--output-directory"
  ]);
  if (arguments_.length !== allowed.size * 2) throw new Error("RENDER_EXACT_FLAGS_REQUIRED");
  const values = {};
  for (let index = 0; index < arguments_.length; index += 2) {
    const flag = arguments_[index];
    const value = arguments_[index + 1];
    if (!allowed.has(flag) || values[flag] !== undefined || value === undefined) throw new Error("RENDER_FLAGS_INVALID");
    values[flag] = value;
  }
  for (const flag of allowed) if (values[flag] === undefined) throw new Error(`RENDER_MISSING_${flag.slice(2).toUpperCase().replaceAll("-", "_")}`);
  return values;
}

function absolute(value, label) {
  if (typeof value !== "string" || !isAbsolute(value) || /[\0\r\n]/u.test(value)) throw new Error(`${label}_ABSOLUTE_PATH_REQUIRED`);
  const normalized = resolve(value);
  if (normalized === "/") throw new Error(`${label}_BROAD_PATH_FORBIDDEN`);
  return normalized;
}

function xml(value) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function canonicalJSON(value) {
  if (value === null) return "null";
  if (typeof value === "string" || typeof value === "boolean") return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value)) throw new Error("CANONICAL_JSON_SAFE_INTEGER_REQUIRED");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(",")}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonicalJSON(value[key])}`).join(",")}}`;
  }
  throw new Error("CANONICAL_JSON_TYPE_FORBIDDEN");
}

function canonicalDigest(value) {
  return digest(`${canonicalJSON(value)}\n`);
}

async function readStableRegularFile(path, label, { serviceImmutable = false } = {}) {
  const before = await lstat(path, { bigint: true });
  if (!before.isFile() || before.isSymbolicLink() || (before.mode & 0o022n) !== 0n ||
      (serviceImmutable && typeof process.getuid === "function" && before.uid === BigInt(process.getuid()) && (before.mode & 0o200n) !== 0n)) {
    throw new Error(`${label}_IMMUTABLE_REGULAR_FILE_REQUIRED`);
  }
  const bytes = await readFile(path);
  const after = await lstat(path, { bigint: true });
  if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size ||
      before.mtimeNs !== after.mtimeNs || before.ctimeNs !== after.ctimeNs) {
    throw new Error(`${label}_CHANGED_DURING_MEASUREMENT`);
  }
  return bytes;
}

// Canonical Node code-requirement digest profile: the single normalized
// `designated => ...` line emitted by Apple's codesign, UTF-8 plus one LF.
async function nodeCodeRequirementDigest(path, activationState) {
  if (process.platform === "darwin") {
    try {
      await execFileAsync("/usr/bin/codesign", ["--verify", "--strict", "--verbose=2", path]);
      const { stderr = "" } = await execFileAsync("/usr/bin/codesign", ["-d", "-r-", path]);
      const line = stderr.split(/\r?\n/u).map((item) => item.trim()).find((item) => item.startsWith("designated => "));
      if (!line) throw new Error("DESIGNATED_REQUIREMENT_ABSENT");
      return digest(`${line}\n`);
    } catch {
      throw new Error("NODE_RUNTIME_CODE_REQUIREMENT_MEASUREMENT_FAILED");
    }
  }
  if (process.env.NODE_ENV === "test" && activationState === "SECTOR14_SHADOW_BOUND" &&
      typeof process.env.SECTOR14_TEST_ONLY_NODE_DESIGNATED_REQUIREMENT === "string") {
    const line = process.env.SECTOR14_TEST_ONLY_NODE_DESIGNATED_REQUIREMENT.trim();
    if (!line.startsWith("designated => ")) throw new Error("TEST_NODE_REQUIREMENT_INVALID");
    return digest(`${line}\n`);
  }
  throw new Error("DARWIN_NODE_CODE_REQUIREMENT_GATE_REQUIRED");
}

function publicError(error) {
  return String(error?.message ?? error).replaceAll(/[\r\n\t]/gu, " ").slice(0, 300);
}

try {
  const flags = parseFlags(process.argv.slice(2));
  const paths = {
    node: absolute(flags["--node"], "NODE"),
    cli: absolute(flags["--cli"], "CLI"),
    config: absolute(flags["--config"], "CONFIG"),
    runtimeConfig: absolute(flags["--runtime-config"], "RUNTIME_CONFIG"),
    stateDirectory: absolute(flags["--state-directory"], "STATE_DIRECTORY"),
    workdir: absolute(flags["--workdir"], "WORKDIR"),
    outputDirectory: absolute(flags["--output-directory"], "OUTPUT_DIRECTORY")
  };
  await Promise.all([paths.node, paths.cli, paths.config, paths.runtimeConfig, paths.workdir].map((path) => access(path)));
  let runtime;
  try {
    runtime = JSON.parse((await readStableRegularFile(paths.runtimeConfig, "RUNTIME_CONFIG", {
      serviceImmutable: false
    })).toString("utf8"));
  }
  catch { throw new Error("RUNTIME_CONFIG_JSON_INVALID"); }
  if (!["SECTOR14_SHADOW_BOUND", "SECTOR14_ENFORCED"].includes(runtime?.activation_state) ||
      runtime?.binding?.mode !== runtime.activation_state) {
    throw new Error("RUNTIME_CONFIG_MODE_INVALID");
  }
  if (runtime.activation_state === "SECTOR14_ENFORCED") {
    await readStableRegularFile(paths.runtimeConfig, "RUNTIME_CONFIG", { serviceImmutable: true });
  }
  if (resolve(runtime.node_runtime_executable_path ?? "") !== paths.node) {
    throw new Error("NODE_RUNTIME_PATH_BINDING_MISMATCH");
  }
  if (!/^[0-9a-f]{64}$/u.test(runtime.node_runtime_executable_sha256 ?? "") ||
      !/^[0-9a-f]{64}$/u.test(runtime.node_runtime_code_requirement_sha256 ?? "")) {
    throw new Error("NODE_RUNTIME_DIGEST_BINDING_INVALID");
  }
  const nodeBytes = await readStableRegularFile(paths.node, "NODE_RUNTIME", { serviceImmutable: true });
  if (digest(nodeBytes) !== runtime.node_runtime_executable_sha256) {
    throw new Error("NODE_RUNTIME_EXECUTABLE_DIGEST_MISMATCH");
  }
  if (await nodeCodeRequirementDigest(paths.node, runtime.activation_state) !== runtime.node_runtime_code_requirement_sha256) {
    throw new Error("NODE_RUNTIME_CODE_REQUIREMENT_DIGEST_MISMATCH");
  }
  let hostBinding;
  const hostBindingPath = absolute(runtime.host_binding_path, "HOST_BINDING");
  try {
    hostBinding = JSON.parse((await readStableRegularFile(hostBindingPath, "HOST_BINDING", {
      serviceImmutable: runtime.activation_state === "SECTOR14_ENFORCED"
    })).toString("utf8"));
  }
  catch { throw new Error("HOST_BINDING_JSON_INVALID"); }
  if (resolve(hostBinding?.paths_private?.node_runtime_executable_absolute ?? "") !== paths.node ||
      hostBinding?.components?.node_runtime_executable_digest_sha256 !== runtime.node_runtime_executable_sha256 ||
      hostBinding?.components?.node_runtime_code_requirement_digest_sha256 !== runtime.node_runtime_code_requirement_sha256) {
    throw new Error("HOST_NODE_RUNTIME_BINDING_MISMATCH");
  }
  if (resolve(hostBinding?.paths_private?.coordinator_executable_absolute ?? "") !== paths.cli ||
      resolve(hostBinding?.paths_private?.watchdog_executable_absolute ?? "") !== paths.cli) {
    throw new Error("HOST_CLI_PATH_BINDING_MISMATCH");
  }
  const cliBytes = await readStableRegularFile(paths.cli, "SECTOR14_CLI", {
    serviceImmutable: runtime.activation_state === "SECTOR14_ENFORCED"
  });
  const cliDigest = digest(cliBytes);
  if (hostBinding?.components?.coordinator_executable_digest_sha256 !== cliDigest ||
      hostBinding?.components?.watchdog_executable_digest_sha256 !== cliDigest) {
    throw new Error("HOST_CLI_DIGEST_BINDING_MISMATCH");
  }
  const coordinatorAdapter = absolute(runtime.coordinator_adapter_module_path, "COORDINATOR_ADAPTER_MODULE");
  const watchdogAdapter = absolute(runtime.watchdog_adapter_module_path, "WATCHDOG_ADAPTER_MODULE");
  if (coordinatorAdapter === watchdogAdapter ||
      runtime.coordinator_adapter_module_sha256 === runtime.watchdog_adapter_module_sha256) {
    throw new Error("RUNTIME_ADAPTER_CAPABILITY_SPLIT_REQUIRED");
  }
  for (const [label, path, expectedDigest] of [
    ["COORDINATOR", coordinatorAdapter, runtime.coordinator_adapter_module_sha256],
    ["WATCHDOG", watchdogAdapter, runtime.watchdog_adapter_module_sha256]
  ]) {
    if (!/^[0-9a-f]{64}$/u.test(expectedDigest ?? "")) throw new Error(`${label}_ADAPTER_DIGEST_INVALID`);
    const bytes = await readStableRegularFile(path, `${label}_ADAPTER`, {
      serviceImmutable: runtime.activation_state === "SECTOR14_ENFORCED"
    });
    if (digest(bytes) !== expectedDigest) throw new Error(`${label}_ADAPTER_DIGEST_MISMATCH`);
  }
  if (resolve(runtime.policy_path ?? "") !== paths.config || resolve(runtime.state_root ?? "") !== paths.stateDirectory) {
    throw new Error("RUNTIME_CONFIG_PATH_BINDING_MISMATCH");
  }
  const policyCandidatePath = absolute(runtime.policy_candidate_path, "POLICY_CANDIDATE");
  if (!/^[0-9a-f]{64}$/u.test(runtime.policy_candidate_digest ?? "") ||
      !/^[0-9a-f]{64}$/u.test(runtime.policy_digest ?? "")) {
    throw new Error("POLICY_DIGEST_BINDING_INVALID");
  }
  let policyCandidate;
  let policyActive;
  try {
    policyCandidate = JSON.parse((await readStableRegularFile(policyCandidatePath, "POLICY_CANDIDATE", {
      serviceImmutable: runtime.activation_state === "SECTOR14_ENFORCED"
    })).toString("utf8"));
    policyActive = JSON.parse((await readStableRegularFile(paths.config, "POLICY_ACTIVE", {
      serviceImmutable: runtime.activation_state === "SECTOR14_ENFORCED"
    })).toString("utf8"));
  } catch {
    throw new Error("POLICY_DOCUMENT_JSON_INVALID");
  }
  if (policyCandidate?.policy_status !== "CONSTITUTIONAL_POLICY_CANDIDATE_NOT_ACTIVE" ||
      policyActive?.policy_status !== "CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE" ||
      canonicalDigest(policyCandidate) !== runtime.policy_candidate_digest ||
      canonicalDigest(policyActive) !== runtime.policy_digest ||
      canonicalJSON(policyActive) !== canonicalJSON({
        ...policyCandidate,
        policy_status: "CONSTITUTIONAL_POLICY_ADOPTED_ACTIVE"
      })) {
    throw new Error("POLICY_STATUS_ONLY_ADOPTION_BINDING_MISMATCH");
  }
  await mkdir(paths.stateDirectory, { recursive: true, mode: 0o700 });
  const stateMetadata = await lstat(paths.stateDirectory);
  if (!stateMetadata.isDirectory() || (stateMetadata.mode & 0o077) !== 0) {
    throw new Error("STATE_DIRECTORY_PRIVATE_MODE_REQUIRED");
  }
  const outputParent = dirname(paths.outputDirectory);
  if (outputParent === "/") throw new Error("OUTPUT_PARENT_BROAD_PATH_FORBIDDEN");
  await mkdir(outputParent, { recursive: true, mode: 0o700 });
  const parentMetadata = await lstat(outputParent);
  if (!parentMetadata.isDirectory() || (parentMetadata.mode & 0o077) !== 0) {
    throw new Error("OUTPUT_PARENT_PRIVATE_MODE_REQUIRED");
  }
  try {
    await lstat(paths.outputDirectory);
    throw new Error("OUTPUT_DIRECTORY_ALREADY_EXISTS");
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }

  const replacements = new Map([
    ["@@NODE@@", xml(paths.node)],
    ["@@CLI@@", xml(paths.cli)],
    ["@@CONFIG@@", xml(paths.config)],
    ["@@RUNTIME_CONFIG@@", xml(paths.runtimeConfig)],
    ["@@WORKDIR@@", xml(paths.workdir)]
  ]);

  const temporaryDirectory = await mkdtemp(join(outputParent, `.${basename(paths.outputDirectory)}.render-`));
  const rendered = [];
  try {
    for (const template of TEMPLATES) {
      let contents = await readFile(template.source, "utf8");
      for (const [placeholder, value] of replacements) contents = contents.replaceAll(placeholder, value);
      if (/@@[A-Z_]+@@/u.test(contents)) throw new Error(`UNRESOLVED_PLACEHOLDER_${template.filename}`);
      const temporaryOutput = join(temporaryDirectory, template.filename);
      await writeFile(temporaryOutput, contents, { flag: "wx", mode: 0o600 });
      const file = await open(temporaryOutput, "r");
      try { await file.sync(); } finally { await file.close(); }
      rendered.push({ output: join(paths.outputDirectory, template.filename), sha256: digest(contents) });
    }
    const directory = await open(temporaryDirectory, "r");
    try { await directory.sync(); } finally { await directory.close(); }
    await rename(temporaryDirectory, paths.outputDirectory);
  } catch (error) {
    await rm(temporaryDirectory, { recursive: true, force: true }).catch(() => {});
    throw error;
  }

  process.stdout.write(`${JSON.stringify({
    state: "SECTOR14_LAUNCHD_RENDERED_NOT_LOADED",
    coordinator_requires_g0_single_writer_adapter: true,
    watchdog_is_notify_only: true,
    rendered
  })}\n`);
} catch (error) {
  process.stderr.write(`${JSON.stringify({ state: "SECTOR14_LAUNCHD_RENDER_FAILED", error: publicError(error) })}\n`);
  process.exitCode = 1;
}
