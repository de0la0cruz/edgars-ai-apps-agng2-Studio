import { verifyManifest } from "../src/manifest.mjs";
import { safeError } from "../src/errors.mjs";
try {
  console.log(
    JSON.stringify({ status: "MANIFEST_PASS", ...verifyManifest(), green: false, live: false }),
  );
} catch (e) {
  console.log(JSON.stringify({ status: "BLOCKED", ...safeError(e) }));
  process.exitCode = 2;
}
