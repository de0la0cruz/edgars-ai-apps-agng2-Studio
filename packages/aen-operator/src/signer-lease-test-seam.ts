import {
  signerLeaseInternal,
  type SignerCrashCheckpoint,
  type SignerTrustedDependencies,
} from "./signer-lease.js";
import type { SignerProcessIdentity } from "./schemas.js";

export class SimulatedSignerCrash extends Error {
  readonly checkpoint: SignerCrashCheckpoint;

  constructor(checkpoint: SignerCrashCheckpoint) {
    super(`simulated signer crash at ${checkpoint}`);
    this.name = "SimulatedSignerCrash";
    this.checkpoint = checkpoint;
  }
}

export interface SignerLeaseTestDependencyInput {
  readonly now: Date;
  readonly currentIdentity: SignerProcessIdentity;
  readonly aliveProcesses?: readonly SignerProcessIdentity[];
  readonly crashOnceAt?: SignerCrashCheckpoint;
  readonly onCheckpoint?: (checkpoint: SignerCrashCheckpoint) => void | Promise<void>;
}

export function createSignerLeaseTestDependencies(
  input: SignerLeaseTestDependencyInput,
): SignerTrustedDependencies {
  const aliveProcesses = input.aliveProcesses ?? [];
  let crashPending = input.crashOnceAt;
  return Object.freeze({
    now: () => new Date(input.now.getTime()),
    processIsAlive: (identity: SignerProcessIdentity) =>
      aliveProcesses.some(
        (candidate) =>
          candidate.hostId === identity.hostId &&
          candidate.pid === identity.pid &&
          candidate.processStartId === identity.processStartId,
      ),
    currentProcessIdentity: () => input.currentIdentity,
    checkpoint: async (checkpoint: SignerCrashCheckpoint) => {
      await input.onCheckpoint?.(checkpoint);
      if (crashPending === checkpoint) {
        crashPending = undefined;
        throw new SimulatedSignerCrash(checkpoint);
      }
    },
  });
}

export { signerLeaseInternal };
