CREATE TABLE "regex_calibration_overlays" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "regex_database_version_id" uuid NOT NULL REFERENCES "regex_database_versions"("id") ON DELETE CASCADE,
  "overlay_key" text NOT NULL,
  "schema_version" text NOT NULL,
  "version" text NOT NULL,
  "overlay_sha256" text NOT NULL,
  "origin" text DEFAULT 'calibration_addendum' NOT NULL,
  "provenance_note" text NOT NULL,
  "term_count" integer NOT NULL,
  "enabled_by_default" boolean DEFAULT true NOT NULL,
  "loaded_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "regex_calibration_overlays_database_id_uq" UNIQUE ("regex_database_version_id", "id"),
  CONSTRAINT "regex_calibration_overlays_identity_uq" UNIQUE ("regex_database_version_id", "overlay_key", "version"),
  CONSTRAINT "regex_calibration_overlays_sha_uq" UNIQUE ("overlay_sha256"),
  CONSTRAINT "regex_calibration_overlays_id_sha_uq" UNIQUE ("id", "overlay_sha256"),
  CONSTRAINT "regex_calibration_overlays_sha_ck" CHECK ("overlay_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "regex_calibration_overlays_term_count_ck" CHECK ("term_count" > 0),
  CONSTRAINT "regex_calibration_overlays_origin_ck" CHECK ("origin" = 'calibration_addendum')
);
--> statement-breakpoint
ALTER TABLE "regex_terms"
  ADD COLUMN "origin" text DEFAULT 'corpus_database' NOT NULL,
  ADD COLUMN "calibration_overlay_id" uuid,
  ADD COLUMN "calibration_rationale" text,
  ADD CONSTRAINT "regex_terms_overlay_fk" FOREIGN KEY ("regex_database_version_id", "calibration_overlay_id") REFERENCES "regex_calibration_overlays"("regex_database_version_id", "id") ON DELETE RESTRICT,
  ADD CONSTRAINT "regex_terms_origin_ck" CHECK ("origin" IN ('corpus_database', 'calibration_addendum')),
  ADD CONSTRAINT "regex_terms_overlay_identity_ck" CHECK (("origin" = 'corpus_database' AND "calibration_overlay_id" IS NULL) OR ("origin" = 'calibration_addendum' AND "calibration_overlay_id" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "regex_term_hits"
  DROP CONSTRAINT "regex_term_hits_offsets_ck",
  ADD COLUMN "context_character_start" integer,
  ADD COLUMN "context_character_end" integer,
  ADD COLUMN "origin" text DEFAULT 'corpus_database' NOT NULL,
  ADD COLUMN "calibration_overlay_id" uuid REFERENCES "regex_calibration_overlays"("id") ON DELETE RESTRICT,
  ADD CONSTRAINT "regex_term_hits_origin_ck" CHECK ("origin" IN ('corpus_database', 'calibration_addendum')),
  ADD CONSTRAINT "regex_term_hits_overlay_identity_ck" CHECK (("origin" = 'corpus_database' AND "calibration_overlay_id" IS NULL) OR ("origin" = 'calibration_addendum' AND "calibration_overlay_id" IS NOT NULL));
--> statement-breakpoint
ALTER TABLE "regex_term_hits"
  ADD CONSTRAINT "regex_term_hits_offsets_ck" CHECK (
    "character_start" >= 0 AND
    "character_end" > "character_start" AND
    (("context_character_start" IS NULL AND "context_character_end" IS NULL) OR
      ("context_character_start" >= 0 AND
       "context_character_end" > "context_character_start" AND
       "character_start" >= "context_character_start" AND
       "character_end" <= "context_character_end"))
  );
--> statement-breakpoint
CREATE TABLE "document_regex_overlay_indexes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "normalized_document_id" uuid NOT NULL,
  "calibration_overlay_id" uuid NOT NULL,
  "overlay_sha256" text NOT NULL,
  "status" text DEFAULT 'completed' NOT NULL,
  "hit_count" integer DEFAULT 0 NOT NULL,
  "error_code" text,
  "error_message" text,
  "indexed_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "document_regex_overlay_indexes_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "document_regex_overlay_indexes_revision_uq" UNIQUE ("tenant_id", "normalized_document_id", "calibration_overlay_id"),
  CONSTRAINT "document_regex_overlay_indexes_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id") ON DELETE CASCADE,
  CONSTRAINT "document_regex_overlay_indexes_normalized_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id", "normalized_document_id") REFERENCES "normalized_documents"("tenant_id", "document_id", "document_version_id", "id") ON DELETE CASCADE,
  CONSTRAINT "document_regex_overlay_indexes_overlay_fk" FOREIGN KEY ("calibration_overlay_id", "overlay_sha256") REFERENCES "regex_calibration_overlays"("id", "overlay_sha256") ON DELETE RESTRICT,
  CONSTRAINT "document_regex_overlay_indexes_sha_ck" CHECK ("overlay_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "document_regex_overlay_indexes_status_ck" CHECK ("status" IN ('completed', 'failed')),
  CONSTRAINT "document_regex_overlay_indexes_hit_count_ck" CHECK ("hit_count" >= 0)
);
--> statement-breakpoint
CREATE INDEX "document_regex_overlay_indexes_pending_idx" ON "document_regex_overlay_indexes" ("tenant_id", "status", "calibration_overlay_id");
--> statement-breakpoint
ALTER TABLE "retrieval_runs"
  ADD COLUMN "calibration_overlay_sha256" text,
  ADD COLUMN "calibration_overlay_version" text,
  ADD COLUMN "context_annotation_version" text DEFAULT 'field-modulation-context.v1' NOT NULL,
  ADD COLUMN "context_annotation_method" text DEFAULT 'deterministic_rules' NOT NULL,
  ADD COLUMN "source_posture_filters" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  ADD COLUMN "polarity_filters" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  ADD COLUMN "query_expansion_profile" text DEFAULT 'field-modulation-v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE "retrieval_runs" DROP CONSTRAINT "retrieval_runs_hashes_ck";
