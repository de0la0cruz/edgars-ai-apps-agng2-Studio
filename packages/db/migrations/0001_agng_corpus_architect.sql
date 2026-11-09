CREATE EXTENSION IF NOT EXISTS "pgcrypto";
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS "pg_trgm";
--> statement-breakpoint
CREATE TYPE "workspace_role" AS ENUM ('owner', 'member');
--> statement-breakpoint
CREATE TYPE "connection_status" AS ENUM ('active', 'reauthorization_required', 'revoked', 'deleting', 'error');
--> statement-breakpoint
CREATE TYPE "dropbox_access_type" AS ENUM ('app_folder', 'full_dropbox');
--> statement-breakpoint
CREATE TYPE "root_status" AS ENUM ('active', 'paused', 'deleted');
--> statement-breakpoint
CREATE TYPE "sync_trigger" AS ENUM ('manual', 'poll', 'webhook');
--> statement-breakpoint
CREATE TYPE "run_status" AS ENUM ('queued', 'running', 'awaiting_approval', 'approved', 'completed', 'cancelled', 'failed');
--> statement-breakpoint
CREATE TYPE "document_status" AS ENUM ('discovered', 'processing', 'searchable', 'unsupported', 'requires_ocr', 'error', 'tombstoned');
--> statement-breakpoint
CREATE TYPE "ingestion_status" AS ENUM ('pending', 'downloading', 'parsing', 'regex_indexing', 'uploading', 'vector_processing', 'searchable', 'unsupported', 'requires_ocr', 'empty', 'failed', 'retired');
--> statement-breakpoint
CREATE TYPE "vector_status" AS ENUM ('creating', 'ready', 'error', 'deleting', 'deleted');
--> statement-breakpoint
CREATE TYPE "hosted_file_status" AS ENUM ('uploading', 'processing', 'ready', 'failed', 'retiring', 'deleted');
--> statement-breakpoint
CREATE TYPE "retrieval_mode" AS ENUM ('exact', 'regex', 'semantic');
--> statement-breakpoint
CREATE TYPE "message_role" AS ENUM ('user', 'assistant', 'system');
--> statement-breakpoint
CREATE TYPE "synthesis_recipe" AS ENUM ('synthetic_architecture', 'comprehensive_synthesis', 'glossary', 'cross_document_comparison', 'chronology', 'contradiction_variant_map', 'custom_synthesis');
--> statement-breakpoint
CREATE TYPE "artifact_format" AS ENUM ('markdown', 'text');
--> statement-breakpoint
CREATE TYPE "artifact_status" AS ENUM ('pending', 'writing', 'written', 'failed', 'deleted');
--> statement-breakpoint
CREATE TYPE "alias_relationship" AS ENUM ('alias', 'inflection');
--> statement-breakpoint
CREATE TYPE "consent_status" AS ENUM ('accepted', 'withdrawn');
--> statement-breakpoint

CREATE TABLE "users" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "email" text NOT NULL,
  "name" text NOT NULL,
  "email_verified" boolean DEFAULT false NOT NULL,
  "image" text,
  "disabled_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "users_email_nonempty_ck" CHECK (length(trim("email")) > 3)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "users_email_ci_uq" ON "users" (lower("email"));
--> statement-breakpoint

