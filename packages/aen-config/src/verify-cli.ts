import {
  collectAenA1Evidence,
  collectAenA1BuildPolicyEvidence,
  collectAenManifestEvidence,
  discoverAenA1EvidenceFiles,
  discoverAenA1BuildPolicyFiles,
  discoverAenManifestFiles,
  findAenRepositoryRoot,
  loadAenManifestBundle,
} from "./manifests.js";
import {
  verifyAenA1EvidenceDirectory,
  verifyAenA1BuildPolicyDirectory,
  verifyAenA1BuildPolicyInventory,
  verifyAenA1EvidenceInventory,
  verifyAenManifestBundle,
  verifyAenManifestDirectory,
  verifyAenManifestInventory,
} from "./verify.js";
import {
  loadA2RuntimeProfileManifest,
  loadA2WorkspaceLockManifest,
  resolveAenRuntimeProfileV1,
  verifyA2WorkspaceLock,
} from "./a2-profile.js";

const repositoryRoot = await findAenRepositoryRoot();
const bundle = await loadAenManifestBundle(repositoryRoot);
const evidence = await collectAenManifestEvidence(repositoryRoot);
const a1Evidence = await collectAenA1Evidence(repositoryRoot);
const a1BuildPolicy = await collectAenA1BuildPolicyEvidence(repositoryRoot);
const discoveredFiles = await discoverAenManifestFiles(repositoryRoot);
const discoveredA1Evidence = await discoverAenA1EvidenceFiles(repositoryRoot);
const discoveredA1BuildPolicy = await discoverAenA1BuildPolicyFiles(repositoryRoot);
verifyAenManifestBundle(bundle);
verifyAenManifestInventory(bundle, evidence);
verifyAenManifestDirectory(discoveredFiles);
verifyAenA1EvidenceInventory(bundle, a1Evidence);
verifyAenA1EvidenceDirectory(discoveredA1Evidence);
verifyAenA1BuildPolicyInventory(bundle, a1BuildPolicy);
verifyAenA1BuildPolicyDirectory(discoveredA1BuildPolicy);

const a2Profile = await loadA2RuntimeProfileManifest(repositoryRoot);
const a2WorkspaceLock = await loadA2WorkspaceLockManifest(repositoryRoot);
if (a2Profile.localDevnetActivation.state !== "BLOCKED_A2_EVIDENCE") {
  throw new Error(
    "AEN_A2_POINT_OF_USE_VERIFIER_REQUIRED: the repository verifier cannot grant runtime authority.",
  );
}
resolveAenRuntimeProfileV1({}, a2Profile);
await verifyA2WorkspaceLock(repositoryRoot, a2WorkspaceLock);

process.stdout.write(
  "AEN A1 evidence verified; the distinct A2 workspace lock and profile are bound, evidence-blocked, and runtime-disabled.\n",
);
