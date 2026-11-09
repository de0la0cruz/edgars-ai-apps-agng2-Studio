import {
  AenOperatorError,
  acquireSignerLease,
  currentProcessIdentity,
  type ConsensusPublicKeyFingerprint,
  type SignerRegistryPolicy,
} from "../../src/index.js";

const policy = JSON.parse(process.argv[2] ?? "null") as SignerRegistryPolicy;
const fingerprint = process.argv[3] as ConsensusPublicKeyFingerprint;

try {
  const handle = await acquireSignerLease({
    registryPolicy: policy,
    fingerprint,
    owner: currentProcessIdentity(),
  });
  if (process.argv[4] === "details") {
    process.stdout.write(`${JSON.stringify(handle.lease)}\n`);
  } else {
    process.stdout.write("ACQUIRED\n");
    await new Promise((resolve) => setTimeout(resolve, 750));
  }
} catch (error) {
  process.stdout.write(`${error instanceof AenOperatorError ? error.code : "UNKNOWN"}\n`);
}
