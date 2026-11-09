ALTER TABLE "cloud_provider_execution_authorizations"
  ADD COLUMN "uncertainty_operation_id" uuid,
  ADD COLUMN "uncertainty_reason" text,
  ADD COLUMN "uncertainty_evidence_sha256" text,
  ADD COLUMN "uncertainty_receipt_sha256" text,
  ADD COLUMN "uncertainty_recorded_at" timestamptz,
  ADD COLUMN "uncertainty_resolution_basis" text,
  ADD COLUMN "uncertainty_resolution_evidence_sha256" text,
  ADD COLUMN "uncertainty_resolution_command_id" uuid,
  ADD COLUMN "uncertainty_resolution_command_sha256" text,
  ADD COLUMN "uncertainty_resolution_job_row_version" integer,
  ADD COLUMN "uncertainty_resolved_at" timestamptz;

ALTER TABLE "cloud_provider_execution_authorizations"
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_sha_ck"
  CHECK (("uncertainty_evidence_sha256" IS NULL
      OR "uncertainty_evidence_sha256" ~ '^[a-f0-9]{64}$')
    AND ("uncertainty_receipt_sha256" IS NULL
      OR "uncertainty_receipt_sha256" ~ '^[a-f0-9]{64}$')),
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_reason_ck"
  CHECK ("uncertainty_reason" IS NULL OR "uncertainty_reason" IN (
    'network_or_timeout_after_start','provider_usage_missing',
    'provider_usage_outside_authorization','provider_response_lost_after_start',
    'local_crash_after_provider_response','canonical_persistence_failed_after_response'
  )),
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_status_ck"
  CHECK (("status" = 'uncertain') = ("uncertainty_reason" IS NOT NULL)),
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_binding_ck"
  CHECK (("uncertainty_operation_id" IS NULL
      AND "uncertainty_reason" IS NULL
      AND "uncertainty_evidence_sha256" IS NULL
      AND "uncertainty_receipt_sha256" IS NULL
      AND "uncertainty_recorded_at" IS NULL)
    OR ("uncertainty_reason" IS NOT NULL
      AND "uncertainty_evidence_sha256" IS NOT NULL
      AND (("uncertainty_operation_id" IS NULL
          AND "uncertainty_receipt_sha256" IS NULL
          AND "uncertainty_recorded_at" IS NULL)
        OR ("uncertainty_operation_id" IS NOT NULL
      AND "uncertainty_receipt_sha256" IS NOT NULL
      AND "uncertainty_recorded_at" IS NOT NULL))));

ALTER TABLE "cloud_provider_execution_authorizations"
  DROP CONSTRAINT "cloud_provider_authorizations_status_ck",
  DROP CONSTRAINT "cloud_provider_authorizations_uncertainty_status_ck";

ALTER TABLE "cloud_provider_execution_authorizations"
  ADD CONSTRAINT "cloud_provider_authorizations_status_ck"
  CHECK ("status" IN (
    'requested','authorized','start_requested','start_authorized','abort_requested','aborted',
    'started','settlement_pending','settled','release_requested','denied','expired','uncertain',
    'resolved_uncertain'
  )),
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_status_ck"
  CHECK (("status" IN ('uncertain','resolved_uncertain')) = ("uncertainty_reason" IS NOT NULL)),
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_resolution_sha_ck"
  CHECK (("uncertainty_resolution_evidence_sha256" IS NULL
      OR "uncertainty_resolution_evidence_sha256" ~ '^[a-f0-9]{64}$')
    AND ("uncertainty_resolution_command_sha256" IS NULL
      OR "uncertainty_resolution_command_sha256" ~ '^[a-f0-9]{64}$')),
  ADD CONSTRAINT "cloud_provider_authorizations_uncertainty_resolution_ck"
  CHECK (("status" <> 'resolved_uncertain'
      AND "uncertainty_resolution_basis" IS NULL
      AND "uncertainty_resolution_evidence_sha256" IS NULL
      AND "uncertainty_resolution_command_id" IS NULL
      AND "uncertainty_resolution_command_sha256" IS NULL
      AND "uncertainty_resolution_job_row_version" IS NULL
      AND "uncertainty_resolved_at" IS NULL)
    OR ("status" = 'resolved_uncertain'
      AND "uncertainty_resolution_basis" IN ('exact_provider_dashboard','conservative_maximum')
      AND "uncertainty_resolution_evidence_sha256" IS NOT NULL
      AND "uncertainty_resolution_command_id" IS NOT NULL
      AND "uncertainty_resolution_command_sha256" IS NOT NULL
      AND "uncertainty_resolution_job_row_version" >= 0
      AND "uncertainty_resolved_at" IS NOT NULL));

ALTER TABLE "cloud_admin_commands"
  DROP CONSTRAINT "cloud_admin_commands_kind_ck";

ALTER TABLE "cloud_admin_commands"
  ADD CONSTRAINT "cloud_admin_commands_kind_ck"
  CHECK ("command_kind" IN (
    'check_queue','stop_claiming','resume_claiming','pause_provider','resume_provider',
    'pair_device','repair_device','rotate_device','approve_member','suspend_member','set_quota',
    'inspect_member','export_member','delete_member','set_member_status','assign_quota_profile',
    'publish_quota_definition','publish_profile_definition','publish_source_release_definition',
    'set_global_intake','revoke_device','begin_device_rotation','reconcile_job','retry_delivery',
    'pair_station','re_pair_station','unpair_device','reject_member','reactivate_member',
    'revoke_member','publish_profile','revoke_profile','publish_source_release',
    'revoke_source_release','inspect_bounded_audit','quarantine_upload','release_upload',
    'delete_upload','cancel_job','retry_job','pause_provider_spend','resume_provider_spend',
    'resolve_provider_uncertainty','export_member_data','initiate_account_deletion',
    'reconcile_cleanup','reconcile_delivery','reconcile_deletion','retry_deletion'
  ));
