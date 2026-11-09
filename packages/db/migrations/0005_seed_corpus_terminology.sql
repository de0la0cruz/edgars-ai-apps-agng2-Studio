CREATE TABLE "ontology_components" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "regex_database_version_id" uuid NOT NULL REFERENCES "regex_database_versions"("id") ON DELETE CASCADE,
  "component_key" text NOT NULL,
  "component_kind" text NOT NULL,
  "schema_version" text NOT NULL,
  "version" text NOT NULL,
  "artifact_sha256" text NOT NULL,
  "artifact_bytes" integer NOT NULL,
  "composition_order" integer NOT NULL,
  "enabled_by_default" boolean DEFAULT true NOT NULL,
  "dependencies" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "record_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "provenance" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "installed_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "ontology_components_identity_uq" UNIQUE ("regex_database_version_id", "component_key", "version"),
  CONSTRAINT "ontology_components_sha_uq" UNIQUE ("artifact_sha256"),
  CONSTRAINT "ontology_components_order_uq" UNIQUE ("regex_database_version_id", "composition_order"),
  CONSTRAINT "ontology_components_id_sha_uq" UNIQUE ("id", "artifact_sha256"),
  CONSTRAINT "ontology_components_kind_ck" CHECK ("component_kind" IN ('seed_terminology', 'critical_correction')),
  CONSTRAINT "ontology_components_sha_ck" CHECK ("artifact_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "ontology_components_size_ck" CHECK ("artifact_bytes" > 0 AND "composition_order" > 0)
);
--> statement-breakpoint
CREATE TABLE "ontology_concepts" (
  "stable_concept_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "canonical_term" text NOT NULL,
  "normalized_term" text NOT NULL,
  "origin" text NOT NULL,
  "foreign_stable_ref" text,
  "canonicality" text NOT NULL,
  "promotion_disposition" text NOT NULL,
  "concept_roles" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "categories" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "domain_facets" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "species_facets" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "match_policy" jsonb NOT NULL,
  "historical_stage" text,
  "review_state" text DEFAULT 'source_audited' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "ontology_concepts_component_term_uq" UNIQUE ("component_id", "stable_concept_id"),
  CONSTRAINT "ontology_concepts_origin_ck" CHECK ("origin" IN ('seed_terminology', 'critical_correction')),
  CONSTRAINT "ontology_concepts_review_ck" CHECK ("review_state" IN ('source_audited', 'evidence_only', 'human_confirmed'))
);
--> statement-breakpoint
CREATE INDEX "ontology_concepts_normalized_idx" ON "ontology_concepts" ("normalized_term");
--> statement-breakpoint
CREATE TABLE "ontology_senses" (
  "stable_sense_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "stable_concept_id" text NOT NULL REFERENCES "ontology_concepts"("stable_concept_id") ON DELETE CASCADE,
  "definition" text NOT NULL,
  "source_id" text,
  "source_sha256" text,
  "locator" jsonb NOT NULL,
  "source_postures" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "grammatical_polarity" text DEFAULT 'indeterminate' NOT NULL,
  "referent_status" text DEFAULT 'indeterminate' NOT NULL,
  "authority_rank" text DEFAULT 'indeterminate' NOT NULL,
  "scale" text DEFAULT 'phenomenological' NOT NULL,
  "voice_provenance" text DEFAULT 'editorial_glossary_or_synthesis' NOT NULL,
  "metaphor_passport" jsonb,
  "historical_stage" text,
  "review_state" text DEFAULT 'source_audited' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT "ontology_senses_component_key_uq" UNIQUE ("component_id", "stable_sense_id"),
  CONSTRAINT "ontology_senses_sha_ck" CHECK ("source_sha256" IS NULL OR "source_sha256" ~ '^[a-f0-9]{64}$')
);
--> statement-breakpoint
CREATE INDEX "ontology_senses_concept_idx" ON "ontology_senses" ("stable_concept_id", "historical_stage");
--> statement-breakpoint
CREATE TABLE "ontology_surfaces" (
  "stable_surface_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "stable_concept_id" text NOT NULL REFERENCES "ontology_concepts"("stable_concept_id") ON DELETE CASCADE,
  "surface_form" text NOT NULL,
  "normalized_surface" text NOT NULL,
  "relationship" text NOT NULL,
  "match_policy" jsonb NOT NULL,
  "ranking" text NOT NULL,
  "source_attested" boolean DEFAULT true NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "ontology_surfaces_component_surface_uq" UNIQUE ("component_id", "stable_concept_id", "surface_form"),
  CONSTRAINT "ontology_surfaces_relationship_ck" CHECK ("relationship" IN ('canonical', 'alias', 'inflection', 'source_attested')),
  CONSTRAINT "ontology_surfaces_ranking_ck" CHECK ("ranking" IN ('low', 'low_without_anchor', 'normal', 'source_local'))
);
--> statement-breakpoint
CREATE INDEX "ontology_surfaces_normalized_idx" ON "ontology_surfaces" ("normalized_surface");
--> statement-breakpoint
CREATE TABLE "ontology_relations" (
  "stable_relation_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "source_ref" text NOT NULL,
  "predicate" text NOT NULL,
  "target_ref" text NOT NULL,
  "negative" boolean DEFAULT false NOT NULL,
  "runtime_expandable" boolean DEFAULT false NOT NULL,
  "guardrail" text,
  "locators" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "authority_rank" text DEFAULT 'source_local_provisional' NOT NULL,
  "review_state" text DEFAULT 'source_audited' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "ontology_relations_component_key_uq" UNIQUE ("component_id", "stable_relation_id")
);
--> statement-breakpoint
CREATE INDEX "ontology_relations_source_idx" ON "ontology_relations" ("source_ref", "predicate");
--> statement-breakpoint
CREATE INDEX "ontology_relations_target_idx" ON "ontology_relations" ("target_ref", "predicate");
--> statement-breakpoint
CREATE TABLE "ontology_hyperedges" (
  "stable_hyperedge_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "predicate" text NOT NULL,
  "endpoint_refs" jsonb NOT NULL,
  "raw_clause" text,
  "locators" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "runtime_expandable" boolean DEFAULT false NOT NULL,
  "guardrail" text,
  "metaphor_passport" jsonb,
  "review_state" text DEFAULT 'source_audited' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "ontology_hyperedges_component_key_uq" UNIQUE ("component_id", "stable_hyperedge_id")
);
--> statement-breakpoint
CREATE TABLE "ontology_recursion_architectures" (
  "stable_recursion_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "architecture_key" text NOT NULL,
  "sequence" jsonb NOT NULL,
  "locators" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "guardrail" text,
  "review_state" text DEFAULT 'source_audited' NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "ontology_recursion_component_key_uq" UNIQUE ("component_id", "architecture_key")
);
--> statement-breakpoint
CREATE TABLE "ontology_correction_records" (
  "stable_record_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "section" text NOT NULL,
  "ordinal" integer NOT NULL,
  "disposition" text NOT NULL,
  "payload" jsonb NOT NULL,
  "payload_sha256" text NOT NULL,
  "review_state" text DEFAULT 'source_audited' NOT NULL,
  CONSTRAINT "ontology_correction_records_ordinal_uq" UNIQUE ("component_id", "section", "ordinal"),
  CONSTRAINT "ontology_correction_records_sha_ck" CHECK ("payload_sha256" ~ '^[a-f0-9]{64}$' AND "ordinal" >= 0)
);
--> statement-breakpoint
CREATE TABLE "ontology_content_equivalence_groups" (
  "group_key" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "source_ids" text[] NOT NULL,
  "source_sha256" text NOT NULL,
  "evidence_weight_divisor" integer DEFAULT 1 NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "ontology_content_equivalence_sha_ck" CHECK ("source_sha256" ~ '^[a-f0-9]{64}$'),
  CONSTRAINT "ontology_content_equivalence_weight_ck" CHECK ("evidence_weight_divisor" > 0)
);
--> statement-breakpoint
ALTER TABLE "regex_terms" DROP CONSTRAINT "regex_terms_origin_ck";
--> statement-breakpoint
ALTER TABLE "regex_terms" DROP CONSTRAINT "regex_terms_overlay_identity_ck";
--> statement-breakpoint
ALTER TABLE "regex_terms"
  ADD COLUMN "ontology_component_id" uuid REFERENCES "ontology_components"("id") ON DELETE RESTRICT,
  ADD COLUMN "stable_concept_id" text,
  ADD COLUMN "match_policy" jsonb,
  ADD COLUMN "concept_provenance" jsonb DEFAULT '[]'::jsonb NOT NULL,
  ADD CONSTRAINT "regex_terms_origin_ck" CHECK ("origin" IN ('corpus_database', 'calibration_addendum', 'seed_terminology', 'critical_correction')),
  ADD CONSTRAINT "regex_terms_component_identity_ck" CHECK (
    ("origin" = 'calibration_addendum' AND "calibration_overlay_id" IS NOT NULL) OR
    ("origin" IN ('seed_terminology', 'critical_correction') AND "ontology_component_id" IS NOT NULL AND "stable_concept_id" IS NOT NULL) OR
    ("origin" = 'corpus_database')
  );
