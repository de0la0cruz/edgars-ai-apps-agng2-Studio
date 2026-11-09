import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SHA256 = /^[0-9a-f]{64}$/;
export const AGNG_ADDRESS = /^agng1[023456789acdefghjklmnpqrstuvwxyz]{38}$/;
export const REQUIRED_ROLES = [
  "FOUNDER_ORIGINATOR_ALLOCATION",
  "GENESIS_VALIDATOR_BOOTSTRAP_STAKE",
  "FUTURE_VALIDATOR_AND_SECURITY_ALLOCATION",
  "DEVELOPER_CONTRIBUTOR_ALLOCATION",
  "DEVNET_LIQUIDITY_FIXTURE"
];
export const V2_ARCHIVE_SHA256 = "6b532b61e60e9eb79b79412f24666e215480ffc22d5d87e0525ee554e9d83ade";
export const V2_MANIFEST_SHA256 = "e6239562fc576701db023c729332f0eca8472e47109c0c7982ad979c2c356709";

export function fail(message, prefix = "POST_DEPLOYMENT_CUSTODY_FAIL") {
  process.stderr.write(`${prefix}: ${message}\n`);
  process.exit(1);
}

export function sha256(bytes) { return crypto.createHash("sha256").update(bytes).digest("hex"); }
export function shaFile(file) { return sha256(fs.readFileSync(file)); }
export function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object") return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonical(value[key])]));
  return value;
}
export function stable(value) { return JSON.stringify(canonical(value)); }
export function challengeBytes(challenge) { return Buffer.from(`AGNG_POST_DEPLOYMENT_SOFTWARE_CUSTODY_CHALLENGE_V3\n${stable(challenge)}\n`); }

class Parser {
  constructor(text, label) { this.text = text; this.label = label; this.index = 0; }
  error(message) { throw new Error(`${this.label}: ${message} at byte ${this.index}`); }
  ws() { while (/\s/.test(this.text[this.index] || "")) this.index += 1; }
  parse() { this.ws(); const value = this.value(); this.ws(); if (this.index !== this.text.length) this.error("trailing content"); return value; }
  value() {
    this.ws(); const char = this.text[this.index];
    if (char === "{") return this.object();
    if (char === "[") return this.array();
    if (char === '"') return this.string();
    for (const [word, value] of [["true", true], ["false", false], ["null", null]]) {
      if (this.text.slice(this.index, this.index + word.length) === word) { this.index += word.length; return value; }
    }
    const match = this.text.slice(this.index).match(/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (!match) this.error("invalid value"); this.index += match[0].length; return Number(match[0]);
  }
  string() {
    const start = this.index++; let escaped = false;
    while (this.index < this.text.length) {
      const char = this.text[this.index];
      if (!escaped && char === '"') { this.index += 1; return JSON.parse(this.text.slice(start, this.index)); }
      escaped = !escaped && char === "\\";
      if (char.charCodeAt(0) < 32) this.error("control character");
      this.index += 1;
    }
    this.error("unterminated string");
  }
  object() {
    const result = {}; const keys = new Set(); this.index += 1; this.ws();
    if (this.text[this.index] === "}") { this.index += 1; return result; }
    while (true) {
      this.ws(); if (this.text[this.index] !== '"') this.error("object key expected");
      const key = this.string(); if (keys.has(key)) this.error(`duplicate key ${key}`); keys.add(key);
      this.ws(); if (this.text[this.index++] !== ":") this.error("colon expected"); result[key] = this.value(); this.ws();
      const char = this.text[this.index++]; if (char === "}") return result; if (char !== ",") this.error("comma expected");
    }
  }
  array() {
    const result = []; this.index += 1; this.ws(); if (this.text[this.index] === "]") { this.index += 1; return result; }
    while (true) { result.push(this.value()); this.ws(); const char = this.text[this.index++]; if (char === "]") return result; if (char !== ",") this.error("comma expected"); }
  }
}

export function parseJsonFile(file) { return new Parser(fs.readFileSync(file, "utf8"), file).parse(); }
export function exact(value, expected, label) {
  for (const [key, wanted] of Object.entries(expected)) if (value?.[key] !== wanted) fail(`${label}.${key}: expected ${JSON.stringify(wanted)}, got ${JSON.stringify(value?.[key])}`);
}
export function isRegular(file, label = file) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.isSymbolicLink()) fail(`${label} is missing, not a regular file, or a symlink`);
  return path.resolve(file);
}
export function requireSha(value, label) { if (!SHA256.test(value || "")) fail(`${label} must be 64 lowercase hex`); }
export function requireUtc(value, label) { if (typeof value !== "string" || !Number.isFinite(Date.parse(value)) || !value.endsWith("Z")) fail(`${label} must be RFC3339 UTC`); }