--> statement-breakpoint
ALTER TABLE "retrieval_runs" ADD CONSTRAINT "retrieval_runs_hashes_ck" CHECK (
  "query_hash" ~ '^[a-f0-9]{64}$' AND
  "source_set_hash" ~ '^[a-f0-9]{64}$' AND
  "regex_database_sha256" ~ '^[a-f0-9]{64}$' AND
  (("calibration_overlay_sha256" IS NULL AND "calibration_overlay_version" IS NULL) OR
   ("calibration_overlay_sha256" ~ '^[a-f0-9]{64}$' AND length(trim("calibration_overlay_version")) > 0)) AND
  "config_hash" ~ '^[a-f0-9]{64}$' AND
  "tool_configuration_hash" ~ '^[a-f0-9]{64}$' AND
  "cache_key" ~ '^[a-f0-9]{64}$'
);
--> statement-breakpoint
ALTER TABLE "synthesis_runs"
  ADD COLUMN "calibration_overlay_sha256" text,
  ADD COLUMN "calibration_overlay_version" text,
  ADD COLUMN "context_annotation_version" text DEFAULT 'field-modulation-context.v1' NOT NULL,
  ADD COLUMN "context_annotation_method" text DEFAULT 'deterministic_rules' NOT NULL,
  ADD COLUMN "source_posture_filters" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  ADD COLUMN "polarity_filters" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  ADD COLUMN "query_expansion_profile" text DEFAULT 'field-modulation-v1' NOT NULL;