CREATE TABLE "workspaces" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  CONSTRAINT "workspaces_slug_ck" CHECK ("slug" ~ '^[a-z0-9][a-z0-9-]{1,62}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_slug_uq" ON "workspaces" ("slug");
--> statement-breakpoint

CREATE TABLE "workspace_members" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "role" "workspace_role" NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "workspace_members_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "workspace_members_tenant_user_uq" UNIQUE ("tenant_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "workspace_members_user_idx" ON "workspace_members" ("user_id");
--> statement-breakpoint

-- Better Auth-compatible core tables. The application passes betterAuthSchema to the Drizzle adapter.
CREATE TABLE "sessions" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "token" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "ip_address" text,
  "user_agent" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sessions_token_uq" ON "sessions" ("token");
--> statement-breakpoint
CREATE INDEX "sessions_user_idx" ON "sessions" ("user_id");
--> statement-breakpoint
CREATE TABLE "accounts" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "account_id" text NOT NULL,
  "provider_id" text NOT NULL,
  "user_id" text NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "access_token" text,
  "refresh_token" text,
  "id_token" text,
  "access_token_expires_at" timestamptz,
  "refresh_token_expires_at" timestamptz,
  "scope" text,
  "password" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "accounts_provider_account_uq" ON "accounts" ("provider_id", "account_id");
--> statement-breakpoint
CREATE INDEX "accounts_user_idx" ON "accounts" ("user_id");
--> statement-breakpoint
CREATE TABLE "verifications" (
  "id" text PRIMARY KEY DEFAULT gen_random_uuid()::text NOT NULL,
  "identifier" text NOT NULL,
  "value" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "verifications_identifier_value_uq" ON "verifications" ("identifier", "value");
--> statement-breakpoint
CREATE INDEX "verifications_expiry_idx" ON "verifications" ("expires_at");
--> statement-breakpoint

CREATE TABLE "privacy_consents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL,
  "notice_version" text NOT NULL,
  "status" "consent_status" NOT NULL,
  "accepted_at" timestamptz NOT NULL,
  "withdrawn_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "privacy_consents_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "privacy_consents_version_uq" UNIQUE ("tenant_id", "user_id", "notice_version"),
  CONSTRAINT "privacy_consents_member_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "workspace_members"("tenant_id", "user_id") ON DELETE CASCADE
);
--> statement-breakpoint

CREATE TABLE "dropbox_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "connected_by_user_id" text NOT NULL,
  "dropbox_account_id" text NOT NULL,
  "account_display_name" text,
  "account_email" text,
  "access_type" "dropbox_access_type" NOT NULL,
  "encrypted_refresh_token" text NOT NULL,
  "token_key_version" text NOT NULL,
  "granted_scopes" text[] NOT NULL,
  "status" "connection_status" DEFAULT 'active' NOT NULL,
  "token_expires_at" timestamptz,
  "last_refreshed_at" timestamptz,
  "last_error_code" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "disconnected_at" timestamptz,
  CONSTRAINT "dropbox_connections_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "dropbox_connections_account_uq" UNIQUE ("tenant_id", "dropbox_account_id"),
  CONSTRAINT "dropbox_connections_member_fk" FOREIGN KEY ("tenant_id", "connected_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "dropbox_connections_ciphertext_ck" CHECK (length("encrypted_refresh_token") >= 32)
);
--> statement-breakpoint

CREATE TABLE "dropbox_oauth_states" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "user_id" text NOT NULL,
  "state_hash" text NOT NULL,
  "encrypted_pkce_verifier" text NOT NULL,
  "token_key_version" text NOT NULL,
  "redirect_uri" text NOT NULL,
  "expires_at" timestamptz NOT NULL,
  "consumed_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "dropbox_oauth_states_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "dropbox_oauth_states_member_fk" FOREIGN KEY ("tenant_id", "user_id") REFERENCES "workspace_members"("tenant_id", "user_id") ON DELETE CASCADE,
  CONSTRAINT "dropbox_oauth_state_hash_ck" CHECK ("state_hash" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "dropbox_oauth_pkce_ciphertext_ck" CHECK (length("encrypted_pkce_verifier") >= 32)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "dropbox_oauth_states_hash_uq" ON "dropbox_oauth_states" ("state_hash");
--> statement-breakpoint
CREATE INDEX "dropbox_oauth_states_expiry_idx" ON "dropbox_oauth_states" ("expires_at");
--> statement-breakpoint

CREATE TABLE "corpus_roots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "connection_id" uuid NOT NULL,
  "name" text NOT NULL,
  "dropbox_folder_id" text,
  "display_path" text NOT NULL,
  "normalized_path" text NOT NULL,
  "recursive" boolean DEFAULT true NOT NULL,
  "status" "root_status" DEFAULT 'active' NOT NULL,
  "consent_id" uuid,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  CONSTRAINT "corpus_roots_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "corpus_roots_path_uq" UNIQUE ("tenant_id", "connection_id", "normalized_path"),
  CONSTRAINT "corpus_roots_connection_fk" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "dropbox_connections"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "corpus_roots_consent_fk" FOREIGN KEY ("tenant_id", "consent_id") REFERENCES "privacy_consents"("tenant_id", "id"),
  CONSTRAINT "corpus_roots_path_ck" CHECK ("normalized_path" LIKE '/%')
);
--> statement-breakpoint

CREATE TABLE "output_roots" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "connection_id" uuid NOT NULL,
  "name" text NOT NULL,
  "dropbox_folder_id" text,
  "display_path" text NOT NULL,
  "normalized_path" text NOT NULL,
  "is_default" boolean DEFAULT false NOT NULL,
  "status" "root_status" DEFAULT 'active' NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  CONSTRAINT "output_roots_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "output_roots_path_uq" UNIQUE ("tenant_id", "connection_id", "normalized_path"),
  CONSTRAINT "output_roots_connection_fk" FOREIGN KEY ("tenant_id", "connection_id") REFERENCES "dropbox_connections"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "output_roots_path_ck" CHECK ("normalized_path" LIKE '/%')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "output_roots_default_uq" ON "output_roots" ("tenant_id") WHERE "is_default" AND "deleted_at" IS NULL;
--> statement-breakpoint

CREATE TABLE "sync_cursors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "cursor" text NOT NULL,
  "reset_count" integer DEFAULT 0 NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "sync_cursors_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "sync_cursors_root_uq" UNIQUE ("tenant_id", "corpus_root_id"),
  CONSTRAINT "sync_cursors_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "sync_cursors_reset_count_ck" CHECK ("reset_count" >= 0)
);
--> statement-breakpoint

CREATE TABLE "sync_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "requested_by_user_id" text,
  "trigger" "sync_trigger" NOT NULL,
  "status" "run_status" DEFAULT 'queued' NOT NULL,
  "idempotency_key" text NOT NULL,
  "queue_job_id" text,
  "cursor_before" text,
  "cursor_after" text,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error_code" text,
  "error_message" text,
  "requested_at" timestamptz DEFAULT now() NOT NULL,
  "started_at" timestamptz,
  "finished_at" timestamptz,
  "cancel_requested_at" timestamptz,
  CONSTRAINT "sync_runs_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "sync_runs_idempotency_uq" UNIQUE ("tenant_id", "idempotency_key"),
  CONSTRAINT "sync_runs_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "sync_runs_requester_fk" FOREIGN KEY ("tenant_id", "requested_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "sync_runs_root_status_idx" ON "sync_runs" ("tenant_id", "corpus_root_id", "status");