const charset = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
function polymod(values) { const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]; let check = 1; for (const value of values) { const top = check >>> 25; check = ((check & 0x1ffffff) << 5) ^ value; for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) check ^= generators[i]; } return check >>> 0; }
function hrpExpand(hrp) { return [...hrp].map((c) => c.charCodeAt(0) >>> 5).concat([0], [...hrp].map((c) => c.charCodeAt(0) & 31)); }
function convertBits(data, from, to, pad) { let acc = 0; let bits = 0; const result = []; const max = (1 << to) - 1; for (const value of data) { if (value < 0 || value >>> from !== 0) return null; acc = ((acc << from) | value) & 0x7fffffff; bits += from; while (bits >= to) { bits -= to; result.push((acc >>> bits) & max); } } if (pad) { if (bits) result.push((acc << (to - bits)) & max); } else if (bits >= from || ((acc << (to - bits)) & max)) return null; return result; }
function checksum(hrp, words) { const value = polymod(hrpExpand(hrp).concat(words, [0, 0, 0, 0, 0, 0])) ^ 1; return [0, 1, 2, 3, 4, 5].map((position) => (value >>> (5 * (5 - position))) & 31); }
export function encodeAddress(bytes) { const words = convertBits(bytes, 8, 5, true); return `agng1${words.concat(checksum("agng", words)).map((value) => charset[value]).join("")}`; }
export function validateAddress(address, label = "accountAddress") {
  if (!AGNG_ADDRESS.test(address || "") || address !== address.toLowerCase()) fail(`${label} is not canonical lowercase agng Bech32`);
  const values = [...address.slice(address.lastIndexOf("1") + 1)].map((char) => charset.indexOf(char));
  if (values.some((value) => value < 0) || polymod(hrpExpand("agng").concat(values)) !== 1) fail(`${label} has invalid Bech32 checksum`);
  const bytes = convertBits(values.slice(0, -6), 5, 8, false);
  if (!bytes || bytes.length !== 20 || encodeAddress(bytes) !== address) fail(`${label} is not a canonical 20-byte payload`);
  return Buffer.from(bytes);
}

export function verifySecp256k1Signature(publicKeyHex, encoding, signatureHex, bytes, label) {
  if (!/^(02|03)[0-9a-f]{64}$/.test(publicKeyHex || "")) fail(`${label} public key is not compressed secp256k1`);
  if (!/^[0-9a-f]+$/.test(signatureHex || "") || !["IEEE_P1363_64", "DER"].includes(encoding)) fail(`${label} signature encoding is invalid`);
  if (encoding === "IEEE_P1363_64" && signatureHex.length !== 128) fail(`${label} P1363 signature is not 64 bytes`);
  const compressed = Buffer.from(publicKeyHex, "hex");
  const spki = Buffer.concat([Buffer.from("3036301006072a8648ce3d020106052b8104000a032200", "hex"), compressed]);
  let key;
  try { key = crypto.createPublicKey({ key: spki, format: "der", type: "spki" }); } catch { fail(`${label} public key cannot be parsed`); }
  const option = encoding === "IEEE_P1363_64" ? { key, dsaEncoding: "ieee-p1363" } : key;
  if (!crypto.verify("sha256", bytes, option, Buffer.from(signatureHex, "hex"))) fail(`${label} challenge signature is invalid`);
}

const forbidden = [
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/,
  /\bxprv[0-9A-Za-z]+/,
  /"(?:mnemonic|seedPhrase|seed_phrase|privateKey|private_key|priv_key|password|keyPassword|recoveryPhrase|unlockSecret)"\s*:\s*"[^"]+"/,
  /\b(?:NETLIFY_AUTH_TOKEN|SUPABASE_SERVICE_ROLE_KEY|DATABASE_PASSWORD|KEYRING_PASSWORD)\s*=/
];
export function scanNoSecrets(files) {
  for (const file of files) { const text = fs.readFileSync(file, "utf8"); for (const pattern of forbidden) if (pattern.test(text)) fail(`secret-like material detected in ${file}`); }
}

export function writeCreateOnceJson(directory, name, value) {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const output = path.join(directory, name); const bytes = `${JSON.stringify(value, null, 2)}\n`;
  fs.writeFileSync(output, bytes, { mode: 0o600, flag: "wx" });
  const digest = sha256(bytes);
  fs.writeFileSync(`${output}.sha256`, `${digest}  ${path.basename(output)}\n`, { mode: 0o600, flag: "wx" });
  return { output, sha256: digest };
}
