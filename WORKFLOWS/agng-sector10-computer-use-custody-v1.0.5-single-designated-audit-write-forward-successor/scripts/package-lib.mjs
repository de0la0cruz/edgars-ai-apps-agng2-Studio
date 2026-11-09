import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";

import { parseJsonStrict } from "../src/canonical.mjs";
import { validateConfigObject } from "../src/config.mjs";
import { validateAllSchemaFixtures } from "./schema-validator.mjs";

const MANIFEST = "MANIFEST.sha256";
const LINE = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/u;

export function digest(bytes) { return createHash("sha256").update(bytes).digest("hex"); }

export async function collectFiles(root) {
  const rootMetadata = await lstat(root);
  if (!rootMetadata.isDirectory() || rootMetadata.isSymbolicLink()) throw new Error("PACKAGE_ROOT_NOT_REAL_DIRECTORY");
  const result = [];
  async function walk(directory) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const absolute = resolve(directory, entry.name);
      const path = relative(root, absolute).split(sep).join("/");
      if (entry.isSymbolicLink()) throw new Error(`PACKAGE_SYMLINK_FORBIDDEN:${path}`);
      if (entry.isDirectory()) await walk(absolute);
      else if (entry.isFile()) {
        const metadata = await lstat(absolute);
        if (metadata.nlink !== 1) throw new Error(`PACKAGE_HARDLINK_FORBIDDEN:${path}`);
        if (path !== MANIFEST) result.push(path);
      } else throw new Error(`PACKAGE_NONREGULAR_ENTRY_FORBIDDEN:${path}`);
    }
  }
  await walk(root);
  return result.sort((a, b) => a.localeCompare(b));
}

export async function buildManifest(root) {
  const lines = [];
  for (const path of await collectFiles(root)) lines.push(`${digest(await readFile(resolve(root, path)))}  ${path}`);
  return `${lines.join("\n")}\n`;
}

