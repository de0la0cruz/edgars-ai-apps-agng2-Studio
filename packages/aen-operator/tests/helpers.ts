import { chmod, mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import type { RuntimeRootPolicy } from "../src/index.js";

export interface RuntimeFixture {
  readonly container: string;
  readonly authorityRoot: string;
  readonly policy: RuntimeRootPolicy;
  cleanup(): Promise<void>;
}

export async function createRuntimeFixture(): Promise<RuntimeFixture> {
  const realTmp = await realpath(os.tmpdir());
  const container = await mkdtemp(path.join(realTmp, "agng-aen-operator-"));
  await chmod(container, 0o700);
  const repositoryRoot = path.join(container, "repository");
  const runtimeRoot = path.join(container, "runtime");
  const authorityRoot = path.join(container, "signer-authority");
  await mkdir(repositoryRoot, { mode: 0o700 });
  await mkdir(runtimeRoot, { mode: 0o700 });
  await mkdir(authorityRoot, { mode: 0o700 });
  return {
    container,
    authorityRoot,
    policy: { runtimeRoot, repositoryRoot, synchronizedRoots: [] },
    async cleanup() {
      await rm(container, { force: true, recursive: true });
    },
  };
}