--> statement-breakpoint

CREATE TABLE "documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "dropbox_file_id" text NOT NULL,
  "display_path" text NOT NULL,
  "normalized_path" text NOT NULL,
  "filename" text NOT NULL,
  "extension" text NOT NULL,
  "mime_type" text,
  "status" "document_status" DEFAULT 'discovered' NOT NULL,
  "first_seen_at" timestamptz DEFAULT now() NOT NULL,
  "last_seen_at" timestamptz DEFAULT now() NOT NULL,
  "tombstoned_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "documents_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "documents_root_id_uq" UNIQUE ("tenant_id", "corpus_root_id", "id"),
  CONSTRAINT "documents_file_id_uq" UNIQUE ("tenant_id", "corpus_root_id", "dropbox_file_id"),
  CONSTRAINT "documents_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "documents_path_ck" CHECK ("normalized_path" LIKE '/%'),
  CONSTRAINT "documents_extension_ck" CHECK ("extension" LIKE '.%')
);
--> statement-breakpoint
CREATE INDEX "documents_path_idx" ON "documents" ("tenant_id", "corpus_root_id", "normalized_path");
--> statement-breakpoint
CREATE INDEX "documents_filename_idx" ON "documents" ("tenant_id", "filename");
--> statement-breakpoint
CREATE INDEX "documents_filename_trgm_idx" ON "documents" USING gin (lower("filename") gin_trgm_ops);
--> statement-breakpoint
CREATE UNIQUE INDEX "documents_active_path_uq" ON "documents" ("tenant_id", "corpus_root_id", "normalized_path") WHERE "tombstoned_at" IS NULL;
--> statement-breakpoint

CREATE TABLE "document_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "dropbox_revision" text NOT NULL,
  "dropbox_content_hash" text,
  "source_sha256" text,
  "byte_size" bigint NOT NULL,
  "server_modified_at" timestamptz NOT NULL,
  "client_modified_at" timestamptz,
  "ingestion_status" "ingestion_status" DEFAULT 'pending' NOT NULL,
  "parser_id" text,
  "parser_version" text,
  "error_code" text,
  "error_message" text,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "indexed_at" timestamptz,
  "retired_at" timestamptz,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "document_versions_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "document_versions_document_id_uq" UNIQUE ("tenant_id", "document_id", "id"),
  CONSTRAINT "document_versions_revision_uq" UNIQUE ("tenant_id", "document_id", "dropbox_revision"),
  CONSTRAINT "document_versions_document_fk" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "document_versions_byte_size_ck" CHECK ("byte_size" >= 0),
  CONSTRAINT "document_versions_retry_count_ck" CHECK ("retry_count" >= 0),
  CONSTRAINT "document_versions_source_sha_ck" CHECK ("source_sha256" IS NULL OR "source_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE INDEX "document_versions_status_idx" ON "document_versions" ("tenant_id", "ingestion_status");
--> statement-breakpoint

CREATE TABLE "active_document_versions" (
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "activated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "active_document_versions_pk" PRIMARY KEY ("tenant_id", "document_id"),
  CONSTRAINT "active_document_versions_version_uq" UNIQUE ("tenant_id", "document_version_id"),
  CONSTRAINT "active_document_versions_document_fk" FOREIGN KEY ("tenant_id", "document_id") REFERENCES "documents"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "active_document_versions_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint

CREATE TABLE "normalized_documents" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "ingestion_version" text NOT NULL,
  "normalized_sha256" text NOT NULL,
  "source_sha256" text NOT NULL,
  "storage_locator" text NOT NULL,
  "character_count" integer NOT NULL,
  "line_count" integer NOT NULL,
  "chunk_count" integer NOT NULL,
  "locator_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "normalized_documents_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "normalized_documents_revision_id_uq" UNIQUE ("tenant_id", "document_id", "document_version_id", "id"),
  CONSTRAINT "normalized_documents_version_uq" UNIQUE ("tenant_id", "document_version_id", "ingestion_version"),
  CONSTRAINT "normalized_documents_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id") ON DELETE CASCADE,
  CONSTRAINT "normalized_documents_sha_ck" CHECK ("normalized_sha256" ~ '^[a-f0-9]{64}$' AND "source_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "normalized_documents_counts_ck" CHECK ("character_count" >= 0 AND "line_count" >= 0 AND "chunk_count" >= 0)
);
--> statement-breakpoint

CREATE TABLE "regex_database_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "schema_version" text NOT NULL,
  "database_sha256" text NOT NULL,
  "terms_sha256" text NOT NULL,
  "guide_sha256" text NOT NULL,
  "canonical_system_name" text NOT NULL,
  "canonical_acronym" text NOT NULL,
  "source_file_count" integer NOT NULL,
  "curated_unique_term_count" integer NOT NULL,
  "alias_surface_form_count" integer NOT NULL,
  "explicitly_defined_term_count" integer NOT NULL,
  "named_phrase_count" integer NOT NULL,
  "high_specificity_term_count" integer NOT NULL,
  "comprehensive_unique_term_count" integer NOT NULL,
  "category_count" integer NOT NULL,
  "loaded_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "regex_database_versions_sha_ck" CHECK ("database_sha256" ~ '^[a-f0-9]{64}$' AND "terms_sha256" ~ '^[a-f0-9]{64}$' AND "guide_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "regex_database_versions_name_ck" CHECK ("canonical_system_name" = '• AntiGod_:_NotGod •' AND "canonical_acronym" = 'AG:NG')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "regex_database_versions_sha_uq" ON "regex_database_versions" ("database_sha256");
--> statement-breakpoint

CREATE TABLE "regex_categories" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "regex_database_version_id" uuid NOT NULL REFERENCES "regex_database_versions"("id") ON DELETE CASCADE,
  "key" text NOT NULL,
  "display_name" text NOT NULL,
  "ordinal" integer NOT NULL,
  "expression" text NOT NULL,
  CONSTRAINT "regex_categories_database_id_uq" UNIQUE ("regex_database_version_id", "id"),
  CONSTRAINT "regex_categories_key_uq" UNIQUE ("regex_database_version_id", "key"),
  CONSTRAINT "regex_categories_ordinal_uq" UNIQUE ("regex_database_version_id", "ordinal"),
  CONSTRAINT "regex_categories_ordinal_ck" CHECK ("ordinal" >= 0)
);
--> statement-breakpoint