--> statement-breakpoint
ALTER TABLE "regex_term_hits" DROP CONSTRAINT "regex_term_hits_origin_ck";
--> statement-breakpoint
ALTER TABLE "regex_term_hits" DROP CONSTRAINT "regex_term_hits_overlay_identity_ck";
--> statement-breakpoint
ALTER TABLE "regex_term_hits"
  ADD COLUMN "ontology_component_id" uuid REFERENCES "ontology_components"("id") ON DELETE RESTRICT,
  ADD COLUMN "stable_concept_id" text,
  ADD COLUMN "match_ranking" text,
  ADD COLUMN "concept_provenance" jsonb DEFAULT '[]'::jsonb NOT NULL,
  ADD CONSTRAINT "regex_term_hits_origin_ck" CHECK ("origin" IN ('corpus_database', 'calibration_addendum', 'seed_terminology', 'critical_correction')),
  ADD CONSTRAINT "regex_term_hits_component_identity_ck" CHECK (
    ("origin" = 'calibration_addendum' AND "calibration_overlay_id" IS NOT NULL) OR
    ("origin" IN ('seed_terminology', 'critical_correction') AND "ontology_component_id" IS NOT NULL AND "stable_concept_id" IS NOT NULL) OR
    ("origin" = 'corpus_database')
  ),
  ADD CONSTRAINT "regex_term_hits_ranking_ck" CHECK ("match_ranking" IS NULL OR "match_ranking" IN ('low', 'low_without_anchor', 'normal', 'source_local'));
