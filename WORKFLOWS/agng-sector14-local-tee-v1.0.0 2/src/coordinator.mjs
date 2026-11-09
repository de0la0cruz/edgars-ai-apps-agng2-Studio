import { randomBytes } from 'node:crypto';
import { REQUIRED_ROOT_IDS } from './constants.mjs';
import { fail } from './errors.mjs';
import { createPrecheckRequest, runPrecheck, buildSignerRequestTemplate } from './precheck.mjs';
import { assertExternalPostcheck } from './crypto.mjs';
import { digestCanonical } from './canonical.mjs';
import { initialState, admitAttestation } from './state-machine.mjs';
import { createAggregatePublicCommitment, createPublicCommitment } from './public-commitment.mjs';
import { validateCurrentBindingAgainstRuntime } from './runtime-config.mjs';
import { validateEnforcementAdmissionProof } from './enforcement-admission.mjs';
import { normalizedPolicy } from './policy.mjs';
import { createCommitTimingReceipt } from './commit-timing.mjs';
import { createAggregateGapReceipt, createRootGapReceipt } from './gap.mjs';
import { assertSqliteConnectionGuards, SQLITE_CONNECTION_GUARDS } from './sqlite-guards.mjs';
import {
  createStaleSlotDirectiveGapClosureAdmissionReceipt,
  createStaleSlotDirectiveGapClosure,
  validateStaleSlotDirectiveGapClosureAdmissionReceipt,
  validateStaleSlotDirectiveGapClosure,
} from './stale-slot-closure.mjs';
import {
  currentBindingFromExecutionReceipt,
  deriveAdoptedPredecessorFinalityAnchorDigest,
  validateDurableSlotDirective,
  validateDurableSlotDirectiveAdmissionReceipt,
  validateSlotExecutionBindingReceipt,
} from './slot-source.mjs';

const SHA256_HEX = /^[0-9a-f]{64}$/u;

function requiredMethod(object, name, owner) {
  if (!object || typeof object[name] !== 'function') fail('ADAPTER_REQUIRED', `${owner}.${name} adapter is required`);
}

export class Sector14Coordinator {
  constructor({ store, evidenceCollector, signer, verifier, clock, activationAuthority = null, hostBindingDocument, runtimeDocument, verifierOptions = {}, policy }) {
    requiredMethod(store, 'withWriterLock', 'store');
    requiredMethod(store, 'loadRootState', 'store');
    requiredMethod(store, 'assertStateLoad', 'store');
    requiredMethod(store, 'loadAggregate', 'store');
    requiredMethod(store, 'loadOrCreateSlotPlan', 'store');
    requiredMethod(store, 'loadSharedEvidence', 'store');
    requiredMethod(store, 'storeSharedEvidence', 'store');
    requiredMethod(store, 'loadRootPhase', 'store');
    requiredMethod(store, 'storeRootPhase', 'store');
    requiredMethod(store, 'appendFailureObservationAtomic', 'store');
    requiredMethod(store, 'commitSlotAdmissions', 'store');
    requiredMethod(store, 'closeStaleSlotDirectiveGapAtomic', 'store');
    requiredMethod(evidenceCollector, 'collectSharedEvidence', 'evidenceCollector');
    requiredMethod(signer, 'sign', 'signer');
    requiredMethod(verifier, 'precheck', 'verifier');
    requiredMethod(verifier, 'postcheck', 'verifier');
    requiredMethod(clock, 'continuousNs', 'clock');
    requiredMethod(clock, 'bootSessionId', 'clock');
    assertSqliteConnectionGuards(store.sqliteConnectionGuards);
    if (store.authority !== 'MINI/G0' || store.atomicSlotCommit !== true ||
        store.samplesAdmissionClockInsideAtomicCommit !== true ||
        store.atomicSlotDirectiveCas !== true || store.advancesSlotDirectiveAtomically !== true ||
        store.atomicStaleSlotDirectiveGapClosure !== true) {
      fail('G0_SINGLE_WRITER_REQUIRED', 'Store adapter must be the bound MINI/G0 atomic slot writer with an in-transaction clock sample and durable slot-directive CAS');
    }
    this.store = store;
    this.evidenceCollector = evidenceCollector;
    this.signer = signer;
    this.verifier = verifier;
    this.clock = clock;
    this.verifierOptions = verifierOptions;
    this.policy = policy;
    this.hostBindingDocument = hostBindingDocument;
    this.runtimeDocument = runtimeDocument;
    this.activationAuthority = activationAuthority;
    if (runtimeDocument?.activation_state === 'SECTOR14_ENFORCED') {
      requiredMethod(activationAuthority, 'loadAuthenticatedActivationProof', 'activationAuthority');
      requiredMethod(clock, 'utcNow', 'clock');
    }
  }

  async assertEffectAuthorization(currentBinding = null) {
    if (this.runtimeDocument.activation_state !== 'SECTOR14_ENFORCED') return;
    const proof = await this.activationAuthority.loadAuthenticatedActivationProof();
    validateEnforcementAdmissionProof(proof, {
      runtime: this.runtimeDocument,
      policy: this.policy,
      hostBinding: this.hostBindingDocument,
      nowUtc: await this.clock.utcNow(),
      currentBinding,
    });
    return proof;
  }

