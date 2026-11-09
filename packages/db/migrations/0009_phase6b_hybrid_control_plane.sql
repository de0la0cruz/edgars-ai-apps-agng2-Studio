CREATE TYPE "cloud_account_status" AS ENUM ('pending_owner_approval', 'active', 'suspended', 'deletion_pending', 'deleted');
--> statement-breakpoint
CREATE TYPE "cloud_bridge_status" AS ENUM ('disabled', 'unpaired', 'online', 'offline', 'paused', 'degraded', 'incompatible_protocol', 'revoked');
--> statement-breakpoint
CREATE TYPE "cloud_publication_status" AS ENUM ('draft', 'active', 'revoked');
--> statement-breakpoint
CREATE TYPE "cloud_local_job_status" AS ENUM ('received', 'accepted_local', 'queued_local', 'running_local', 'result_pending_delivery', 'completed', 'cancelled', 'failed', 'deleting', 'deleted');
--> statement-breakpoint
CREATE TYPE "cloud_outbox_status" AS ENUM ('pending', 'delivering', 'delivered', 'retryable', 'failed_terminal', 'deleted');
--> statement-breakpoint
CREATE TYPE "cloud_admin_command_status" AS ENUM ('pending', 'sent', 'acknowledged', 'failed', 'cancelled');
--> statement-breakpoint

CREATE TABLE "cloud_extension_settings" (
  "tenant_id" uuid PRIMARY KEY REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "extension_enabled" boolean DEFAULT false NOT NULL,
  "intake_paused" boolean DEFAULT true NOT NULL,
  "maintenance_read_only" boolean DEFAULT true NOT NULL,
  "bridge_enabled" boolean DEFAULT false NOT NULL,
  "bridge_status" "cloud_bridge_status" DEFAULT 'disabled' NOT NULL,
  "identity_registration_mode" text DEFAULT 'invite_only' NOT NULL,
  "station_status" text DEFAULT 'offline' NOT NULL,
  "protocol_version" text DEFAULT '1.0.0' NOT NULL,
  "netlify_site_url" text,
  "netlify_deploy_id" text,
  "supabase_project_ref" text,
  "cloud_migration_tag" text,
  "netlify_credit_percent" integer DEFAULT 0 NOT NULL,
  "database_watermark_percent" integer DEFAULT 0 NOT NULL,
  "storage_watermark_percent" integer DEFAULT 0 NOT NULL,
  "egress_watermark_percent" integer DEFAULT 0 NOT NULL,
  "last_signed_heartbeat_at" timestamptz,
  "last_successful_claim_at" timestamptz,
  "last_successful_delivery_at" timestamptz,
  "updated_by_user_id" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_extension_settings_updater_fk" FOREIGN KEY ("tenant_id", "updated_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cloud_extension_settings_identity_mode_ck" CHECK ("identity_registration_mode" IN ('invite_only', 'open')),
  CONSTRAINT "cloud_extension_settings_station_status_ck" CHECK ("station_status" IN ('online', 'offline', 'paused', 'degraded', 'incompatible_protocol')),
  CONSTRAINT "cloud_extension_settings_protocol_ck" CHECK ("protocol_version" ~ '^[0-9]+\.[0-9]+\.[0-9]+$'),
  CONSTRAINT "cloud_extension_settings_site_url_ck" CHECK ("netlify_site_url" IS NULL OR "netlify_site_url" ~ '^https://[^/]+(?:/.*)?$'),
  CONSTRAINT "cloud_extension_settings_watermarks_ck" CHECK (
    "netlify_credit_percent" BETWEEN 0 AND 100 AND
    "database_watermark_percent" BETWEEN 0 AND 100 AND
    "storage_watermark_percent" BETWEEN 0 AND 100 AND
    "egress_watermark_percent" BETWEEN 0 AND 100
  ),
  CONSTRAINT "cloud_extension_settings_fail_closed_ck" CHECK (
    "extension_enabled" OR ("bridge_enabled" = false AND "intake_paused" = true)
  )
);
--> statement-breakpoint

