ALTER TABLE "cloud_extension_settings"
  ADD COLUMN "provider_spend_paused" boolean DEFAULT true NOT NULL,
  ADD COLUMN "last_command_reconciled_at" timestamptz,
  ADD COLUMN "control_snapshot" jsonb,
  ADD COLUMN "control_snapshot_sha256" text,
  ADD COLUMN "control_snapshot_cursor" text,
  ADD COLUMN "control_snapshot_fetched_at" timestamptz,
  ADD COLUMN "authoritative_control_row_version" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "cloud_extension_settings_row_version_ck" CHECK ("row_version" >= 0 AND "authoritative_control_row_version" >= 0),
  ADD CONSTRAINT "cloud_extension_settings_snapshot_ck" CHECK (("control_snapshot_sha256" IS NULL OR "control_snapshot_sha256" ~ '^[a-f0-9]{64}$') AND ("control_snapshot_cursor" IS NULL OR "control_snapshot_cursor" ~ '^(0|[1-9][0-9]{0,18})$') AND ("control_snapshot" IS NULL OR octet_length("control_snapshot"::text) <= 262144));
--> statement-breakpoint

CREATE TABLE "cloud_bridge_devices" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "device_id" uuid NOT NULL,
  "key_version" integer NOT NULL,
  "public_key_fingerprint" text NOT NULL,
  "protocol_version" text NOT NULL,
  "build_identity" text NOT NULL,
  "status" "cloud_bridge_status" DEFAULT 'unpaired' NOT NULL,
  "paired_at" timestamptz,
  "rotated_at" timestamptz,
  "revoked_at" timestamptz,
  "unpaired_at" timestamptz,
  "last_heartbeat_at" timestamptz,
  "last_claim_at" timestamptz,
  "last_delivery_at" timestamptz,
  "row_version" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_bridge_devices_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_bridge_devices_device_uq" UNIQUE ("tenant_id", "device_id"),
  CONSTRAINT "cloud_bridge_devices_key_uq" UNIQUE ("tenant_id", "device_id", "key_version"),
  CONSTRAINT "cloud_bridge_devices_key_version_ck" CHECK ("key_version" > 0),
  CONSTRAINT "cloud_bridge_devices_fingerprint_ck" CHECK ("public_key_fingerprint" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_bridge_devices_protocol_ck" CHECK ("protocol_version" ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  CONSTRAINT "cloud_bridge_devices_build_ck" CHECK (length("build_identity") BETWEEN 8 AND 128),
  CONSTRAINT "cloud_bridge_devices_row_version_ck" CHECK ("row_version" >= 0)
);
--> statement-breakpoint
CREATE INDEX "cloud_bridge_devices_status_idx" ON "cloud_bridge_devices" ("tenant_id", "status");
--> statement-breakpoint