  async runSlot({
    slotId, hostId, binding, slotDirective, slotDirectiveDigest,
    slotDirectiveAdmissionReceipt, slotDirectiveAdmissionReceiptDigest,
    slotExecutionBindingReceipt, slotExecutionBindingReceiptDigest,
    slotExecutionProvenanceEvidence, slotExecutionProvenanceEvidenceDigest,
    cadence = null, challengeNonces = {},
  }) {
    if (typeof slotDirectiveDigest !== 'string' || !SHA256_HEX.test(slotDirectiveDigest)) {
      fail('SLOT_DIRECTIVE_DIGEST_REQUIRED', 'Coordinator slots must carry the exact durable MINI/G0 slot-directive digest');
    }
    const activePolicy = normalizedPolicy(this.policy);
    const coordinatorBindingBoot = await this.clock.bootSessionId();
    const coordinatorBindingNow = BigInt(await this.clock.continuousNs());
    const staleExecutionBindingResume = cadence?.stale_execution_binding_resume === true;
    const bindingFreshnessFloor = coordinatorBindingNow > BigInt(activePolicy.allowed_lateness_ns)
      ? coordinatorBindingNow - BigInt(activePolicy.allowed_lateness_ns)
      : 0n;
    const directive = validateDurableSlotDirective(slotDirective, {
      expectedScope: this.store.scope,
      intervalNs: activePolicy.interval_ns,
    });
    const directiveAdmission = validateDurableSlotDirectiveAdmissionReceipt(slotDirectiveAdmissionReceipt, directive);
    const g0Endpoint = this.hostBindingDocument?.aen?.root_endpoints?.find((endpoint) => endpoint.root_id === 'MINI/G0');
    const allowTestBindings = this.verifierOptions.allowTestSigners === true;
    const trustedG0Fingerprint = g0Endpoint?.receipt_verification_public_key_fingerprint_sha256 ??
      (allowTestBindings ? this.verifierOptions.g0ReceiptPublicKeyFingerprint : undefined);
    const expectedSector125BindingDigest = this.hostBindingDocument?.chain?.sector12_5_binding_digest_sha256 ??
      (allowTestBindings ? this.verifierOptions.sector12_5BindingDigest : undefined);
    const expectedAnchorDigest = this.hostBindingDocument
      ? deriveAdoptedPredecessorFinalityAnchorDigest(
        this.hostBindingDocument,
        slotExecutionBindingReceipt?.payload?.enforcement_admission_record_digest,
      )
      : (allowTestBindings ? this.verifierOptions.adoptedPredecessorAnchorDigest : undefined);
    const executionReceipt = validateSlotExecutionBindingReceipt(slotExecutionBindingReceipt, {
      directive,
      directiveAdmissionReceipt: directiveAdmission,
      provenanceEvidence: slotExecutionProvenanceEvidence,
      trustedG0PublicKeyFingerprint: trustedG0Fingerprint,
      expectedRuntimeBindingDigest: this.runtimeDocument.runtime_binding_digest,
      expectedSector125BindingDigest,
      expectedAdoptedPredecessorAnchorDigest: expectedAnchorDigest,
      expectedAdoptedAnchorHeight: this.hostBindingDocument?.chain?.trusted_height ??
        (allowTestBindings ? this.verifierOptions.adoptedAnchorHeight : undefined),
      expectedAdoptedAnchorBlockHash: this.hostBindingDocument?.chain?.trusted_header_hash ??
        (allowTestBindings ? this.verifierOptions.adoptedAnchorBlockHash : undefined),
      expectedHostBindingId: this.hostBindingDocument?.binding_id ??
        (allowTestBindings ? this.verifierOptions.hostBindingId : undefined),
      expectedFinalityAdapterExecutableDigest: this.hostBindingDocument?.chain?.sector12_5_finality_adapter_executable_digest_sha256 ??
        (allowTestBindings ? this.verifierOptions.finalityAdapterExecutableDigest : undefined),
      expectedFinalityAdapterConfigurationDigest: this.hostBindingDocument?.chain?.sector12_5_finality_adapter_configuration_digest_sha256 ??
        (allowTestBindings ? this.verifierOptions.finalityAdapterConfigurationDigest : undefined),
      expectedFinalityVerificationKeyFingerprint: this.hostBindingDocument?.chain?.finality_receipt_verification_key_fingerprint_sha256 ??
        (allowTestBindings ? this.verifierOptions.finalityVerificationKeyFingerprint : undefined),
      expectedHostBindingDocument: this.hostBindingDocument ??
        (allowTestBindings ? this.verifierOptions.hostBindingDocument : undefined),
      expectedRuntimeDocument: this.runtimeDocument,
      observationFloorMonotonicNs: staleExecutionBindingResume
        ? directive.deadline_monotonic_ns
        : String(bindingFreshnessFloor),
      observationCeilingMonotonicNs: String(coordinatorBindingNow),
    });
    if (executionReceipt.payload.observed_boot_session_id !== coordinatorBindingBoot) {
      fail('SLOT_EXECUTION_BINDING_BOOT_CHANGED', 'Coordinator current boot differs from the fresh execution-binding observation');
    }
    if (slotDirectiveDigest !== directive.directive_digest ||
        slotDirectiveAdmissionReceiptDigest !== digestCanonical(directiveAdmission) ||
        slotExecutionBindingReceiptDigest !== digestCanonical(executionReceipt) ||
        slotExecutionProvenanceEvidenceDigest !== digestCanonical(slotExecutionProvenanceEvidence) ||
        digestCanonical(binding) !== digestCanonical(currentBindingFromExecutionReceipt(executionReceipt)) ||
        directive.slot_id !== slotId || directive.host_id !== hostId) {
      fail('SLOT_EXECUTION_BINDING_SUBSTITUTION', 'Coordinator slot does not join the exact directive, admission, fresh execution binding, and current host binding');
    }
    validateCurrentBindingAgainstRuntime(binding, this.runtimeDocument);
    if (!binding?.activated || !binding?.policy_digest || !binding?.host_binding_digest ||
        !binding?.cadence_anchor_monotonic_ns || !binding?.cadence_boot_session_id) {
      fail('ACTIVE_BINDING_REQUIRED', 'Coordinator is dry-run until an activated host binding is supplied');
    }
    if (binding.policy_digest !== digestCanonical(this.policy)) {
      fail('POLICY_DIGEST_UNBOUND', 'Host binding policy digest does not match the loaded exact policy bytes');
    }
    if (this.store.writerBindingDigest !== binding.g0_writer_binding_digest) {
      fail('G0_WRITER_BINDING_MISMATCH', 'Store writer binding differs from the active runtime binding');
    }
    const directiveDeadline = BigInt(directive.deadline_monotonic_ns);
    const interval = BigInt(activePolicy.interval_ns);
    const commitGrace = BigInt(activePolicy.allowed_lateness_ns);
    const staleMissed = coordinatorBindingNow > directiveDeadline + commitGrace
      ? ((coordinatorBindingNow - directiveDeadline - commitGrace - 1n) / interval) + 1n
      : 0n;
    if (staleExecutionBindingResume &&
        (staleMissed < 1n || cadence?.gap_detected !== true ||
         cadence?.missed_intervals !== String(staleMissed) ||
         BigInt(executionReceipt.payload.observed_monotonic_ns) >= bindingFreshnessFloor)) {
      fail('STALE_SLOT_CLOSURE_NOT_OVERDUE', 'A stale execution binding may resume only as an exact overdue typed RED_GAP closure');
    }
    if (!this.verifierOptions.allowTestSigners && this.verifier.runtime !== 'DOCKER_DESKTOP_ISOLATED_VERIFIER') {
      fail('DOCKER_VERIFIER_REQUIRED', 'Production coordinator requires the isolated Docker verifier for both checks');
    }
    try {
      return await this.store.withWriterLock(async () => {
      if (staleExecutionBindingResume) {
        const closureBundle = await this.store.closeStaleSlotDirectiveGapAtomic({
          directive,
          directive_admission_receipt: directiveAdmission,
          execution_binding_receipt: executionReceipt,
          execution_provenance_evidence: slotExecutionProvenanceEvidence,
          observed_boot_session_id: coordinatorBindingBoot,
          observed_monotonic_ns: String(coordinatorBindingNow),
          observed_utc: typeof this.clock.utcNow === 'function'
            ? await this.clock.utcNow()
            : executionReceipt.payload.observed_utc,
          interval_ns: String(interval),
          allowed_lateness_ns: String(commitGrace),
          missed_intervals: String(staleMissed),
        });
        if (!closureBundle || typeof closureBundle !== 'object') {
          fail('STALE_SLOT_CLOSURE_STORE_RESULT', 'G0 store did not return the typed stale-directive gap closure bundle');
        }
        validateStaleSlotDirectiveGapClosure(closureBundle.closure_receipt, {
          directive,
          directiveAdmissionReceipt: directiveAdmission,
          executionBindingReceipt: executionReceipt,
          provenanceEvidence: slotExecutionProvenanceEvidence,
          rootGapReceipts: closureBundle.root_gap_receipts,
          aggregateGapReceipt: closureBundle.aggregate_gap_receipt,
          successorDirective: closureBundle.successor_slot_directive,
          successorDirectiveAdmissionReceipt: closureBundle.successor_slot_directive_admission_receipt,
          previousRootStates: closureBundle.previous_root_states,
          nextRootStates: closureBundle.next_root_states,
          persistedEvidenceManifest: closureBundle.persisted_evidence_manifest,
          persistedSlotPlan: closureBundle.persisted_slot_plan,
          persistedPartialPhases: closureBundle.persisted_partial_phases,
        });
        validateStaleSlotDirectiveGapClosureAdmissionReceipt(closureBundle.closure_admission_receipt, {
          closure: closureBundle.closure_receipt,
          directive,
          aggregateGapReceipt: closureBundle.aggregate_gap_receipt,
          successorDirective: closureBundle.successor_slot_directive,
          successorDirectiveAdmissionReceipt: closureBundle.successor_slot_directive_admission_receipt,
          ledgerEvent: closureBundle.closure_admission_ledger_event,
          expectedG0WriterBindingDigest: binding.g0_writer_binding_digest,
        });
        return closureBundle;
      }
      const startAuthorization = await this.assertEffectAuthorization(binding);
      if (startAuthorization && executionReceipt.payload.enforcement_admission_record_digest !== digestCanonical(startAuthorization.record)) {
        fail('SLOT_EXECUTION_AUTHORIZATION_SUBSTITUTION', 'Fresh execution binding does not join the exact slot-start enforcement admission');
      }
      const admittedAggregate = await this.store.loadAggregate(slotId);
      if (admittedAggregate) {
        if (admittedAggregate.slot_directive_digest !== slotDirectiveDigest ||
            admittedAggregate.slot_directive_admission_receipt_digest !== slotDirectiveAdmissionReceiptDigest ||
            admittedAggregate.slot_execution_binding_receipt_digest !== slotExecutionBindingReceiptDigest ||
            admittedAggregate.slot_execution_provenance_evidence_digest !== slotExecutionProvenanceEvidenceDigest) {
          fail('SLOT_DIRECTIVE_CAS_CONFLICT', 'Committed slot ID belongs to a different durable slot directive');
        }
        return admittedAggregate;
      }
      let evidenceManifest = await this.store.loadSharedEvidence(slotId);
      if (!evidenceManifest) {
        const collectedEvidence = await this.evidenceCollector.collectSharedEvidence({ slotId, binding, cadence });
        evidenceManifest = {
          ...collectedEvidence,
          slot_binding: {
            slot_directive_digest: slotDirectiveDigest,
            slot_directive_admission_receipt_digest: slotDirectiveAdmissionReceiptDigest,
            slot_execution_binding_receipt_digest: slotExecutionBindingReceiptDigest,
            slot_execution_provenance_evidence_digest: slotExecutionProvenanceEvidenceDigest,
            finality_provenance_digest: digestCanonical(executionReceipt.payload.finality_provenance),
          },
        };
        await this.store.storeSharedEvidence(slotId, evidenceManifest);
      }
      const expectedEvidenceSlotBinding = {
        slot_directive_digest: slotDirectiveDigest,
        slot_directive_admission_receipt_digest: slotDirectiveAdmissionReceiptDigest,
        slot_execution_binding_receipt_digest: slotExecutionBindingReceiptDigest,
        slot_execution_provenance_evidence_digest: slotExecutionProvenanceEvidenceDigest,
        finality_provenance_digest: digestCanonical(executionReceipt.payload.finality_provenance),
      };
      if (digestCanonical(evidenceManifest.slot_binding) !== digestCanonical(expectedEvidenceSlotBinding)) {
        fail('SHARED_EVIDENCE_SLOT_BINDING_CONFLICT', 'Persisted shared evidence does not bind this exact directive/execution/finality proof');
      }
      if (evidenceManifest.verifier.runtime !== this.verifier.runtime) {
        fail('VERIFIER_RUNTIME_MISMATCH', 'Evidence manifest does not name the active verifier runtime');
      }
      let aggregateGapReceipt = null;
      if (evidenceManifest.boot_transition !== null) {
        requiredMethod(this.store, 'loadAggregateGapReceipt', 'store');
        aggregateGapReceipt = await this.store.loadAggregateGapReceipt(evidenceManifest.boot_transition.aggregate_gap_receipt_digest);
        if (!aggregateGapReceipt) fail('AGGREGATE_GAP_RECEIPT_REQUIRED', 'G0 store does not contain the exact boot-transition aggregate gap receipt');
      }
      const existingStates = {};
      for (const rootId of REQUIRED_ROOT_IDS) {
        const loaded = await this.store.loadRootState(rootId);
        await this.store.assertStateLoad(rootId, loaded);
        existingStates[rootId] = loaded ?? initialState({ hostId, rootId, keyFingerprint: binding.signer_key_fingerprint ?? null });
      }
      const sequences = REQUIRED_ROOT_IDS.map((rootId) => BigInt(existingStates[rootId].last_sequence) + 1n);
      if (new Set(sequences.map(String)).size !== 1) fail('ROOT_SEQUENCE_DIVERGENCE', 'A0/C0/G0 must enter an aggregate slot at the same sequence');
      const bootSessionId = await this.clock.bootSessionId();
      if (binding.cadence_boot_session_id !== bootSessionId) {
        fail('CADENCE_BOOT_BINDING_MISMATCH', 'Current boot has no Owner/AEN-admitted cadence anchor');
      }
      const nowNs = String(await this.clock.continuousNs());
      const priorBoots = new Set(REQUIRED_ROOT_IDS.map((rootId) => existingStates[rootId].boot_session_id).filter(Boolean));
      if (priorBoots.size > 1) fail('ROOT_BOOT_DIVERGENCE', 'A0/C0/G0 prior boot bindings diverged');
      const bootChanged = priorBoots.size === 1 && !priorBoots.has(bootSessionId);
      const deadlines = REQUIRED_ROOT_IDS.map((rootId) =>
        bootChanged
          ? String(binding.cadence_anchor_monotonic_ns)
          : (existingStates[rootId].next_deadline_monotonic_ns ?? String(binding.cadence_anchor_monotonic_ns)));
      if (new Set(deadlines).size !== 1) fail('ROOT_DEADLINE_DIVERGENCE', 'A0/C0/G0 absolute deadlines diverged');
      if (cadence && cadence.deadline_monotonic_ns !== deadlines[0]) {
        fail('CADENCE_SLOT_DEADLINE_MISMATCH', 'Slot source and persisted root cadence disagree');
      }
      const cadenceInterval = BigInt(activePolicy.interval_ns);
      const cadenceAnchor = BigInt(binding.cadence_anchor_monotonic_ns);
      const directiveDeadline = BigInt(deadlines[0]);
      if (directiveDeadline < cadenceAnchor || (directiveDeadline - cadenceAnchor) % cadenceInterval !== 0n) {
        fail('SLOT_DIRECTIVE_CADENCE', 'Slot deadline is not on the adopted absolute cadence');
      }
      const cadenceIndex = String((directiveDeadline - cadenceAnchor) / cadenceInterval);
      if (cadence?.index !== undefined && cadence.index !== cadenceIndex) {
        fail('SLOT_DIRECTIVE_CADENCE', 'Slot source cadence index conflicts with the persisted absolute deadline');
      }
      if (directive.cadence_index !== cadenceIndex || directive.deadline_monotonic_ns !== deadlines[0] ||
          directive.boot_session_id !== bootSessionId) {
        fail('SLOT_DIRECTIVE_DIGEST_MISMATCH', 'Slot directive schedule differs from the persisted absolute cadence/boot');
      }
      const planCandidate = {
        schema: 'agng.sector14.slot-plan.v1',
        slot_id: slotId,
        slot_directive_digest: slotDirectiveDigest,
        slot_directive_admission_receipt_digest: slotDirectiveAdmissionReceiptDigest,
        slot_execution_binding_receipt_digest: slotExecutionBindingReceiptDigest,
        slot_execution_provenance_evidence_digest: slotExecutionProvenanceEvidenceDigest,
        host_id: hostId,
        boot_session_id: bootSessionId,
        cadence_index: cadenceIndex,
        cadence_anchor_monotonic_ns: binding.cadence_anchor_monotonic_ns,
        sequence: String(sequences[0]),
        deadline_monotonic_ns: deadlines[0],
        host_binding_digest: binding.host_binding_digest,
        policy_digest: binding.policy_digest,
        runtime_binding_digest: this.runtimeDocument.runtime_binding_digest,
        g0_writer_binding_digest: binding.g0_writer_binding_digest,
        evidence_manifest_digest: digestCanonical(evidenceManifest),
        signer_key_fingerprint: binding.signer_key_fingerprint,
        aen_epoch_id: binding.aen_epoch_id,
        aen_fence: String(binding.aen_fence),
        aen_event_head_sequence: String(binding.aen_event_head_sequence),
        aen_event_head_digest: binding.aen_event_head_digest,
        chain_id: binding.chain_id,
        finalized_height: String(binding.finalized_height),
        finalized_block_hash: binding.finalized_block_hash,
        previous_root_continuity: Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => [
          rootId,
          {
            kind: existingStates[rootId].last_continuity_kind ?? 'GENESIS',
            digest: existingStates[rootId].last_attestation_digest ?? 'GENESIS',
            slot_id: existingStates[rootId].last_slot_id ?? null,
          },
        ])),
        challenges: Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => [
          rootId,
          challengeNonces[rootId] ?? randomBytes(32).toString('hex'),
        ])),
      };
      const slotPlan = await this.store.loadOrCreateSlotPlan(planCandidate);
      for (const field of [
        'slot_id', 'slot_directive_digest', 'slot_directive_admission_receipt_digest',
        'slot_execution_binding_receipt_digest', 'slot_execution_provenance_evidence_digest',
        'host_id', 'boot_session_id', 'cadence_index',
        'cadence_anchor_monotonic_ns', 'sequence', 'deadline_monotonic_ns',
        'host_binding_digest', 'policy_digest', 'runtime_binding_digest',
        'g0_writer_binding_digest',
        'evidence_manifest_digest', 'signer_key_fingerprint', 'aen_epoch_id',
        'aen_fence', 'aen_event_head_sequence', 'aen_event_head_digest',
        'chain_id', 'finalized_height', 'finalized_block_hash',
      ]) {
        if (slotPlan[field] !== planCandidate[field]) fail('SLOT_PLAN_CONFLICT', `Persisted slot plan ${field} conflicts with current binding`);
      }
      if (digestCanonical(slotPlan.previous_root_continuity) !== digestCanonical(planCandidate.previous_root_continuity)) {
        fail('SLOT_PLAN_CONFLICT', 'Persisted slot plan previous root continuity conflicts with current state');
      }
      const results = [];
      for (const rootId of REQUIRED_ROOT_IDS) {
        const state = existingStates[rootId];
        const idempotencyKey = `sector14:${slotId}:${rootId}:${sequences[0]}`;
        const context = {
          host_role: 'MINI_CANONICAL',
          host_binding_digest: binding.host_binding_digest,
          runtime_binding_digest: this.runtimeDocument.runtime_binding_digest,
          root_id: rootId,
          slot_id: slotId,
          challenge_nonce: slotPlan.challenges[rootId],
          sequence: String(sequences[0]),
          previous_attestation_digest: state.last_attestation_digest ?? 'GENESIS',
          boot_session_id: bootSessionId,
          deadline_monotonic_ns: deadlines[0],
          aen_epoch_id: binding.aen_epoch_id,
          aen_fence: String(binding.aen_fence),
          aen_event_head_sequence: String(binding.aen_event_head_sequence),
          aen_event_head_digest: binding.aen_event_head_digest,
          chain_id: binding.chain_id,
          finalized_height: String(binding.finalized_height),
          finalized_block_hash: binding.finalized_block_hash,
          policy_digest: binding.policy_digest,
          ...expectedEvidenceSlotBinding,
        };
        const precheckRequest = createPrecheckRequest(context, evidenceManifest);
        const expectedPrecheck = runPrecheck(precheckRequest, evidenceManifest, {
          verifierRuntime: this.verifier.runtime,
          policyDocument: this.policy,
          hostBindingDocument: this.hostBindingDocument,
          runtimeDocument: this.runtimeDocument,
          aggregateGapReceipt,
        });
        const precheckReceipt = await this.verifier.precheck({
          precheckRequest,
          evidenceManifest,
          policyDocument: this.policy,
          hostBindingDocument: this.hostBindingDocument,
          runtimeDocument: this.runtimeDocument,
        });
        if (digestCanonical(precheckReceipt) !== digestCanonical(expectedPrecheck)) {
          fail('PRECHECK_SUBSTITUTION', 'External PRECHECK differs from the in-process type/policy validation');
        }
        const signerRequestTemplate = buildSignerRequestTemplate(precheckRequest, precheckReceipt);
        const signedRequestTemplateDigest = digestCanonical(signerRequestTemplate);
        let signedPhase = await this.store.loadRootPhase(slotId, rootId, 'SIGNED_PARTIAL');
        if (signedPhase && (signedPhase.idempotency_key !== idempotencyKey ||
            signedPhase.signed_request_template_digest !== signedRequestTemplateDigest)) {
          fail('SIGNED_PHASE_CONFLICT', 'Persisted signer phase does not bind the exact resumed request');
        }
        if (!signedPhase) {
          const signedPartial = await this.signer.sign({
            signerRequestTemplate,
            signedRequestTemplateDigest,
            idempotencyKey,
            resumeRequired: true,
          });
          signedPhase = {
            schema: 'agng.sector14.signed-partial-phase.v1',
            slot_id: slotId,
            root_id: rootId,
            idempotency_key: idempotencyKey,
            signed_request_template_digest: signedRequestTemplateDigest,
            signed_partial: signedPartial,
          };
          await this.store.storeRootPhase(slotId, rootId, 'SIGNED_PARTIAL', signedPhase);
        }
        const signed = signedPhase.signed_partial;
        const envelope = {
          schema: 'agng.sector14.hardware-attestation-envelope.v1',
          assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
          signed_request: signed.signed_request,
          evidence_manifest: evidenceManifest,
          precheck_receipt: precheckReceipt,
          signer: signed.signer,
          signature: signed.signature,
        };
        const postcheckReceipt = await this.verifier.postcheck({
          envelope,
          policyDocument: this.policy,
          hostBindingDocument: this.hostBindingDocument,
          runtimeDocument: this.runtimeDocument,
        });
        assertExternalPostcheck(envelope, postcheckReceipt, {
          ...this.verifierOptions,
          verifierRuntime: this.verifier.runtime,
          policyDocument: this.policy,
          hostBindingDocument: this.hostBindingDocument,
          runtimeDocument: this.runtimeDocument,
        });
        const admission = admitAttestation(state, envelope, {
          ...this.verifierOptions,
          precheckReceipt,
          postcheckReceipt,
          policy: this.policy,
          policyDocument: this.policy,
          hostBindingDocument: this.hostBindingDocument,
          runtimeDocument: this.runtimeDocument,
        });
        const publicCommitment = createPublicCommitment(envelope, {
          ...this.verifierOptions,
          postcheckReceipt,
          policyDocument: this.policy,
          hostBindingDocument: this.hostBindingDocument,
          runtimeDocument: this.runtimeDocument,
          policy: this.policy,
        });
        const result = {
          root_id: rootId,
          idempotency_key: idempotencyKey,
          envelope,
          precheck_receipt: precheckReceipt,
          postcheck_receipt: postcheckReceipt,
          postcheck_receipt_digest: digestCanonical(postcheckReceipt),
          admission,
          public_commitment: publicCommitment,
        };
        results.push(result);
      }
      const commitAuthorization = await this.assertEffectAuthorization(binding);
      const commitBoot = await this.clock.bootSessionId();
      // This is deliberately the last awaited operation before the synchronous
      // admission decision is rendered and handed to the atomic G0 store. The
      // store samples the same bound clock again inside its transaction.
      const commitNow = BigInt(await this.clock.continuousNs());
      const commitDeadline = BigInt(deadlines[0]);
      const commitGraceAtCommit = BigInt(activePolicy.allowed_lateness_ns);
      if (commitBoot !== bootSessionId) {
        fail('ATTESTATION_COMMIT_BOOT_CHANGED', 'A signed partial from a prior boot cannot be admitted on the new boot');
      }
      if (commitNow > commitDeadline + commitGraceAtCommit) {
        const missedAtCommit = Number(((commitNow - commitDeadline - commitGraceAtCommit - 1n) / interval) + 1n);
        const nextDeadline = commitDeadline + BigInt(missedAtCommit) * interval;
        for (const result of results) {
          const incident = {
            code: 'COMMIT_DEADLINE_EXPIRED',
            sequence: result.envelope.signed_request.sequence,
            missed_intervals: missedAtCommit,
            attestation_digest: result.admission.crypto_receipt.attestation_digest,
            commit_observed_monotonic_ns: String(commitNow),
          };
          result.admission = {
            ...result.admission,
            green: false,
            status: 'RED_GAP',
            local_state: 'LOCAL_HW_RED',
            missed_intervals: Math.max(Number(result.admission.missed_intervals ?? 0), missedAtCommit),
            state: {
              ...result.admission.state,
              status: 'RED_GAP',
              next_deadline_monotonic_ns: String(nextDeadline),
              incidents: [...result.admission.state.incidents, incident],
            },
          };
          result.public_commitment = null;
          const timing = createCommitTimingReceipt({
            slot_id: slotId,
            root_id: result.root_id,
            sequence: result.envelope.signed_request.sequence,
            attestation_digest: result.admission.crypto_receipt.attestation_digest,
            signed_request_digest: result.postcheck_receipt.signed_request_digest,
            postcheck_receipt_digest: result.postcheck_receipt_digest,
            previous_attestation_digest: result.envelope.signed_request.previous_attestation_digest,
            host_binding_digest: result.envelope.signed_request.host_binding_digest,
            runtime_binding_digest: result.envelope.signed_request.runtime_binding_digest,
            policy_digest: result.envelope.signed_request.policy_digest,
            deadline_monotonic_ns: String(commitDeadline),
            signed_observed_monotonic_ns: result.envelope.signed_request.monotonic_continuous_ns,
            observed_monotonic_ns: String(commitNow),
            interval_ns: String(interval),
            allowed_lateness_ns: String(commitGraceAtCommit),
            missed_intervals: String(missedAtCommit),
            next_deadline_monotonic_ns: String(nextDeadline),
          }, { policy: activePolicy });
          result.commit_timing_receipt = timing.receipt;
          result.commit_timing_receipt_digest = timing.receipt_digest;
        }
      }
      const allGreen = results.every((result) => result.admission.green === true);
      const publicationEligible = allGreen && results.every((result) =>
        result.public_commitment?.predecessor_chain_anchor.state === 'PREDECESSOR_CHAIN_FINAL_GREEN');
      const aggregate = publicationEligible
        ? createAggregatePublicCommitment(results.map((result) => result.public_commitment))
        : null;
      const localTriad = {
        schema: 'agng.sector14.local-slot-triad.v1',
        assurance_profile: 'HOST_ASSISTED_HARDWARE_BACKED_ATTESTATION_NOT_CONFIDENTIAL_TEE',
        slot_id: slotId,
        sequence: String(sequences[0]),
        evidence_manifest_digest: digestCanonical(evidenceManifest),
        root_results: results.map((result) => ({
          root_id: result.root_id,
          attestation_digest: result.admission.crypto_receipt.attestation_digest,
          local_state: result.admission.local_state,
          admitted_status: result.admission.status,
        })),
        publication_eligible: publicationEligible,
        state: publicationEligible
          ? 'LOCAL_TRIAD_GREEN_PUBLICATION_ELIGIBLE'
          : (allGreen ? 'LOCAL_TRIAD_GREEN_PREDECESSOR_FINALITY_BLOCKED' : 'LOCAL_TRIAD_ADMITTED_NOT_PUBLIC'),
      };
      const slotRecord = {
        slot_id: slotId,
        slot_directive_digest: slotDirectiveDigest,
        slot_directive_admission_receipt_digest: slotDirectiveAdmissionReceiptDigest,
        slot_execution_binding_receipt_digest: slotExecutionBindingReceiptDigest,
        slot_execution_provenance_evidence_digest: slotExecutionProvenanceEvidenceDigest,
        slot_plan_digest: digestCanonical(slotPlan),
        aggregate,
        local_triad: { ...localTriad, local_triad_digest: digestCanonical(localTriad) },
        roots: results,
      };
      const successorDeadlines = new Set(results.map((result) => result.admission.state.next_deadline_monotonic_ns));
      if (successorDeadlines.size !== 1) fail('ROOT_DEADLINE_DIVERGENCE', 'Committed root states do not share one successor deadline');
      const successorDeadline = BigInt([...successorDeadlines][0]);
      if (successorDeadline <= directiveDeadline || (successorDeadline - cadenceAnchor) % interval !== 0n) {
        fail('SLOT_DIRECTIVE_SUCCESSOR_CADENCE', 'Committed root states do not yield one forward absolute-cadence successor');
      }
      const successorCadenceIndex = String((successorDeadline - cadenceAnchor) / interval);
      const committed = await this.store.commitSlotAdmissions(slotRecord, {
        schema: 'agng.sector14.atomic-slot-commit-guard.v1',
        require_in_transaction_clock_sample: true,
        require_pending_slot_directive_cas: true,
        slot_directive_digest: slotDirectiveDigest,
        slot_directive_admission_receipt_digest: slotDirectiveAdmissionReceiptDigest,
        slot_execution_binding_receipt_digest: slotExecutionBindingReceiptDigest,
        slot_execution_provenance_evidence_digest: slotExecutionProvenanceEvidenceDigest,
        slot_execution_aen_event_head_sequence: executionReceipt.payload.aen_event_head_sequence,
        slot_execution_aen_event_head_digest: executionReceipt.payload.aen_event_head_digest,
        slot_execution_finalized_height: executionReceipt.payload.finalized_height,
        slot_execution_finalized_block_hash: executionReceipt.payload.finalized_block_hash,
        slot_execution_sector12_5_binding_digest: executionReceipt.payload.sector12_5_binding_digest,
        slot_execution_finality_ancestry_validation_admission_digest: executionReceipt.payload.finality_ancestry_validation_admission_digest,
        slot_execution_finality_source_kind: executionReceipt.payload.finality_provenance.kind,
        slot_execution_finality_provenance_digest: digestCanonical(executionReceipt.payload.finality_provenance),
        slot_start_authorization_status_receipt_digest: executionReceipt.payload.authorization_status_receipt_digest,
        slot_start_enforcement_admission_record_digest: executionReceipt.payload.enforcement_admission_record_digest,
        consumed_cadence_index: cadenceIndex,
        successor_cadence_index: successorCadenceIndex,
        successor_deadline_monotonic_ns: String(successorDeadline),
        expected_boot_session_id: commitBoot,
        coordinator_observed_monotonic_ns: String(commitNow),
        deadline_monotonic_ns: String(commitDeadline),
        interval_ns: String(interval),
        allowed_lateness_ns: String(commitGraceAtCommit),
        enforcement_admission_record_digest: commitAuthorization
          ? digestCanonical(commitAuthorization.record)
          : null,
      });
        return committed ?? slotRecord;
      });
    } catch (error) {
      await this.store.appendFailureObservationAtomic({
        schema: 'agng.sector14.local-failure-observation.v1',
        slot_id: slotId,
        error_code: error?.code ?? 'UNEXPECTED',
        error_message_digest: digestCanonical(String(error?.message ?? 'unknown')),
        observed_monotonic_ns: String(await this.clock.continuousNs()),
        state: 'LOCAL_FAILURE_RECORDED_NOT_ATTESTATION',
      });
      throw error;
    }
  }

  async runSelfEnforcedLoop({ slotSource, signal } = {}) {
    requiredMethod(slotSource, 'nextDueSlot', 'slotSource');
    let processed = 0n;
    let lastReceipt = null;
    while (!signal?.aborted) {
      const slot = await slotSource.nextDueSlot({ signal });
      if (slot === null) {
        if (signal?.aborted) break;
        fail('DAEMON_SLOT_SOURCE_TERMINATED', 'DAEMON slot source returned null without an explicit abort');
      }
      lastReceipt = await this.runSlot(slot);
      processed += 1n;
    }
    return { processed_slots: String(processed), last_receipt: lastReceipt };
  }
}