CREATE TABLE "regex_terms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "regex_database_version_id" uuid NOT NULL REFERENCES "regex_database_versions"("id") ON DELETE CASCADE,
  "category_id" uuid,
  "canonical_term" text NOT NULL,
  "normalized_term" text NOT NULL,
  "specificity" integer NOT NULL,
  "high_ambiguity" boolean DEFAULT false NOT NULL,
  "explicitly_defined" boolean DEFAULT false NOT NULL,
  "high_specificity" boolean DEFAULT false NOT NULL,
  "scopes" text[] NOT NULL,
  CONSTRAINT "regex_terms_database_id_uq" UNIQUE ("regex_database_version_id", "id"),
  CONSTRAINT "regex_terms_canonical_uq" UNIQUE ("regex_database_version_id", "canonical_term"),
  CONSTRAINT "regex_terms_category_fk" FOREIGN KEY ("regex_database_version_id", "category_id") REFERENCES "regex_categories"("regex_database_version_id", "id"),
  CONSTRAINT "regex_terms_specificity_ck" CHECK ("specificity" >= 0)
);
--> statement-breakpoint
CREATE INDEX "regex_terms_normalized_idx" ON "regex_terms" ("regex_database_version_id", "normalized_term");
--> statement-breakpoint

CREATE TABLE "regex_aliases" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "regex_database_version_id" uuid NOT NULL REFERENCES "regex_database_versions"("id") ON DELETE CASCADE,
  "regex_term_id" uuid NOT NULL,
  "surface_form" text NOT NULL,
  "normalized_surface_form" text NOT NULL,
  "relationship" "alias_relationship" NOT NULL,
  CONSTRAINT "regex_aliases_surface_uq" UNIQUE ("regex_database_version_id", "normalized_surface_form", "regex_term_id"),
  CONSTRAINT "regex_aliases_term_fk" FOREIGN KEY ("regex_database_version_id", "regex_term_id") REFERENCES "regex_terms"("regex_database_version_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX "regex_aliases_term_idx" ON "regex_aliases" ("regex_term_id");
--> statement-breakpoint

CREATE TABLE "regex_term_hits" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "normalized_document_id" uuid NOT NULL,
  "regex_database_version_id" uuid NOT NULL REFERENCES "regex_database_versions"("id"),
  "regex_term_id" uuid NOT NULL,
  "scope" text NOT NULL,
  "matched_surface_form" text NOT NULL,
  "relationship" text NOT NULL,
  "character_start" integer NOT NULL,
  "character_end" integer NOT NULL,
  "locator" jsonb NOT NULL,
  "bounded_context" text NOT NULL,
  "anchored" boolean DEFAULT false NOT NULL,
  "ranking_boost" double precision DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "regex_term_hits_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "regex_term_hits_occurrence_uq" UNIQUE ("tenant_id", "normalized_document_id", "regex_term_id", "scope", "character_start", "character_end"),
  CONSTRAINT "regex_term_hits_document_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id") ON DELETE CASCADE,
  CONSTRAINT "regex_term_hits_normalized_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id", "normalized_document_id") REFERENCES "normalized_documents"("tenant_id", "document_id", "document_version_id", "id") ON DELETE CASCADE,
  CONSTRAINT "regex_term_hits_term_fk" FOREIGN KEY ("regex_database_version_id", "regex_term_id") REFERENCES "regex_terms"("regex_database_version_id", "id"),
  CONSTRAINT "regex_term_hits_offsets_ck" CHECK ("character_start" >= 0 AND "character_end" > "character_start"),
  CONSTRAINT "regex_term_hits_relationship_ck" CHECK ("relationship" IN ('canonical', 'alias', 'inflection'))
);
--> statement-breakpoint
CREATE INDEX "regex_term_hits_lookup_idx" ON "regex_term_hits" ("tenant_id", "document_version_id", "regex_term_id");
--> statement-breakpoint

