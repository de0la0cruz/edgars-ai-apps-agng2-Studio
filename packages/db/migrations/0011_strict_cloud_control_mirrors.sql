ALTER TABLE "cloud_member_mappings"
  ADD COLUMN "quota_profile_id" uuid,
  ADD COLUMN "quota_profile_number" integer,
  ADD COLUMN "quota_definition_checksum" text,
  ADD COLUMN "provider_jobs_per_day" integer DEFAULT 0 NOT NULL,
  ADD COLUMN "provider_tokens_per_day" integer DEFAULT 0 NOT NULL;

ALTER TABLE "cloud_member_mappings"
  DROP CONSTRAINT "cloud_member_mappings_provider_allowance_ck";

ALTER TABLE "cloud_member_mappings"
  ADD CONSTRAINT "cloud_member_mappings_provider_allowance_ck"
  CHECK ("provider_allowance_microusd" >= 0
    AND "provider_jobs_per_day" >= 0
    AND "provider_tokens_per_day" >= 0),
  ADD CONSTRAINT "cloud_member_mappings_quota_binding_ck"
  CHECK (("quota_profile_id" IS NULL AND "quota_profile_number" IS NULL
      AND "quota_definition_checksum" IS NULL)
    OR ("quota_profile_id" IS NOT NULL AND "quota_profile_number" > 0
      AND "quota_definition_checksum" ~ '^[a-f0-9]{64}$'));

CREATE TABLE "cloud_quota_definitions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "public_quota_profile_id" uuid NOT NULL,
  "version" integer NOT NULL,
  "code" text NOT NULL,
  "definition_sha256" text NOT NULL,
  "definition" jsonb NOT NULL,
  "status" text NOT NULL,
  "row_version" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_quota_definitions_tenant_fk"
    FOREIGN KEY ("tenant_id") REFERENCES "public"."workspaces"("id")
    ON DELETE cascade,
  CONSTRAINT "cloud_quota_definitions_version_ck" CHECK ("version" > 0),
  CONSTRAINT "cloud_quota_definitions_code_ck" CHECK ("code" ~ '^[a-z][a-z0-9_]{0,79}$'),
  CONSTRAINT "cloud_quota_definitions_sha_ck" CHECK ("definition_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_quota_definitions_status_ck" CHECK ("status" IN ('draft', 'active', 'retired')),
  CONSTRAINT "cloud_quota_definitions_row_version_ck" CHECK ("row_version" >= 0)
);

CREATE UNIQUE INDEX "cloud_quota_definitions_tenant_id_uq"
  ON "cloud_quota_definitions" USING btree ("tenant_id", "id");
CREATE UNIQUE INDEX "cloud_quota_definitions_public_version_uq"
  ON "cloud_quota_definitions" USING btree ("tenant_id", "public_quota_profile_id", "version");
CREATE INDEX "cloud_quota_definitions_status_idx"
  ON "cloud_quota_definitions" USING btree ("tenant_id", "status");

CREATE TABLE "cloud_control_tombstones" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "resource_kind" text NOT NULL,
  "resource_id" uuid NOT NULL,
  "sequence" text NOT NULL,
  "row_version" integer NOT NULL,
  "changed_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_control_tombstones_tenant_fk"
    FOREIGN KEY ("tenant_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade,
  CONSTRAINT "cloud_control_tombstones_kind_ck"
    CHECK ("resource_kind" IN ('member','upload','job','device','quota_profile','processing_profile','source_release','deletion','outbox')),
  CONSTRAINT "cloud_control_tombstones_sequence_ck" CHECK ("sequence" ~ '^[1-9][0-9]{0,18}$'),
  CONSTRAINT "cloud_control_tombstones_row_version_ck" CHECK ("row_version" >= 0)
);

CREATE UNIQUE INDEX "cloud_control_tombstones_tenant_id_uq"
  ON "cloud_control_tombstones" USING btree ("tenant_id", "id");
CREATE UNIQUE INDEX "cloud_control_tombstones_resource_uq"
  ON "cloud_control_tombstones" USING btree ("tenant_id", "resource_kind", "resource_id");

ALTER TABLE "cloud_processing_profiles"
  ADD COLUMN "family_id" uuid,
  ADD COLUMN "exact_definition" jsonb,
  ADD COLUMN "output_character_limit" integer DEFAULT 256 NOT NULL;

ALTER TABLE "cloud_processing_profiles"
  DROP CONSTRAINT "cloud_processing_profiles_limits_ck";

ALTER TABLE "cloud_processing_profiles"
  ADD CONSTRAINT "cloud_processing_profiles_limits_ck"
  CHECK ("retrieval_limit" BETWEEN 1 AND 50
    AND "output_token_limit" BETWEEN 0 AND 100000
    AND "output_character_limit" BETWEEN 256 AND 200000
    AND "citation_excerpt_limit" BETWEEN 0 AND 4000
    AND "provider_allowance_microusd" >= 0
    AND "max_input_tokens" BETWEEN 1 AND 200000
    AND "max_output_tokens" BETWEEN 1 AND 100000);

ALTER TABLE "cloud_source_releases"
  ADD COLUMN "family_id" uuid,
  ADD COLUMN "processing_profile_public_id" uuid,
  ADD COLUMN "exact_definition" jsonb;

-- A requested generation has a durable operation/idempotency identity before the cloud call.
-- Advancing an expired generation clears only its capability evidence and never its source bind.
UPDATE "cloud_ingress_download_operations"
SET "authorization_generation" = 1
WHERE "authorization_generation" = 0;

