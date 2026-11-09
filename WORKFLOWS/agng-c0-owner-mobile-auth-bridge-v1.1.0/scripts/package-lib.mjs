import { createHash } from "node:crypto";
import { lstat, readFile, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { parseStrictJson } from "../src/security.mjs";

const MANIFEST = "MANIFEST.sha256";
const LINE_RE = /^([0-9a-f]{64})  ([A-Za-z0-9._/-]+)$/;

export async function collectPackageFiles(root, options = {}) {
  const ignored = new Set(options.allowedUnlisted || []);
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
        if (rel !== MANIFEST && !ignored.has(rel)) files.push(rel);
      } else throw new Error(`PACKAGE_NONREGULAR_ENTRY_FORBIDDEN:${rel}`);
    }
  }
  await walk(root);
  return files.sort((a, b) => a.localeCompare(b));
}

export async function buildManifest(root) {
  const lines = [];
  for (const path of await collectPackageFiles(root)) {
    const bytes = await readFile(resolve(root, path));
    lines.push(`${digest(bytes)}  ${path}`);
  }
  return `${lines.join("\n")}\n`;
}

export async function verifyPackage(root, options = {}) {
  const manifestPath = resolve(root, MANIFEST);
  const manifestBytes = await readFile(manifestPath);
  const lines = manifestBytes.toString("utf8").split("\n").filter(Boolean);
  const listed = new Map();
  for (const line of lines) {
    const match = LINE_RE.exec(line);
    if (!match) throw new Error(`MANIFEST_MALFORMED_LINE:${line.slice(0, 100)}`);
    const path = match[2];
    if (path.startsWith("/") || path.includes("..") || path.includes("//") || path === MANIFEST) throw new Error(`MANIFEST_UNSAFE_PATH:${path}`);
    if (listed.has(path)) throw new Error(`MANIFEST_DUPLICATE_PATH:${path}`);
    listed.set(path, match[1]);
  }
  const actual = await collectPackageFiles(root, options);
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
  if (packageJson.name !== "agng-c0-owner-mobile-auth-bridge" || packageJson.version !== "1.1.0" || packageJson.engines?.node !== ">=22.13.0") throw new Error("PACKAGE_IDENTITY_MISMATCH");
  const host = parseStrictJson(await readFile(resolve(root, "config/host-bound.v1.1.json"), "utf8"), "host configuration");
  const policy = parseStrictJson(await readFile(resolve(root, "config/policy.v1.1.json"), "utf8"), "policy configuration");
  if (host.status !== "DRAFT_NOT_YET_OWNER_SEALED" || policy.mobilePredicateMintsE4 !== false || policy.mobilePredicateTransfersCustody !== false || policy.a1IsRoot !== false) throw new Error("PACKAGE_AUTHORITY_FLAGS_INVALID");
  const operational = actual.filter((path) => path.startsWith("src/") || path === "scripts/forced-command.sh");
  const forbidden = /\b(?:aenmesh\s+owner\s+approve|netlify\s+deploy|ntl\s+deploy|cosmos\s+(?:sign|broadcast)|supabase\s+(?:db\s+push|migration\s+up))\b/i;
  for (const path of operational) if (forbidden.test((await readFile(resolve(root, path), "utf8")))) throw new Error(`FORBIDDEN_EFFECT_EXECUTOR_PRESENT:${path}`);
  return {
    schemaVersion: "1.1",
    documentClass: "C0_OWNER_MOBILE_PACKAGE_VERIFICATION",
    state: "PACKAGE_VERIFIED_CANDIDATE_NOT_ACTIVE",
    fileCount: actual.length,
    manifestSha256: digest(manifestBytes),
    externalEffectsAuthorized: false,
  };
}

export function digest(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}
