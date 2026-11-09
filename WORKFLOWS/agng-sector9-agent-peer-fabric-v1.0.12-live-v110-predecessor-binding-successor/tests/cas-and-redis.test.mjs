import test from "node:test";
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { CapsuleStore } from "../src/cas.mjs";
import { encodeCommand, parseResp, decodeStreamReply } from "../src/redis.mjs";
import { fixture } from "./helpers.mjs";

test("capsules round-trip by uncompressed canonical digest and deduplicate", async () => {
  const f = await fixture();
  const store = new CapsuleStore(f.directory);
  const capsule = { schemaVersion: "1.0", documentClass: "SECTOR9_CONTEXT_CAPSULE", layer: "L0", createdAtUtc: new Date().toISOString(), producerRoot: "C0", contentType: "application/json", content: { hello: "world" }, redactions: [] };
  const first = await store.put(capsule);
  const second = await store.put(capsule);
  assert.equal(first.sha256, second.sha256);
  assert.deepEqual((await store.get(first.sha256)).capsule, capsule);
  await writeFile(store.pathFor(first.sha256), Buffer.from("tampered"));
  await assert.rejects(store.get(first.sha256));
});

test("RESP encoder and parser preserve arrays and stream fields", () => {
  assert.equal(encodeCommand(["PING"]).toString(), "*1\r\n$4\r\nPING\r\n");
  assert.deepEqual(parseResp(Buffer.from("*2\r\n$3\r\none\r\n:2\r\n")).value, ["one", 2]);
  const reply = [["sector9:tasks:A0", [["1-0", ["taskId", "s9task_x", "digest", "abc"]]]]];
  assert.deepEqual(decodeStreamReply(reply), [{ stream: "sector9:tasks:A0", id: "1-0", fields: { taskId: "s9task_x", digest: "abc" } }]);
});

test("Redis ACL admits every implemented atomic release primitive and no TCP", async () => {
  const configuration = await fixture();
  const template = await readFile(resolve(configuration.configuration.packageRoot, "config/redis.conf.template"), "utf8");
  assert.match(template, /\bport 0\b/);
  assert.match(template, /\bunixsocketperm 700\b/);
  assert.match(template, /\+eval\b/);
  assert.match(template, /\bmaxmemory-policy noeviction\b/);
});
