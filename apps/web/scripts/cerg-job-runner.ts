import { CergBridge, cergRepo } from "../lib/cerg-server";
import { runCergWebJob } from "../lib/cerg-supervisor";

process.umask(0o077);
const id = process.argv[2];
if (process.argv.length !== 3 || !id || !/^[a-f0-9]{32}$/u.test(id)) process.exit(2);
try {
  await runCergWebJob(new CergBridge(cergRepo()), id);
} catch {
  // Durable dispatch/claim files remain locked for reconciliation. No private diagnostic is printed.
  process.exitCode = 2;
}
