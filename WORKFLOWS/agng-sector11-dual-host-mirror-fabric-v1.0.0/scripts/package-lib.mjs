import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { parseStrictJson } from "../src/security.mjs";

const MANIFEST = "MANIFEST.sha256";
const LINE_RE = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/;

export function digest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export async function collectPackageFiles(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      const rel = relative(root, absolute).split(sep).join("/");
      if (entry.isSymbolicLink()) throw new Error(`PACKAGE_SYMLINK_FORBIDDEN:${rel}`);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) {
        const file = await lstat(absolute);
        if (file.nlink !== 1) throw new Error(`PACKAGE_HARDLINK_FORBIDDEN:${rel}`);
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
  const manifestBytes = await readFile(resolve(root, MANIFEST));
  const listed = new Map();
  for (const line of manifestBytes.toString("utf8").split("\n").filter(Boolean)) {
    const match = LINE_RE.exec(line);
    if (!match || match[2].startsWith("/") || match[2].includes("..") || match[2].includes("//") || match[2] === MANIFEST || listed.has(match[2])) throw new Error(`MANIFEST_LINE_INVALID:${line.slice(0, 120)}`);
    listed.set(match[2], match[1]);
  }
  const actual = await collectPackageFiles(root);
  if (JSON.stringify(actual) !== JSON.stringify([...listed.keys()].sort((a, b) => a.localeCompare(b)))) throw new Error("PACKAGE_FILE_SET_MISMATCH");
  for (const path of actual) {
    const bytes = await readFile(resolve(root, path));
    if (digest(bytes) !== listed.get(path)) throw new Error(`PACKAGE_DIGEST_MISMATCH:${path}`);
    if (path.endsWith(".json")) parseStrictJson(bytes.toString("utf8"), `package JSON ${path}`);
    const leaf = path.split("/").at(-1);
    if (/^(?:\.env|.*\.(?:pem|key|p12|mobileprovision)|id_(?:rsa|ed25519))$/i.test(leaf)) throw new Error(`PACKAGE_SECRET_FILE_FORBIDDEN:${path}`);
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(bytes.toString("utf8"))) throw new Error(`PACKAGE_PRIVATE_KEY_BYTES_FORBIDDEN:${path}`);
  }
  const packageJson = parseStrictJson(await readFile(resolve(root, "package.json"), "utf8"), "package.json");
  if (packageJson.name !== "agng-sector11-dual-host-mirror-fabric" || packageJson.version !== "1.0.0" || packageJson.engines?.node !== ">=22.13.0" || Object.keys(packageJson.dependencies ?? {}).length !== 0) throw new Error("PACKAGE_IDENTITY_INVALID");
  const policy = parseStrictJson(await readFile(resolve(root, "config/policy.v1.0.json"), "utf8"), "policy");
  if (policy.status !== "INSTALL_CANDIDATE_NOT_ACTIVE" || policy.topology.canonicalHost !== "MINI" || policy.topology.mirrorHost !== "AIR" || policy.topology.requiredChildCount !== 6 || policy.authority.airMayPublish !== false || policy.authority.airMayApprove !== false || policy.authority.relayMayMintAenAuthority !== false || policy.transport.sharedWritableWorktreeAllowed !== false || policy.transport.sharedAenDatabaseAllowed !== false || policy.liveness.modelKeepalivePromptsAllowed !== false) throw new Error("PACKAGE_POLICY_BOUNDARY_INVALID");
  const required = [
    "AGENTS_READ_FIRST.md",
    "docs/GAP_ANALYSIS.md",
    "docs/ARCHITECTURE.md",
    "docs/AUTHORITY_MATRIX.md",
    "docs/PEACH_RELAY.md",
    "docs/INSTALL_MACOS.md",
    "docs/REAL_WORLD_ACCEPTANCE.md",
    "machine/aen-install-work-package.json",
    "machine/installation-plan.json",
    "prompts/OWNER_IDENTICAL_SECTOR11_INSTALL_PROMPT.md",
    "prompts/AGENTS_SNIPPET.md",
    "schemas/host-binding.schema.json",
    "schemas/bound-topology.schema.json",
    "schemas/mirror-envelope.schema.json",
    "schemas/activation-record.schema.json",
    "src/contract.mjs",
    "src/envelope.mjs",
    "src/spool.mjs",
    "src/transport.mjs",
    "src/agentastic.mjs",
    "src/service.mjs",
    "bin/agng-sector11-forced-command.sh",
    "tests/topology.test.mjs",
    "tests/envelope-and-spool.test.mjs",
    "tests/activation.test.mjs"
  ];
  for (const path of required) if (!actual.includes(path)) throw new Error(`REQUIRED_COMPONENT_MISSING:${path}`);
  for (const path of actual.filter((item) => item.startsWith("src/") || item.startsWith("scripts/"))) {
    const text = await readFile(resolve(root, path), "utf8");
    const forbidden = new RegExp(`(?:^|\\W)(?:${[
      "e" + "val\\s*\\(",
      "Func" + "tion\\s*\\(",
      "sh" + "ell\\s*:\\s*true",
      "csr" + "util",
      "d" + "trace",
      "sand" + "box-exec"
    ].join("|")})(?:\\W|$)`, "i");
    if (forbidden.test(text)) throw new Error(`FORBIDDEN_EXECUTOR_PRESENT:${path}`);
    if (/\bMANY\/(?:A0|C0|G0)\b/i.test(text)) throw new Error(`MINI_MISTRANSCRIPTION_PRESENT:${path}`);
  }
  return { schemaVersion: "1.0", documentClass: "SECTOR11_PACKAGE_VERIFICATION", state: "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE", fileCount: actual.length, manifestSha256: digest(manifestBytes), endpointSlots: 18, initiallyEligibleEndpointSlots: 6, installCapableAfterHostProofAndAenAdmission: true, externalSurfaceEffectsAuthorized: false };
}
