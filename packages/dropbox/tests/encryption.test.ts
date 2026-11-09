import { describe, expect, it } from "vitest";
import {
  TokenEncryptionError,
  TokenEncryptionKeyring,
  decodeTokenEncryptionKey,
  serializeEncryptedToken,
} from "../src/encryption";

const context = { tenantId: "tenant-001", connectionId: "connection-001" };

describe("Dropbox refresh-token encryption", () => {
  it("round-trips with AES-256-GCM without storing plaintext", () => {
    const keyring = new TokenEncryptionKeyring({
      activeVersion: "key-1",
      keys: { "key-1": new Uint8Array(32).fill(11) },
      randomBytes: (size) => new Uint8Array(size).fill(7),
    });
    const envelope = keyring.encrypt("refresh-token-value", context);
    const serialized = serializeEncryptedToken(envelope);
    expect(serialized).not.toContain("refresh-token-value");
    expect(envelope).toMatchObject({ version: 1, algorithm: "A256GCM", keyVersion: "key-1" });
    expect(keyring.decrypt(serialized, context)).toBe("refresh-token-value");
  });

  it("supports key rotation while retaining old decrypt-only keys", () => {
    const keys = {
      old: new Uint8Array(32).fill(1),
      current: new Uint8Array(32).fill(2),
    };
    const oldKeyring = new TokenEncryptionKeyring({ activeVersion: "old", keys });
    const oldEnvelope = oldKeyring.encrypt("old-token", context);
    const currentKeyring = new TokenEncryptionKeyring({ activeVersion: "current", keys });
    expect(currentKeyring.decrypt(oldEnvelope, context)).toBe("old-token");
    expect(currentKeyring.encrypt("new-token", context).keyVersion).toBe("current");
  });

  it("authenticates tenant/connection context and ciphertext", () => {
    const keyring = new TokenEncryptionKeyring({
      activeVersion: "key-1",
      keys: { "key-1": new Uint8Array(32).fill(9) },
    });
    const envelope = keyring.encrypt("bound-token", context);
    expect(() => keyring.decrypt(envelope, { ...context, connectionId: "connection-002" })).toThrow(
      TokenEncryptionError,
    );
    const replacement = envelope.ciphertext.startsWith("A") ? "B" : "A";
    const tampered = { ...envelope, ciphertext: `${replacement}${envelope.ciphertext.slice(1)}` };
    expect(() => keyring.decrypt(tampered, context)).toThrow(TokenEncryptionError);
  });

  it("requires exactly 32 decoded key bytes", () => {
    const encoded = Buffer.from(new Uint8Array(32).fill(4)).toString("base64url");
    expect(decodeTokenEncryptionKey(encoded)).toHaveLength(32);
    expect(() => decodeTokenEncryptionKey(Buffer.from("short").toString("base64"))).toThrow(
      TokenEncryptionError,
    );
  });
});
