import { assertOperator, failOperator } from "./errors.js";
import {
  BackupIdentitySchema,
  OfflineRestoreIntentSchema,
  StateBackupIdentitySchema,
  ValidatorKeyBackupIdentitySchema,
  type BackupIdentity,
  type OfflineRestoreIntent,
  type StateBackupIdentity,
  type ValidatorKeyBackupIdentity,
} from "./schemas.js";

export interface SeparatedBackupIdentities {
  readonly state: StateBackupIdentity;
  readonly validatorKey: ValidatorKeyBackupIdentity;
}

export const BACKUP_RESTORE_DECLARATION_NONCLAIM =
  "These functions validate closed metadata declarations only. They do not stop a node, freeze " +
  "block/signing state, inspect sockets, decrypt a validator key, execute a restore, compare live " +
  "AppHash, or authorize signing.";

export function assertSeparatedBackupIdentities(
  stateInput: BackupIdentity,
  validatorKeyInput: BackupIdentity,
): SeparatedBackupIdentities {
  const state = StateBackupIdentitySchema.safeParse(stateInput);
  const validatorKey = ValidatorKeyBackupIdentitySchema.safeParse(validatorKeyInput);
  if (!state.success || !validatorKey.success) {
    failOperator(
      "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
      "state and encrypted validator-key backups must use their distinct strict identity schemas",
      !state.success ? state.error : validatorKey.error,
    );
  }
  assertOperator(
    state.data.backupId !== validatorKey.data.backupId,
    "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
    "state and validator-key backups must not share a backup identity",
  );
  assertOperator(
    state.data.stateSha256 !== validatorKey.data.ciphertextSha256,
    "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
    "state and encrypted validator-key backups must not identify the same artifact",
  );
  assertOperator(
    state.data.chainId === validatorKey.data.chainId,
    "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
    "paired backup identities must refer to the same chain",
  );
  assertOperator(
    state.data.runtimeInstanceId === validatorKey.data.runtimeInstanceId &&
      state.data.genesisSha256 === validatorKey.data.genesisSha256 &&
      state.data.releaseSha256 === validatorKey.data.releaseSha256 &&
      state.data.consensusPublicKeyFingerprint === validatorKey.data.consensusPublicKeyFingerprint,
    "AEN_BACKUP_IDENTITIES_NOT_SEPARATE",
    "paired backups must bind the same runtime instance, genesis, release, and consensus key",
  );
  return { state: state.data, validatorKey: validatorKey.data };
}

export function assertOfflineNonSigningRestore(input: OfflineRestoreIntent): OfflineRestoreIntent {
  const parsed = OfflineRestoreIntentSchema.safeParse(input);
  if (!parsed.success) {
    failOperator(
      "AEN_RESTORE_MUST_BE_OFFLINE_NON_SIGNING",
      "restore execution is permitted only in strict offline, non-signing, no-ingress mode",
      parsed.error,
    );
  }
  return parsed.data;
}

export function parseBackupIdentity(input: unknown): BackupIdentity {
  const parsed = BackupIdentitySchema.safeParse(input);
  if (!parsed.success) {
    failOperator(
      "AEN_OPERATOR_SCHEMA_INVALID",
      "backup identity does not satisfy its strict schema",
      parsed.error,
    );
  }
  return parsed.data;
}
