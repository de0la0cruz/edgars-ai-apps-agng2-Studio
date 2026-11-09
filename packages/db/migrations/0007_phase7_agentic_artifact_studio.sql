ALTER TABLE "corpus_roots"
  ADD COLUMN "boundary_profile" text DEFAULT 'folder' NOT NULL,
  ADD COLUMN "included_dropbox_file_ids" text[] DEFAULT ARRAY[]::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "corpus_roots"
  ADD CONSTRAINT "corpus_roots_boundary_profile_ck"
  CHECK ("boundary_profile" IN ('folder', 'audited_corpus17_v1'));
--> statement-breakpoint
CREATE TABLE "workspace_runtime_profiles" (
  "tenant_id" uuid PRIMARY KEY NOT NULL,
  "reading_protocol_enabled" boolean DEFAULT true NOT NULL,
  "reading_protocol_id" text NOT NULL,
  "reading_protocol_version" text NOT NULL,
  "reading_protocol_sha256" text NOT NULL,
  "corpus_artifact_enabled" boolean DEFAULT true NOT NULL,
  "updated_by_user_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "workspace_runtime_profiles_protocol_sha_ck"
    CHECK ("reading_protocol_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
ALTER TABLE "workspace_runtime_profiles"
  ADD CONSTRAINT "workspace_runtime_profiles_tenant_fk"
  FOREIGN KEY ("tenant_id") REFERENCES "public"."workspaces"("id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "workspace_runtime_profiles"
  ADD CONSTRAINT "workspace_runtime_profiles_updater_fk"
  FOREIGN KEY ("tenant_id", "updated_by_user_id")
  REFERENCES "public"."workspace_members"("tenant_id", "user_id")
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "corpus17_binding_sets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "corpus_root_id" uuid NOT NULL,
  "schema_version" text DEFAULT 'agng-corpus17-binding-v1' NOT NULL,
  "binding_sha256" text NOT NULL,
  "ontology_runtime_sha256" text NOT NULL,
  "reading_protocol_sha256" text NOT NULL,
  "active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "retired_at" timestamp with time zone,
  CONSTRAINT "corpus17_binding_sets_sha_ck"
    CHECK ("binding_sha256" ~ '^[a-f0-9]{64}$' AND "ontology_runtime_sha256" ~ '^[a-f0-9]{64}$' AND "reading_protocol_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_binding_sets_tenant_id_uq"
  ON "corpus17_binding_sets" USING btree ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_binding_sets_hash_uq"
  ON "corpus17_binding_sets" USING btree ("tenant_id", "corpus_root_id", "binding_sha256");
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_binding_sets_active_root_uq"
  ON "corpus17_binding_sets" USING btree ("tenant_id", "corpus_root_id")
  WHERE "active";
--> statement-breakpoint
ALTER TABLE "corpus17_binding_sets"
  ADD CONSTRAINT "corpus17_binding_sets_tenant_fk"
  FOREIGN KEY ("tenant_id") REFERENCES "public"."workspaces"("id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "corpus17_binding_sets"
  ADD CONSTRAINT "corpus17_binding_sets_root_fk"
  FOREIGN KEY ("tenant_id", "corpus_root_id")
  REFERENCES "public"."corpus_roots"("tenant_id", "id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE TABLE "corpus17_source_bindings" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL,
  "binding_set_id" uuid NOT NULL,
  "corpus_root_id" uuid NOT NULL,
  "corpus_id" text NOT NULL,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "normalized_document_id" uuid NOT NULL,
  "dropbox_file_id" text NOT NULL,
  "dropbox_revision" text NOT NULL,
  "source_sha256" text NOT NULL,
  "normalized_sha256" text NOT NULL,
  "locator_map_sha256" text NOT NULL,
  "content_equivalence_group_key" text,
  "independent_evidence_weight" double precision DEFAULT 1 NOT NULL,
  "ordinal" integer NOT NULL,
  CONSTRAINT "corpus17_source_bindings_id_ck"
    CHECK ("corpus_id" ~ '^C(0[1-9]|1[0-7])$'),
  CONSTRAINT "corpus17_source_bindings_sha_ck"
    CHECK ("source_sha256" ~ '^[a-f0-9]{64}$' AND "normalized_sha256" ~ '^[a-f0-9]{64}$' AND "locator_map_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "corpus17_source_bindings_weight_ck"
    CHECK ("independent_evidence_weight" > 0 AND "independent_evidence_weight" <= 1 AND "ordinal" >= 0 AND "ordinal" < 17)
);
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_source_bindings_tenant_id_uq"
  ON "corpus17_source_bindings" USING btree ("tenant_id", "id");
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_source_bindings_corpus_id_uq"
  ON "corpus17_source_bindings" USING btree ("tenant_id", "binding_set_id", "corpus_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_source_bindings_version_uq"
  ON "corpus17_source_bindings" USING btree ("tenant_id", "binding_set_id", "document_version_id");
--> statement-breakpoint
CREATE UNIQUE INDEX "corpus17_source_bindings_ordinal_uq"
  ON "corpus17_source_bindings" USING btree ("tenant_id", "binding_set_id", "ordinal");
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_tenant_fk"
  FOREIGN KEY ("tenant_id") REFERENCES "public"."workspaces"("id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_set_fk"
  FOREIGN KEY ("tenant_id", "binding_set_id")
  REFERENCES "public"."corpus17_binding_sets"("tenant_id", "id")
  ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_document_root_fk"
  FOREIGN KEY ("tenant_id", "corpus_root_id", "document_id")
  REFERENCES "public"."documents"("tenant_id", "corpus_root_id", "id")
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_version_fk"
  FOREIGN KEY ("tenant_id", "document_id", "document_version_id")
  REFERENCES "public"."document_versions"("tenant_id", "document_id", "id")
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_normalized_fk"
  FOREIGN KEY ("tenant_id", "document_id", "document_version_id", "normalized_document_id")
  REFERENCES "public"."normalized_documents"("tenant_id", "document_id", "document_version_id", "id")
  ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "retrieval_runs"
  ADD COLUMN "reading_protocol_id" text,
  ADD COLUMN "reading_protocol_version" text,
  ADD COLUMN "reading_protocol_sha256" text,
  ADD COLUMN "corpus17_binding_sha256" text,
  ADD COLUMN "reading_plan_sha256" text,
  ADD COLUMN "evidence_packet_sha256" text,
  ADD COLUMN "evidence_content_fingerprint" text;
--> statement-breakpoint
ALTER TABLE "retrieval_runs"
  ADD CONSTRAINT "retrieval_runs_phase7_sha_ck"
  CHECK (("reading_protocol_sha256" IS NULL OR "reading_protocol_sha256" ~ '^[a-f0-9]{64}$') AND ("corpus17_binding_sha256" IS NULL OR "corpus17_binding_sha256" ~ '^[a-f0-9]{64}$') AND ("reading_plan_sha256" IS NULL OR "reading_plan_sha256" ~ '^[a-f0-9]{64}$') AND ("evidence_packet_sha256" IS NULL OR "evidence_packet_sha256" ~ '^[a-f0-9]{64}$') AND ("evidence_content_fingerprint" IS NULL OR "evidence_content_fingerprint" ~ '^[a-f0-9]{64}$'));
--> statement-breakpoint
ALTER TABLE "synthesis_runs"
  ADD COLUMN "artifact_kind" text,
  ADD COLUMN "artifact_title" text,
  ADD COLUMN "coverage_mode" text DEFAULT 'focused' NOT NULL,
  ADD COLUMN "reading_protocol_id" text,
  ADD COLUMN "reading_protocol_version" text,
  ADD COLUMN "reading_protocol_sha256" text,
  ADD COLUMN "corpus17_binding_sha256" text,
  ADD COLUMN "reading_plan_sha256" text,
  ADD COLUMN "evidence_packet_sha256" text,
  ADD COLUMN "evidence_content_fingerprint" text,
  ADD COLUMN "method_trace" jsonb,
  ADD COLUMN "validation_issue_codes" text[] DEFAULT ARRAY[]::text[] NOT NULL;
--> statement-breakpoint
ALTER TABLE "synthesis_runs"
  ADD CONSTRAINT "synthesis_runs_artifact_kind_ck"
  CHECK ("artifact_kind" IS NULL OR "artifact_kind" IN ('monograph', 'dictionary_entry', 'summary', 'synthesis', 'mental_map', 'conceptual_framework_map', 'schema', 'flowchart')),
  ADD CONSTRAINT "synthesis_runs_coverage_mode_ck"
  CHECK ("coverage_mode" IN ('focused', 'exhaustive')),
  ADD CONSTRAINT "synthesis_runs_phase7_sha_ck"
  CHECK (("reading_protocol_sha256" IS NULL OR "reading_protocol_sha256" ~ '^[a-f0-9]{64}$') AND ("corpus17_binding_sha256" IS NULL OR "corpus17_binding_sha256" ~ '^[a-f0-9]{64}$') AND ("reading_plan_sha256" IS NULL OR "reading_plan_sha256" ~ '^[a-f0-9]{64}$') AND ("evidence_packet_sha256" IS NULL OR "evidence_packet_sha256" ~ '^[a-f0-9]{64}$') AND ("evidence_content_fingerprint" IS NULL OR "evidence_content_fingerprint" ~ '^[a-f0-9]{64}$'));
--> statement-breakpoint
INSERT INTO "workspace_runtime_profiles" (
  "tenant_id",
  "reading_protocol_enabled",
  "reading_protocol_id",
  "reading_protocol_version",
  "reading_protocol_sha256",
  "corpus_artifact_enabled"
)
SELECT
  "id",
  true,
  'agng-corpus17-reading-protocol-v1',
  '1.0.0',
  '929a01c0666f238582c7bcbcf1f5c23a5522c277c8c45f8fe2f621f464c1d76b',
  true
FROM "workspaces"
ON CONFLICT ("tenant_id") DO UPDATE SET
  "reading_protocol_enabled" = excluded."reading_protocol_enabled",
  "reading_protocol_id" = excluded."reading_protocol_id",
  "reading_protocol_version" = excluded."reading_protocol_version",
  "reading_protocol_sha256" = excluded."reading_protocol_sha256",
  "corpus_artifact_enabled" = excluded."corpus_artifact_enabled",
  "updated_at" = now();
--> statement-breakpoint
INSERT INTO "synthesis_templates" (
  "tenant_id",
  "recipe",
  "name",
  "description",
  "prompt_version",
  "template_configuration",
  "is_built_in"
)
SELECT
  "id",
  'custom_synthesis'::"synthesis_recipe",
  'Corpus Artifact',
  'One source-governed Corpus-17 artifact pipeline with eight validated profiles.',
  'corpus17-reading-protocol.v1',
  '{"stableKey":"corpus-artifact-v1","artifactKinds":["monograph","dictionary_entry","summary","synthesis","mental_map","conceptual_framework_map","schema","flowchart"],"coverageModes":["focused","exhaustive"],"readingProtocolId":"agng-corpus17-reading-protocol-v1"}'::jsonb,
  true
FROM "workspaces"
ON CONFLICT ("tenant_id", "recipe", "name") DO UPDATE SET
  "description" = excluded."description",
  "prompt_version" = excluded."prompt_version",
  "template_configuration" = excluded."template_configuration",
  "is_built_in" = excluded."is_built_in",
  "deleted_at" = NULL,
  "updated_at" = now();