ALTER TABLE "cloud_ingress_download_operations"
  ALTER COLUMN "authorization_generation" SET DEFAULT 1,
  DROP CONSTRAINT "cloud_ingress_download_operations_state_ck";

ALTER TABLE "cloud_ingress_download_operations"
  ADD CONSTRAINT "cloud_ingress_download_operations_state_ck"
  CHECK ("status" IN ('requested','authorized','completed')
    AND "authorization_generation" > 0
    AND ("capability_sha256" IS NULL OR "capability_sha256" ~ '^[a-f0-9]{64}$')
    AND (("download_authorization_id" IS NULL) = ("capability_sha256" IS NULL))
    AND (("download_authorization_id" IS NULL) = ("capability_expires_at" IS NULL))
    AND (("status" = 'requested') = ("download_authorization_id" IS NULL))
    AND (("status" = 'completed') = ("completed_at" IS NOT NULL)));

ALTER TABLE "cloud_mailbox_command_receipts"
  DROP CONSTRAINT "cloud_mailbox_command_receipts_kind_ck";

ALTER TABLE "cloud_mailbox_command_receipts"
  ADD CONSTRAINT "cloud_mailbox_command_receipts_kind_ck"
  CHECK ("command_kind" IN ('reconcile_local_job','retry_canonical_delivery','cancel_local_job'));

ALTER TABLE "cloud_pairing_ceremonies"
  ADD COLUMN "challenge_id" uuid,
  ADD COLUMN "challenge_sha256" text,
  ADD COLUMN "challenge_expires_at" timestamp with time zone,
  ADD COLUMN "proof_sha256" text,
  ADD COLUMN "authorization_id" uuid,
  ADD COLUMN "authorization_receipt" jsonb,
  ADD COLUMN "authorization_receipt_sha256" text,
  ADD COLUMN "expected_device_row_version" integer,
  ADD COLUMN "authorization_row_version" integer,
  ADD COLUMN "confirmed_device_row_version" integer,
  ADD CONSTRAINT "cloud_pairing_ceremonies_challenge_ck"
  CHECK ((("challenge_id" IS NULL) = ("challenge_sha256" IS NULL))
    AND (("challenge_id" IS NULL) = ("challenge_expires_at" IS NULL))
    AND ("challenge_sha256" IS NULL OR "challenge_sha256" ~ '^[a-f0-9]{64}$')
    AND ("proof_sha256" IS NULL OR "proof_sha256" ~ '^[a-f0-9]{64}$')
    AND ("ceremony_kind" <> 'pair' OR "proof_sha256" IS NULL)
    AND ("confirmation_receipt" IS NULL OR "proof_sha256" IS NOT NULL)
    AND ("ceremony_kind" = 'pair'
      OR "status" IN ('pending','expired','cancelled','failed')
      OR "challenge_id" IS NOT NULL)),
  ADD CONSTRAINT "cloud_pairing_ceremonies_authorization_ck"
  CHECK (("ceremony_kind" = 'pair'
      AND "authorization_id" IS NULL
      AND "authorization_receipt" IS NULL
      AND "authorization_receipt_sha256" IS NULL
      AND "expected_device_row_version" IS NULL
      AND "authorization_row_version" IS NULL)
    OR ("ceremony_kind" IN ('rotate','re_pair')
      AND "authorization_id" IS NOT NULL
      AND "authorization_receipt" IS NOT NULL
      AND "authorization_receipt_sha256" ~ '^[a-f0-9]{64}$'
      AND "expected_device_row_version" >= 0
      AND "authorization_row_version" >= 0)),
  ADD CONSTRAINT "cloud_pairing_ceremonies_confirmed_row_ck"
  CHECK (("confirmation_receipt" IS NULL) = ("confirmed_device_row_version" IS NULL));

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
    'export_member_data','initiate_account_deletion','reconcile_cleanup','reconcile_delivery',
    'reconcile_deletion','retry_deletion'
  ));

CREATE TABLE "cloud_owner_member_exports" (
  "id" uuid DEFAULT gen_random_uuid() PRIMARY KEY,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "command_id" uuid NOT NULL,
  "export_id" uuid NOT NULL,
  "internal_member_id" uuid NOT NULL,
  "document_sha256" text NOT NULL,
  "document_bytes" integer NOT NULL,
  "record_count" integer NOT NULL,
  "export_row_version" integer NOT NULL,
  "local_relative_path" text NOT NULL,
  "finalized_at" timestamptz NOT NULL,
  "retention_expires_at" timestamptz NOT NULL,
  "retrieved_at" timestamptz DEFAULT now() NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "cloud_owner_member_exports_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "cloud_owner_member_exports_command_uq" UNIQUE ("tenant_id", "command_id"),
  CONSTRAINT "cloud_owner_member_exports_export_uq" UNIQUE ("tenant_id", "export_id"),
  CONSTRAINT "cloud_owner_member_exports_command_fk" FOREIGN KEY ("tenant_id", "command_id") REFERENCES "cloud_admin_commands"("tenant_id", "id") ON DELETE RESTRICT,
  CONSTRAINT "cloud_owner_member_exports_sha_ck" CHECK ("document_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "cloud_owner_member_exports_bounds_ck" CHECK ("document_bytes" BETWEEN 2 AND 2097152 AND "record_count" BETWEEN 0 AND 10000 AND "export_row_version" > 0),
  CONSTRAINT "cloud_owner_member_exports_path_ck" CHECK ("local_relative_path" ~ '^owner-exports/[0-9a-f-]{36}\\.json$'),
  CONSTRAINT "cloud_owner_member_exports_retention_ck" CHECK ("retention_expires_at" > "finalized_at")
);
