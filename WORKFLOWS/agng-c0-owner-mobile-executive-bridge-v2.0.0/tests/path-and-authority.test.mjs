import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { assertSafeRequestId, assertNoSymlinkComponents, parseTailscaleIpv4 } from "../src/security.mjs";
import { routeTargets } from "../src/handoff.mjs";
import { authorizedKeyLine } from "../src/install.mjs";
import { openRequest } from "../src/request.mjs";
import { inspectRequest } from "../src/gateway.mjs";
import { sha256 } from "../src/canonical.mjs";
import { rewriteCommittedRequest, testConfiguration, writeInputs } from "./helpers.mjs";
import { assertRootOwnedAncestors } from "../src/trust.mjs";

test("request identifiers reject traversal, separators, and legacy 32-bit suffixes", () => {
  assert.throws(() => assertSafeRequestId("../x"), /INVALID_REQUEST_ID/);
  assert.throws(() => assertSafeRequestId("C0-20260814T165300Z-a1b2c3d4"), /INVALID_REQUEST_ID/);
  assert.throws(() => assertSafeRequestId("C0-20260814T165300Z-" + "a".repeat(31) + "/"), /INVALID_REQUEST_ID/);
});

test("symlinked runtime components are rejected", async () => {
  const configuration = await testConfiguration();
  const real = resolve(configuration.paths.worktree, "real");
  const linked = resolve(configuration.paths.worktree, "linked");
  await mkdir(real);
  await symlink(real, linked);
  assert.throws(() => assertNoSymlinkComponents(configuration.paths.worktree, resolve(linked, "child")), /Symlink component/);
});

test("root trust ancestor checks accept a reviewed alias such as macOS /etc -> /private/etc", { skip: process.getuid?.() !== 0 }, async () => {
  const root = await mkdtemp(resolve(tmpdir(), "agng-root-alias-"));
  const canonical = resolve(root, "private-etc");
  const child = resolve(canonical, "agng-owner-mobile-bridge");
  const alias = resolve(root, "etc");
  await mkdir(child, { recursive: true, mode: 0o755 });
  await symlink(canonical, alias);
  assert.doesNotThrow(() => assertRootOwnedAncestors(resolve(alias, "agng-owner-mobile-bridge"), alias));
});

test("triad route excludes A1 and A1 never expands to a fourth root", () => {
  assert.deepEqual(routeTargets("ROUTE:TRIAD"), ["A0", "G0"]);
  assert.deepEqual(routeTargets("ROUTE:A0,A1"), ["A0", "A1"]);
  assert.throws(() => routeTargets("ROUTE:A0,G0,A1"), /Unsupported/);
});

test("embedded committed requestId traversal is rejected even when its local digest is recomputed", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  await rewriteCommittedRequest(configuration, opened.requestId, (request) => {
    request.requestId = "../outside";
  });

  await assert.rejects(
    () => inspectRequest(configuration, opened.requestId),
    /COMMITTED_REQUEST_PATH_BINDING_MISMATCH/,
  );
});

test("committed policyRoutes tamper is rejected even when request and commit digests agree", async () => {
  const configuration = await testConfiguration();
  const { specPath, contextPath } = await writeInputs(configuration);
  const opened = await openRequest({ specPath, contextPath, configuration, noPush: true });
  await rewriteCommittedRequest(configuration, opened.requestId, (request) => {
    request.policyRoutes = ["ROUTE:A1"];
  });

  await assert.rejects(
    () => inspectRequest(configuration, opened.requestId),
    /COMMITTED_REQUEST_POLICY_ROUTES_MISMATCH/,
  );
});

test("Tailscale addresses require canonical IPv4 inside 100.64.0.0/10", () => {
  assert.equal(parseTailscaleIpv4("100.64.0.1"), "100.64.0.1");
  assert.equal(parseTailscaleIpv4("100.127.255.254"), "100.127.255.254");
  for (const invalid of [
    "100.63.255.255",
    "100.128.0.1",
    "100.85.012.105",
    "100.85.12.999",
    "100.64.0.1\",command=\"id",
    "100.64.0.1/32",
  ]) assert.throws(() => parseTailscaleIpv4(invalid), /Tailscale|IPv4|CGNAT/);
});

test("authorized-key output binds the reviewed key and rejects from-option injection", async () => {
  const configuration = await testConfiguration();
  const publicKeyBytes = Buffer.from(
    "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA agng-test\n",
    "utf8",
  );
  const publicKeyPath = resolve(configuration.paths.worktree, "bridge-key.pub");
  await writeFile(publicKeyPath, publicKeyBytes, { mode: 0o600 });
  configuration.trust.bridgePublicKeySha256 = sha256(publicKeyBytes);
  configuration.trust.iphoneTailscaleIpv4 = "100.85.12.106";
  configuration.trust.installedSourceRoot = "/usr/local/libexec/agng-owner-mobile-executive-bridge-v2.0.0";

  const line = await authorizedKeyLine(configuration, publicKeyPath);
  assert.match(line, /^restrict,from="100\.85\.12\.106",command="\/usr\/local\/libexec\/agng-owner-mobile-executive-bridge-v2\.0\.0\/scripts\/forced-command\.sh" ssh-ed25519 /);

  configuration.trust.iphoneTailscaleIpv4 = "100.85.12.106\",command=\"id";
  await assert.rejects(() => authorizedKeyLine(configuration, publicKeyPath), /canonical IPv4/);

  configuration.trust.iphoneTailscaleIpv4 = "100.85.12.106";
  configuration.trust.bridgePublicKeySha256 = "0".repeat(64);
  await assert.rejects(() => authorizedKeyLine(configuration, publicKeyPath), /BRIDGE_PUBLIC_KEY_DIGEST_MISMATCH/);
});