export class MemoryCoordinatorStore {
  constructor({ writerBindingDigest = '0'.repeat(64), scope = 'SHADOW_STAGING' } = {}) {
    this.authority = 'MINI/G0';
    this.atomicSlotCommit = true;
    this.samplesAdmissionClockInsideAtomicCommit = true;
    this.atomicSlotDirectiveCas = true;
    this.advancesSlotDirectiveAtomically = true;
    this.atomicStaleSlotDirectiveGapClosure = true;
    this.sqliteConnectionGuards = SQLITE_CONNECTION_GUARDS;
    this.writerBindingDigest = writerBindingDigest;
    this.scope = scope;
    this.states = new Map();
    this.idempotency = new Map();
    this.aggregates = new Map();
    this.slotPlans = new Map();
    this.phases = new Map();
    this.failures = new Map();
    this.stateDigests = new Map();
    this.sharedEvidence = new Map();
    this.aggregateGaps = new Map();
    this.pendingSlotDirectiveDigests = new Map();
    this.consumedSlotDirectiveDigests = new Map();
    this.slotDirectiveAdvancements = new Map();
    this.successorSlotDirectives = new Map();
    this.staleSlotDirectiveGapClosures = new Map();
    this.rootGapReceipts = new Map();
    this.locked = false;
  }