CREATE TABLE "cloud_pairing_ceremonies" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "enrollment_id" uuid NOT NULL,
  "ceremony_kind" text DEFAULT 'pair' NOT NULL,
  "operation_id" uuid,
  "actor_user_id" text NOT NULL,
  "owner_command_id" uuid,
  "owner_command_sha256" text,
  "owner_confirmation_sha256" text,
  "enrollment_code_sha256" text NOT NULL,
  "public_key_fingerprint" text NOT NULL,
  "prior_public_key_fingerprint" text,
  "current_key_version" integer,
  "next_key_version" integer,
  "protocol_version" text NOT NULL,
  "build_identity" text NOT NULL,
  "status" text DEFAULT 'pending' NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "maximum_attempts" integer DEFAULT 5 NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "confirmation_receipt" jsonb,
  "confirmation_receipt_sha256" text,
  "cloud_activated_at" timestamptz,
  "local_staged_at" timestamptz,
  "consumed_at" timestamptz,
  "device_id" uuid,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_pairing_ceremonies_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_pairing_ceremonies_enrollment_uq" UNIQUE ("tenant_id", "enrollment_id"),
  CONSTRAINT "cloud_pairing_ceremonies_actor_fk" FOREIGN KEY ("tenant_id", "actor_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cloud_pairing_ceremonies_code_sha_ck" CHECK ("enrollment_code_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_pairing_ceremonies_key_sha_ck" CHECK ("public_key_fingerprint" ~ '^[a-f0-9]{64}$' AND ("prior_public_key_fingerprint" IS NULL OR "prior_public_key_fingerprint" ~ '^[a-f0-9]{64}$') AND ("owner_command_sha256" IS NULL OR "owner_command_sha256" ~ '^[a-f0-9]{64}$') AND ("owner_confirmation_sha256" IS NULL OR "owner_confirmation_sha256" ~ '^[a-f0-9]{64}$') AND ("confirmation_receipt_sha256" IS NULL OR "confirmation_receipt_sha256" ~ '^[a-f0-9]{64}$')),
  CONSTRAINT "cloud_pairing_ceremonies_status_ck" CHECK ("status" IN ('pending','challenge_verified','paired','cloud_activated','local_staged','expired','consumed','cancelled','failed')),
  CONSTRAINT "cloud_pairing_ceremonies_kind_ck" CHECK ("ceremony_kind" IN ('pair','rotate','re_pair') AND (("ceremony_kind" = 'pair' AND "operation_id" IS NULL AND "owner_command_id" IS NULL AND "owner_command_sha256" IS NULL AND "owner_confirmation_sha256" IS NULL AND "prior_public_key_fingerprint" IS NULL AND "current_key_version" IS NULL AND "next_key_version" IS NULL) OR ("ceremony_kind" IN ('rotate','re_pair') AND "operation_id" IS NOT NULL AND "owner_command_id" IS NOT NULL AND "owner_command_sha256" IS NOT NULL AND "owner_confirmation_sha256" IS NOT NULL AND "prior_public_key_fingerprint" IS NOT NULL AND "current_key_version" > 0 AND "next_key_version" = "current_key_version" + 1))),
  CONSTRAINT "cloud_pairing_ceremonies_attempt_ck" CHECK ("maximum_attempts" BETWEEN 1 AND 10 AND "attempt_count" BETWEEN 0 AND "maximum_attempts"),
  CONSTRAINT "cloud_pairing_ceremonies_consumption_ck" CHECK ((("status" IN ('paired','consumed')) = ("consumed_at" IS NOT NULL)) AND (("confirmation_receipt" IS NULL) = ("confirmation_receipt_sha256" IS NULL)) AND ("status" IN ('cloud_activated','local_staged','consumed') OR "ceremony_kind" = 'pair' OR ("confirmation_receipt" IS NULL AND "cloud_activated_at" IS NULL AND "local_staged_at" IS NULL)))
);
--> statement-breakpoint
CREATE INDEX "cloud_pairing_ceremonies_pending_idx" ON "cloud_pairing_ceremonies" ("tenant_id", "status", "expires_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_pairing_ceremonies_operation_uq" ON "cloud_pairing_ceremonies" ("tenant_id", "operation_id") WHERE "operation_id" IS NOT NULL;
--> statement-breakpoint

ALTER TABLE "cloud_member_mappings"
  RENAME COLUMN "identity_subject" TO "identity_subject_sha256";
--> statement-breakpoint
ALTER TABLE "cloud_member_mappings"
  DROP CONSTRAINT "cloud_member_mappings_subject_uq",
  DROP CONSTRAINT "cloud_member_mappings_identity_subject_ck";
--> statement-breakpoint
UPDATE "cloud_member_mappings"
SET "identity_subject_sha256" = encode(sha256(convert_to("identity_subject_sha256", 'UTF8')), 'hex');
--> statement-breakpoint
ALTER TABLE "cloud_member_mappings"
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "cloud_member_mappings_row_version_ck" CHECK ("row_version" >= 0),
  ADD CONSTRAINT "cloud_member_mappings_identity_subject_sha_ck" CHECK ("identity_subject_sha256" ~ '^[a-f0-9]{64}$');
--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_member_mappings_subject_sha_uq"
  ON "cloud_member_mappings" ("tenant_id", "identity_subject_sha256");
--> statement-breakpoint
ALTER TABLE "cloud_processing_profiles"
  ADD COLUMN "profile_sha256" text DEFAULT '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a' NOT NULL,
  ADD COLUMN "model_policy_id" text DEFAULT 'provider-disabled' NOT NULL,
  ADD COLUMN "model_policy_checksum" text DEFAULT '0000000000000000000000000000000000000000000000000000000000000000' NOT NULL,
  ADD COLUMN "max_input_tokens" integer DEFAULT 1 NOT NULL,
  ADD COLUMN "max_output_tokens" integer DEFAULT 1 NOT NULL,
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "cloud_processing_profiles_sha_ck" CHECK ("profile_sha256" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "cloud_processing_profiles_model_policy_ck" CHECK ("model_policy_id" ~ '^[A-Za-z0-9._:-]{3,128}$' AND "model_policy_checksum" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "cloud_processing_profiles_provider_token_ck" CHECK ("max_input_tokens" BETWEEN 1 AND 200000 AND "max_output_tokens" BETWEEN 1 AND 100000),
  ADD CONSTRAINT "cloud_processing_profiles_row_version_ck" CHECK ("row_version" >= 0);
--> statement-breakpoint
ALTER TABLE "cloud_processing_profiles" ALTER COLUMN "profile_sha256" DROP DEFAULT;
--> statement-breakpoint
ALTER TABLE "cloud_source_releases"
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "cloud_source_releases_row_version_ck" CHECK ("row_version" >= 0);
--> statement-breakpoint

ALTER TABLE "cloud_job_mappings"
  ADD COLUMN "claim_envelope_sha256" text DEFAULT '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a' NOT NULL,
  ADD COLUMN "claim_envelope" jsonb DEFAULT '{}'::jsonb NOT NULL,
  ADD COLUMN "local_mapping_key_sha256" text,
  ADD COLUMN "acceptance_evidence_sha256" text,
  ADD COLUMN "queue_job_id" text,
  ADD COLUMN "lease_token_sha256" text DEFAULT '7471500b2ef475ed4c9a697296a9ef1f60721d00d25e5beb27cd779d3ce69a61' NOT NULL,
  ADD COLUMN "lease_row_version" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "lease_expires_at" timestamptz DEFAULT '-infinity'::timestamptz NOT NULL,
  ADD COLUMN "last_event_sequence" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "cancellation_requested_at" timestamptz,
  ADD CONSTRAINT "cloud_job_mappings_claim_sha_ck" CHECK ("claim_envelope_sha256" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "cloud_job_mappings_local_mapping_sha_ck" CHECK ("local_mapping_key_sha256" IS NULL OR "local_mapping_key_sha256" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "cloud_job_mappings_acceptance_evidence_sha_ck" CHECK ("acceptance_evidence_sha256" IS NULL OR "acceptance_evidence_sha256" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "cloud_job_mappings_lease_sha_ck" CHECK ("lease_token_sha256" ~ '^[a-f0-9]{64}$'),
  ADD CONSTRAINT "cloud_job_mappings_lease_version_ck" CHECK ("lease_row_version" >= 0 AND "last_event_sequence" >= 0),
  ADD CONSTRAINT "cloud_job_mappings_claim_size_ck" CHECK (octet_length("claim_envelope"::text) <= 1048576);
--> statement-breakpoint
ALTER TABLE "cloud_job_mappings"
  ALTER COLUMN "claim_envelope_sha256" DROP DEFAULT,
  ALTER COLUMN "claim_envelope" DROP DEFAULT,
  ALTER COLUMN "lease_token_sha256" DROP DEFAULT,
  ALTER COLUMN "lease_row_version" DROP DEFAULT,
  ALTER COLUMN "lease_expires_at" DROP DEFAULT;
--> statement-breakpoint

CREATE TABLE "cloud_ingress_download_operations" (
  "operation_id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_job_mapping_id" uuid NOT NULL,
  "member_tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_upload_id" uuid NOT NULL,
  "idempotency_key" text NOT NULL,
  "lease_token_sha256" text NOT NULL,
  "expected_row_version" integer NOT NULL,
  "status" text DEFAULT 'requested' NOT NULL,
  "authorization_generation" integer DEFAULT 0 NOT NULL,
  "download_authorization_id" uuid,
  "capability_sha256" text,
  "capability_expires_at" timestamptz,
  "completed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_ingress_download_operations_tenant_id_uq" UNIQUE ("tenant_id", "operation_id"),
  CONSTRAINT "cloud_ingress_download_operations_upload_uq" UNIQUE ("tenant_id", "cloud_job_mapping_id", "cloud_upload_id"),
  CONSTRAINT "cloud_ingress_download_operations_job_fk" FOREIGN KEY ("tenant_id", "cloud_job_mapping_id") REFERENCES "cloud_job_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_ingress_download_operations_identity_ck" CHECK ("member_tenant_id" <> "tenant_id" AND length("idempotency_key") BETWEEN 8 AND 128 AND "lease_token_sha256" ~ '^[a-f0-9]{64}$' AND "expected_row_version" >= 0),
  CONSTRAINT "cloud_ingress_download_operations_state_ck" CHECK ("status" IN ('requested','authorized','completed') AND "authorization_generation" >= 0 AND (("authorization_generation" = 0) = ("download_authorization_id" IS NULL)) AND (("download_authorization_id" IS NULL) = ("capability_sha256" IS NULL)) AND (("download_authorization_id" IS NULL) = ("capability_expires_at" IS NULL)) AND ("capability_sha256" IS NULL OR "capability_sha256" ~ '^[a-f0-9]{64}$') AND (("status" = 'completed') = ("completed_at" IS NOT NULL)))
);
--> statement-breakpoint

CREATE TABLE "cloud_imported_uploads" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_job_mapping_id" uuid NOT NULL,
  "member_tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_upload_id" uuid NOT NULL,
  "cloud_object_id" uuid NOT NULL,
  "object_key_sha256" text NOT NULL,
  "source_sha256" text NOT NULL,
  "expected_bytes" integer NOT NULL,
  "media_type" text NOT NULL,
  "storage_locator" text NOT NULL,
  "download_authorization_id" uuid NOT NULL,
  "capability_sha256" text NOT NULL,
  "normalized_sha256" text,
  "normalized_storage_locator" text,
  "ingestion_version" text,
  "chunk_count" integer,
  "regex_hit_count" integer,
  "regex_index_sha256" text,
  "status" text DEFAULT 'downloaded' NOT NULL,
  "downloaded_at" timestamptz DEFAULT now() NOT NULL,
  "imported_at" timestamptz,
  "deleted_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_imported_uploads_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_imported_uploads_member_upload_uq" UNIQUE ("tenant_id", "member_tenant_id", "cloud_upload_id"),
  CONSTRAINT "cloud_imported_uploads_job_fk" FOREIGN KEY ("tenant_id", "cloud_job_mapping_id") REFERENCES "cloud_job_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_imported_uploads_identity_ck" CHECK ("cloud_upload_id" = "cloud_object_id" AND "member_tenant_id" <> "tenant_id"),
  CONSTRAINT "cloud_imported_uploads_sha_ck" CHECK ("object_key_sha256" ~ '^[a-f0-9]{64}$' AND "source_sha256" ~ '^[a-f0-9]{64}$' AND "capability_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_imported_uploads_size_ck" CHECK ("expected_bytes" BETWEEN 1 AND 10485760),
  CONSTRAINT "cloud_imported_uploads_media_ck" CHECK (length("media_type") BETWEEN 1 AND 100),
  CONSTRAINT "cloud_imported_uploads_locator_ck" CHECK ("storage_locator" LIKE 'local-cloud-private:v1/ingress/%' AND length("storage_locator") <= 512 AND ("normalized_storage_locator" IS NULL OR ("normalized_storage_locator" LIKE 'local-normalized:v1/%' AND length("normalized_storage_locator") <= 512))),
  CONSTRAINT "cloud_imported_uploads_normalized_ck" CHECK (("normalized_sha256" IS NULL OR "normalized_sha256" ~ '^[a-f0-9]{64}$') AND ("regex_index_sha256" IS NULL OR "regex_index_sha256" ~ '^[a-f0-9]{64}$') AND ("chunk_count" IS NULL OR "chunk_count" BETWEEN 1 AND 2000) AND ("regex_hit_count" IS NULL OR "regex_hit_count" BETWEEN 0 AND 100000)),
  CONSTRAINT "cloud_imported_uploads_status_ck" CHECK ("status" IN ('downloaded', 'imported', 'quarantined', 'deleted'))
);
--> statement-breakpoint
CREATE INDEX "cloud_imported_uploads_job_idx"
  ON "cloud_imported_uploads" ("tenant_id", "cloud_job_mapping_id");
--> statement-breakpoint

CREATE TABLE "cloud_local_job_progress" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_job_mapping_id" uuid NOT NULL,
  "event_sequence" integer NOT NULL,
  "state" text NOT NULL,
  "safe_code" text NOT NULL,
  "safe_message" text NOT NULL,
  "progress_percent" integer,
  "retryable" boolean DEFAULT false NOT NULL,
  "occurred_at" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_local_job_progress_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_local_job_progress_sequence_uq" UNIQUE ("tenant_id", "cloud_job_mapping_id", "event_sequence"),
  CONSTRAINT "cloud_local_job_progress_job_fk" FOREIGN KEY ("tenant_id", "cloud_job_mapping_id") REFERENCES "cloud_job_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_local_job_progress_sequence_ck" CHECK ("event_sequence" > 0),
  CONSTRAINT "cloud_local_job_progress_state_ck" CHECK ("state" IN ('importing_local', 'accepted_local', 'running_local', 'result_pending_delivery', 'completed', 'cancel_requested', 'cancelled', 'failed_retryable', 'failed_terminal', 'deleting', 'deleted')),
  CONSTRAINT "cloud_local_job_progress_safe_code_ck" CHECK ("safe_code" ~ '^[a-z][a-z0-9_]{0,79}$'),
  CONSTRAINT "cloud_local_job_progress_message_ck" CHECK (length("safe_message") BETWEEN 1 AND 240),
  CONSTRAINT "cloud_local_job_progress_percent_ck" CHECK ("progress_percent" IS NULL OR "progress_percent" BETWEEN 0 AND 100)
);
--> statement-breakpoint
CREATE INDEX "cloud_local_job_progress_job_idx" ON "cloud_local_job_progress" ("tenant_id", "cloud_job_mapping_id", "event_sequence");
--> statement-breakpoint

CREATE TABLE "cloud_provider_execution_authorizations" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_job_mapping_id" uuid NOT NULL,
  "member_tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "authorization_generation" integer DEFAULT 1 NOT NULL,
  "request_idempotency_key" text NOT NULL,
  "provider_authorization_id" uuid,
  "provider_authorization_sha256" text,
  "lease_token_sha256" text,
  "authorized_job_row_version" integer,
  "claim_envelope_sha256" text NOT NULL,
  "model_policy_id" text NOT NULL,
  "model_policy_checksum" text NOT NULL,
  "provider_model" text,
  "input_microusd_per_million_tokens" integer,
  "output_microusd_per_million_tokens" integer,
  "maximum_input_tokens" integer NOT NULL,
  "maximum_output_tokens" integer NOT NULL,
  "maximum_total_tokens" integer NOT NULL,
  "maximum_microusd" bigint NOT NULL,
  "expires_at" timestamptz,
  "status" text DEFAULT 'requested' NOT NULL,
  "provider_request_sha256" text,
  "provider_start_operation_id" uuid,
  "provider_start_receipt_sha256" text,
  "provider_start_resolution_sha256" text,
  "abort_operation_id" uuid,
  "abort_evidence_sha256" text,
  "abort_receipt_sha256" text,
  "release_operation_id" uuid,
  "release_evidence_sha256" text,
  "release_receipt_sha256" text,
  "provider_result_sha256" text,
  "settlement_job_row_version" integer,
  "input_tokens" integer,
  "output_tokens" integer,
  "total_tokens" integer,
  "actual_microusd" bigint,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamptz DEFAULT now() NOT NULL,
  "last_safe_error_code" text,
  "row_version" integer DEFAULT 0 NOT NULL,
  "authorized_at" timestamptz,
  "start_requested_at" timestamptz,
  "cloud_started_at" timestamptz,
  "provider_start_resolved_at" timestamptz,
  "aborted_at" timestamptz,
  "started_at" timestamptz,
  "released_at" timestamptz,
  "settled_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_provider_authorizations_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_provider_authorizations_job_generation_uq" UNIQUE ("tenant_id", "cloud_job_mapping_id", "authorization_generation"),
  CONSTRAINT "cloud_provider_authorizations_idempotency_uq" UNIQUE ("tenant_id", "request_idempotency_key"),
  CONSTRAINT "cloud_provider_authorizations_job_fk" FOREIGN KEY ("tenant_id", "cloud_job_mapping_id") REFERENCES "cloud_job_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_provider_authorizations_sha_ck" CHECK ("claim_envelope_sha256" ~ '^[a-f0-9]{64}$' AND "model_policy_checksum" ~ '^[a-f0-9]{64}$' AND ("provider_authorization_sha256" IS NULL OR "provider_authorization_sha256" ~ '^[a-f0-9]{64}$') AND ("lease_token_sha256" IS NULL OR "lease_token_sha256" ~ '^[a-f0-9]{64}$') AND ("provider_request_sha256" IS NULL OR "provider_request_sha256" ~ '^[a-f0-9]{64}$') AND ("provider_start_receipt_sha256" IS NULL OR "provider_start_receipt_sha256" ~ '^[a-f0-9]{64}$') AND ("provider_start_resolution_sha256" IS NULL OR "provider_start_resolution_sha256" ~ '^[a-f0-9]{64}$') AND ("abort_evidence_sha256" IS NULL OR "abort_evidence_sha256" ~ '^[a-f0-9]{64}$') AND ("abort_receipt_sha256" IS NULL OR "abort_receipt_sha256" ~ '^[a-f0-9]{64}$') AND ("release_evidence_sha256" IS NULL OR "release_evidence_sha256" ~ '^[a-f0-9]{64}$') AND ("release_receipt_sha256" IS NULL OR "release_receipt_sha256" ~ '^[a-f0-9]{64}$') AND ("provider_result_sha256" IS NULL OR "provider_result_sha256" ~ '^[a-f0-9]{64}$')),
  CONSTRAINT "cloud_provider_authorizations_limits_ck" CHECK ("maximum_input_tokens" BETWEEN 1 AND 200000 AND "maximum_output_tokens" BETWEEN 1 AND 100000 AND "maximum_total_tokens" = "maximum_input_tokens" + "maximum_output_tokens" AND "maximum_microusd" BETWEEN 1 AND 100000000),
  CONSTRAINT "cloud_provider_authorizations_status_ck" CHECK ("status" IN ('requested','authorized','start_requested','start_authorized','abort_requested','aborted','started','settlement_pending','settled','release_requested','denied','expired','uncertain')),
  CONSTRAINT "cloud_provider_authorizations_usage_ck" CHECK (("input_tokens" IS NULL OR "input_tokens" >= 0) AND ("output_tokens" IS NULL OR "output_tokens" >= 0) AND ("total_tokens" IS NULL OR "total_tokens" >= 0) AND ("actual_microusd" IS NULL OR "actual_microusd" >= 0) AND ("settlement_job_row_version" IS NULL OR "settlement_job_row_version" >= 0) AND ("total_tokens" IS NULL OR "total_tokens" = COALESCE("input_tokens", 0) + COALESCE("output_tokens", 0))),
  CONSTRAINT "cloud_provider_authorizations_retry_ck" CHECK ("authorization_generation" > 0 AND "attempt_count" BETWEEN 0 AND 20 AND "row_version" >= 0),
  CONSTRAINT "cloud_provider_authorizations_policy_ck" CHECK ("model_policy_id" ~ '^[A-Za-z0-9._:-]{3,128}$' AND ("provider_model" IS NULL OR length("provider_model") BETWEEN 3 AND 128) AND ("input_microusd_per_million_tokens" IS NULL OR "input_microusd_per_million_tokens" BETWEEN 0 AND 100000000) AND ("output_microusd_per_million_tokens" IS NULL OR "output_microusd_per_million_tokens" BETWEEN 0 AND 100000000))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "cloud_provider_authorizations_remote_uq"
  ON "cloud_provider_execution_authorizations" ("tenant_id", "provider_authorization_id")
  WHERE "provider_authorization_id" IS NOT NULL;
--> statement-breakpoint
CREATE INDEX "cloud_provider_authorizations_job_idx"
  ON "cloud_provider_execution_authorizations" ("tenant_id", "cloud_job_mapping_id");
--> statement-breakpoint
CREATE INDEX "cloud_provider_authorizations_due_idx"
  ON "cloud_provider_execution_authorizations" ("tenant_id", "status", "next_attempt_at");
--> statement-breakpoint

CREATE TABLE "cloud_local_results" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_job_mapping_id" uuid NOT NULL,
  "local_artifact_id" uuid,
  "result_sha256" text NOT NULL,
  "provenance_sha256" text NOT NULL,
  "acceptance_evidence_sha256" text NOT NULL,
  "delivery_evidence_sha256" text NOT NULL,
  "result_bytes" integer NOT NULL,
  "result_storage_locator" text NOT NULL,
  "provenance_storage_locator" text NOT NULL,
  "provider_authorization_id" uuid NOT NULL,
  "provider_authorization_sha256" text NOT NULL,
  "provider_request_id_sha256" text,
  "provider_model" text NOT NULL,
  "provider_input_tokens" integer DEFAULT 0 NOT NULL,
  "provider_output_tokens" integer DEFAULT 0 NOT NULL,
  "provider_total_tokens" integer DEFAULT 0 NOT NULL,
  "provider_cost_microusd" bigint DEFAULT 0 NOT NULL,
  "safe_projection" jsonb NOT NULL,
  "projection_sha256" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  CONSTRAINT "cloud_local_results_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_local_results_job_uq" UNIQUE ("tenant_id", "cloud_job_mapping_id"),
  CONSTRAINT "cloud_local_results_job_fk" FOREIGN KEY ("tenant_id", "cloud_job_mapping_id") REFERENCES "cloud_job_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_local_results_artifact_fk" FOREIGN KEY ("tenant_id", "local_artifact_id") REFERENCES "output_artifacts"("tenant_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "cloud_local_results_sha_ck" CHECK ("result_sha256" ~ '^[a-f0-9]{64}$' AND "provenance_sha256" ~ '^[a-f0-9]{64}$' AND "acceptance_evidence_sha256" ~ '^[a-f0-9]{64}$' AND "delivery_evidence_sha256" ~ '^[a-f0-9]{64}$' AND "projection_sha256" ~ '^[a-f0-9]{64}$' AND "provider_authorization_sha256" ~ '^[a-f0-9]{64}$' AND ("provider_request_id_sha256" IS NULL OR "provider_request_id_sha256" ~ '^[a-f0-9]{64}$')),
  CONSTRAINT "cloud_local_results_size_ck" CHECK ("result_bytes" BETWEEN 1 AND 2097152 AND octet_length("safe_projection"::text) <= 4980736),
  CONSTRAINT "cloud_local_results_storage_locator_ck" CHECK ("result_storage_locator" LIKE 'local-cloud-private:v1/artifacts/%' AND "provenance_storage_locator" LIKE 'local-cloud-private:v1/artifacts/%' AND length("result_storage_locator") <= 512 AND length("provenance_storage_locator") <= 512),
  CONSTRAINT "cloud_local_results_provider_usage_ck" CHECK ("provider_input_tokens" >= 0 AND "provider_output_tokens" >= 0 AND "provider_total_tokens" >= 0 AND "provider_cost_microusd" >= 0 AND "provider_total_tokens" >= "provider_input_tokens" AND "provider_total_tokens" >= "provider_output_tokens" AND length("provider_model") BETWEEN 1 AND 200)
);
--> statement-breakpoint

ALTER TABLE "cloud_delivery_outbox"
  ADD COLUMN "cloud_local_result_id" uuid,
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL,
  ADD CONSTRAINT "cloud_delivery_outbox_result_fk" FOREIGN KEY ("tenant_id", "cloud_local_result_id") REFERENCES "cloud_local_results"("tenant_id", "id") ON DELETE RESTRICT,
  ADD CONSTRAINT "cloud_delivery_outbox_row_version_ck" CHECK ("row_version" >= 0),
  DROP CONSTRAINT "cloud_delivery_outbox_projection_size_ck",
  ADD CONSTRAINT "cloud_delivery_outbox_projection_size_ck" CHECK (octet_length("safe_projection"::text) <= 4980736);
--> statement-breakpoint

ALTER TABLE "cloud_deletion_reconciliations"
  ADD COLUMN "command_sha256" text DEFAULT '44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a' NOT NULL,
  ADD COLUMN "acknowledgement_sha256" text,
  ADD COLUMN "idempotency_key" text,
  ADD COLUMN "attempt_count" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "next_attempt_at" timestamptz DEFAULT now() NOT NULL,
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL;
--> statement-breakpoint
UPDATE "cloud_deletion_reconciliations"
SET "idempotency_key" = 'legacy-deletion-' || "cloud_request_id"::text
WHERE "idempotency_key" IS NULL;
--> statement-breakpoint
ALTER TABLE "cloud_deletion_reconciliations"
  ALTER COLUMN "command_sha256" DROP DEFAULT,
  ALTER COLUMN "idempotency_key" SET NOT NULL,
  ADD CONSTRAINT "cloud_deletion_reconciliations_idempotency_uq" UNIQUE ("tenant_id", "idempotency_key"),
  ADD CONSTRAINT "cloud_deletion_reconciliations_sha_ck" CHECK ("command_sha256" ~ '^[a-f0-9]{64}$' AND ("acknowledgement_sha256" IS NULL OR "acknowledgement_sha256" ~ '^[a-f0-9]{64}$')),
  ADD CONSTRAINT "cloud_deletion_reconciliations_retry_ck" CHECK ("attempt_count" BETWEEN 0 AND 20 AND "row_version" >= 0);
--> statement-breakpoint

ALTER TABLE "cloud_admin_commands"
  DROP CONSTRAINT "cloud_admin_commands_kind_ck",
  ADD COLUMN "expected_version" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "command_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  ADD COLUMN "attempt_count" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "next_attempt_at" timestamptz DEFAULT now() NOT NULL,
  ADD COLUMN "sent_at" timestamptz,
  ADD COLUMN "last_safe_error_code" text,
  ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "updated_at" timestamptz DEFAULT now() NOT NULL,
  ADD CONSTRAINT "cloud_admin_commands_kind_ck" CHECK ("command_kind" IN ('check_queue', 'stop_claiming', 'resume_claiming', 'pause_provider', 'resume_provider', 'pair_device', 'repair_device', 'rotate_device', 'approve_member', 'suspend_member', 'set_quota', 'inspect_member', 'export_member', 'delete_member', 'set_member_status', 'assign_quota_profile', 'set_global_intake', 'revoke_device', 'begin_device_rotation', 'reconcile_job', 'retry_delivery', 'pair_station', 're_pair_station', 'unpair_device', 'reject_member', 'reactivate_member', 'revoke_member', 'publish_profile', 'revoke_profile', 'publish_source_release', 'revoke_source_release', 'inspect_bounded_audit', 'quarantine_upload', 'release_upload', 'delete_upload', 'cancel_job', 'retry_job', 'pause_provider_spend', 'resume_provider_spend', 'export_member_data', 'initiate_account_deletion', 'reconcile_cleanup', 'reconcile_delivery', 'reconcile_deletion', 'retry_deletion')),
  ADD CONSTRAINT "cloud_admin_commands_expected_version_ck" CHECK ("expected_version" >= 0),
  ADD CONSTRAINT "cloud_admin_commands_retry_ck" CHECK ("attempt_count" BETWEEN 0 AND 20 AND "row_version" >= 0);
--> statement-breakpoint
ALTER TABLE "cloud_admin_commands" DROP CONSTRAINT "cloud_admin_commands_result_size_ck";
--> statement-breakpoint
ALTER TABLE "cloud_admin_commands"
  ADD CONSTRAINT "cloud_admin_commands_result_size_ck" CHECK (octet_length("safe_result"::text) <= 65536 AND octet_length("command_payload"::text) <= 65536);
--> statement-breakpoint

CREATE INDEX "cloud_admin_commands_due_idx"
  ON "cloud_admin_commands" ("tenant_id", "status", "next_attempt_at")
  WHERE "status" IN ('pending', 'sent');
--> statement-breakpoint

CREATE TABLE "cloud_mailbox_command_receipts" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "command_id" uuid NOT NULL,
  "command_kind" text NOT NULL,
  "command_sha256" text NOT NULL,
  "outcome" text NOT NULL,
  "safe_reason_code" text NOT NULL,
  "acknowledgement_sha256" text NOT NULL,
  "applied_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_mailbox_command_receipts_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_mailbox_command_receipts_command_uq" UNIQUE ("tenant_id", "command_id"),
  CONSTRAINT "cloud_mailbox_command_receipts_kind_ck" CHECK ("command_kind" IN ('reconcile_local_job', 'retry_canonical_delivery')),
  CONSTRAINT "cloud_mailbox_command_receipts_sha_ck" CHECK ("command_sha256" ~ '^[a-f0-9]{64}$' AND "acknowledgement_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_mailbox_command_receipts_outcome_ck" CHECK ("outcome" IN ('applied', 'idempotent', 'rejected')),
  CONSTRAINT "cloud_mailbox_command_receipts_reason_ck" CHECK ("safe_reason_code" ~ '^[a-z][a-z0-9_]{0,79}$')
);
