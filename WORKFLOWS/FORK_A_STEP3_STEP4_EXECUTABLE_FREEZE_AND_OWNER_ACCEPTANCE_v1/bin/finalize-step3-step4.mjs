#!/usr/bin/env node

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const packageRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function arg(name) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

function fail(message) {
  process.stderr.write(`STEP3_STEP4_FINALIZATION_FAIL: ${message}\n`);
  process.exit(1);
}

function sha256Bytes(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function sha256File(filePath) {
  return sha256Bytes(fs.readFileSync(filePath));
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  }
  return value;
}

function stableJson(value) {
  return JSON.stringify(canonical(value));
}

class StrictJsonParser {
  constructor(text, label) {
    this.text = text;
    this.label = label;
    this.i = 0;
  }

  error(message) {
    throw new Error(`${this.label}: ${message} at byte ${this.i}`);
  }

  whitespace() {
    while (/\s/.test(this.text[this.i] || "")) this.i += 1;
  }

  parse() {
    this.whitespace();
    const value = this.value();
    this.whitespace();
    if (this.i !== this.text.length) this.error("trailing content");
    return value;
  }

  value() {
    this.whitespace();
    const char = this.text[this.i];
    if (char === "{") return this.object();
    if (char === "[") return this.array();
    if (char === "\"") return this.string();
    if (char === "t" && this.text.slice(this.i, this.i + 4) === "true") { this.i += 4; return true; }
    if (char === "f" && this.text.slice(this.i, this.i + 5) === "false") { this.i += 5; return false; }
    if (char === "n" && this.text.slice(this.i, this.i + 4) === "null") { this.i += 4; return null; }
    return this.number();
  }

  object() {
    const result = {};
    const keys = new Set();
    this.i += 1;
    this.whitespace();
    if (this.text[this.i] === "}") { this.i += 1; return result; }
    while (true) {
      this.whitespace();
      if (this.text[this.i] !== "\"") this.error("object key must be a string");
      const key = this.string();
      if (keys.has(key)) this.error(`duplicate key ${JSON.stringify(key)}`);
      keys.add(key);
      this.whitespace();
      if (this.text[this.i] !== ":") this.error("missing colon");
      this.i += 1;
      result[key] = this.value();
      this.whitespace();
      if (this.text[this.i] === "}") { this.i += 1; return result; }
      if (this.text[this.i] !== ",") this.error("missing comma");
      this.i += 1;
    }
  }

  array() {
    const result = [];
    this.i += 1;
    this.whitespace();
    if (this.text[this.i] === "]") { this.i += 1; return result; }
    while (true) {
      result.push(this.value());
      this.whitespace();
      if (this.text[this.i] === "]") { this.i += 1; return result; }
      if (this.text[this.i] !== ",") this.error("missing comma");
      this.i += 1;
    }
  }

  string() {
    const start = this.i;
    this.i += 1;
    let escaped = false;
    while (this.i < this.text.length) {
      const char = this.text[this.i];
      if (!escaped && char === "\"") {
        this.i += 1;
        try { return JSON.parse(this.text.slice(start, this.i)); } catch { this.error("invalid string"); }
      }
      if (!escaped && char === "\\") escaped = true;
      else escaped = false;
      if (char.charCodeAt(0) < 0x20) this.error("unescaped control character");
      this.i += 1;
    }
    this.error("unterminated string");
  }

  number() {
    const match = this.text.slice(this.i).match(/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/);
    if (!match) this.error("invalid value");
    this.i += match[0].length;
    const value = Number(match[0]);
    if (!Number.isFinite(value)) this.error("non-finite number");
    return value;
  }
}

function parseStrictJsonFile(filePath) {
  return new StrictJsonParser(fs.readFileSync(filePath, "utf8"), filePath).parse();
}

function regularFile(filePath, label) {
  const stat = fs.lstatSync(filePath, { throwIfNoEntry: false });
  if (!stat || !stat.isFile() || stat.isSymbolicLink()) fail(`${label} is missing or not a regular file: ${filePath}`);
  return filePath;
}

function resolveInside(target, relativePath, label) {
  if (typeof relativePath !== "string" || !relativePath || path.isAbsolute(relativePath)) fail(`${label} must be a target-relative path`);
  const absolute = path.resolve(target, relativePath);
  const prefix = `${target}${path.sep}`;
  if (absolute !== target && !absolute.startsWith(prefix)) fail(`${label} escapes target root`);
  return regularFile(absolute, label);
}

function resolveReference(target, evidenceDirectory, reference, label) {
  if (typeof reference !== "string" || !reference) fail(`${label} must be a nonempty relative reference`);
  if (reference.startsWith("@evidence/")) return resolveInside(evidenceDirectory, reference.slice("@evidence/".length), label);
  return resolveInside(target, reference, label);
}