  async withWriterLock(fn) {
    if (this.locked) fail('SINGLE_WRITER_BUSY', 'Coordinator writer lock is already held');
    this.locked = true;
    try { return await fn(); } finally { this.locked = false; }
  }

  async loadRootState(rootId) { return this.states.get(rootId) ?? null; }
  async assertStateLoad(rootId, state) {
    const admittedDigest = this.stateDigests.get(rootId);
    if (admittedDigest === undefined && state === null) return;
    if (admittedDigest === undefined || state === null || digestCanonical(state) !== admittedDigest) {
      fail('STATE_STORE_ROLLBACK', `Root ${rootId} state does not match the G0-admitted durable state digest`);
    }
  }
  async loadAggregate(slotId) { return this.aggregates.get(slotId) ?? null; }
  async loadOrCreateSlotPlan(candidate) {
    const existing = this.slotPlans.get(candidate.slot_id);
    if (existing) return existing;
    const frozen = structuredClone(candidate);
    this.slotPlans.set(candidate.slot_id, frozen);
    this.pendingSlotDirectiveDigests.set(candidate.slot_id, candidate.slot_directive_digest);
    return frozen;
  }
  async loadSharedEvidence(slotId) { return this.sharedEvidence.get(slotId) ?? null; }
  async storeSharedEvidence(slotId, evidence) {
    const existing = this.sharedEvidence.get(slotId);
    if (existing && digestCanonical(existing) !== digestCanonical(evidence)) fail('SHARED_EVIDENCE_CONFLICT', 'Immutable shared evidence conflict');
    if (!existing) this.sharedEvidence.set(slotId, structuredClone(evidence));
  }
  async loadAggregateGapReceipt(digest) { return this.aggregateGaps.get(digest) ?? null; }
  async storeAggregateGapReceipt(digest, receipt) {
    const existing = this.aggregateGaps.get(digest);
    if (existing && digestCanonical(existing) !== digestCanonical(receipt)) fail('AGGREGATE_GAP_CONFLICT', 'Immutable aggregate gap conflict');
    if (!existing) this.aggregateGaps.set(digest, structuredClone(receipt));
  }
  async loadRootPhase(slotId, rootId, phase) {
    return this.phases.get(`${slotId}:${rootId}:${phase}`) ?? null;
  }
  async storeRootPhase(slotId, rootId, phase, record) {
    const key = `${slotId}:${rootId}:${phase}`;
    const existing = this.phases.get(key);
    if (existing && digestCanonical(existing) !== digestCanonical(record)) fail('PHASE_RECORD_CONFLICT', 'Immutable phase record conflict');
    if (!existing) this.phases.set(key, structuredClone(record));
  }
  async appendFailureObservationAtomic(record) {
    const key = `${record.slot_id}:${record.error_code}:${record.observed_monotonic_ns}`;
    if (!this.failures.has(key)) this.failures.set(key, structuredClone(record));
  }