CREATE TABLE "openai_vector_stores" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "openai_vector_store_id" text NOT NULL,
  "lifecycle_key" text NOT NULL,
  "status" "vector_status" DEFAULT 'creating' NOT NULL,
  "expires_after_days" integer,
  "last_error_code" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "ready_at" timestamptz,
  "deleted_at" timestamptz,
  CONSTRAINT "openai_vector_stores_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "openai_vector_stores_root_id_uq" UNIQUE ("tenant_id", "corpus_root_id", "id"),
  CONSTRAINT "openai_vector_stores_lifecycle_uq" UNIQUE ("tenant_id", "corpus_root_id", "lifecycle_key"),
  CONSTRAINT "openai_vector_stores_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "openai_vector_stores_expiry_ck" CHECK ("expires_after_days" IS NULL OR "expires_after_days" > 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "openai_vector_stores_remote_uq" ON "openai_vector_stores" ("openai_vector_store_id");
--> statement-breakpoint
CREATE INDEX "openai_vector_stores_root_status_idx" ON "openai_vector_stores" ("tenant_id", "corpus_root_id", "status");
--> statement-breakpoint

CREATE TABLE "openai_file_mappings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "normalized_document_id" uuid NOT NULL,
  "vector_store_id" uuid NOT NULL,
  "openai_file_id" text NOT NULL,
  "openai_vector_store_file_id" text,
  "attributes" jsonb NOT NULL,
  "status" "hosted_file_status" DEFAULT 'uploading' NOT NULL,
  "ingestion_version" text NOT NULL,
  "last_error_code" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "ready_at" timestamptz,
  "retired_at" timestamptz,
  "deleted_at" timestamptz,
  CONSTRAINT "openai_file_mappings_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "openai_file_mappings_remote_uq" UNIQUE ("vector_store_id", "openai_file_id"),
  CONSTRAINT "openai_file_mappings_version_uq" UNIQUE ("tenant_id", "vector_store_id", "document_version_id", "ingestion_version"),
  CONSTRAINT "openai_file_mappings_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id") ON DELETE CASCADE,
  CONSTRAINT "openai_file_mappings_document_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id", "document_id") REFERENCES "documents"("tenant_id", "corpus_root_id", "id") ON DELETE CASCADE,
  CONSTRAINT "openai_file_mappings_normalized_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id", "normalized_document_id") REFERENCES "normalized_documents"("tenant_id", "document_id", "document_version_id", "id") ON DELETE CASCADE,
  CONSTRAINT "openai_file_mappings_store_fk" FOREIGN KEY ("tenant_id", "corpus_root_id", "vector_store_id") REFERENCES "openai_vector_stores"("tenant_id", "corpus_root_id", "id") ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX "openai_file_mappings_status_idx" ON "openai_file_mappings" ("tenant_id", "status");
--> statement-breakpoint

