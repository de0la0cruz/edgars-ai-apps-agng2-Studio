import { constants as zlibConstants, brotliCompress, brotliDecompress } from "node:zlib";
import { promisify } from "node:util";
import { lstat, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { atomicWrite, canonicalJson, sha256 } from "./canonical.mjs";
import { MAX_CAPSULE_BYTES, SHA256_RE } from "./constants.mjs";
import { parseStrictJson } from "./security.mjs";
import { validateContextCapsule } from "./envelope.mjs";

const compress = promisify(brotliCompress);
const decompress = promisify(brotliDecompress);

export class CapsuleStore {
  constructor(runtimeRoot) {
    this.root = resolve(runtimeRoot, "cas", "sha256");
  }

  pathFor(digest) {
    if (!SHA256_RE.test(digest)) throw new Error("CAPSULE_DIGEST_INVALID");
    return resolve(this.root, digest.slice(0, 2), `${digest}.json.br`);
  }

  async put(capsule) {
    validateContextCapsule(capsule);
    const canonical = Buffer.from(canonicalJson(capsule));
    const digest = sha256(canonical);
    const compressed = await compress(canonical, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 6 } });
    const path = this.pathFor(digest);
    await mkdir(resolve(this.root, digest.slice(0, 2)), { recursive: true, mode: 0o700 });
    try {
      const existing = await readFile(path);
      if (!existing.equals(compressed)) {
        const decoded = await decompress(existing);
        if (sha256(decoded) !== digest) throw new Error("CAPSULE_EXISTING_DIGEST_MISMATCH");
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
      await atomicWrite(path, compressed, 0o600);
    }
    return { layer: capsule.layer, sha256: digest, uncompressedBytes: canonical.length, compressedBytes: compressed.length, codec: "br", required: ["L0", "L1"].includes(capsule.layer) };
  }

  async get(digest) {
    const path = this.pathFor(digest);
    const stat = await lstat(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > MAX_CAPSULE_BYTES) throw new Error("CAPSULE_FILE_INVALID");
    const compressed = await readFile(path);
    const canonical = await decompress(compressed, { maxOutputLength: MAX_CAPSULE_BYTES });
    if (sha256(canonical) !== digest) throw new Error("CAPSULE_DIGEST_MISMATCH");
    const capsule = parseStrictJson(canonical.toString("utf8"), "Stored capsule");
    validateContextCapsule(capsule);
    if (canonicalJson(capsule) !== canonical.toString("utf8")) throw new Error("CAPSULE_NOT_CANONICAL");
    return { capsule, canonical, compressedBytes: compressed.length };
  }
}

