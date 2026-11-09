ALTER TABLE "corpus_roots"
  DROP CONSTRAINT "corpus_roots_boundary_profile_ck";
--> statement-breakpoint
ALTER TABLE "corpus_roots"
  ADD CONSTRAINT "corpus_roots_boundary_profile_ck"
  CHECK ("boundary_profile" IN ('folder', 'audited_corpus17_v1', 'audited_corpus18_v1'));
--> statement-breakpoint
ALTER TABLE "corpus17_binding_sets"
  ALTER COLUMN "schema_version" SET DEFAULT 'agng-corpus18-binding-v1';
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  DROP CONSTRAINT "corpus17_source_bindings_id_ck";
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_id_ck"
  CHECK ("corpus_id" ~ '^C(0[1-9]|1[0-8])$');
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  DROP CONSTRAINT "corpus17_source_bindings_weight_ck";
--> statement-breakpoint
ALTER TABLE "corpus17_source_bindings"
  ADD CONSTRAINT "corpus17_source_bindings_weight_ck"
  CHECK ("independent_evidence_weight" > 0 AND "independent_evidence_weight" <= 1 AND "ordinal" >= 0 AND "ordinal" < 18);
--> statement-breakpoint
UPDATE "corpus17_binding_sets"
SET
  "active" = false,
  "retired_at" = COALESCE("retired_at", now())
WHERE "schema_version" <> 'agng-corpus18-binding-v1'
  AND "active" = true;
--> statement-breakpoint
UPDATE "workspace_runtime_profiles"
SET
  "reading_protocol_id" = 'agng-corpus18-reading-protocol-v2',
  "reading_protocol_version" = '2.0.0',
  "reading_protocol_sha256" = '3679c40940d2e7db78d875f23805087161fc18e3c29f9e71096f0fbc0c8d80c7',
  "updated_at" = now();
--> statement-breakpoint
UPDATE "synthesis_templates"
SET
  "description" = 'One source-governed Corpus-18 artifact pipeline with eight validated profiles.',
  "prompt_version" = 'corpus18-reading-protocol.v2',
  "template_configuration" = '{"stableKey":"corpus-artifact-v1","artifactKinds":["monograph","dictionary_entry","summary","synthesis","mental_map","conceptual_framework_map","schema","flowchart"],"coverageModes":["focused","exhaustive"],"readingProtocolId":"agng-corpus18-reading-protocol-v2"}'::jsonb,
  "updated_at" = now()
WHERE "recipe" = 'custom_synthesis'::"synthesis_recipe"
  AND "name" = 'Corpus Artifact'
  AND "is_built_in" = true;