export async function verifyPackage(root) {
  const manifestBytes = await readFile(resolve(root, MANIFEST));
  const expected = new Map();
  for (const line of manifestBytes.toString("utf8").split("\n").filter(Boolean)) {
    const match = LINE.exec(line);
    if (!match) throw new Error(`MANIFEST_MALFORMED:${line.slice(0, 120)}`);
    const path = match[2];
    if (path === MANIFEST || path.startsWith("/") || path.includes("..") || path.includes("//") || expected.has(path)) throw new Error(`MANIFEST_PATH_INVALID:${path}`);
    expected.set(path, match[1]);
  }
  const actual = await collectFiles(root);
  const listed = [...expected.keys()].sort((a, b) => a.localeCompare(b));
  if (JSON.stringify(actual) !== JSON.stringify(listed)) {
    const missing = listed.filter((path) => !actual.includes(path));
    const unlisted = actual.filter((path) => !expected.has(path));
    throw new Error(`PACKAGE_FILE_SET_MISMATCH:missing=${missing.join(",")}:unlisted=${unlisted.join(",")}`);
  }
  for (const path of actual) {
    const bytes = await readFile(resolve(root, path));
    if (digest(bytes) !== expected.get(path)) throw new Error(`PACKAGE_DIGEST_MISMATCH:${path}`);
    if (path.endsWith(".json")) parseJsonStrict(bytes.toString("utf8"), path);
    if (/^(?:\.env|.*\.(?:pem|key|p12|mobileprovision)|id_(?:rsa|ed25519))$/iu.test(path.split("/").at(-1))) throw new Error(`PACKAGE_SECRET_FILE_FORBIDDEN:${path}`);
  }
  const packageJson = parseJsonStrict(await readFile(resolve(root, "package.json"), "utf8"), "package.json");
  if (packageJson.name !== "agng-sector10-computer-use-custody" || packageJson.version !== "1.0.5" || packageJson.engines?.node !== ">=22.13.0") throw new Error("PACKAGE_IDENTITY_MISMATCH");
  const host = parseJsonStrict(await readFile(resolve(root, "config/host-bound.v1.0.json"), "utf8"), "host config");
  validateConfigObject(host);
  if (host.packageStatus !== "CANDIDATE_NOT_ACTIVE" || host.runtimeMode !== "CANDIDATE" || host.allowActivation !== false || host.roots.some((root) => root.publicKeyPem !== undefined)) throw new Error("PACKAGE_FAIL_OPEN_AUTHORITY");
  const policy = parseJsonStrict(await readFile(resolve(root, "config/policy.v1.0.json"), "utf8"), "policy");
  if (policy.status !== "CANDIDATE_NOT_ACTIVE" || policy.writeForward !== true || policy.externalEffects?.authorizedBySector10 !== false) throw new Error("PACKAGE_POLICY_FAIL_OPEN");
  const required = [
    "AGENTS_READ_FIRST.md", "README.md", "docs/CONSTITUTION.md", "docs/RESEARCH_FINDINGS.md", "docs/INSTALL_MACOS.md", "docs/OPERATIONS.md", "docs/RECOVERY.md", "docs/SECURITY.md", "docs/VERIFICATION_AND_CUTOVER.md",
    "machine/aen-install-work-package.json", "machine/authenticated-a0-endpoint-successor.v1.0.4.json", "machine/single-designated-audit-contract.v1.0.5.json", "machine/installation-plan.json", "machine/owner-authorization-draft.json",
    "prompts/OWNER_IDENTICAL_SECTOR10_INSTALL_PROMPT.md", "prompts/C0_SOURCE_EXECUTION_SUPPLEMENT.md", "prompts/G0_OPERATIONS_SUPPLEMENT.md", "prompts/A0_INDEPENDENT_AUDIT_SUPPLEMENT.md",
    "src/activation.mjs", "src/broker.mjs", "src/canonical.mjs", "src/ceremony.mjs", "src/client.mjs", "src/cli.mjs", "src/config.mjs", "src/engine.mjs", "src/errors.mjs", "src/install.mjs", "src/journal.mjs", "src/signing.mjs",
    "scripts/build-focus-dry-run-fixture.mjs", "scripts/run-w6-host-proof.mjs", "scripts/schema-validator.mjs", "scripts/verify-package.mjs", "tests/activation-and-signing.test.mjs", "tests/single-designated-audit-write-forward-successor.test.mjs", "tests/ceremony.test.mjs", "tests/engine.test.mjs", "tests/journal-and-broker.test.mjs", "tests/w6-host-proof.test.mjs",
    "actuator/Package.swift", "actuator/Sources/AGNGActuator/AGNGActuatorMain.swift", "actuator/scripts/verify_contract.py"
  ];
  for (const path of required) if (!actual.includes(path)) throw new Error(`REQUIRED_COMPONENT_MISSING:${path}`);
  const operational = actual.filter((path) => path.startsWith("src/") || path.startsWith("scripts/") || path.startsWith("actuator/"));
  const forbidden = new RegExp(["csr" + "util", "d" + "trace", "pf" + "ctl", "TCC" + "\\.db", "aen" + "mesh\\s+owner\\s+approve", "net" + "lify\\s+deploy", "supa" + "base\\s+db", "child_process[^\\n]+shell\\s*:\\s*true", "\\be" + "val\\s*\\(", "\\bFunc" + "tion\\s*\\("].join("|"), "iu");
  for (const path of operational) {
    const text = await readFile(resolve(root, path), "utf8");
    if (forbidden.test(text)) throw new Error(`FORBIDDEN_EXECUTOR_PRESENT:${path}`);
  }
  const schemaFixtures = await validateAllSchemaFixtures(root);
  return {
    schemaVersion: "1.0",
    documentClass: "SECTOR10_PACKAGE_VERIFICATION",
    terminal: "SECTOR10_SPEC_VERIFIED_CANDIDATE_NOT_ACTIVE",
    protocol: host.protocol,
    fileCount: actual.length,
    manifestSha256: digest(manifestBytes),
    installationCodePresent: true,
    hostInstallCapabilityEstablished: false,
    macOSPrerequisitesEstablished: false,
    aenAdmissionEstablished: false,
    externalEffectsAuthorized: false,
    mediatedStatusEstablished: false,
    schemaFixtures
  };
}