function git(target, args) {
  const result = spawnSync("git", args, { cwd: target, encoding: "utf8" });
  if (result.status !== 0) fail(`git ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  return result.stdout.trim();
}

function deepFind(root, predicate) {
  const seen = new Set();
  function visit(value) {
    if (predicate(value)) return value;
    if (!value || typeof value !== "object" || seen.has(value)) return undefined;
    seen.add(value);
    for (const child of Object.values(value)) {
      const found = visit(child);
      if (found !== undefined) return found;
    }
    return undefined;
  }
  return visit(root);
}

function findKey(root, names) {
  const nameSet = new Set(names);
  const seen = new Set();
  function visit(value) {
    if (!value || typeof value !== "object" || seen.has(value)) return undefined;
    seen.add(value);
    if (!Array.isArray(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (nameSet.has(key)) return { key, value: child };
      }
    }
    for (const child of Object.values(value)) {
      const found = visit(child);
      if (found) return found;
    }
    return undefined;
  }
  return visit(root);
}

function containsDeepEqual(root, wanted) {
  return deepFind(root, (value) => stableJson(value) === stableJson(wanted)) !== undefined;
}

const BECH32_CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function bech32Polymod(values) {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk ^= generators[i];
  }
  return chk >>> 0;
}

function encodeAgngAddress(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length !== 20) throw new Error("self-test address payload must be 20 bytes");
  let accumulator = 0;
  let bits = 0;
  const words = [];
  for (const byte of bytes) {
    accumulator = (accumulator << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      words.push((accumulator >>> bits) & 31);
    }
  }
  if (bits > 0) words.push((accumulator << (5 - bits)) & 31);
  const hrp = "agng";
  const hrpValues = [...hrp].map((char) => char.charCodeAt(0));
  const expanded = [...hrpValues.map((value) => value >>> 5), 0, ...hrpValues.map((value) => value & 31)];
  const polymod = bech32Polymod([...expanded, ...words, 0, 0, 0, 0, 0, 0]) ^ 1;
  const checksum = [];
  for (let index = 0; index < 6; index += 1) checksum.push((polymod >>> (5 * (5 - index))) & 31);
  return `${hrp}1${[...words, ...checksum].map((word) => BECH32_CHARSET[word]).join("")}`;
}

function decodeAgngAddress(address) {
  if (typeof address !== "string" || address !== address.toLowerCase() || !address.startsWith("agng1")) fail(`invalid lowercase agng Bech32 address: ${address}`);
  const separator = address.lastIndexOf("1");
  if (separator < 1 || separator + 7 > address.length) fail(`invalid Bech32 separator/checksum: ${address}`);
  const hrp = address.slice(0, separator);
  if (hrp !== "agng") fail(`wrong Bech32 HRP: ${address}`);
  const data = [...address.slice(separator + 1)].map((char) => {
    const index = BECH32_CHARSET.indexOf(char);
    if (index < 0) fail(`invalid Bech32 character: ${address}`);
    return index;
  });
  const hrpValues = [...hrp].map((char) => char.charCodeAt(0));
  const expanded = [...hrpValues.map((value) => value >>> 5), 0, ...hrpValues.map((value) => value & 31)];
  if (bech32Polymod([...expanded, ...data]) !== 1) fail(`invalid Bech32 checksum: ${address}`);
  const words = data.slice(0, -6);
  let accumulator = 0;
  let bits = 0;
  const bytes = [];
  for (const word of words) {
    accumulator = (accumulator << 5) | word;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((accumulator >>> bits) & 0xff);
    }
  }
  if (bits >= 5 || ((accumulator << (8 - bits)) & 0xff) !== 0) fail(`noncanonical Bech32 padding: ${address}`);
  if (bytes.length !== 20) fail(`address does not decode to 20 bytes: ${address}`);
  const payload = Buffer.from(bytes);
  if (payload.toString("hex").toUpperCase() === "4775CCF1CBC149F76D9386B5FCFC4C29D819201E") fail("D1A consensus identity cannot be used as a bank account address");
  return payload;
}

function validateStep1(step1) {
  const profile = findKey(step1, ["profile"]);
  const chain = findKey(step1, ["chain_id", "chainId"]);
  const hrp = findKey(step1, ["account_bech32_hrp", "accountBech32Hrp"]);
  if (!profile || profile.value !== "AGNG_AEN_VALUE_V1") fail("Step 1 profile mismatch");
  if (!chain || chain.value !== "agng-aen-value-1") fail("Step 1 chain ID mismatch");
  if (!hrp || hrp.value !== "agng") fail("Step 1 HRP mismatch");
  const bound = findKey(step1, ["publicAddressesBound"]);
  const required = findKey(step1, ["ownerStep1BindingRequired"]);
  if (!bound || bound.value !== true || !required || required.value !== false) fail("Step 1 public binding is not complete");
  if (deepFind(step1, (value) => value === "c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039") === undefined) fail("Step 1 does not bind the exact Step 2 result SHA-256");
  const allocations = deepFind(step1, (value) => Array.isArray(value) && value.length === 7 && value.every((row) => row && typeof row === "object" && ("accountAddress" in row || "account_address" in row)));
  if (!allocations) fail("Step 1 does not contain one seven-row public allocation array");
  const expected = new Map([
    ["FOUNDER_ORIGINATOR_ALLOCATION", ["100000000000000000000000", null]],
    ["GENESIS_VALIDATOR_BOOTSTRAP_STAKE", ["100000000000000000000000", null]],
    ["PROTOCOL_TREASURY_ALLOCATION", ["200000000000000000000000", "protocol_treasury"]],
    ["COMMUNITY_ECOSYSTEM_ALLOCATION", ["200000000000000000000000", "community_pool"]],
    ["FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION", ["150000000000000000000000", null]],
    ["DEVELOPER_CONTRIBUTOR_ALLOCATION", ["100000000000000000000000", null]],
    ["DEVNET_LIQUIDITY_FIXTURE", ["150000000000000000000000", null]]
  ]);
  const addresses = new Set();
  let sum = 0n;
  for (const row of allocations) {
    const allocationClass = row.allocationClass ?? row.allocation_class;
    const amount = String(row.amountBaseUnits ?? row.amount_base_units ?? "");
    const moduleAccount = row.moduleAccount ?? row.module_account ?? null;
    const address = row.accountAddress ?? row.account_address;
    const expectedRow = expected.get(allocationClass);
    if (!expectedRow) fail(`unexpected Step 1 allocation class: ${allocationClass}`);
    if (amount !== expectedRow[0] || moduleAccount !== expectedRow[1]) fail(`Step 1 allocation mismatch: ${allocationClass}`);
    decodeAgngAddress(address);
    if (addresses.has(address)) fail(`duplicate Step 1 account address: ${address}`);
    addresses.add(address);
    sum += BigInt(amount);
    expected.delete(allocationClass);
  }
  if (expected.size !== 0 || sum !== 1000000000000000000000000n) fail("Step 1 allocation set or total supply mismatch");
}

function atomicJson(filePath, value) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o755 });
  const temp = `${filePath}.tmp-${process.pid}`;
  fs.writeFileSync(temp, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o644, flag: "wx" });
  parseStrictJsonFile(temp);
  fs.renameSync(temp, filePath);
  return sha256File(filePath);
}

function writeSidecar(filePath, digest) {
  const sidecar = `${filePath}.sha256`;
  fs.writeFileSync(sidecar, `${digest}  ${path.basename(filePath)}\n`, { mode: 0o644 });
}

if (process.argv.includes("--self-test")) {
  const parsed = new StrictJsonParser('{"a":1,"b":[true,false,null,"\\u0061"]}', "self-test").parse();
  if (parsed.a !== 1 || parsed.b[3] !== "a") throw new Error("strict JSON parser self-test failed");
  let duplicateRejected = false;
  try { new StrictJsonParser('{"a":1,"a":2}', "duplicate-self-test").parse(); } catch { duplicateRejected = true; }
  if (!duplicateRejected) throw new Error("duplicate-key rejection self-test failed");
  const nested = { outer: { profile: "AGNG_AEN_VALUE_V1" } };
  if (findKey(nested, ["profile"])?.value !== "AGNG_AEN_VALUE_V1") throw new Error("nested-key lookup self-test failed");
  const payload = Buffer.from([...Array(20).keys()]);
  const address = encodeAgngAddress(payload);
  if (!decodeAgngAddress(address).equals(payload)) throw new Error("Bech32 round-trip self-test failed");
  process.stdout.write("FINALIZER_SELF_TEST_PASS\n");
  process.exit(0);
}

const targetInput = arg("--target");
const evidenceInput = arg("--evidence");
const outputInput = arg("--output");
if (!targetInput || !evidenceInput || !outputInput) fail("usage: finalize-step3-step4.mjs --target <repo> --evidence <index.json> --output <directory>");
const target = path.resolve(targetInput);
const output = path.resolve(outputInput);
if (!fs.statSync(target, { throwIfNoEntry: false })?.isDirectory()) fail(`target repository missing: ${target}`);
const evidencePath = regularFile(path.resolve(evidenceInput), "Step 3 evidence index");
const evidenceDirectory = path.dirname(evidencePath);
const evidence = parseStrictJsonFile(evidencePath);

if (evidence.schemaVersion !== "1.0.0" || evidence.documentClass !== "FORK_A_STEP3_EVIDENCE_INDEX") fail("wrong evidence index class/version");
const fixed = evidence.fixedIdentity || {};
const exactFixed = {
  profile: "AGNG_AEN_VALUE_V1",
  chainId: "agng-aen-value-1",
  accountBech32Hrp: "agng",
  baseDenom: "aagng",
  displayExponent: 18,
  totalSupplyBaseUnits: "1000000000000000000000000",
  allocationCount: 7
};
for (const [key, value] of Object.entries(exactFixed)) if (fixed[key] !== value) fail(`fixed identity mismatch: ${key}`);
const greenNames = [
  "Step1_public_bindings_verified",
  "separate_value_runtime_loader_implemented_and_wired",
  "D1A_remains_disjoint",
  "canonical_app_state_and_full_genesis_sealed",
  "hermetic_value_profile_test_suite_green",
  "source_tree_toolchain_and_artifact_provenance_sealed",
  "zero_secret_runtime_or_chain_effect"
];
if (Object.keys(evidence.greenPredicates || {}).sort().join("\n") !== [...greenNames].sort().join("\n")) fail("Step 3 green predicate set is incomplete or contains unadmitted predicates");
for (const name of greenNames) if (evidence.greenPredicates?.[name] !== true) fail(`Step 3 predicate is not green: ${name}`);
const semanticNames = ["sevenPublicAllocations", "aagngExponent18", "fixedSupply", "requiredModuleAccounts", "typedTransactionPolicy", "d1aValueProfileSeparation", "fullRequiredSuiteGreen", "privateMaterialFieldCount"];
if (Object.keys(evidence.semanticConfirmation || {}).sort().join("\n") !== [...semanticNames].sort().join("\n")) fail("semantic confirmation set is incomplete or contains unadmitted predicates");
for (const [key, value] of Object.entries(evidence.semanticConfirmation || {})) {
  if (key === "privateMaterialFieldCount") { if (value !== 0) fail("private material field count is not zero"); }
  else if (value !== true) fail(`semantic confirmation is not true: ${key}`);
}
if (Object.keys(evidence.routing || {}).sort().join("\n") !== ["c0Destination", "cur0Destination", "g0Destination"].sort().join("\n") || Object.values(evidence.routing || {}).some((value) => typeof value !== "string" || value.length === 0)) fail("C0/G0/CUR0 routing is incomplete");

const officialGoHashes = {
  "darwin-arm64-tar": "fa2c88bbcf64bd3b2aef355f026cfec6d3a4a01c132f999c8f8c964eb767164f",
  "darwin-amd64-tar": "00a2e743b82bccec03c51c4b0f7e46d5fec52184075fd6c5183c3bb39ae9fb00",
  "linux-amd64-tar": "234828b7a89e0e303d2556310ee549fbcf253d28de937bac3da13d6294262ac1",
  "linux-arm64-tar": "8b5884aef89600aef5b0b051fb971f11f49bb996521e911f30f02a66884f7bd2"
};
if (evidence.toolchain?.goVersion !== "go1.25.12" || evidence.toolchain?.reproducibleBuildsEqual !== true) fail("toolchain version or reproducible build equality failed");
if (officialGoHashes[evidence.toolchain.hostDistributionKey] !== evidence.toolchain.goDistributionSha256) fail("Go distribution SHA-256 does not match official Go 1.25.12 hash");
if (!/^[0-9a-f]{40,64}$/.test(evidence.source?.commitOid || "") || !/^[0-9a-f]{40,64}$/.test(evidence.source?.treeOid || "")) fail("source commit/tree OID invalid");
if (evidence.source.dirty !== false || evidence.source.scopedPatchSha256OrNone !== null) fail("Step 3 finalization requires a clean isolated local freeze commit");
if (git(target, ["status", "--porcelain=v1", "--untracked-files=all"]) !== "") fail("target freeze worktree is not clean");
if (git(target, ["rev-parse", "HEAD"]) !== evidence.source.commitOid || git(target, ["rev-parse", "HEAD^{tree}"]) !== evidence.source.treeOid) fail("actual Git commit/tree does not equal evidence source identity");

const expectedPathNames = [
  "step1Binding", "step2Result", "rawBoundAppState", "parserCanonicalAppState", "fullCometGenesis", "executableCandidate",
  "sourceProvenance", "toolchainModuleLock", "artifactBinaryManifest", "hermeticTestEvidence", "independentAudit",
  "runtimeImplementationReceipt", "runtimeBindingEvidence", "d1aDisjointEvidence", "transactionPolicy", "loopbackRuntimeProof", "reFreezeReceipt"
];
if (Object.keys(evidence.paths || {}).sort().join("\n") !== [...expectedPathNames].sort().join("\n")) fail("evidence path set is incomplete or contains unadmitted members");
const files = {};
for (const [name, reference] of Object.entries(evidence.paths || {})) files[name] = resolveReference(target, evidenceDirectory, reference, `evidence path ${name}`);
const step1 = parseStrictJsonFile(files.step1Binding);
validateStep1(step1);
if (sha256File(files.step2Result) !== "c47c0850febc10583c41bc7a0b0382762211669ace0d182946a103c7cddaf039") fail("Step 2 result SHA-256 mismatch");
parseStrictJsonFile(files.step2Result);
const rawAppState = parseStrictJsonFile(files.rawBoundAppState);
const canonicalAppDocument = parseStrictJsonFile(files.parserCanonicalAppState);
const canonicalAppState = canonicalAppDocument.app_state ?? canonicalAppDocument;
const genesis = parseStrictJsonFile(files.fullCometGenesis);
if ((genesis.chain_id ?? genesis.chainId) !== "agng-aen-value-1") fail("full genesis chain_id mismatch");
const genesisHeight = String(genesis.initial_height ?? genesis.initialHeight ?? "");
if (genesisHeight !== evidence.candidateIdentity?.initialHeight || !/^[1-9][0-9]*$/.test(genesisHeight)) fail("full genesis initial_height mismatch or nonpositive");
if (!genesis.app_state || stableJson(genesis.app_state) !== stableJson(canonicalAppState)) fail("full genesis app_state does not equal parser-canonical app state");
if (!containsDeepEqual(genesis.validators || [], evidence.candidateIdentity.validatorPublicIdentity)) fail("validator public identity not found exactly in full genesis validators");
if (stableJson(genesis.consensus_params ?? genesis.consensusParams) !== stableJson(evidence.candidateIdentity.consensusParameters)) fail("consensus parameters do not match full genesis");
if (!rawAppState || typeof rawAppState !== "object") fail("raw bound app state is not a JSON object");

const publicEvidenceFiles = Object.values(files);
const forbiddenSecretPatterns = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bxprv[0-9A-Za-z]+/,
  /"(?:mnemonic|seedPhrase|seed_phrase|privateKey|private_key|priv_key|keystorePassword|recoveryPhrase)"\s*:/,
  /\bSUPABASE_(?:SERVICE_ROLE_KEY|SECRET_KEY)\s*=/,
  /\bNETLIFY_AUTH_TOKEN\s*=/
];
for (const filePath of publicEvidenceFiles) {
  const bytes = fs.readFileSync(filePath);
  if (bytes.length > 32 * 1024 * 1024) continue;
  const text = bytes.toString("utf8");
  for (const pattern of forbiddenSecretPatterns) if (pattern.test(text)) fail(`secret-like material detected in public evidence: ${filePath}`);
}

const digests = Object.fromEntries(Object.entries(files).map(([name, filePath]) => [name, sha256File(filePath)]));

function typedEvidence(name, documentClass, status) {
  const value = parseStrictJsonFile(files[name]);
  if (value.documentClass !== documentClass || value.status !== status) fail(`${name} class/status is not green`);
  return value;
}

function requireExact(value, expected, label) {
  for (const [key, wanted] of Object.entries(expected)) {
    if (stableJson(value?.[key]) !== stableJson(wanted)) fail(`${label}.${key} mismatch`);
  }
}

const sourceProvenance = typedEvidence("sourceProvenance", "FORK_A_SOURCE_PROVENANCE", "SOURCE_PROVENANCE_GREEN");
requireExact(sourceProvenance, {
  commitOid: evidence.source.commitOid,
  treeOid: evidence.source.treeOid,
  workingTreeClean: true,
  authorizedPathsOnly: true,
  localFreezeCommitNotPushed: true
}, "sourceProvenance");
if (!Array.isArray(sourceProvenance.changedPaths) || sourceProvenance.changedPaths.length === 0) fail("source provenance has no changed-path inventory");

const runtimeImplementation = typedEvidence("runtimeImplementationReceipt", "FORK_A_VALUE_RUNTIME_IMPLEMENTATION_RECEIPT", "VALUE_RUNTIME_IMPLEMENTATION_GREEN");
requireExact(runtimeImplementation, { runtimeWired: true, durableBankBalances: true, accountSequencing: true, moduleAccountCustody: true, atomicCommitRestart: true, typedReadbacks: true, d1aAccepts: false }, "runtimeImplementationReceipt");
const runtimeBinding = typedEvidence("runtimeBindingEvidence", "FORK_A_VALUE_RUNTIME_BINDING_EVIDENCE", "VALUE_RUNTIME_BINDING_GREEN");
requireExact(runtimeBinding, { profileChainExact: true, loopbackOnly: true, publicRpc: false, d1aFallback: false, unknownMismatchFailsClosed: true }, "runtimeBindingEvidence");
const d1aEvidence = typedEvidence("d1aDisjointEvidence", "FORK_A_D1A_DISJOINT_EVIDENCE", "D1A_DISJOINT_GREEN");
requireExact(d1aEvidence, { d1aBehaviorUnchanged: true, d1aChainId: "agng-aen-devnet-1", valueChainId: "agng-aen-value-1", bothMismatchDirectionsTested: true }, "d1aDisjointEvidence");
const transactionPolicy = typedEvidence("transactionPolicy", "FORK_A_VALUE_TRANSACTION_POLICY", "VALUE_TRANSACTION_POLICY_GREEN");
requireExact(transactionPolicy, { baseDenom: "aagng", acceptedMessages: ["SIGNED_AAGNG_TRANSFER"], signatureChecks: true, sequenceReplayProtection: true, overflowChecks: true, defaultRejectUnknown: true, postGenesisMint: false, burn: false }, "transactionPolicy");
if (typeof transactionPolicy.feePolicy !== "string" || transactionPolicy.feePolicy.length === 0) fail("transaction fee policy is absent");

const testEvidence = typedEvidence("hermeticTestEvidence", "FORK_A_HERMETIC_TEST_EVIDENCE", "HERMETIC_TEST_SUITE_GREEN");
requireExact(testEvidence, { fullSuiteExitCode: 0, valueSuiteExitCode: 0, stableExternalTmpDependencyCount: 0, blanketSkipCount: 0 }, "hermeticTestEvidence");
if (!/^[0-9a-f]{64}$/.test(testEvidence.testInventorySha256 || "") || !Array.isArray(testEvidence.commands) || testEvidence.commands.length < 2 || testEvidence.commands.some((command) => command.exitCode !== 0 || !/^[0-9a-f]{64}$/.test(command.outputSha256 || ""))) fail("hermetic test command inventory is incomplete or non-green");

const loopbackProof = typedEvidence("loopbackRuntimeProof", "FORK_A_LOOPBACK_RUNTIME_PROOF", "LOOPBACK_RUNTIME_GREEN");
requireExact(loopbackProof, { allowedTransferCommitted: true, invalidSignatureRejected: true, staleSequenceRejected: true, overflowRejected: true, unknownMessageRejected: true, restartStatePreserved: true, totalSupplyPreserved: true, moduleBalancesPreserved: true, noMutationOnRejected: true, authoritativeReadback: true, publicRpc: false }, "loopbackRuntimeProof");
if (!Number.isInteger(loopbackProof.finalizedHeight) || loopbackProof.finalizedHeight < 2) fail("loopback proof has no finalized chain progress");
for (const key of ["startReadbackSha256", "restartReadbackSha256", "transactionEvidenceSha256"]) if (!/^[0-9a-f]{64}$/.test(loopbackProof[key] || "")) fail(`loopback proof ${key} invalid`);

const artifactManifest = typedEvidence("artifactBinaryManifest", "FORK_A_ARTIFACT_BINARY_MANIFEST", "ARTIFACT_BINARY_MANIFEST_GREEN");
if (artifactManifest.reproducibleBuildsEqual !== true || !Array.isArray(artifactManifest.binaries) || artifactManifest.binaries.length === 0) fail("artifact manifest has no reproducible binary set");
for (const [index, binary] of artifactManifest.binaries.entries()) {
  const binaryPath = resolveReference(target, evidenceDirectory, binary.path, `artifact binary ${index}`);
  const stat = fs.statSync(binaryPath);
  if (stat.size !== binary.bytes || sha256File(binaryPath) !== binary.sha256 || !/^[0-9a-f]{64}$/.test(binary.goVersionInfoSha256 || "")) fail(`artifact binary ${index} bytes/provenance mismatch`);
}

const reFreeze = typedEvidence("reFreezeReceipt", "FORK_A_STEP3_REFREEZE_RECEIPT", "STEP3_REFREEZE_GREEN");
requireExact(reFreeze, { rawBoundAppStateSha256: digests.rawBoundAppState, parserCanonicalAppStateSha256: digests.parserCanonicalAppState, fullCometGenesisSha256: digests.fullCometGenesis, executableCandidateSha256: digests.executableCandidate }, "reFreezeReceipt");
const independentAudit = typedEvidence("independentAudit", "FORK_A_STEP3_INDEPENDENT_AUDIT", "INDEPENDENT_AUDIT_GREEN");
requireExact(independentAudit, { mismatchCount: 0, secretCount: 0, testsRerun: true, reproducibleBuildRechecked: true, genesisRechecked: true, loopbackRechecked: true }, "independentAudit");
if (typeof independentAudit.auditorExecutionId !== "string" || typeof independentAudit.implementationExecutionId !== "string" || independentAudit.auditorExecutionId === independentAudit.implementationExecutionId) fail("independent audit execution identity is absent or not independent");

const step3 = {
  schemaVersion: "1.0.0",
  documentClass: "FORK_A_STEP3_EXECUTABLE_FREEZE_RESULT",
  status: "STEP3_EXECUTABLE_FREEZE_GREEN",
  fixedIdentity: exactFixed,
  greenPredicates: evidence.greenPredicates,
  candidateIdentity: {
    profile: "AGNG_AEN_VALUE_V1",
    chain: "agng-aen-value-1",
    initialHeight: evidence.candidateIdentity.initialHeight,
    validatorPublicIdentity: evidence.candidateIdentity.validatorPublicIdentity,
    consensusParameters: evidence.candidateIdentity.consensusParameters
  },
  digestSet: {
    executableCandidateDigest: digests.executableCandidate,
    fullCometGenesisSha256: digests.fullCometGenesis,
    rawBoundAppStateSha256: digests.rawBoundAppState,
    parserCanonicalAppStateSha256: digests.parserCanonicalAppState,
    toolchainModuleLockSha256: digests.toolchainModuleLock,
    artifactBinaryManifestSha256: digests.artifactBinaryManifest,
    hermeticTestEvidenceSha256: digests.hermeticTestEvidence,
    independentAuditSha256: digests.independentAudit,
    sourceProvenanceSha256: digests.sourceProvenance,
    runtimeBindingEvidenceSha256: digests.runtimeBindingEvidence,
    d1aDisjointEvidenceSha256: digests.d1aDisjointEvidence,
    transactionPolicySha256: digests.transactionPolicy,
    loopbackRuntimeProofSha256: digests.loopbackRuntimeProof
  },
  lineage: {
    step1BindingDigest: digests.step1Binding,
    step2ResultDigest: digests.step2Result,
    runtimeProfileImplementationReceiptDigest: digests.runtimeImplementationReceipt,
    reFreezeReceiptDigest: digests.reFreezeReceipt
  },
  source: evidence.source,
  toolchain: evidence.toolchain,
  semanticConfirmation: evidence.semanticConfirmation,
  privateMaterialFieldCount: 0
};

fs.mkdirSync(output, { recursive: true, mode: 0o755 });
const step3Path = path.join(output, "FORK_A_STEP3_EXECUTABLE_FREEZE_RESULT.v1.json");
const step3Sha = atomicJson(step3Path, step3);
writeSidecar(step3Path, step3Sha);

const authorizationPath = regularFile(path.join(packageRoot, "OWNER_DIRECT_EXECUTION_AUTHORIZATION_FORK_A_STEPS3_4.v1.md"), "Owner authorization");
const authorizationSha = sha256File(authorizationPath);
const timestamp = new Date().toISOString();
const acceptanceId = `fork-a-step4-${sha256Bytes(`${digests.executableCandidate}\n${digests.step1Binding}\nAGNG_AEN_VALUE_V1`).slice(0, 32)}`;
const step4Body = {
  schemaVersion: "1.0.0",
  documentClass: "OWNER_FORK_A_STEP4_DETACHED_EXACT_EXECUTABLE_FREEZE_ACCEPTANCE",
  status: "ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY",
  decision: "ACCEPT_EXACT_EXECUTABLE_VALUE_PROFILE_FREEZE_ONLY",
  owner: "Edgar de la Cruz",
  candidateIdentity: step3.candidateIdentity,
  digestSet: step3.digestSet,
  lineage: step3.lineage,
  semanticConfirmation: {
    sevenPublicAllocations: true,
    aagngExponent18: true,
    fixedSupply: true,
    requiredModuleAccounts: true,
    typedTransactionPolicy: true,
    d1aValueProfileSeparation: true
  },
  supersession: "The old prepare-only acceptance c791ee7d… / ef11d419… is explicitly superseded for executable use and is not silently reused.",
  nonEffectBoundary: {
    install: false,
    start: false,
    sign: false,
    broadcast: false,
    cutover: false,
    publicRpc: false,
    funding: false
  },
  ownerIdentityAndTime: {
    ownerIdentity: "Edgar de la Cruz",
    directOwnerChannel: "DIRECT_OWNER_AUTHORIZATION_PACKAGE_AND_AUTHENTICATED_LOCAL_AI_SESSION",
    timestamp,
    immutableAcceptanceId: acceptanceId,
    candidateMode: "IMMUTABLE_FREEZE"
  },
  routing: {
    ...evidence.routing,
    deliveryIsAcceptance: false
  },
  affirmation: "I verified the exact listed bytes and accept only this immutable executable value-profile freeze. This acceptance creates no runtime, credential, signer, deployment, broadcast, installation, or cutover authority. Any changed digest requires a new Step-4 acceptance."
};
const canonicalAcceptanceBodySha256 = sha256Bytes(stableJson(step4Body));
const token = sha256Bytes(`${authorizationSha}\n${canonicalAcceptanceBodySha256}\n${digests.executableCandidate}`);
const step4 = {
  ...step4Body,
  ownerSignatureOrAcceptanceToken: {
    scheme: "DIRECT_OWNER_CHANNEL_CANONICAL_SHA256_ATTESTATION_V1",
    token,
    authorizationSha256: authorizationSha,
    canonicalAcceptanceBodySha256
  }
};
const step4Path = path.join(output, "OWNER_FORK_A_STEP4_ACCEPT_EXACT_EXECUTABLE_FREEZE.v1.json");
const step4Sha = atomicJson(step4Path, step4);
writeSidecar(step4Path, step4Sha);

const step5 = {
  schemaVersion: "1.0.0",
  documentClass: "FORK_A_STEP5_READINESS_AND_AUTHORIZATION_HANDOFF",
  status: "STEP5_READINESS_PACKET_CREATED_NOT_AUTHORIZED_FOR_LIVE_EFFECT",
  step3ResultSha256: step3Sha,
  step4AcceptanceSha256: step4Sha,
  acceptedExecutableCandidateDigest: digests.executableCandidate,
  liveEffectAuthorized: false,
  separateStep5OwnerGoRequired: true,
  criticalPath: [
    "ACCEPTED_EXECUTABLE_VALUE_LEDGER",
    "SEPARATELY_AUTHORIZED_LOCAL_OR_STAGED_CUTOVER",
    "AUTHENTICATED_SERVER_SIDE_LEDGER_ADAPTER",
    "SUPABASE_RLS_PROTECTED_INTENT_AND_PROJECTION",
    "PRIVATE_IDEMPOTENT_LEDGER_BRIDGE_WORKER",
    "NETLIFY_HOSTED_CLIENT_AND_SERVER_FUNCTION_BOUNDARY",
    "PUBLIC_APPLICATION_AUTHORITATIVE_LEDGER_READBACK"
  ],
  securityBoundary: {
    browserChainSignerCount: 0,
    browserValidatorKeyCount: 0,
    browserSupabaseSecretOrServiceRoleKeyCount: 0,
    browserNetlifySecretCount: 0,
    supabaseIsLedgerOfRecord: false,
    netlifyIsValidatorOrSigner: false,
    ledgerCommitRequiresAuthoritativeChainReadback: true
  },
  nextActions: [
    "DISCOVER_CURRENT_LOCAL_APP_SUPABASE_NETLIFY_AND_LEDGER_BRIDGE_STATE",
    "IMPLEMENT_ALL_REVERSIBLE_NON_EFFECT_STEP5_COMPONENTS",
    "RUN_LOCAL_AND_STAGING_SECURITY_TESTS",
    "CREATE_EXACT_STEP5_CUTOVER_PLAN_DIGEST_AND_ROLLBACK_PLAN",
    "CREATE_ONE_SEPARATE_OWNER_STEP5_GO_RECORD",
    "DO_NOT_INSTALL_START_SIGN_BROADCAST_CUTOVER_ENABLE_PUBLIC_RPC_OR_FUND_BEFORE_STEP5_GO"
  ]
};
const step5Path = path.join(output, "FORK_A_STEP5_READINESS_AND_AUTHORIZATION_HANDOFF.v1.json");
const step5Sha = atomicJson(step5Path, step5);
writeSidecar(step5Path, step5Sha);

const summary = {
  status: "STEP3_GREEN_AND_STEP4_EXACT_ACCEPTANCE_COMMITTED",
  generatedAtUtc: timestamp,
  step3ResultPath: step3Path,
  step3ResultSha256: step3Sha,
  step4AcceptancePath: step4Path,
  step4AcceptanceSha256: step4Sha,
  step5HandoffPath: step5Path,
  step5HandoffSha256: step5Sha,
  executableCandidateDigest: digests.executableCandidate,
  privateMaterialFieldCount: 0,
  step5LiveEffectAuthorized: false
};
const summaryPath = path.join(output, "FORK_A_STEP3_STEP4_FINALIZATION_SUMMARY.v1.json");
const summarySha = atomicJson(summaryPath, summary);
writeSidecar(summaryPath, summarySha);
process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