CREATE TABLE "cloud_member_mappings" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_member_id" uuid NOT NULL,
  "member_tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE RESTRICT,
  "identity_subject" text NOT NULL,
  "account_status" "cloud_account_status" DEFAULT 'pending_owner_approval' NOT NULL,
  "accepted_privacy_version" text,
  "accepted_terms_version" text,
  "quota_profile_version" text,
  "provider_allowance_microusd" bigint DEFAULT 0 NOT NULL,
  "approved_by_user_id" text,
  "approved_at" timestamptz,
  "suspended_at" timestamptz,
  "deleted_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_member_mappings_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_member_mappings_cloud_member_uq" UNIQUE ("tenant_id", "cloud_member_id"),
  CONSTRAINT "cloud_member_mappings_subject_uq" UNIQUE ("tenant_id", "identity_subject"),
  CONSTRAINT "cloud_member_mappings_member_tenant_uq" UNIQUE ("tenant_id", "member_tenant_id"),
  CONSTRAINT "cloud_member_mappings_approver_fk" FOREIGN KEY ("tenant_id", "approved_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cloud_member_mappings_identity_subject_ck" CHECK (length("identity_subject") BETWEEN 1 AND 255),
  CONSTRAINT "cloud_member_mappings_provider_allowance_ck" CHECK ("provider_allowance_microusd" >= 0)
);
--> statement-breakpoint
CREATE INDEX "cloud_member_mappings_status_idx" ON "cloud_member_mappings" ("tenant_id", "account_status");
--> statement-breakpoint

CREATE TABLE "cloud_processing_profiles" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "public_profile_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "version" integer NOT NULL,
  "name" text NOT NULL,
  "source_scope" text DEFAULT 'member_uploads_only' NOT NULL,
  "allowed_request_kinds" jsonb DEFAULT '["chat","artifact"]'::jsonb NOT NULL,
  "allowed_artifact_kinds" jsonb DEFAULT '["summary"]'::jsonb NOT NULL,
  "retrieval_limit" integer DEFAULT 8 NOT NULL,
  "output_token_limit" integer DEFAULT 0 NOT NULL,
  "citation_excerpt_limit" integer DEFAULT 0 NOT NULL,
  "provider_allowance_microusd" bigint DEFAULT 0 NOT NULL,
  "semantic_provider_allowed" boolean DEFAULT false NOT NULL,
  "owner_corpus_allowed" boolean DEFAULT false NOT NULL,
  "status" "cloud_publication_status" DEFAULT 'draft' NOT NULL,
  "effective_at" timestamptz,
  "revoked_at" timestamptz,
  "created_by_user_id" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_processing_profiles_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_processing_profiles_public_version_uq" UNIQUE ("tenant_id", "public_profile_id", "version"),
  CONSTRAINT "cloud_processing_profiles_creator_fk" FOREIGN KEY ("tenant_id", "created_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cloud_processing_profiles_version_ck" CHECK ("version" > 0),
  CONSTRAINT "cloud_processing_profiles_scope_ck" CHECK ("source_scope" IN ('member_uploads_only', 'published_corpus_only', 'member_uploads_and_published_corpus')),
  CONSTRAINT "cloud_processing_profiles_limits_ck" CHECK (
    "retrieval_limit" BETWEEN 1 AND 50 AND
    "output_token_limit" BETWEEN 0 AND 32000 AND
    "citation_excerpt_limit" BETWEEN 0 AND 4000 AND
    "provider_allowance_microusd" >= 0
  ),
  CONSTRAINT "cloud_processing_profiles_corpus_ck" CHECK ("owner_corpus_allowed" OR "source_scope" = 'member_uploads_only'),
  CONSTRAINT "cloud_processing_profiles_provider_ck" CHECK ("semantic_provider_allowed" OR "provider_allowance_microusd" = 0)
);
--> statement-breakpoint
CREATE INDEX "cloud_processing_profiles_status_idx" ON "cloud_processing_profiles" ("tenant_id", "status", "effective_at");
--> statement-breakpoint

