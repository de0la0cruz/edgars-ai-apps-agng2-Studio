import {
  CloudLiveVerificationError,
  formatCloudLiveVerificationSummary,
  loadCloudLiveVerificationConfig,
  verifyLiveCloudDatabase,
} from "./live-verifier.js";

try {
  const result = await verifyLiveCloudDatabase(loadCloudLiveVerificationConfig());
  process.stdout.write(`${formatCloudLiveVerificationSummary(result)}\n`);
} catch (error) {
  const code = error instanceof CloudLiveVerificationError ? error.code : "unexpected_failure";
  process.stderr.write(`cloud live verification failed: ${code}\n`);
  process.exitCode = 1;
}
