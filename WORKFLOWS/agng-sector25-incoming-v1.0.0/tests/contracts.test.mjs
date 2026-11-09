import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("identity is Incoming, not COSMOS-IL Inbox", async () => {
  const pkg = JSON.parse(await readFile(resolve(root, "package.json"), "utf8"));
  assert.equal(pkg.name, "agng-sector25-incoming");
  assert.equal(pkg.protocol, "AGNG-S25-INCOMING/1.1.0");
  assert.notEqual(pkg.name, "agng-cosmos-il-inbox-lens");
});

test("contract seats are the six AGNG2 lanes", async () => {
  const c = JSON.parse(await readFile(resolve(root, "config/incoming.v1.json"), "utf8"));
  assert.deepEqual(c.seats, ["C0", "A0", "G0", "A1", "C1", "G1"]);
  assert.equal(c.green, false);
  assert.equal(c.actuator, false);
});
