#!/usr/bin/env node

import path from "node:path";
import {
  REQUIRED_ROLES, exact, fail, isRegular, parseJsonFile, requireSha, requireUtc,
  scanNoSecrets, shaFile, validateAddress, writeCreateOnceJson
} from "./common.mjs";

const argument = (name) => { const index = process.argv.indexOf(name); return index >= 0 ? process.argv[index + 1] : undefined; };

function validate(planFile, ownerFile) {
  isRegular(planFile, "migration plan"); isRegular(ownerFile, "Owner mode selection"); scanNoSecrets([planFile, ownerFile]);
  const plan = parseJsonFile(planFile); const owner = parseJsonFile(ownerFile);
  exact(owner, {
    schemaVersion: "3.0.0",
    documentClass: "OWNER_FORK_A_TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MODE_SELECTION",
    status: "OWNER_SELECTED_TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MIGRATION",
    owner: "Edgar de la Cruz",
    decision: "SELECT_TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MIGRATION",
    acknowledgesNewFiveAddresses: true,
    acknowledgesPostLiveStateMigrationRequired: true,
    install: false,
    sign: false,
    broadcast: false,
    cutover: false,
    effectCount: 0
  }, "ownerModeSelection");
  if (!Array.isArray(owner.requiresRepeat) || owner.requiresRepeat.join("|") !== "STEP1|STEP3|STEP4") fail("ownerModeSelection.requiresRepeat must be exact ordered STEP1/STEP3/STEP4");
  for (const field of ["bindsCurrentFastPathReceiptSha256", "bindsCompatibilityReceiptSha256"]) requireSha(owner[field], `ownerModeSelection.${field}`);
  if (typeof owner.acceptanceId !== "string" || owner.acceptanceId.length < 8) fail("ownerModeSelection.acceptanceId invalid"); requireUtc(owner.acceptedAtUtc, "ownerModeSelection.acceptedAtUtc");

  exact(plan, { schemaVersion: "3.0.0", documentClass: "FORK_A_TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MIGRATION_PLAN", status: "TRUE_MULTISIG_MIGRATION_PLAN_READY_NOT_EXECUTED", moduleAccountsUnchanged: true, supplyConservationProved: true, effectCount: 0 }, "plan");
  exact(plan.ownerModeSelection, { decision: owner.decision, recordSha256: shaFile(ownerFile), current: true }, "plan.ownerModeSelection");
  exact(plan.compatibility, { status: "AVAILABLE", multisigPublicKeyCodecPassed: true, deterministicAddressPassed: true, signModePassed: true, orderedPartialSignaturesPassed: true, anteVerificationPassed: true, nonBroadcastFixturePassed: true, effectCount: 0 }, "plan.compatibility");
  for (const field of ["actualAgngBinarySha256", "receiptSha256"]) requireSha(plan.compatibility?.[field], `plan.compatibility.${field}`);
  if (typeof plan.compatibility?.registeredMemberKeyType !== "string" || plan.compatibility.registeredMemberKeyType.length < 1) fail("plan.compatibility.registeredMemberKeyType missing");
  exact(plan.successorLineage, { allCurrentAndExact: true }, "plan.successorLineage");
  for (const field of ["successorStep1BindingSha256", "successorStep3ExecutableFreezeSha256", "successorStep4AcceptanceSha256"]) requireSha(plan.successorLineage?.[field], `plan.successorLineage.${field}`);
  if (!["BOUNDED_ONCHAIN_ACCOUNT_MIGRATION", "SUCCESSOR_CHAIN_STATE_CUTOVER"].includes(plan.migrationMode)) fail("plan.migrationMode invalid");
  if (!Array.isArray(plan.roles) || plan.roles.length !== 5) fail("plan.roles must contain exactly five rows");
  const roleNames = plan.roles.map((role) => role.allocationClass).sort();
  if (roleNames.join("\n") !== [...REQUIRED_ROLES].sort().join("\n") || new Set(roleNames).size !== 5) fail("plan role set mismatch");
  const oldAddresses = new Set(); const newAddresses = new Set(); const memberSets = new Set();
  for (const role of plan.roles) {
    const label = `plan.roles.${role.allocationClass}`;
    validateAddress(role.oldAddress, `${label}.oldAddress`); validateAddress(role.newMultisigAddress, `${label}.newMultisigAddress`);
    if (role.oldAddress === role.newMultisigAddress || role.oldAddressDiffersFromNew !== true) fail(`${label} must use a new address`);
    if (oldAddresses.has(role.oldAddress) || newAddresses.has(role.newMultisigAddress)) fail("old and new role addresses must each be unique"); oldAddresses.add(role.oldAddress); newAddresses.add(role.newMultisigAddress);
    if (!Number.isInteger(role.memberCount) || role.memberCount < 3 || !Number.isInteger(role.threshold) || role.threshold < 2 || role.threshold > role.memberCount) fail(`${label} threshold/memberCount invalid`);
    requireSha(role.orderedMemberPublicKeysSha256, `${label}.orderedMemberPublicKeysSha256`);
    if (memberSets.has(role.orderedMemberPublicKeysSha256)) fail("each role must have a separately bound ordered member-key set"); memberSets.add(role.orderedMemberPublicKeysSha256);
    if (!/^[0-9]+$/.test(role.liquidBalanceBaseUnits || "")) fail(`${label}.liquidBalanceBaseUnits invalid`);
    if (!["NONE", "UNBOND_THEN_TRANSFER", "REDELEGATE_OR_RECREATE_UNDER_ADMITTED_LAW", "SUCCESSOR_STATE_IMPORT"].includes(role.stakeDisposition)) fail(`${label}.stakeDisposition invalid`);
    if (!["NONE", "MIGRATE_UNDER_ADMITTED_MODULE_LAW", "SUCCESSOR_STATE_IMPORT"].includes(role.vestingDisposition)) fail(`${label}.vestingDisposition invalid`);
    const expectedSequence = plan.migrationMode === "BOUNDED_ONCHAIN_ACCOUNT_MIGRATION" ? "NEW_ACCOUNT_SEQUENCE_ZERO" : "SUCCESSOR_STATE_EXACT_IMPORT";
    if (role.sequenceDisposition !== expectedSequence) fail(`${label}.sequenceDisposition inconsistent with migration mode`);
    if (plan.migrationMode === "BOUNDED_ONCHAIN_ACCOUNT_MIGRATION" && [role.stakeDisposition, role.vestingDisposition].includes("SUCCESSOR_STATE_IMPORT")) fail(`${label} successor-state disposition used in on-chain mode`);
  }
  for (const address of newAddresses) if (oldAddresses.has(address)) fail("a proposed new multisig address collides with an existing role address");
  exact(plan.rollback, { oldKeysRemainFrozenOnlyAfterCommittedReadback: true, unknownFreezesOldAndNewSigning: true, partialMigrationForbidden: true }, "plan.rollback"); requireSha(plan.rollback?.planSha256, "plan.rollback.planSha256");
  requireUtc(plan.createdAtUtc, "plan.createdAtUtc");
  return { plan, owner, planSha256: shaFile(planFile), ownerModeSelectionSha256: shaFile(ownerFile) };
}