CREATE TABLE "retrieval_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "requested_by_user_id" text NOT NULL,
  "query_text" text NOT NULL,
  "query_hash" text NOT NULL,
  "source_set_hash" text NOT NULL,
  "regex_database_sha256" text NOT NULL,
  "regex_scopes" text[] NOT NULL,
  "regex_categories" text[] NOT NULL,
  "retrieval_modes" text[] NOT NULL,
  "retrieval_config" jsonb NOT NULL,
  "config_hash" text NOT NULL,
  "model" text NOT NULL,
  "tool_configuration_hash" text NOT NULL,
  "cache_key" text NOT NULL,
  "status" "run_status" DEFAULT 'running' NOT NULL,
  "result_count" integer DEFAULT 0 NOT NULL,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error_code" text,
  "error_message" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "completed_at" timestamptz,
  CONSTRAINT "retrieval_runs_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "retrieval_runs_root_id_uq" UNIQUE ("tenant_id", "id", "corpus_root_id"),
  CONSTRAINT "retrieval_runs_cache_key_uq" UNIQUE ("tenant_id", "cache_key"),
  CONSTRAINT "retrieval_runs_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "retrieval_runs_requester_fk" FOREIGN KEY ("tenant_id", "requested_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "retrieval_runs_hashes_ck" CHECK ("query_hash" ~ '^[a-f0-9]{64}$' AND "source_set_hash" ~ '^[a-f0-9]{64}$' AND "regex_database_sha256" ~ '^[a-f0-9]{64}$' AND "config_hash" ~ '^[a-f0-9]{64}$' AND "tool_configuration_hash" ~ '^[a-f0-9]{64}$' AND "cache_key" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "retrieval_runs_result_count_ck" CHECK ("result_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "retrieval_runs_root_created_idx" ON "retrieval_runs" ("tenant_id", "corpus_root_id", "created_at");
--> statement-breakpoint

CREATE TABLE "retrieval_run_sources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "retrieval_run_id" uuid NOT NULL,
  "corpus_root_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "ordinal" integer NOT NULL,
  "dropbox_file_id" text NOT NULL,
  "dropbox_revision" text NOT NULL,
  "display_path" text NOT NULL,
  "source_sha256" text NOT NULL,
  "normalized_sha256" text NOT NULL,
  CONSTRAINT "retrieval_run_sources_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "retrieval_run_sources_version_uq" UNIQUE ("tenant_id", "retrieval_run_id", "document_version_id"),
  CONSTRAINT "retrieval_run_sources_ordinal_uq" UNIQUE ("tenant_id", "retrieval_run_id", "ordinal"),
  CONSTRAINT "retrieval_run_sources_run_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id", "corpus_root_id") REFERENCES "retrieval_runs"("tenant_id", "id", "corpus_root_id") ON DELETE CASCADE,
  CONSTRAINT "retrieval_run_sources_document_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id", "document_id") REFERENCES "documents"("tenant_id", "corpus_root_id", "id"),
  CONSTRAINT "retrieval_run_sources_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id"),
  CONSTRAINT "retrieval_run_sources_ordinal_ck" CHECK ("ordinal" >= 0),
  CONSTRAINT "retrieval_run_sources_sha_ck" CHECK ("source_sha256" ~ '^[a-f0-9]{64}$' AND "normalized_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint

CREATE TABLE "retrieved_passages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "retrieval_run_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "normalized_document_id" uuid NOT NULL,
  "primary_mode" "retrieval_mode" NOT NULL,
  "fused_rank" integer NOT NULL,
  "fused_score" double precision,
  "signals" jsonb NOT NULL,
  "regex_contributions" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "excerpt" text NOT NULL,
  "excerpt_sha256" text NOT NULL,
  "locator" jsonb NOT NULL,
  "dropbox_file_id" text NOT NULL,
  "dropbox_revision" text NOT NULL,
  "display_path" text NOT NULL,
  "source_sha256" text NOT NULL,
  "normalized_sha256" text NOT NULL,
  "openai_file_id" text,
  "openai_vector_store_id" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "retrieved_passages_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "retrieved_passages_run_id_uq" UNIQUE ("tenant_id", "retrieval_run_id", "id"),
  CONSTRAINT "retrieved_passages_rank_uq" UNIQUE ("tenant_id", "retrieval_run_id", "fused_rank"),
  CONSTRAINT "retrieved_passages_dedupe_uq" UNIQUE ("tenant_id", "retrieval_run_id", "document_version_id", "excerpt_sha256"),
  CONSTRAINT "retrieved_passages_run_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id") REFERENCES "retrieval_runs"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "retrieved_passages_authorized_source_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id", "document_version_id") REFERENCES "retrieval_run_sources"("tenant_id", "retrieval_run_id", "document_version_id") ON DELETE CASCADE,
  CONSTRAINT "retrieved_passages_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id"),
  CONSTRAINT "retrieved_passages_normalized_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id", "normalized_document_id") REFERENCES "normalized_documents"("tenant_id", "document_id", "document_version_id", "id"),
  CONSTRAINT "retrieved_passages_rank_ck" CHECK ("fused_rank" > 0),
  CONSTRAINT "retrieved_passages_sha_ck" CHECK ("excerpt_sha256" ~ '^[a-f0-9]{64}$' AND "source_sha256" ~ '^[a-f0-9]{64}$' AND "normalized_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint

CREATE TABLE "chat_threads" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "created_by_user_id" text NOT NULL,
  "title" text NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "archived_at" timestamptz,
  CONSTRAINT "chat_threads_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "chat_threads_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "chat_threads_creator_fk" FOREIGN KEY ("tenant_id", "created_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "chat_threads_root_updated_idx" ON "chat_threads" ("tenant_id", "corpus_root_id", "updated_at");
--> statement-breakpoint

CREATE TABLE "chat_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "thread_id" uuid NOT NULL,
  "retrieval_run_id" uuid,
  "role" "message_role" NOT NULL,
  "content" text NOT NULL,
  "model" text,
  "openai_request_id" text,
  "usage" jsonb,
  "duration_ms" integer,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "chat_messages_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "chat_messages_retrieval_id_uq" UNIQUE ("tenant_id", "id", "retrieval_run_id"),
  CONSTRAINT "chat_messages_thread_fk" FOREIGN KEY ("tenant_id", "thread_id") REFERENCES "chat_threads"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "chat_messages_retrieval_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id") REFERENCES "retrieval_runs"("tenant_id", "id"),
  CONSTRAINT "chat_messages_duration_ck" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0),
  CONSTRAINT "chat_messages_retry_ck" CHECK ("retry_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "chat_messages_thread_created_idx" ON "chat_messages" ("tenant_id", "thread_id", "created_at");
--> statement-breakpoint

CREATE TABLE "chat_message_citations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "chat_message_id" uuid NOT NULL,
  "retrieval_run_id" uuid NOT NULL,
  "retrieved_passage_id" uuid NOT NULL,
  "marker" text NOT NULL,
  "display_text" text NOT NULL,
  "ordinal" integer NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "chat_message_citations_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "chat_message_citations_marker_uq" UNIQUE ("tenant_id", "chat_message_id", "marker"),
  CONSTRAINT "chat_message_citations_ordinal_uq" UNIQUE ("tenant_id", "chat_message_id", "ordinal"),
  CONSTRAINT "chat_message_citations_message_fk" FOREIGN KEY ("tenant_id", "chat_message_id", "retrieval_run_id") REFERENCES "chat_messages"("tenant_id", "id", "retrieval_run_id") ON DELETE CASCADE,
  CONSTRAINT "chat_message_citations_passage_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id", "retrieved_passage_id") REFERENCES "retrieved_passages"("tenant_id", "retrieval_run_id", "id"),
  CONSTRAINT "chat_message_citations_ordinal_ck" CHECK ("ordinal" >= 0)
);
--> statement-breakpoint

