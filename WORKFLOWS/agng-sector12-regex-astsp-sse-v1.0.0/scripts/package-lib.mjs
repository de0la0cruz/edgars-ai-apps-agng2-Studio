import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { canonicalJson } from "../src/canonical.mjs";
import { parseStrictJson } from "../src/security.mjs";

const MANIFEST = "MANIFEST.sha256";
const LINE_RE = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/u;

export function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

export async function collectPackageFiles(root) {
  const files = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      const rel = relative(root, absolute).split(sep).join("/");
      if (entry.isSymbolicLink()) {
        // Dest lock: warehouse LIVE tip. Not package bytes. Other symlinks stay forbidden.
        if (rel === "GENERATIONS") continue;
        throw new Error(`PACKAGE_SYMLINK_FORBIDDEN:${rel}`);
      }
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) {
        const file = await lstat(absolute);
        if (file.nlink !== 1) throw new Error(`PACKAGE_HARDLINK_FORBIDDEN:${rel}`);
        if (rel !== MANIFEST) files.push(rel);
      } else throw new Error(`PACKAGE_NONREGULAR_ENTRY_FORBIDDEN:${rel}`);
    }
  }
  await walk(root);
  return files.sort((left, right) => left.localeCompare(right));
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
  if (JSON.stringify(actual) !== JSON.stringify([...listed.keys()].sort((left, right) => left.localeCompare(right)))) throw new Error("PACKAGE_FILE_SET_MISMATCH");
  let jsonCount = 0;
  for (const path of actual) {
    const bytes = await readFile(resolve(root, path));
    if (digest(bytes) !== listed.get(path)) throw new Error(`PACKAGE_DIGEST_MISMATCH:${path}`);
    if (path.endsWith(".json")) {
      parseStrictJson(bytes.toString("utf8"), `package JSON ${path}`);
      jsonCount += 1;
    }
    const leaf = path.split("/").at(-1);
    if (/^(?:\.env|.*\.(?:pem|key|p12|mobileprovision)|id_(?:rsa|ed25519))$/iu.test(leaf)) throw new Error(`PACKAGE_SECRET_FILE_FORBIDDEN:${path}`);
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/u.test(bytes.toString("utf8"))) throw new Error(`PACKAGE_PRIVATE_KEY_BYTES_FORBIDDEN:${path}`);
  }
  const packageJson = parseStrictJson(await readFile(resolve(root, "package.json"), "utf8"), "package.json");
  if (packageJson.name !== "agng-sector12-regex-astsp-sse" || packageJson.version !== "1.0.0" || packageJson.engines?.node !== ">=24.15.0" || Object.keys(packageJson.dependencies ?? {}).length !== 0) throw new Error("PACKAGE_IDENTITY_INVALID");
  const policy = parseStrictJson(await readFile(resolve(root, "config/policy.v1.0.json"), "utf8"), "policy");
  if (policy.status !== "VERIFIED_CANDIDATE_NOT_ACTIVE" || policy.registries.regularExpression.mutationAllowed !== false || policy.registries.regularExchange.replacesRegularExpression !== false || policy.semantic.similarityEstablishesTruth !== false || policy.generation.autoWritesSource !== false || policy.authority.g0SingleWriter !== true || policy.authority.rootsApprove !== true) throw new Error("PACKAGE_POLICY_BOUNDARY_INVALID");
  const projection = parseStrictJson(await readFile(resolve(root, "knowledge/regular-exchange/base-projection.v1.json"), "utf8"), "base projection");
  if (projection.sourceRegistry.sha256 !== "6282609efd8f88126b6cf4d7b81e82fa49b95d1125a98b21f51aacde7c5ee9d9" || projection.parity.exchangeEntryCount !== 1996 || projection.parity.categoryCount !== 14 || projection.separationContract.sourceRewrite !== false || projection.entries.length !== 1996) throw new Error("BASE_PROJECTION_INVALID");
  const required = [
    "AGENTS_READ_FIRST.md",
    "README.md",
    "docs/GAP_ANALYSIS.md",
    "docs/ARCHITECTURE.md",
    "docs/REGISTRY_SEPARATION.md",
    "docs/THREE_TIER_PROTOCOL.md",
    "docs/GENERATIVITY_WITHOUT_CLOSURE.md",
    "docs/INSTALL_MACOS_M4.md",
    "docs/RESEARCH_SOURCES.md",
    "docs/EVALUATION_AND_ACCEPTANCE.md",
    "machine/aen-install-work-package.json",
    "machine/installation-plan.json",
    "prompts/OWNER_IDENTICAL_SECTOR12_INSTALL_PROMPT.md",
    "prompts/AGENTS_SNIPPET.md",
    "src/registry.mjs",
    "src/markdown-ast.mjs",
    "src/embedding.mjs",
    "src/store.mjs",
    "src/indexer.mjs",
    "src/query.mjs",
    "src/candidate.mjs",
    "tests/registry.test.mjs",
    "tests/index-query.test.mjs"
  ];
  for (const path of required) if (!actual.includes(path)) throw new Error(`REQUIRED_COMPONENT_MISSING:${path}`);
  for (const path of actual.filter((item) => item.startsWith("src/") || item.startsWith("scripts/"))) {
    const source = await readFile(resolve(root, path), "utf8");
    const forbidden = new RegExp(`(?:^|\\W)(?:${["e" + "val\\s*\\(", "Func" + "tion\\s*\\(", "sh" + "ell\\s*:\\s*true", "csr" + "util", "d" + "trace", "sand" + "box-exec"].join("|")})(?:\\W|$)`, "iu");
    if (forbidden.test(source)) throw new Error(`FORBIDDEN_EXECUTOR_PRESENT:${path}`);
  }
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR12_PACKAGE_VERIFICATION",
    state: "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE",
    fileCount: actual.length,
    jsonCount,
    manifestSha256: digest(manifestBytes),
    sourceRegistrySha256: projection.sourceRegistry.sha256,
    regularExchangeEntryCount: projection.entries.length,
    packageIdentitySha256: digest(canonicalJson({ name: packageJson.name, version: packageJson.version }))
  };
}
