import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { ROOT } from "../src/contracts.mjs";
import { verifyManifest } from "../src/manifest.mjs";
if (process.argv.slice(2).join(" ") !== "--offline") {
  console.log("BLOCKED: OFFLINE_ONLY");
  process.exitCode = 3;
} else {
  try {
    const manifest = verifyManifest();
    const tests = fs
      .readdirSync(new URL("../tests/", import.meta.url))
      .filter((x) => x.endsWith(".test.mjs"))
      .sort()
      .map((x) => "tests/" + x);
    const result = spawnSync(process.execPath, ["--test", "--test-concurrency=1", ...tests], {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30000,
      maxBuffer: 1048576,
    });
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    if (result.error || result.status !== 0) {
      console.log("OFFLINE_CHECK_FAILED");
      process.exitCode = 1;
    } else {
      verifyManifest();
      console.log(
        JSON.stringify({
          status: "OFFLINE_TESTS_PASS",
          manifest,
          green: false,
          live: false,
          external_adapters: "HELD",
        }),
      );
    }
  } catch {
    console.log("BLOCKED: MANIFEST_OR_CHECK_FAILURE");
    process.exitCode = 2;
  }
}
