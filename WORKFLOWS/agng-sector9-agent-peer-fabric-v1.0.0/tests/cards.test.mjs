import test from "node:test";
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { verifyAgentCard } from "../src/cards.mjs";
import { atomicWrite, canonicalJson } from "../src/canonical.mjs";
import { loadRegistry } from "../src/worker.mjs";
import { fixture } from "./helpers.mjs";

test("all peer cards are signed, loopback-only, and grant no AEN authority", async () => {
  const f = await fixture();
  for (const root of ["C0", "A0", "G0"]) {
    const card = f.cards[root];
    assert.equal(verifyAgentCard(card, f.keys[root].publicPem, f.keys[root].keyId), true);
    assert.match(card.supportedInterfaces[0].url, /^http:\/\/127\.0\.0\.1:879[0-2]\/a2a$/);
    assert.equal(card.capabilities.extensions[0].params.aenAuthorityGranted, false);
    assert.equal(card.capabilities.streaming, false);
  }
  const tampered = structuredClone(f.cards.C0);
  tampered.description = "different";
  assert.throws(() => verifyAgentCard(tampered, f.keys.C0.publicPem), /SIGNATURE/);

  const protectedHeader = JSON.parse(Buffer.from(f.cards.C0.signatures[0].protected, "base64url").toString("utf8"));
  assert.deepEqual(protectedHeader, { alg: "EdDSA", kid: f.keys.C0.keyId, typ: "JOSE" });
});

test("peer registry is canonical, closed, and binds every root key and port", async () => {
  const f = await fixture();
  const path = resolve(f.directory, "registry.json");
  await atomicWrite(path, canonicalJson(f.registry), 0o600);
  assert.equal((await loadRegistry(path)).peers.G0.url, "http://127.0.0.1:8792/a2a");
  const tampered = structuredClone(f.registry);
  tampered.peers.G0.url = "http://127.0.0.1:8791/a2a";
  await atomicWrite(path, canonicalJson(tampered), 0o600);
  await assert.rejects(loadRegistry(path), /BINDING_INVALID/);
});
