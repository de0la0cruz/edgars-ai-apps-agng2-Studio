DO $$
DECLARE
  corpus17_migration_count integer;
  authorized_corpus17_migration_count integer;
BEGIN
  SELECT
    count(*)::integer,
    count(*) FILTER (
      WHERE "hash" IN (
        '2f7132fa6d4ce9fa9d4d5afc4ecb8c2377ea2f9a8fd0a6947e704db5fecd2694',
        '77298d4b8c3b9dd5f4806cb4d55767a83e830bfa28dea18cea798638df07574e'
      )
    )::integer
  INTO corpus17_migration_count, authorized_corpus17_migration_count
  FROM "drizzle"."__drizzle_migrations"
  WHERE "created_at" = 1784142000000;

  IF corpus17_migration_count <> 1 OR authorized_corpus17_migration_count <> 1 THEN
    RAISE EXCEPTION 'Corpus-17 migration provenance is missing, duplicated, or unauthorized';
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE "passage_context_annotations"
  DROP CONSTRAINT "passage_context_annotations_polarity_ck";
--> statement-breakpoint
ALTER TABLE "passage_context_annotations"
  ADD CONSTRAINT "passage_context_annotations_polarity_ck" CHECK ("polarity" IN ('affirmative', 'negative', 'interrogative', 'conditional/subjunctive', 'quoted/attributed', 'conditional_or_subjunctive', 'quoted_or_attributed', 'mixed', 'indeterminate'));
