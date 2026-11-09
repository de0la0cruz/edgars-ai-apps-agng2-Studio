import {
  createPrivateKey,
  createPublicKey,
  generateKeyPairSync,
  sign,
  verify,
  createHash,
} from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { resolve } from "node:path";
import os from "node:os";
import { canonicalJson } from "./util.js";

export function defaultOwnerKeyDir() {
  return resolve(process.env.AEN_OWNER_KEY_DIR || resolve(os.homedir(), ".aen-mesh", "owner"));
}

export class OwnerSigner {
  constructor(keyDir = defaultOwnerKeyDir()) {
    this.keyDir = resolve(keyDir);
    this.privatePath = resolve(this.keyDir, "owner-private.pem");
    this.publicPath = resolve(this.keyDir, "owner-public.pem");
  }

  ensure() {
    mkdirSync(this.keyDir, { recursive: true, mode: 0o700 });
    if (!existsSync(this.privatePath)) {
      const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
        privateKeyEncoding: { type: "pkcs8", format: "pem" },
        publicKeyEncoding: { type: "spki", format: "pem" },
      });
      writeFileSync(this.privatePath, privateKey, { mode: 0o600, flag: "wx" });
      writeFileSync(this.publicPath, publicKey, { mode: 0o644, flag: "wx" });
    }
    chmodSync(this.privatePath, 0o600);
    const privatePem = readFileSync(this.privatePath, "utf8");
    const privateKey = createPrivateKey(privatePem);
    const publicPem = createPublicKey(privateKey)
      .export({ type: "spki", format: "pem" })
      .toString();
    if (!existsSync(this.publicPath))
      writeFileSync(this.publicPath, publicPem, { mode: 0o644, flag: "wx" });
    const keyId = createHash("sha256").update(publicPem).digest("hex");
    return { privateKey, publicPem, keyId };
  }

  seal(payload) {
    const { privateKey, publicPem, keyId } = this.ensure();
    const payloadJson = canonicalJson(payload);
    const signature = sign(null, Buffer.from(payloadJson), privateKey).toString("base64");
    return {
      payload_json: payloadJson,
      signature_b64: signature,
      public_key_pem: publicPem,
      key_id: keyId,
    };
  }

  static verify({ payload_json, signature_b64, public_key_pem }) {
    try {
      return verify(
        null,
        Buffer.from(payload_json),
        createPublicKey(public_key_pem),
        Buffer.from(signature_b64, "base64"),
      );
    } catch {
      return false;
    }
  }
}