CREATE TABLE "synthesis_templates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "recipe" "synthesis_recipe" NOT NULL,
  "name" text NOT NULL,
  "description" text NOT NULL,
  "prompt_version" text NOT NULL,
  "template_configuration" jsonb NOT NULL,
  "is_built_in" boolean DEFAULT false NOT NULL,
  "created_by_user_id" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  "deleted_at" timestamptz,
  CONSTRAINT "synthesis_templates_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "synthesis_templates_recipe_name_uq" UNIQUE ("tenant_id", "recipe", "name"),
  CONSTRAINT "synthesis_templates_creator_fk" FOREIGN KEY ("tenant_id", "created_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id")
);
--> statement-breakpoint
CREATE INDEX "synthesis_templates_active_idx" ON "synthesis_templates" ("tenant_id", "recipe");
--> statement-breakpoint

CREATE TABLE "synthesis_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "corpus_root_id" uuid NOT NULL,
  "output_root_id" uuid NOT NULL,
  "template_id" uuid NOT NULL,
  "requested_by_user_id" text NOT NULL,
  "retrieval_run_id" uuid,
  "status" "run_status" DEFAULT 'queued' NOT NULL,
  "recipe" "synthesis_recipe" NOT NULL,
  "goal" text,
  "requested_outline" jsonb,
  "source_set_hash" text NOT NULL,
  "regex_database_sha256" text NOT NULL,
  "regex_scopes" text[] NOT NULL,
  "regex_categories" text[] NOT NULL,
  "retrieval_configuration" jsonb NOT NULL,
  "model" text NOT NULL,
  "model_configuration" jsonb NOT NULL,
  "prompt_version" text NOT NULL,
  "application_version" text NOT NULL,
  "idempotency_key" text NOT NULL,
  "queue_job_id" text,
  "synthesis_plan" jsonb,
  "draft_markdown" text,
  "final_markdown" text,
  "citation_validation" jsonb,
  "openai_request_id" text,
  "usage" jsonb,
  "metrics" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "started_at" timestamptz,
  "previewed_at" timestamptz,
  "approved_at" timestamptz,
  "approved_by_user_id" text,
  "completed_at" timestamptz,
  "cancel_requested_at" timestamptz,
  CONSTRAINT "synthesis_runs_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "synthesis_runs_output_id_uq" UNIQUE ("tenant_id", "id", "output_root_id"),
  CONSTRAINT "synthesis_runs_root_id_uq" UNIQUE ("tenant_id", "id", "corpus_root_id"),
  CONSTRAINT "synthesis_runs_retrieval_id_uq" UNIQUE ("tenant_id", "id", "retrieval_run_id"),
  CONSTRAINT "synthesis_runs_idempotency_uq" UNIQUE ("tenant_id", "idempotency_key"),
  CONSTRAINT "synthesis_runs_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id") REFERENCES "corpus_roots"("tenant_id", "id") ON DELETE CASCADE,
  CONSTRAINT "synthesis_runs_output_root_fk" FOREIGN KEY ("tenant_id", "output_root_id") REFERENCES "output_roots"("tenant_id", "id"),
  CONSTRAINT "synthesis_runs_template_fk" FOREIGN KEY ("tenant_id", "template_id") REFERENCES "synthesis_templates"("tenant_id", "id"),
  CONSTRAINT "synthesis_runs_requester_fk" FOREIGN KEY ("tenant_id", "requested_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "synthesis_runs_approver_fk" FOREIGN KEY ("tenant_id", "approved_by_user_id") REFERENCES "workspace_members"("tenant_id", "user_id"),
  CONSTRAINT "synthesis_runs_retrieval_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id", "corpus_root_id") REFERENCES "retrieval_runs"("tenant_id", "id", "corpus_root_id"),
  CONSTRAINT "synthesis_runs_hashes_ck" CHECK ("source_set_hash" ~ '^[a-f0-9]{64}$' AND "regex_database_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "synthesis_runs_retry_ck" CHECK ("retry_count" >= 0),
  CONSTRAINT "synthesis_runs_approval_ck" CHECK (("approved_at" IS NULL AND "approved_by_user_id" IS NULL) OR ("approved_at" IS NOT NULL AND "approved_by_user_id" IS NOT NULL))
);
--> statement-breakpoint
CREATE INDEX "synthesis_runs_status_created_idx" ON "synthesis_runs" ("tenant_id", "status", "created_at");
--> statement-breakpoint