--> statement-breakpoint
ALTER TABLE "document_regex_overlay_indexes"
  ADD COLUMN "ontology_runtime_sha256" text,
  ADD CONSTRAINT "document_regex_overlay_indexes_runtime_sha_ck" CHECK ("ontology_runtime_sha256" IS NULL OR "ontology_runtime_sha256" ~ '^[a-f0-9]{64}$');
--> statement-breakpoint
ALTER TABLE "retrieval_runs"
  ADD COLUMN "ontology_runtime_sha256" text,
  ADD COLUMN "ontology_components" jsonb DEFAULT '[]'::jsonb NOT NULL,
  ADD CONSTRAINT "retrieval_runs_runtime_sha_ck" CHECK ("ontology_runtime_sha256" IS NULL OR "ontology_runtime_sha256" ~ '^[a-f0-9]{64}$');
--> statement-breakpoint
ALTER TABLE "synthesis_runs"
  ADD COLUMN "ontology_runtime_sha256" text,
  ADD COLUMN "ontology_components" jsonb DEFAULT '[]'::jsonb NOT NULL,
  ADD CONSTRAINT "synthesis_runs_runtime_sha_ck" CHECK ("ontology_runtime_sha256" IS NULL OR "ontology_runtime_sha256" ~ '^[a-f0-9]{64}$');
