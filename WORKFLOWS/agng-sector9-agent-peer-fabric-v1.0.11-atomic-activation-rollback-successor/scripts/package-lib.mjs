import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { parseStrictJson, secretFindings } from "../src/security.mjs";
import { validateHost, validatePolicy } from "../src/config.mjs";

const MANIFEST = "MANIFEST.sha256";
const LINE_RE = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/;

export function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function collectPackageFiles(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      const rel = relative(root, absolute).split(sep).join("/");
      if (entry.isSymbolicLink()) throw new Error(`PACKAGE_SYMLINK_FORBIDDEN:${rel}`);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) {
        const stat = await lstat(absolute);
        if (stat.nlink !== 1) throw new Error(`PACKAGE_HARDLINK_FORBIDDEN:${rel}`);
        if (rel !== MANIFEST) files.push(rel);
      } else throw new Error(`PACKAGE_NONREGULAR_ENTRY_FORBIDDEN:${rel}`);
    }
  }
  await walk(root);
  return files.sort((a, b) => a.localeCompare(b));
}

export async function buildManifest(root) {
  const lines = [];
  for (const path of await collectPackageFiles(root)) lines.push(`${digest(await readFile(resolve(root, path)))}  ${path}`);
  return `${lines.join("\n")}\n`;
}

export async function verifyPackage(root) {
  const manifestPath = resolve(root, MANIFEST);
  const manifestBytes = await readFile(manifestPath);
  const listed = new Map();
  for (const line of manifestBytes.toString("utf8").split("\n").filter(Boolean)) {
    const match = LINE_RE.exec(line);
    if (!match) throw new Error(`MANIFEST_MALFORMED_LINE:${line.slice(0, 100)}`);
    const path = match[2];
    if (path.startsWith("/") || path.includes("..") || path.includes("//") || path === MANIFEST || listed.has(path)) throw new Error(`MANIFEST_UNSAFE_OR_DUPLICATE_PATH:${path}`);
    listed.set(path, match[1]);
  }
  const actual = await collectPackageFiles(root);
  const expected = [...listed.keys()].sort((a, b) => a.localeCompare(b));
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    const missing = expected.filter((path) => !actual.includes(path));
    const unlisted = actual.filter((path) => !listed.has(path));
    throw new Error(`PACKAGE_FILE_SET_MISMATCH:missing=${missing.join(",")}:unlisted=${unlisted.join(",")}`);
  }
  for (const path of actual) {
    const bytes = await readFile(resolve(root, path));
    if (digest(bytes) !== listed.get(path)) throw new Error(`PACKAGE_DIGEST_MISMATCH:${path}`);
    if (path.endsWith(".json")) parseStrictJson(bytes.toString("utf8"), `Package JSON ${path}`);
    if (/^(?:\.env|.*\.(?:pem|key|p12|mobileprovision)|id_(?:rsa|ed25519))$/i.test(path.split("/").at(-1))) throw new Error(`PACKAGE_SECRET_FILE_FORBIDDEN:${path}`);
  }
  const packageJson = parseStrictJson(await readFile(resolve(root, "package.json"), "utf8"), "package.json");
  if (packageJson.name !== "agng-sector9-agent-peer-fabric" || packageJson.version !== "1.0.11" || packageJson.engines?.node !== ">=22.13.0") throw new Error("PACKAGE_IDENTITY_MISMATCH");
  const host = validateHost(parseStrictJson(await readFile(resolve(root, "config/host-bound.v1.0.json"), "utf8"), "host configuration"));
  const policy = validatePolicy(parseStrictJson(await readFile(resolve(root, "config/policy.v1.0.json"), "utf8"), "runtime policy"));
  const required = [
    "AGENTS_READ_FIRST.md",
    "docs/RESEARCH_FINDINGS.md",
    "docs/INSTALL_MACOS.md",
    "machine/aen-install-work-package.json",
    "prompts/OWNER_IDENTICAL_SECTOR9_INSTALL_PROMPT.md",
    "schemas/host-configuration.schema.json",
    "schemas/runtime-policy.schema.json",
    "schemas/task-envelope.schema.json",
    "schemas/runtime-lease.schema.json",
    "schemas/pre-lease-health-receipt.schema.json",
    "schemas/result-pointer.schema.json",
    "schemas/invocation-permit-consumption.schema.json",
    "src/a2a.mjs",
    "src/agentastic.mjs",
    "src/redis.mjs",
    "src/worker.mjs",
    "src/result-worker.mjs",
    "src/pre-lease-health.mjs",
    "src/install.mjs",
    "tests/a2a.test.mjs",
    "tests/security-and-policy.test.mjs",
    "tests/result-worker.test.mjs",
    "tests/pre-lease-health.test.mjs",
    "tests/cutover-and-rollback.test.mjs"
  ];
  for (const path of required) if (!actual.includes(path)) throw new Error(`REQUIRED_COMPONENT_MISSING:${path}`);
  const operational = actual.filter((path) => path.startsWith("src/") || path.startsWith("scripts/"));
  // Split deny-list spellings so this verifier does not match its own source.
  // The resulting expression still scans every operational file, including
  // this one, after the package bytes are frozen.
  const forbidden = new RegExp(`(?:^|\\W)(?:${[
    "sh" + "ell\\s*:\\s*true",
    "e" + "val\\s*\\(",
    "Func" + "tion\\s*\\(",
    "csr" + "util",
    "d" + "trace",
    "aen" + "mesh\\s+owner\\s+approve",
    "net" + "lify\\s+deploy",
    "supa" + "base\\s+db\\s+push",
  ].join("|")})`, "i");
  for (const path of operational) {
    const text = (await readFile(resolve(root, path), "utf8"));
    if (forbidden.test(text)) throw new Error(`FORBIDDEN_EXECUTOR_PRESENT:${path}`);
    if (secretFindings(text).some((finding) => finding.startsWith("PEM") || finding.startsWith("PROVIDER"))) throw new Error(`SECRET_LIKE_SOURCE_PRESENT:${path}`);
  }
  if (host.status !== "INSTALL_CANDIDATE_NOT_ACTIVE" || policy.task.externalSurfaceEffectsAuthorized !== false || policy.authority.sector9MayMintCustody !== false || policy.agentastic.rawSocketExposureAllowed !== false) throw new Error("PACKAGE_AUTHORITY_FLAGS_INVALID");
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR9_PACKAGE_VERIFICATION",
    state: "SECTOR9_PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE",
    fileCount: actual.length,
    manifestSha256: digest(manifestBytes),
    protocol: host.protocol,
    a2aProtocolVersion: host.a2aProtocolVersion,
    externalSurfaceEffectsAuthorized: false,
    installCapableAfterAenAdmission: true,
  };
}