  async closeStaleSlotDirectiveGapAtomic(input) {
    const directive = input?.directive;
    const directiveAdmissionReceipt = input?.directive_admission_receipt;
    const executionBindingReceipt = input?.execution_binding_receipt;
    const provenanceEvidence = input?.execution_provenance_evidence;
    if (!directive || !directiveAdmissionReceipt || !executionBindingReceipt || !provenanceEvidence) {
      fail('STALE_SLOT_CLOSURE_INPUT', 'Atomic stale closure requires the exact directive, admission, execution receipt, and provenance evidence');
    }
    const directiveDigest = directive.directive_digest;
    const existingBundle = this.staleSlotDirectiveGapClosures.get(directiveDigest);
    if (existingBundle) {
      const existing = existingBundle.closure_receipt;
      if (existing.slot_directive_admission_receipt_digest !== digestCanonical(directiveAdmissionReceipt) ||
          existing.slot_execution_binding_receipt_digest !== digestCanonical(executionBindingReceipt) ||
          existing.slot_execution_provenance_evidence_digest !== digestCanonical(provenanceEvidence)) {
        fail('SLOT_DIRECTIVE_CAS_CONFLICT', 'Stale closure retry substituted immutable directive evidence');
      }
      return structuredClone(existingBundle);
    }
    if (this.aggregates.has(directive.slot_id) || this.consumedSlotDirectiveDigests.has(directiveDigest) ||
        this.pendingSlotDirectiveDigests.get(directive.slot_id) !== directiveDigest) {
      fail('SLOT_DIRECTIVE_CAS_CONFLICT', 'Stale closure did not consume the exact still-pending directive');
    }
    if (input.observed_boot_session_id !== directive.boot_session_id ||
        input.observed_boot_session_id !== executionBindingReceipt.payload?.observed_boot_session_id) {
      fail('STALE_SLOT_CLOSURE_BOOT_CHANGED', 'Stale closure cannot cross a boot boundary');
    }
    const observed = BigInt(input.observed_monotonic_ns);
    const deadline = BigInt(directive.deadline_monotonic_ns);
    const interval = BigInt(input.interval_ns);
    const lateness = BigInt(input.allowed_lateness_ns);
    if (interval < 1n || observed <= deadline + lateness) {
      fail('STALE_SLOT_CLOSURE_NOT_OVERDUE', 'Stale closure is forbidden before deadline plus allowed lateness');
    }
    const missed = ((observed - deadline - lateness - 1n) / interval) + 1n;
    if (input.missed_intervals !== String(missed)) {
      fail('STALE_SLOT_CLOSURE_CADENCE', 'Stale closure missed intervals differ from the in-transaction clock sample');
    }
    const successorIndex = BigInt(directive.cadence_index) + missed;
    const successorDeadline = deadline + missed * interval;
    const executionBinding = currentBindingFromExecutionReceipt(executionBindingReceipt);
    const successorBody = {
      schema: 'agng.sector14.durable-slot-directive.v1',
      authority: 'MINI/G0',
      store_scope: this.scope,
      durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE',
      directive_status: 'PENDING',
      slot_id: `hourly:${digestCanonical(directive.boot_session_id).slice(0, 24)}:${successorIndex}`,
      host_id: directive.host_id,
      boot_session_id: directive.boot_session_id,
      cadence_index: String(successorIndex),
      deadline_monotonic_ns: String(successorDeadline),
      binding: executionBinding,
    };
    const successorDirective = { ...successorBody, directive_digest: digestCanonical(successorBody) };
    // A successor is usable only once its own durable directive admission is
    // present.  The memory adapter mirrors the production G0 atomic
    // predecessor→advancement→admission chain with deterministic test IDs.
    const successorAdmissionPredecessor = executionBinding.aen_event_head_sequence;
    const successorAdvancementSequence = String(BigInt(successorAdmissionPredecessor) + 1n);
    const successorAdmissionSequence = String(BigInt(successorAdvancementSequence) + 1n);
    const successorAdvancementEventId = `sector14:stale-gap:${directive.slot_id}:successor-advance`;
    const successorAdmissionEventId = `sector14:stale-gap:${directive.slot_id}:successor-admit`;
    const successorAdvancementEventHash = digestCanonical({
      schema: 'agng.sector14.stale-successor-advancement-event.v1',
      directive_digest: directiveDigest,
      successor_directive_digest: successorDirective.directive_digest,
      event_id: successorAdvancementEventId,
      sequence: successorAdvancementSequence,
    });
    const successorAdmissionEventHash = digestCanonical({
      schema: 'agng.sector14.stale-successor-admission-event.v1',
      directive_digest: successorDirective.directive_digest,
      event_id: successorAdmissionEventId,
      sequence: successorAdmissionSequence,
      previous_event_hash: successorAdvancementEventHash,
    });
    const successorDirectiveAdmissionReceipt = {
      schema: 'agng.sector14.durable-slot-directive-admission-receipt.v1',
      protocol: 'AGNG-SECTOR14-DURABLE-SLOT-DIRECTIVE-ADMISSION/1.0',
      state: 'DURABLE_SLOT_DIRECTIVE_ADMITTED_CURRENT',
      directive_digest: successorDirective.directive_digest,
      predecessor_aen_event_head_sequence: successorAdmissionPredecessor,
      predecessor_aen_event_head_digest: executionBinding.aen_event_head_digest,
      advancement_event_id: successorAdvancementEventId,
      advancement_event_sequence: successorAdvancementSequence,
      advancement_event_hash: successorAdvancementEventHash,
      admission_event_id: successorAdmissionEventId,
      admission_event_sequence: successorAdmissionSequence,
      admission_event_hash: successorAdmissionEventHash,
      post_admission_aen_event_head_sequence: successorAdmissionSequence,
      post_admission_aen_event_head_digest: successorAdmissionEventHash,
      g0_writer_binding_digest: executionBinding.g0_writer_binding_digest,
    };

    const priorStates = Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => {
      const state = this.states.get(rootId) ?? initialState({
        hostId: directive.host_id,
        rootId,
        keyFingerprint: executionBinding.signer_key_fingerprint,
      });
      if (state.boot_session_id !== null && state.boot_session_id !== directive.boot_session_id) {
        fail('STALE_SLOT_CLOSURE_BOOT_CHANGED', 'Stale closure requires same-boot root continuity');
      }
      return [rootId, state];
    }));
    const rootGapReceipts = REQUIRED_ROOT_IDS.map((rootId) => {
      const prior = priorStates[rootId];
      const predecessorKind = prior.last_continuity_kind ?? 'GENESIS';
      const predecessorDigest = prior.last_attestation_digest ?? 'GENESIS';
      const predecessorSlotId = prior.last_slot_id ?? null;
      if (this.scope === 'CANONICAL_AEN' && predecessorKind === 'GENESIS') {
        fail('STALE_SLOT_CLOSURE_PREDECESSOR_REQUIRED', 'Canonical stale closure requires prior admitted root continuity');
      }
      const predecessorRootGapReceipt = predecessorKind === 'ROOT_GAP'
        ? this.rootGapReceipts.get(predecessorDigest)
        : null;
      if (predecessorKind === 'ROOT_GAP' && !predecessorRootGapReceipt) {
        fail('STALE_SLOT_CLOSURE_PREDECESSOR_ROLLBACK', 'Prior root-gap continuity receipt is absent from the durable store');
      }
      return createRootGapReceipt({
        host_id: directive.host_id,
        host_binding_digest: executionBinding.host_binding_digest,
        runtime_binding_digest: executionBindingReceipt.payload.runtime_binding_digest,
        policy_digest: executionBinding.policy_digest,
        root_id: rootId,
        previous_boot_session_id: prior.boot_session_id ?? directive.boot_session_id,
        current_boot_session_id: directive.boot_session_id,
        previous_slot_id: predecessorSlotId,
        current_slot_id: directive.slot_id,
        previous_sequence: prior.last_sequence,
        current_sequence: String(BigInt(prior.last_sequence) + 1n),
        previous_continuity_kind: predecessorKind,
        previous_continuity_digest: predecessorDigest,
        expected_deadline_monotonic_ns: directive.deadline_monotonic_ns,
        observed_monotonic_ns: input.observed_monotonic_ns,
        observed_utc: input.observed_utc,
        interval_ns: input.interval_ns,
        allowed_lateness_ns: input.allowed_lateness_ns,
        missed_intervals: input.missed_intervals,
        aen_epoch_id: executionBinding.aen_epoch_id,
        aen_fence: executionBinding.aen_fence,
        aen_event_head_sequence: executionBinding.aen_event_head_sequence,
        aen_event_head_digest: executionBinding.aen_event_head_digest,
        reason: 'STALE_EXECUTION_BINDING',
      }, {
        predecessorContinuity: {
          kind: predecessorKind,
          digest: predecessorDigest,
          slot_id: predecessorSlotId,
        },
        predecessorRootGapReceipt,
      }).receipt;
    });
    const aggregateGapReceipt = createAggregateGapReceipt(rootGapReceipts).receipt;
    const rootGapById = Object.fromEntries(rootGapReceipts.map((receipt) => [receipt.root_id, receipt]));
    const nextStates = Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => {
      const prior = priorStates[rootId];
      const rootGap = rootGapById[rootId];
      const rootGapDigest = digestCanonical(rootGap);
      return [rootId, {
        ...prior,
        key_fingerprint: prior.key_fingerprint ?? executionBinding.signer_key_fingerprint,
        policy_digest: prior.policy_digest ?? executionBinding.policy_digest,
        host_binding_digest: prior.host_binding_digest ?? executionBinding.host_binding_digest,
        runtime_binding_digest: prior.runtime_binding_digest ?? executionBindingReceipt.payload.runtime_binding_digest,
        status: 'RED_GAP',
        last_continuity_kind: 'ROOT_GAP',
        last_slot_id: directive.slot_id,
        last_sequence: rootGap.current_sequence,
        last_attestation_digest: rootGapDigest,
        last_challenge_nonce: digestCanonical({
          schema: 'agng.sector14.gap-continuity-anchor.v1',
          root_gap_receipt_digest: rootGapDigest,
        }),
        boot_session_id: directive.boot_session_id,
        last_monotonic_continuous_ns: input.observed_monotonic_ns,
        next_deadline_monotonic_ns: String(successorDeadline),
        aen_epoch_id: executionBinding.aen_epoch_id,
        aen_fence: executionBinding.aen_fence,
        aen_event_head_sequence: executionBinding.aen_event_head_sequence,
        aen_event_head_digest: executionBinding.aen_event_head_digest,
        chain_id: executionBinding.chain_id,
        finalized_height: executionBinding.finalized_height,
        finalized_block_hash: executionBinding.finalized_block_hash,
        current_slot_chain_status: 'CHAIN_PENDING',
        last_observed_utc: input.observed_utc,
        incidents: [...prior.incidents, {
          code: 'STALE_EXECUTION_BINDING_CLOSED_AS_GAP',
          sequence: rootGap.current_sequence,
          missed_intervals: Number(missed),
          root_gap_receipt_digest: rootGapDigest,
        }],
      }];
    }));
    const persistedEvidence = this.sharedEvidence.get(directive.slot_id);
    const persistedPlan = this.slotPlans.get(directive.slot_id);
    const partialDigests = Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => {
      const phase = this.phases.get(`${directive.slot_id}:${rootId}:SIGNED_PARTIAL`);
      return [rootId, phase ? digestCanonical(phase) : null];
    }));
    const closureResult = createStaleSlotDirectiveGapClosure({
      slot_id: directive.slot_id,
      host_id: directive.host_id,
      boot_session_id: directive.boot_session_id,
      slot_directive_digest: directiveDigest,
      slot_directive_admission_receipt_digest: digestCanonical(directiveAdmissionReceipt),
      slot_execution_binding_receipt_digest: digestCanonical(executionBindingReceipt),
      slot_execution_provenance_evidence_digest: digestCanonical(provenanceEvidence),
      persisted_evidence_manifest_digest: persistedEvidence ? digestCanonical(persistedEvidence) : null,
      persisted_slot_plan_digest: persistedPlan ? digestCanonical(persistedPlan) : null,
      persisted_partial_phase_digests: partialDigests,
      previous_root_state_digests: Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => [rootId, digestCanonical(priorStates[rootId])])),
      next_root_state_digests: Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => [rootId, digestCanonical(nextStates[rootId])])),
      root_gap_receipt_digests: Object.fromEntries(rootGapReceipts.map((receipt) => [receipt.root_id, digestCanonical(receipt)])),
      aggregate_gap_receipt_digest: digestCanonical(aggregateGapReceipt),
      consumed_cadence_index: directive.cadence_index,
      deadline_monotonic_ns: directive.deadline_monotonic_ns,
      observed_monotonic_ns: input.observed_monotonic_ns,
      observed_utc: input.observed_utc,
      interval_ns: input.interval_ns,
      allowed_lateness_ns: input.allowed_lateness_ns,
      missed_intervals: input.missed_intervals,
      successor_slot_id: successorDirective.slot_id,
      successor_slot_directive_digest: successorDirective.directive_digest,
      successor_slot_directive_admission_receipt_digest: digestCanonical(successorDirectiveAdmissionReceipt),
      successor_cadence_index: successorDirective.cadence_index,
      successor_deadline_monotonic_ns: successorDirective.deadline_monotonic_ns,
      g0_writer_binding_digest: executionBinding.g0_writer_binding_digest,
    }, {
      directive,
      directiveAdmissionReceipt,
      executionBindingReceipt,
      provenanceEvidence,
      rootGapReceipts,
      aggregateGapReceipt,
      successorDirective,
      successorDirectiveAdmissionReceipt,
      previousRootStates: priorStates,
      nextRootStates: nextStates,
      persistedEvidenceManifest: persistedEvidence ?? null,
      persistedSlotPlan: persistedPlan ?? null,
      persistedPartialPhases: Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => [
        rootId, this.phases.get(`${directive.slot_id}:${rootId}:SIGNED_PARTIAL`) ?? null,
      ])),
    });
    const closureAdmissionPredecessorSequence = successorDirectiveAdmissionReceipt.post_admission_aen_event_head_sequence;
    const closureAdmissionPredecessorDigest = successorDirectiveAdmissionReceipt.post_admission_aen_event_head_digest;
    const closureAdmissionSequence = String(BigInt(closureAdmissionPredecessorSequence) + 1n);
    const closureAdmissionEventId = `sector14:stale-gap:${directive.slot_id}:closure-admit`;
    const closureAdmissionEventHash = digestCanonical({
      schema: 'agng.sector14.stale-slot-directive-gap-closure-admission-event.v1',
      event_id: closureAdmissionEventId,
      event_sequence: closureAdmissionSequence,
      previous_event_hash: closureAdmissionPredecessorDigest,
      actor: 'MINI/G0',
      event_type: 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE_ADMITTED',
      subject_type: 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE',
      subject_id: closureResult.receipt_digest,
      payload_digest: closureResult.receipt_digest,
    });
    const closureAdmissionLedgerEvent = {
      event_id: closureAdmissionEventId,
      event_sequence: closureAdmissionSequence,
      previous_event_hash: closureAdmissionPredecessorDigest,
      event_hash: closureAdmissionEventHash,
      actor: 'MINI/G0',
      event_type: 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE_ADMITTED',
      subject_type: 'SECTOR14_STALE_SLOT_DIRECTIVE_GAP_CLOSURE',
      subject_id: closureResult.receipt_digest,
      payload_digest: closureResult.receipt_digest,
    };
    const closureAdmissionResult = createStaleSlotDirectiveGapClosureAdmissionReceipt({
      closure_receipt_digest: closureResult.receipt_digest,
      slot_directive_digest: directiveDigest,
      aggregate_gap_receipt_digest: digestCanonical(aggregateGapReceipt),
      successor_slot_directive_digest: successorDirective.directive_digest,
      successor_slot_directive_admission_receipt_digest: digestCanonical(successorDirectiveAdmissionReceipt),
      predecessor_aen_event_head_sequence: closureAdmissionPredecessorSequence,
      predecessor_aen_event_head_digest: closureAdmissionPredecessorDigest,
      admission_event_id: closureAdmissionEventId,
      admission_event_sequence: closureAdmissionSequence,
      admission_event_hash: closureAdmissionEventHash,
      post_admission_aen_event_head_sequence: closureAdmissionSequence,
      post_admission_aen_event_head_digest: closureAdmissionEventHash,
      g0_writer_binding_digest: executionBinding.g0_writer_binding_digest,
    }, {
      closure: closureResult.receipt,
      directive,
      aggregateGapReceipt,
      successorDirective,
      successorDirectiveAdmissionReceipt,
      ledgerEvent: closureAdmissionLedgerEvent,
      expectedG0WriterBindingDigest: executionBinding.g0_writer_binding_digest,
    });
    const bundle = {
      closure_receipt: closureResult.receipt,
      closure_receipt_digest: closureResult.receipt_digest,
      closure_admission_receipt: closureAdmissionResult.receipt,
      closure_admission_receipt_digest: closureAdmissionResult.receipt_digest,
      closure_admission_ledger_event: closureAdmissionLedgerEvent,
      root_gap_receipts: rootGapReceipts,
      aggregate_gap_receipt: aggregateGapReceipt,
      successor_slot_directive: successorDirective,
      successor_slot_directive_admission_receipt: successorDirectiveAdmissionReceipt,
      previous_root_states: priorStates,
      next_root_states: nextStates,
      persisted_evidence_manifest: persistedEvidence ?? null,
      persisted_slot_plan: persistedPlan ?? null,
      persisted_partial_phases: Object.fromEntries(REQUIRED_ROOT_IDS.map((rootId) => [
        rootId, this.phases.get(`${directive.slot_id}:${rootId}:SIGNED_PARTIAL`) ?? null,
      ])),
    };

    for (const rootId of REQUIRED_ROOT_IDS) {
      this.states.set(rootId, nextStates[rootId]);
      this.stateDigests.set(rootId, digestCanonical(nextStates[rootId]));
      this.rootGapReceipts.set(digestCanonical(rootGapById[rootId]), rootGapById[rootId]);
    }
    this.aggregateGaps.set(digestCanonical(aggregateGapReceipt), aggregateGapReceipt);
    this.pendingSlotDirectiveDigests.delete(directive.slot_id);
    this.consumedSlotDirectiveDigests.set(directiveDigest, closureResult.receipt_digest);
    this.successorSlotDirectives.set(successorDirective.slot_id, successorDirective);
    this.pendingSlotDirectiveDigests.set(successorDirective.slot_id, successorDirective.directive_digest);
    this.slotDirectiveAdvancements.set(directiveDigest, {
      consumed_slot_directive_digest: directiveDigest,
      consumed_cadence_index: directive.cadence_index,
      slot_id: directive.slot_id,
      slot_plan_digest: persistedPlan ? digestCanonical(persistedPlan) : null,
      stale_gap_closure_digest: closureResult.receipt_digest,
      successor_slot_directive_digest: successorDirective.directive_digest,
      successor_slot_id: successorDirective.slot_id,
      successor_cadence_index: successorDirective.cadence_index,
      successor_deadline_monotonic_ns: successorDirective.deadline_monotonic_ns,
    });
    this.staleSlotDirectiveGapClosures.set(directiveDigest, structuredClone(bundle));
    return structuredClone(bundle);
  }

  async commitSlotAdmissions(record, guard) {
    if (!guard || guard.schema !== 'agng.sector14.atomic-slot-commit-guard.v1' ||
        guard.require_in_transaction_clock_sample !== true ||
        guard.require_pending_slot_directive_cas !== true ||
        typeof guard.slot_directive_digest !== 'string' || !SHA256_HEX.test(guard.slot_directive_digest) ||
        typeof guard.slot_directive_admission_receipt_digest !== 'string' || !SHA256_HEX.test(guard.slot_directive_admission_receipt_digest) ||
        typeof guard.slot_execution_binding_receipt_digest !== 'string' || !SHA256_HEX.test(guard.slot_execution_binding_receipt_digest) ||
        typeof guard.slot_execution_provenance_evidence_digest !== 'string' || !SHA256_HEX.test(guard.slot_execution_provenance_evidence_digest) ||
        ['slot_execution_sector12_5_binding_digest',
          'slot_execution_finality_ancestry_validation_admission_digest',
          'slot_execution_finality_provenance_digest']
          .some((key) => typeof guard[key] !== 'string' || !SHA256_HEX.test(guard[key])) ||
        !['ADOPTED_ANCHOR_BOOTSTRAP', 'SECTOR14_VALIDATED_FINALITY']
          .includes(guard.slot_execution_finality_source_kind) ||
        typeof guard.consumed_cadence_index !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(guard.consumed_cadence_index) ||
        typeof guard.successor_cadence_index !== 'string' || !/^[1-9][0-9]*$/u.test(guard.successor_cadence_index) ||
        typeof guard.successor_deadline_monotonic_ns !== 'string' || !/^[1-9][0-9]*$/u.test(guard.successor_deadline_monotonic_ns) ||
        guard.coordinator_observed_monotonic_ns === undefined) {
      fail('ATOMIC_SLOT_CLOCK_GUARD_REQUIRED', 'Atomic slot commit requires the final coordinator clock/auth/directive-CAS guard');
    }
    if (this.aggregates.has(record.slot_id)) {
      const existing = this.aggregates.get(record.slot_id);
      if (digestCanonical(existing) !== digestCanonical(record)) {
        fail('AGGREGATE_CONFLICT', 'Aggregate slot already committed with different bytes');
      }
      return existing;
    }
    const plan = this.slotPlans.get(record.slot_id);
    const pendingDirectiveDigest = this.pendingSlotDirectiveDigests.get(record.slot_id);
    if (!plan || record.slot_plan_digest !== digestCanonical(plan) ||
        record.slot_directive_digest !== guard.slot_directive_digest ||
        record.slot_directive_admission_receipt_digest !== guard.slot_directive_admission_receipt_digest ||
        record.slot_execution_binding_receipt_digest !== guard.slot_execution_binding_receipt_digest ||
        record.slot_execution_provenance_evidence_digest !== guard.slot_execution_provenance_evidence_digest ||
        plan.slot_directive_digest !== guard.slot_directive_digest ||
        plan.slot_directive_admission_receipt_digest !== guard.slot_directive_admission_receipt_digest ||
        plan.slot_execution_binding_receipt_digest !== guard.slot_execution_binding_receipt_digest ||
        plan.slot_execution_provenance_evidence_digest !== guard.slot_execution_provenance_evidence_digest ||
        plan.cadence_index !== guard.consumed_cadence_index ||
        pendingDirectiveDigest !== guard.slot_directive_digest) {
      fail('SLOT_DIRECTIVE_CAS_CONFLICT', 'Atomic slot commit did not consume the exact pending durable slot directive');
    }
    if (!Array.isArray(record.roots) || record.roots.length !== 3) {
      fail('ATOMIC_SLOT_INCOMPLETE', 'Atomic slot commit requires all three root admissions');
    }
    const nextStates = new Map(this.states);
    const nextIds = new Map(this.idempotency);
    const nextStateDigests = new Map(this.stateDigests);
    for (const result of record.roots) {
      if (nextIds.has(result.idempotency_key)) fail('IDEMPOTENCY_CONFLICT', 'Root idempotency key already exists');
      nextStates.set(result.root_id, result.admission.state);
      nextStateDigests.set(result.root_id, digestCanonical(result.admission.state));
      nextIds.set(result.idempotency_key, result);
    }
    this.states = nextStates;
    this.idempotency = nextIds;
    this.stateDigests = nextStateDigests;
    this.aggregates.set(record.slot_id, record);
    this.pendingSlotDirectiveDigests.delete(record.slot_id);
    this.consumedSlotDirectiveDigests.set(guard.slot_directive_digest, record.slot_plan_digest);
    const successorBinding = {
      activated: true,
      host_id: plan.host_id,
      host_binding_digest: plan.host_binding_digest,
      policy_digest: plan.policy_digest,
      g0_writer_binding_digest: plan.g0_writer_binding_digest,
      cadence_anchor_monotonic_ns: plan.cadence_anchor_monotonic_ns,
      cadence_boot_session_id: plan.boot_session_id,
      signer_key_fingerprint: plan.signer_key_fingerprint,
      aen_epoch_id: plan.aen_epoch_id,
      aen_fence: plan.aen_fence,
      aen_event_head_sequence: plan.aen_event_head_sequence,
      aen_event_head_digest: plan.aen_event_head_digest,
      chain_id: plan.chain_id,
      finalized_height: plan.finalized_height,
      finalized_block_hash: plan.finalized_block_hash,
    };
    const successorBody = {
      schema: 'agng.sector14.durable-slot-directive.v1',
      authority: 'MINI/G0',
      store_scope: this.scope,
      durability: 'G0_ATOMIC_DURABLE_SLOT_DIRECTIVE',
      directive_status: 'PENDING',
      slot_id: `hourly:${digestCanonical(plan.boot_session_id).slice(0, 24)}:${guard.successor_cadence_index}`,
      host_id: plan.host_id,
      boot_session_id: plan.boot_session_id,
      cadence_index: guard.successor_cadence_index,
      deadline_monotonic_ns: guard.successor_deadline_monotonic_ns,
      binding: successorBinding,
    };
    const successorDirective = { ...successorBody, directive_digest: digestCanonical(successorBody) };
    this.successorSlotDirectives.set(successorDirective.slot_id, successorDirective);
    this.pendingSlotDirectiveDigests.set(successorDirective.slot_id, successorDirective.directive_digest);
    this.slotDirectiveAdvancements.set(guard.slot_directive_digest, {
      consumed_slot_directive_digest: guard.slot_directive_digest,
      consumed_cadence_index: guard.consumed_cadence_index,
      slot_id: record.slot_id,
      slot_plan_digest: record.slot_plan_digest,
      successor_slot_directive_digest: successorDirective.directive_digest,
      successor_slot_id: successorDirective.slot_id,
      successor_cadence_index: successorDirective.cadence_index,
      successor_deadline_monotonic_ns: successorDirective.deadline_monotonic_ns,
    });
    return record;
  }
}
