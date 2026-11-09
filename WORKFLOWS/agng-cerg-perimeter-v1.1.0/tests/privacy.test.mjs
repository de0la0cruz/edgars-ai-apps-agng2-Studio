import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import tls from "node:tls";
import dgram from "node:dgram";
import child from "node:child_process";
import { parseStrict } from "../src/canonical.mjs";
import { runFixture } from "../src/runner.mjs";
import { requestExternal } from "../src/egress.mjs";
import { NOW } from "./helpers.mjs";
test("five fixture evaluations attempt no network, subprocess or filesystem mutation", (t) => {
  const requests = ["apify", "obsidian", "yc-qm", "qm-tasks", "voyage"].map((n) =>
    parseStrict(fs.readFileSync(new URL("../requests/" + n + ".json", import.meta.url))),
  );
  let attempts = 0;
  const deny = () => {
    attempts++;
    throw Error("FORBIDDEN_EFFECT");
  };
  for (const [obj, methods] of [
    [globalThis, ["fetch"]],
    [http, ["request", "get"]],
    [https, ["request", "get"]],
    [net, ["connect", "createConnection", "createServer"]],
    [tls, ["connect", "createServer"]],
    [dgram, ["createSocket"]],
    [child, ["spawn", "spawnSync", "exec", "execSync", "execFile", "execFileSync", "fork"]],
    [
      fs,
      [
        "writeFile",
        "writeFileSync",
        "appendFile",
        "appendFileSync",
        "mkdir",
        "mkdirSync",
        "rename",
        "renameSync",
        "unlink",
        "unlinkSync",
        "rm",
        "rmSync",
        "chmod",
        "chmodSync",
        "createWriteStream",
      ],
    ],
    [fs.promises, ["writeFile", "appendFile", "mkdir", "rename", "unlink", "rm", "chmod", "open"]],
  ])
    for (const method of methods) t.mock.method(obj, method, deny);
  const open = fs.openSync;
  t.mock.method(fs, "openSync", (file, flags, ...rest) => {
    assert.equal(flags & (fs.constants.O_WRONLY | fs.constants.O_RDWR), 0);
    assert.equal(flags & (fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND), 0);
    return open(file, flags, ...rest);
  });
  for (const r of requests)
    assert.equal(runFixture(r, { now: NOW }).status, "FIXTURE_PASS_NOT_LIVE");
  assert.equal(attempts, 0);
});
test("external transport is absent and fails before any target is contacted", () => {
  assert.throws(() => requestExternal("https://example.invalid/"), /EGRESS_DISABLED/);
});
