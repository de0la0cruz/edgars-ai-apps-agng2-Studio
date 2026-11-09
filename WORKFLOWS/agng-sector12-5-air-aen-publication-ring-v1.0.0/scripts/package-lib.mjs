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
  if (packageJson.name !== "agng-sector12-5-air-aen-publication-ring" || packageJson.version !== "1.0.0" || packageJson.engines?.node !== ">=22.13.0" || Object.keys(packageJson.dependencies ?? {}).length !== 0) throw new Error("PACKAGE_IDENTITY_INVALID");
  const policy = parseStrictJson(await readFile(resolve(root, "config/policy.v1.0.json"), "utf8"), "policy");
  if (policy.status !== "OWNER_ISSUED_LIVE_SUCCESSOR_ADDENDUM_NOT_YET_BOUND" || policy.lineage.writeForward !== true || policy.topology.canonicalHost !== "MINI" || policy.authority.airMayAuthorAenPublication !== true || policy.authority.airMayApprove !== false || policy.authority.airMaySign !== false || policy.authority.airMayHoldSignerKey !== false || policy.authority.airMayBroadcastExactMiniSignedTxRaw !== true || policy.authority.miniRootsAreOnlyApprovers !== true || policy.authority.rootApprovalMaterializesExactOneShotBroadcastPermit !== true || policy.scope.fullPrivateCorpusOnPublicChainAllowed !== false || policy.effects.checkTxIsCommitment !== false || policy.effects.unknownOutcomeAutoRetryAllowed !== false) throw new Error("PACKAGE_POLICY_BOUNDARY_INVALID");
  const required = [
    "AGENTS_READ_FIRST.md",
    "README.md",
    "config/chain-binding.template.json",
    "config/policy.v1.0.json",
    "docs/GAP_ANALYSIS.md",
    "docs/CONSTITUTIONAL_ADDENDUM.md",
    "docs/ARCHITECTURE.md",
    "docs/AUTHORITY_MATRIX.md",
    "docs/TRANSACTION_LIFECYCLE.md",
    "docs/CUSTODY_AND_SECURITY.md",
    "docs/INSTALL_AND_CUTOVER.md",
    "docs/OPERATIONS_AND_RECOVERY.md",
    "docs/RESEARCH_SOURCES.md",
    "machine/aen-install-work-package.json",
    "machine/installation-plan.json",
    "prompts/OWNER_IDENTICAL_SECTOR12_5_INSTALL_PROMPT.md",
    "prompts/CURRENT_SESSION_ADOPTION_TEMPLATE.md",
    "schemas/chain-binding.schema.json",
    "schemas/air-publication-proposal.schema.json",
    "schemas/mini-root-approval.schema.json",
    "schemas/signed-tx-release.schema.json",
    "schemas/air-broadcast-attempt.schema.json",
    "schemas/chain-finality-receipt.schema.json",
    "src/contract.mjs",
    "src/cli.mjs",
    "tests/routing-and-binding.test.mjs",
    "tests/publication-records.test.mjs",
    "tests/finality-and-recovery.test.mjs",
    "workflows/AIR_TO_CHAIN_PUBLICATION_RING.md"
  ];
  for (const path of required) if (!actual.includes(path)) throw new Error(`REQUIRED_COMPONENT_MISSING:${path}`);
  for (const path of actual.filter((item) => item.startsWith("src/") || item.startsWith("scripts/"))) {
    const text = await readFile(resolve(root, path), "utf8");
    if (/from\s+["']node:(?:child_process|http|https|net|tls|dgram|worker_threads)["']/.test(text) || /(?:^|[^\w.])fetch\s*\(/m.test(text)) throw new Error(`EFFECT_EXECUTOR_FORBIDDEN_IN_PORTABLE_VALIDATOR:${path}`);
    if (/\b(?:eval|Function)\s*\(/.test(text)) throw new Error(`DYNAMIC_CODE_FORBIDDEN:${path}`);
    if (/\bMANY\/(?:A0|C0|G0)\b/i.test(text)) throw new Error(`MINI_MISTRANSCRIPTION_PRESENT:${path}`);
  }
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_5_PACKAGE_VERIFICATION",
    state: "SECTOR12_5_PACKAGE_VERIFIED_LIVE_SUCCESSOR_NOT_BOUND",
    fileCount: actual.length,
    manifestSha256: digest(manifestBytes),
    portableCodeCanSignOrBroadcast: false,
    airPublicationAuthorsAfterActivation: 9,
    miniApprovers: ["MINI/A0", "MINI/C0", "MINI/G0"],
    canaryAuthorizedOnlyAfterLiveBindingAndRootApproval: true
  };
}