--> statement-breakpoint
ALTER TABLE "synthesis_runs" DROP CONSTRAINT "synthesis_runs_hashes_ck";
--> statement-breakpoint
ALTER TABLE "synthesis_runs" ADD CONSTRAINT "synthesis_runs_hashes_ck" CHECK (
  "source_set_hash" ~ '^[a-f0-9]{64}$' AND
  "regex_database_sha256" ~ '^[a-f0-9]{64}$' AND
  (("calibration_overlay_sha256" IS NULL AND "calibration_overlay_version" IS NULL) OR
   ("calibration_overlay_sha256" ~ '^[a-f0-9]{64}$' AND length(trim("calibration_overlay_version")) > 0))
);
--> statement-breakpoint
ALTER TABLE "retrieved_passages"
  ADD COLUMN "transition_contributions" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "retrieved_passages"
  ADD CONSTRAINT "retrieved_passages_annotation_source_uq" UNIQUE ("tenant_id", "retrieval_run_id", "id", "document_id", "document_version_id", "normalized_document_id");
--> statement-breakpoint
CREATE TABLE "passage_context_annotations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "retrieval_run_id" uuid NOT NULL,
  "retrieved_passage_id" uuid NOT NULL,
  "document_id" uuid NOT NULL,
  "document_version_id" uuid NOT NULL,
  "normalized_document_id" uuid NOT NULL,
  "normalized_sha256" text NOT NULL,
  "context_start" integer NOT NULL,
  "context_end" integer NOT NULL,
  "evidence_start" integer NOT NULL,
  "evidence_end" integer NOT NULL,
  "locator" jsonb NOT NULL,
  "source_postures" text[] NOT NULL,
  "polarity" text NOT NULL,
  "referential_uses" text[] NOT NULL,
  "evidence_span" text NOT NULL,
  "evidence_span_sha256" text NOT NULL,
  "supporting_evidence" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "annotation_method" text NOT NULL,
  "annotation_version" text NOT NULL,
  "reason_codes" text[] NOT NULL,
  "review_state" text DEFAULT 'rule-derived' NOT NULL,
  "annotation_payload" jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  "updated_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "passage_context_annotations_tenant_id_uq" UNIQUE ("tenant_id", "id"),
  CONSTRAINT "passage_context_annotations_version_uq" UNIQUE ("tenant_id", "retrieved_passage_id", "annotation_version"),
  CONSTRAINT "passage_context_annotations_passage_fk" FOREIGN KEY ("tenant_id", "retrieval_run_id", "retrieved_passage_id", "document_id", "document_version_id", "normalized_document_id") REFERENCES "retrieved_passages"("tenant_id", "retrieval_run_id", "id", "document_id", "document_version_id", "normalized_document_id") ON DELETE CASCADE,
  CONSTRAINT "passage_context_annotations_version_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id") REFERENCES "document_versions"("tenant_id", "document_id", "id"),
  CONSTRAINT "passage_context_annotations_normalized_fk" FOREIGN KEY ("tenant_id", "document_id", "document_version_id", "normalized_document_id") REFERENCES "normalized_documents"("tenant_id", "document_id", "document_version_id", "id"),
  CONSTRAINT "passage_context_annotations_offsets_ck" CHECK ("context_start" >= 0 AND "context_end" > "context_start" AND "evidence_start" >= "context_start" AND "evidence_end" > "evidence_start" AND "evidence_end" <= "context_end"),
  CONSTRAINT "passage_context_annotations_sha_ck" CHECK ("normalized_sha256" ~ '^[a-f0-9]{64}$' AND "evidence_span_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "passage_context_annotations_polarity_ck" CHECK ("polarity" IN ('affirmative', 'negative', 'interrogative', 'conditional/subjunctive', 'quoted/attributed', 'mixed', 'indeterminate')),
  CONSTRAINT "passage_context_annotations_method_ck" CHECK ("annotation_method" IN ('deterministic_rules', 'structured_model', 'human_review')),
  CONSTRAINT "passage_context_annotations_review_ck" CHECK ("review_state" IN ('unreviewed', 'rule-derived', 'model-derived', 'human-confirmed'))
);
--> statement-breakpoint
CREATE INDEX "passage_context_annotations_run_idx" ON "passage_context_annotations" ("tenant_id", "retrieval_run_id", "polarity");