CREATE TABLE "synthesis_sources" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "synthesis_run_id" uuid NOT NULL,
  "corpus_root_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "ordinal" integer NOT NULL,
  "dropbox_file_id" text NOT NULL,
  "dropbox_revision" text NOT NULL,
  "display_path" text NOT NULL,
  "source_sha256" text NOT NULL,
  "normalized_sha256" text NOT NULL,
  CONSTRAINT "synthesis_sources_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "synthesis_sources_version_uq" UNIQUE ("tenant_id", "synthesis_run_id", "document_version_id"),
  CONSTRAINT "synthesis_sources_ordinal_uq" UNIQUE ("tenant_id", "synthesis_run_id", "ordinal"),
  CONSTRAINT "synthesis_sources_run_fk" FOREIGN KEY ("tenant_id", "synthesis_run_id", "corpus_root_id") REFERENCES "synthesis_runs"("tenant_id", "id", "corpus_root_id") ON DELETE CASCADE,
  CONSTRAINT "synthesis_sources_document_root_fk" FOREIGN KEY ("tenant_id", "corpus_root_id", "document_id") REFERENCES "documents"("tenant_id", "corpus_root_id", "id"),
  CONSTRAINT "synthesis_sources_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id"),
  CONSTRAINT "synthesis_sources_ordinal_ck" CHECK ("ordinal" >= 0),
  CONSTRAINT "synthesis_sources_sha_ck" CHECK ("source_sha256" ~ '^[a-f0-9]{64}$' AND "normalized_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint

CREATE TABLE "synthesis_citations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "synthesis_run_id" uuid NOT NULL,
  "retrieval_run_id" uuid NOT NULL,
  "retrieved_passage_id" uuid NOT NULL,
  "marker" text NOT NULL,
  "display_text" text NOT NULL,
  "ordinal" integer NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "synthesis_citations_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "synthesis_citations_marker_uq" UNIQUE ("tenant_id", "synthesis_run_id", "marker"),
  CONSTRAINT "synthesis_citations_ordinal_uq" UNIQUE ("tenant_id", "synthesis_run_id", "ordinal"),
  CONSTRAINT "synthesis_citations_run_fk" FOREIGN KEY ("tenant_id", "synthesis_run_id", "retrieval_run_id") REFERENCES "synthesis_runs"("tenant_id", "id", "retrieval_run_id") ON DELETE CASCADE,
  CONSTRAINT "synthesis_citations_passage_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id", "retrieved_passage_id") REFERENCES "retrieved_passages"("tenant_id", "retrieval_run_id", "id"),
  CONSTRAINT "synthesis_citations_ordinal_ck" CHECK ("ordinal" >= 0)
);
--> statement-breakpoint

CREATE TABLE "output_artifacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "synthesis_run_id" uuid NOT NULL,
  "output_root_id" uuid NOT NULL,
  "format" "artifact_format" NOT NULL,
  "status" "artifact_status" DEFAULT 'pending' NOT NULL,
  "write_idempotency_key" text NOT NULL,
  "output_path" text NOT NULL,
  "output_dropbox_file_id" text,
  "output_dropbox_revision" text,
  "output_sha256" text NOT NULL,
  "manifest_path" text NOT NULL,
  "manifest_dropbox_file_id" text,
  "manifest_dropbox_revision" text,
  "manifest_sha256" text NOT NULL,
  "byte_size" bigint NOT NULL,
  "error_code" text,
  "error_message" text,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "written_at" timestamptz,
  "deleted_at" timestamptz,
  CONSTRAINT "output_artifacts_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "output_artifacts_write_key_uq" UNIQUE ("tenant_id", "write_idempotency_key"),
  CONSTRAINT "output_artifacts_run_format_uq" UNIQUE ("tenant_id", "synthesis_run_id", "format"),
  CONSTRAINT "output_artifacts_run_fk" FOREIGN KEY ("tenant_id", "synthesis_run_id", "output_root_id") REFERENCES "synthesis_runs"("tenant_id", "id", "output_root_id"),
  CONSTRAINT "output_artifacts_root_fk" FOREIGN KEY ("tenant_id", "output_root_id") REFERENCES "output_roots"("tenant_id", "id"),
  CONSTRAINT "output_artifacts_paths_ck" CHECK ("output_path" LIKE '/%' AND "manifest_path" LIKE '/%' AND "output_path" <> "manifest_path"),
  CONSTRAINT "output_artifacts_sha_ck" CHECK ("output_sha256" ~ '^[a-f0-9]{64}$' AND "manifest_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "output_artifacts_byte_size_ck" CHECK ("byte_size" >= 0)
);
--> statement-breakpoint

CREATE TABLE "audit_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "actor_user_id" text,
  "action" text NOT NULL,
  "resource_type" text NOT NULL,
  "resource_id" text,
  "request_id" text,
  "details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "audit_events_tenant_id_uq" UNIQUE ("tenant_id", "id")
);
--> statement-breakpoint
CREATE INDEX "audit_events_tenant_created_idx" ON "audit_events" ("tenant_id", "created_at");
--> statement-breakpoint
CREATE INDEX "audit_events_resource_idx" ON "audit_events" ("tenant_id", "resource_type", "resource_id");