CREATE TABLE "cloud_source_releases" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "public_release_id" uuid DEFAULT gen_random_uuid() NOT NULL,
  "version" integer NOT NULL,
  "binding_sha256" text NOT NULL,
  "sanitized_source_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "citation_excerpt_limit" integer DEFAULT 0 NOT NULL,
  "status" "cloud_publication_status" DEFAULT 'draft' NOT NULL,
  "effective_at" timestamptz,
  "revoked_at" timestamptz,
  "created_by_user_id" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_source_releases_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_source_releases_public_version_uq" UNIQUE ("tenant_id", "public_release_id", "version"),
  CONSTRAINT "cloud_source_releases_creator_fk" FOREIGN KEY ("tenant_id", "created_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cloud_source_releases_version_ck" CHECK ("version" > 0),
  CONSTRAINT "cloud_source_releases_binding_sha_ck" CHECK ("binding_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_source_releases_excerpt_ck" CHECK ("citation_excerpt_limit" BETWEEN 0 AND 4000)
);
--> statement-breakpoint
CREATE INDEX "cloud_source_releases_status_idx" ON "cloud_source_releases" ("tenant_id", "status", "effective_at");
--> statement-breakpoint

CREATE TABLE "cloud_job_mappings" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_member_mapping_id" uuid NOT NULL,
  "cloud_job_id" uuid NOT NULL,
  "cloud_idempotency_key" text NOT NULL,
  "request_kind" text NOT NULL,
  "request_sha256" text NOT NULL,
  "processing_profile_id" uuid,
  "source_release_id" uuid,
  "local_run_kind" text,
  "local_run_id" uuid,
  "status" "cloud_local_job_status" DEFAULT 'received' NOT NULL,
  "accepted_at" timestamptz,
  "completed_at" timestamptz,
  "deleted_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_job_mappings_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_job_mappings_cloud_job_uq" UNIQUE ("tenant_id", "cloud_job_id"),
  CONSTRAINT "cloud_job_mappings_idempotency_uq" UNIQUE ("tenant_id", "cloud_member_mapping_id", "cloud_idempotency_key"),
  CONSTRAINT "cloud_job_mappings_member_fk" FOREIGN KEY ("tenant_id", "cloud_member_mapping_id") REFERENCES "cloud_member_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_job_mappings_profile_fk" FOREIGN KEY ("tenant_id", "processing_profile_id") REFERENCES "cloud_processing_profiles"("tenant_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "cloud_job_mappings_release_fk" FOREIGN KEY ("tenant_id", "source_release_id") REFERENCES "cloud_source_releases"("tenant_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "cloud_job_mappings_request_kind_ck" CHECK ("request_kind" IN ('chat', 'artifact', 'diagnostic')),
  CONSTRAINT "cloud_job_mappings_request_sha_ck" CHECK ("request_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_job_mappings_local_run_ck" CHECK (("local_run_id" IS NULL) = ("local_run_kind" IS NULL))
);
--> statement-breakpoint
CREATE INDEX "cloud_job_mappings_status_idx" ON "cloud_job_mappings" ("tenant_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE "cloud_delivery_outbox" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_job_mapping_id" uuid NOT NULL,
  "delivery_idempotency_key" text NOT NULL,
  "event_kind" text NOT NULL,
  "safe_projection" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "payload_sha256" text NOT NULL,
  "status" "cloud_outbox_status" DEFAULT 'pending' NOT NULL,
  "attempt_count" integer DEFAULT 0 NOT NULL,
  "next_attempt_at" timestamptz DEFAULT now() NOT NULL,
  "delivered_at" timestamptz,
  "last_safe_error_code" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_delivery_outbox_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_delivery_outbox_idempotency_uq" UNIQUE ("tenant_id", "delivery_idempotency_key"),
  CONSTRAINT "cloud_delivery_outbox_job_fk" FOREIGN KEY ("tenant_id", "cloud_job_mapping_id") REFERENCES "cloud_job_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_delivery_outbox_payload_sha_ck" CHECK ("payload_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_delivery_outbox_attempt_ck" CHECK ("attempt_count" BETWEEN 0 AND 20),
  CONSTRAINT "cloud_delivery_outbox_projection_size_ck" CHECK (octet_length("safe_projection"::text) <= 262144)
);
--> statement-breakpoint
CREATE INDEX "cloud_delivery_outbox_pending_idx" ON "cloud_delivery_outbox" ("tenant_id", "status", "next_attempt_at") WHERE "status" IN ('pending', 'retryable');
--> statement-breakpoint

CREATE TABLE "cloud_deletion_reconciliations" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "cloud_member_mapping_id" uuid NOT NULL,
  "cloud_request_id" uuid NOT NULL,
  "cloud_phase" text DEFAULT 'pending' NOT NULL,
  "local_phase" text DEFAULT 'pending' NOT NULL,
  "storage_phase" text DEFAULT 'pending' NOT NULL,
  "identity_phase" text DEFAULT 'pending' NOT NULL,
  "tombstone_phase" text DEFAULT 'pending' NOT NULL,
  "last_safe_error_code" text,
  "requested_at" timestamptz DEFAULT now() NOT NULL,
  "completed_at" timestamptz,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_deletion_reconciliations_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_deletion_reconciliations_request_uq" UNIQUE ("tenant_id", "cloud_request_id"),
  CONSTRAINT "cloud_deletion_reconciliations_member_fk" FOREIGN KEY ("tenant_id", "cloud_member_mapping_id") REFERENCES "cloud_member_mappings"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "cloud_deletion_reconciliations_cloud_phase_ck" CHECK ("cloud_phase" IN ('pending', 'in_progress', 'complete', 'failed')),
  CONSTRAINT "cloud_deletion_reconciliations_local_phase_ck" CHECK ("local_phase" IN ('pending', 'in_progress', 'complete', 'failed')),
  CONSTRAINT "cloud_deletion_reconciliations_storage_phase_ck" CHECK ("storage_phase" IN ('pending', 'in_progress', 'complete', 'failed')),
  CONSTRAINT "cloud_deletion_reconciliations_identity_phase_ck" CHECK ("identity_phase" IN ('pending', 'in_progress', 'complete', 'failed')),
  CONSTRAINT "cloud_deletion_reconciliations_tombstone_phase_ck" CHECK ("tombstone_phase" IN ('pending', 'in_progress', 'complete', 'failed'))
);
--> statement-breakpoint
CREATE INDEX "cloud_deletion_reconciliations_pending_idx" ON "cloud_deletion_reconciliations" ("tenant_id", "completed_at", "updated_at");
--> statement-breakpoint

CREATE TABLE "cloud_admin_commands" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "actor_user_id" text NOT NULL,
  "command_kind" text NOT NULL,
  "target_type" text NOT NULL,
  "target_id" text,
  "reason" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "status" "cloud_admin_command_status" DEFAULT 'pending' NOT NULL,
  "safe_result" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "acknowledged_at" timestamptz,
  CONSTRAINT "cloud_admin_commands_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_admin_commands_idempotency_uq" UNIQUE ("tenant_id", "idempotency_key"),
  CONSTRAINT "cloud_admin_commands_actor_fk" FOREIGN KEY ("tenant_id", "actor_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "cloud_admin_commands_kind_ck" CHECK ("command_kind" IN ('check_queue', 'stop_claiming', 'resume_claiming', 'approve_member', 'reject_member', 'suspend_member', 'reactivate_member', 'set_quota', 'cancel_job', 'retry_job', 'publish_profile', 'revoke_profile', 'export_member', 'delete_member', 'reconcile_deletion', 'revoke_device', 'rotate_device')),
  CONSTRAINT "cloud_admin_commands_reason_ck" CHECK (length(trim("reason")) BETWEEN 3 AND 1000),
  CONSTRAINT "cloud_admin_commands_result_size_ck" CHECK (octet_length("safe_result"::text) <= 65536)
);
--> statement-breakpoint
CREATE INDEX "cloud_admin_commands_status_idx" ON "cloud_admin_commands" ("tenant_id", "status", "created_at");