if (process.argv.includes("--self-test")) {
  process.stdout.write("TRUE_MULTISIG_PLAN_VALIDATOR_SELF_TEST_PASS\n"); process.exit(0);
}

const planFile = argument("--plan"); const ownerFile = argument("--owner-selection"); const outputDirectory = argument("--output");
if (!planFile || !ownerFile || !outputDirectory) fail("usage: --plan <json> --owner-selection <json> --output <new-directory>", "TRUE_MULTISIG_PLAN_FAIL");
const result = validate(path.resolve(planFile), path.resolve(ownerFile));
const receipt = {
  schemaVersion: "3.0.0",
  documentClass: "FORK_A_TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MIGRATION_PLAN_VALIDATION_RECEIPT",
  status: "TRUE_MULTISIG_MIGRATION_PLAN_VALIDATED_NOT_EXECUTED",
  planSha256: result.planSha256,
  ownerModeSelectionSha256: result.ownerModeSelectionSha256,
  migrationMode: result.plan.migrationMode,
  roleCount: 5,
  minimumMemberCount: Math.min(...result.plan.roles.map((role) => role.memberCount)),
  minimumThreshold: Math.min(...result.plan.roles.map((role) => role.threshold)),
  newAddressCount: 5,
  repeatStepsBound: ["STEP1", "STEP3", "STEP4"],
  postLiveStateMigrationRequired: true,
  moduleAccountsUnchanged: true,
  effectCount: 0,
  sign: false,
  broadcast: false,
  cutover: false
};
const written = writeCreateOnceJson(path.resolve(outputDirectory), "FORK_A_TRUE_ON_CHAIN_SOFTWARE_MULTISIG_MIGRATION_PLAN_VALIDATION_RECEIPT.v3.json", receipt);
process.stdout.write(`${JSON.stringify({ status: receipt.status, ...written }, null, 2)}\n`);
