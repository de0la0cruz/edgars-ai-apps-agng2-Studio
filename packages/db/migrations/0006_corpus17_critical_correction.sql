CREATE TABLE "ontology_relation_evidence" (
  "stable_evidence_id" text PRIMARY KEY NOT NULL,
  "component_id" uuid NOT NULL REFERENCES "ontology_components"("id") ON DELETE CASCADE,
  "source_ref" text,
  "predicate" text NOT NULL,
  "target_ref" text,
  "raw_chain" jsonb NOT NULL,
  "locators" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "evidence_only" boolean DEFAULT true NOT NULL,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  CONSTRAINT "ontology_relation_evidence_component_key_uq" UNIQUE ("component_id", "stable_evidence_id"),
  CONSTRAINT "ontology_relation_evidence_only_ck" CHECK ("evidence_only" = true)
);
--> statement-breakpoint
CREATE INDEX "ontology_relation_evidence_source_idx" ON "ontology_relation_evidence" ("source_ref", "predicate");
--> statement-breakpoint
ALTER TABLE "retrieval_run_sources"
  ADD COLUMN "content_equivalence_group_key" text,
  ADD COLUMN "independent_evidence_weight" double precision DEFAULT 1 NOT NULL,
  ADD CONSTRAINT "retrieval_run_sources_evidence_weight_ck" CHECK ("independent_evidence_weight" > 0 AND "independent_evidence_weight" <= 1);
--> statement-breakpoint
ALTER TABLE "retrieved_passages"
  ADD COLUMN "relation_contributions" jsonb DEFAULT '[]'::jsonb NOT NULL;
--> statement-breakpoint
ALTER TABLE "passage_context_annotations"
  DROP CONSTRAINT "passage_context_annotations_polarity_ck";
--> statement-breakpoint
ALTER TABLE "passage_context_annotations"
  ADD CONSTRAINT "passage_context_annotations_polarity_ck" CHECK ("polarity" IN ('affirmative', 'negative', 'interrogative', 'conditional/subjunctive', 'quoted/attributed', 'conditional_or_subjunctive', 'quoted_or_attributed', 'mixed', 'indeterminate'));
--> statement-breakpoint
ALTER TABLE "retrieval_runs"
  ALTER COLUMN "context_annotation_version" SET DEFAULT 'corpus17-context.v2';
--> statement-breakpoint
ALTER TABLE "synthesis_runs"
  ALTER COLUMN "context_annotation_version" SET DEFAULT 'corpus17-context.v2';
